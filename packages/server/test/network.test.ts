import { afterEach, describe, expect, it } from 'vitest';
import { revealFile, type TableState } from '@bph/engine';
import { verifyReveal } from '@bph/verifier';
import type { TableView } from '../../web/src/table/types.js';
import type { ProgramClient } from './client.js';
import { cardsIn, keysIn, openTable, startServer, type Running } from './helpers.js';

let running: Running | undefined;
afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

const stateOf = (tableId: string): TableState => {
  const state = running?.app.tables.stateOf(tableId);
  if (state === undefined) throw new Error('no such table');
  return state;
};

const FORBIDDEN_KEYS = new Set(['deck', 'serverSecret', 'keys', 'setup', 'pinHash', 'salt', 'token']);

/**
 * What a client could rightly hold in a frame: his cards, the board so far, and cards the hand
 * turned up. Returns what is wrong with the frame; plain checks, so that ten thousand frames are quick.
 */
function checkFrame(raw: string, client: ProgramClient, state: TableState, secrets: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const hex of raw.match(/[0-9a-f]{64}/g) ?? []) if (secrets.has(hex)) problems.push(`${client.nick}: a server secret`);
  const message = JSON.parse(raw) as { type: string; view?: TableView };
  for (const key of keysIn(message)) if (FORBIDDEN_KEYS.has(key)) problems.push(`${client.nick}: a field "${key}"`);
  const view = message.view;
  const hand = view?.hand ?? null;
  if (view === undefined || hand === null) {
    if (cardsIn(message).length > 0) problems.push(`${client.nick}: cards with no hand`);
    return problems;
  }
  const record = state.hands.find((entry) => entry.handNo === hand.handNo);
  if (record === undefined) return [`${client.nick}: a view of hand ${hand.handNo} that was never dealt`];
  const name = (card: number): string => `${'23456789TJQKA'[card % 13]}${'cdhs'[Math.floor(card / 13)]}`;
  const mySeat = view.you?.seat ?? null;

  // The board in the frame is the real board so far, never a card more.
  const board = (record.boards[0] ?? []).slice(0, hand.boards[0]?.length ?? 0).map(name);
  if (JSON.stringify(hand.boards[0] ?? []) !== JSON.stringify(board)) problems.push(`${client.nick}: a wrong board`);
  const allowed = new Set(board);
  if (mySeat !== null) for (const card of record.hole[mySeat] ?? []) allowed.add(name(card));
  // V2: after the hand, only the hands it turned up.
  const shown = hand.phase === 'complete' ? (hand.result?.shown ?? []) : [];
  for (const seat of shown) for (const card of record.hole[seat] ?? []) allowed.add(name(card));
  for (const card of cardsIn(view)) if (!allowed.has(card)) problems.push(`${client.nick} saw ${card} in hand ${hand.handNo}`);
  for (const seat of hand.seats) {
    if (seat.cards === null) continue;
    if (seat.seat !== mySeat && !shown.includes(seat.seat)) problems.push(`${client.nick}: seat ${seat.seat} not turned up`);
    if (JSON.stringify(seat.cards) !== JSON.stringify((record.hole[seat.seat] ?? []).map(name))) {
      problems.push(`${client.nick}: wrong cards for seat ${seat.seat}`);
    }
  }
  return problems;
}

describe('three program clients over the network', () => {
  it(
    'play 200 random hands: chips add up, every frame shows only what it may, every hand passes the verifier',
    async () => {
      running = await startServer();
      const { tableId, clients } = await openTable(running.base, { nick: 'Alice', pin: '1111', seat: 2, buyIn: 20000 }, [
        { nick: 'Bob', pin: '2222', seat: 5, buyIn: 20000 },
        { nick: 'Cat', pin: '3333', seat: 7, buyIn: 20000 },
      ]);
      const host = clients[0] as ProgramClient;
      await host.waitFor((view) => view.handsPlayed >= 200 && view.hand?.phase === 'complete', '200 hands', 120_000);
      for (const client of clients) client.behaviour.act = false;

      // The state now, and the frames each client had by now: no frame can be about a later hand.
      const state = stateOf(tableId);
      const framesBy = clients.map((client) => client.frames.length);
      // Chips: every stack at the table is a buy-in that was won and lost, nothing more.
      expect(state.players.reduce((sum, player) => sum + player.stack, 0)).toBe(60000);
      expect(state.players.every((player) => player.stack === 20000)).toBe(false);
      const last = state.hand?.state.phase === 'complete' ? state.hand.state : null;
      for (const seat of last?.seats ?? []) expect(state.players.find((p) => p.seat === seat.seat)?.stack).toBe(seat.stack);
      const finished = state.hands.filter((record) => record.handNo !== state.hand?.handNo || state.hand?.state.phase === 'complete');
      expect(finished.length).toBeGreaterThanOrEqual(200);

      // Every hand passes the verifier on the reveal file.
      const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(state))));
      expect(report.problems).toEqual([]);
      expect(report.hands.filter((hand) => !hand.ok)).toEqual([]);
      expect(report.hands.length).toBe(state.hands.length);

      // V1 and V2 on every frame each client received.
      const secrets = new Set(state.hands.flatMap((record) => [record.serverSecret, ...record.voided.map((v) => v.serverSecret)]));
      expect(secrets.size).toBeGreaterThanOrEqual(200);
      let frames = 0;
      let showdowns = 0;
      const problems: string[] = [];
      for (const [k, client] of clients.entries()) {
        for (const raw of client.frames.slice(0, framesBy[k])) {
          problems.push(...checkFrame(raw, client, state, secrets));
          frames += 1;
          if (raw.includes('"shown":[') && !raw.includes('"shown":[]')) showdowns += 1;
        }
        // D10: every hand the client was dealt in had its key.
        expect([...client.marks.values()].every((mark) => mark === 'included')).toBe(true);
        expect(client.marks.size).toBeGreaterThanOrEqual(150);
        expect(client.errors).toEqual([]);
      }
      expect(problems.slice(0, 10)).toEqual([]);
      expect(frames).toBeGreaterThan(3000);
      expect(showdowns).toBeGreaterThan(50);
    },
    180_000,
  );
});

