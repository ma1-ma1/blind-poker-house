import { afterEach, describe, expect, it } from 'vitest';
import { VARIANT_IDS, cardToString, revealFile, type TableState } from '@bph/engine';
import { verifyReveal } from '@bph/verifier';
import type { TableView } from '../../web/src/table/types.js';
import { ProgramClient, post } from './client.js';
import { OWNER, cardsIn, openTable, startServer, type Running } from './helpers.js';

let running: Running | undefined;
afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

const FAST = { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0, choiceMs: 60_000, discardMs: 60_000, runItTwiceMs: 60_000 };
const SHARED = { preflop: 0, flop: 3, turn: 4 } as const;

/** What is wrong with a frame: cards beyond mine, the boards so far, the second run and the hands turned up. */
function frameProblems(raw: string, client: ProgramClient, state: TableState): string[] {
  const view = (JSON.parse(raw) as { view?: TableView }).view;
  const hand = view?.hand ?? null;
  if (view === undefined || hand === null) return cardsIn(JSON.parse(raw)).length > 0 ? [`${client.nick}: cards with no hand`] : [];
  const record = state.hands.find((entry) => entry.handNo === hand.handNo);
  if (record === undefined) return [`${client.nick}: hand ${hand.handNo} never dealt`];
  const problems: string[] = [];
  const allowed = new Set<string>();
  hand.boards.forEach((board, b) => {
    const real = (record.boards[b] ?? []).slice(0, board.length).map(cardToString);
    if (JSON.stringify(board) !== JSON.stringify(real)) problems.push(`${client.nick}: a wrong board in hand ${hand.handNo}`);
    for (const card of board) allowed.add(card);
  });
  if (hand.secondRun !== null) {
    const run = record.secondRun;
    if (run === null) problems.push(`${client.nick}: a second run that never ran`);
    else {
      const real = [...(record.boards[0] ?? []).slice(0, SHARED[run.from]), ...run.cards].map(cardToString);
      if (JSON.stringify(hand.secondRun) !== JSON.stringify(real)) problems.push(`${client.nick}: a wrong second run`);
      for (const card of hand.secondRun) allowed.add(card);
    }
  }
  const mySeat = view.you?.seat ?? null;
  if (mySeat !== null) for (const card of record.hole[mySeat] ?? []) allowed.add(cardToString(card));
  const shown = hand.phase === 'complete' ? (hand.result?.shown ?? []) : [];
  for (const seat of shown) {
    for (const card of record.hole[seat] ?? []) if (card !== record.discarded[seat]) allowed.add(cardToString(card));
  }
  for (const card of cardsIn(view)) if (!allowed.has(card)) problems.push(`${client.nick} saw ${card} in hand ${hand.handNo} (${hand.variant}, ${hand.phase})`);
  return problems;
}