describe('the fairness protocol over the network', () => {
  it('D9: a player who does not reveal his key is put away, the attempt is voided, the hand is dealt again without him', async () => {
    running = await startServer({ timing: { keyWindowMs: 300, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0 } });
    const { tableId, clients } = await openTable(
      running.base,
      { nick: 'Alice', pin: '1111', seat: 1, buyIn: 500 },
      [
        { nick: 'Bob', pin: '2222', seat: 2, buyIn: 500 },
        { nick: 'Cat', pin: '3333', seat: 3, buyIn: 500 },
      ],
      {},
      false,
    );
    const [host, bob] = clients as [ProgramClient, ProgramClient, ProgramClient];
    for (const client of clients) client.behaviour.act = false;
    bob.behaviour.reveal = false;
    host.send({ type: 'start' });
    await host.waitFor((view) => view.players.some((p) => p.nick === 'Bob' && p.away), 'Bob away');
    const view = await host.waitFor((v) => v.hand !== null, 'a hand');
    expect(view.hand?.seats.map((seat) => seat.seat).sort()).toEqual([1, 3]);
    const state = stateOf(tableId);
    const record = state.hands[0];
    expect(record?.voided).toHaveLength(1);
    expect(record?.voided[0]?.serverSecret).not.toBe(record?.serverSecret);
    // Bob never got cards.
    expect(bob.frames.some((raw) => cardsIn(JSON.parse(raw)).length > 0)).toBe(false);
    const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(state))));
    expect(report.hands[0]?.ok).toBe(true);
    expect(report.hands[0]?.voidedAttempts).toBe(1);
  });

  it('D10: a client whose commitment came too late gets cards and marks the hand', async () => {
    running = await startServer({ timing: { keyWindowMs: 300, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0 } });
    const { clients } = await openTable(
      running.base,
      { nick: 'Alice', pin: '1111', seat: 1, buyIn: 500 },
      [{ nick: 'Bob', pin: '2222', seat: 2, buyIn: 500 }],
      {},
      false,
    );
    const [host, bob] = clients as [ProgramClient, ProgramClient];
    for (const client of clients) client.behaviour.act = false;
    bob.behaviour.commit = false;
    host.send({ type: 'start' });
    const view = await bob.waitFor((v) => v.hand !== null, 'a hand');
    expect(view.hand?.seats.find((seat) => seat.seat === 2)?.cards).toHaveLength(2);
    expect(bob.marks.get(1)).toBe('missing');
    expect(host.marks.get(1)).toBe('included');
  });

  it('three attempts with no key at all pause the table; a player coming back lifts the pause', async () => {
    running = await startServer({ timing: { keyWindowMs: 100, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0 } });
    const { clients } = await openTable(
      running.base,
      { nick: 'Alice', pin: '1111', seat: 1, buyIn: 500 },
      [{ nick: 'Bob', pin: '2222', seat: 2, buyIn: 500 }],
      {},
      false,
    );
    const [host, bob] = clients as [ProgramClient, ProgramClient];
    host.behaviour.commit = false;
    bob.behaviour.commit = false;
    host.send({ type: 'start' });
    await host.waitFor((view) => view.paused, 'the pause');
    bob.behaviour.commit = true;
    host.behaviour.commit = true;
    bob.close();
    await bob.connect();
    await host.waitFor((view) => !view.paused && view.hand !== null, 'a hand after the pause');
  });
});