describe('every game over the network', () => {
  it(
    'three program clients play 200 hands of all seven games: chips add up, no frame shows what it may not, the verifier takes every hand',
    async () => {
      running = await startServer({ timing: FAST });
      const created = await post(running.base, '/api/tables', {
        ownerCode: OWNER, nick: 'Alice', pin: '1111', smallBlind: 1, bigBlind: 2, buyIn: 20000, games: [...VARIANT_IDS], mode: 'sequence',
      });
      expect(created.status).toBe(201);
      const { tableId, clients } = await openTable(
        running.base,
        { nick: 'Alice', pin: '1111', seat: 2, buyIn: 20000 },
        [
          { nick: 'Bob', pin: '2222', seat: 5, buyIn: 20000 },
          { nick: 'Cat', pin: '3333', seat: 7, buyIn: 20000 },
        ],
        { existing: { tableId: created.json.tableId, token: created.json.token, playerId: created.json.playerId } },
      );
      const host = clients[0] as ProgramClient;
      await host.waitFor((view) => view.handsPlayed >= 200 && view.hand?.phase === 'complete', '200 hands', 150_000);
      for (const client of clients) client.behaviour.act = false;
      const state = running.app.tables.stateOf(tableId) as TableState;
      const framesBy = clients.map((client) => client.frames.length);

      expect(state.players.reduce((sum, player) => sum + player.stack, 0)).toBe(60000);
      for (const variant of VARIANT_IDS) expect(state.hands.filter((h) => h.variant === variant).length, variant).toBeGreaterThanOrEqual(28);
      expect(state.hands.some((h) => Object.keys(h.discarded).length > 0)).toBe(true);
      const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(state))));
      expect(report.problems).toEqual([]);
      expect(report.hands.filter((h) => !h.ok)).toEqual([]);

      const problems: string[] = [];
      clients.forEach((client, k) => {
        for (const raw of client.frames.slice(0, framesBy[k])) problems.push(...frameProblems(raw, client, state));
        expect(client.errors).toEqual([]);
      });
      expect(problems.slice(0, 10)).toEqual([]);
    },
    200_000,
  );

  it("dealer's choice over the network: the button picks, the hand is dealt in his game", async () => {
    running = await startServer({ timing: FAST });
    const created = await post(running.base, '/api/tables', {
      ownerCode: OWNER, nick: 'Alice', pin: '1111', smallBlind: 1, bigBlind: 2, buyIn: 5000, games: ['texas', 'omaha-4', 'pineapple', 'omaha-5-double'], mode: 'dealers-choice',
    });
    const { tableId, clients } = await openTable(
      running.base,
      { nick: 'Alice', pin: '1111', seat: 1, buyIn: 5000 },
      [{ nick: 'Bob', pin: '2222', seat: 3, buyIn: 5000 }],
      { existing: { tableId: created.json.tableId, token: created.json.token, playerId: created.json.playerId } },
    );
    const host = clients[0] as ProgramClient;
    await host.waitFor((view) => view.handsPlayed >= 24 && view.hand?.phase === 'complete', '24 hands', 60_000);
    for (const client of clients) client.behaviour.act = false;
    const state = running.app.tables.stateOf(tableId) as TableState;
    expect(new Set(state.hands.map((h) => h.variant)).size).toBeGreaterThanOrEqual(3);
    // Every hand was chosen by its button: the clients' choices, in order, are the games dealt.
    const chosen = clients.flatMap((client) => client.chosen);
    expect(chosen.length).toBeGreaterThanOrEqual(24);
    for (const h of state.hands) expect(chosen).toContain(h.variant);
    const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(state))));
    expect(report.hands.filter((h) => !h.ok)).toEqual([]);
  }, 90_000);

  it('run it twice over the network: all in, both answer, the second run is dealt and checks out', async () => {
    running = await startServer({ timing: FAST });
    const created = await post(running.base, '/api/tables', {
      ownerCode: OWNER, nick: 'Alice', pin: '1111', smallBlind: 1, bigBlind: 2, buyIn: 20, games: ['texas', 'pineapple'],
    });
    const { tableId, clients } = await openTable(
      running.base,
      { nick: 'Alice', pin: '1111', seat: 1, buyIn: 20 },
      [{ nick: 'Bob', pin: '2222', seat: 2, buyIn: 20 }],
      { existing: { tableId: created.json.tableId, token: created.json.token, playerId: created.json.playerId } },
    );
    // Shove and call: every hand is all in, and run twice when both agree.
    for (const client of clients) client.behaviour.allIn = 1;
    const host = clients[0] as ProgramClient;
    await host.waitFor((view) => view.hand?.secondRun != null || view.handsPlayed >= 30, 'a second run', 60_000);
    for (const client of clients) client.behaviour.act = false;
    const state = running.app.tables.stateOf(tableId) as TableState;
    expect(state.hands.some((h) => h.secondRun !== null)).toBe(true);
    const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(state))));
    expect(report.hands.filter((h) => !h.ok)).toEqual([]);
  }, 90_000);

  it('a table with a game nobody knows is refused', async () => {
    running = await startServer();
    const response = await post(running.base, '/api/tables', {
      ownerCode: OWNER, nick: 'Alice', pin: '1111', smallBlind: 1, bigBlind: 2, buyIn: 100, games: ['stud'],
    });
    expect(response.status).toBe(400);
  });
});
