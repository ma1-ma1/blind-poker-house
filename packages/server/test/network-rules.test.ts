/** Stage D5 over the network: rabbit hunting (later also the random bomb pot and the straddle). */
import { afterEach, describe, expect, it } from 'vitest';
import { verifyReveal } from '@bph/verifier';
import type { ServerMessage } from '../../web/src/table/types.js';
import type { ProgramClient } from './client.js';
import { openTable, startServer, type Running } from './helpers.js';

const FAST = { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 200, runoutStepMs: 0, rabbitMs: 0, choiceMs: 60_000, discardMs: 60_000, runItTwiceMs: 60_000, rebuyMs: 0, hostAwayMs: 600_000 };

let running: Running | null = null;
afterEach(async () => {
  await running?.app.close();
  running = null;
});

const GAMES = ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'];

const three = (base: string) =>
  openTable(base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 400 }, [
    { nick: 'Bob', pin: '2222', seat: 2, buyIn: 400 },
    { nick: 'Cat', pin: '3333', seat: 3, buyIn: 400 },
  ], { buyIn: 400, games: GAMES }, true);

const views = (client: ProgramClient) =>
  client.frames.map((raw) => JSON.parse(raw) as ServerMessage).flatMap((message) => (message.type === 'view' ? [message.view] : []));

/**
 * Hands with a rabbit, by what this player's device was shown. How many hands end before the river is up to the cards —
 * 14 to 25 in 200 — so a test that needs rabbits plays until it has them; a count of hands does not promise any.
 */
const rabbitsSeen = (client: ProgramClient): number => Object.values(client.keys).filter((entry) => entry.seen?.rabbit !== undefined).length;

describe('the pause after a hand on a new table (stage D7)', () => {
  it('3 s after a pot without a showdown, the host\'s pause after a showdown', async () => {
    running = await startServer({ timing: { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 6000 } });
    const { clients } = await openTable(running.base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 400 }, [], {}, false);
    const view = await (clients[0] as ProgramClient).waitFor((one) => one.you?.seat === 1, 'seated', 10_000);
    expect(view.config).toMatchObject({ pauseMs: 6000, pauseByHand: true, foldPauseMs: 3000 });
  });
});

describe('rabbit hunting over the network', () => {
  it('Bob asks after every hand won before the river: the cards reach everyone only after the hand, the verifier takes them', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await three(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient, ProgramClient];
    bob.behaviour = { ...bob.behaviour, rabbit: 1 };
    await alice.waitFor((view) => view.handsPlayed >= 30 && view.hand?.phase === 'complete' && rabbitsSeen(bob) >= 5, 'thirty hands with five rabbits', 120_000);
    alice.send({ type: 'close-table' });
    await bob.waitFor((view) => view.closed !== null, 'closed', 30_000);
    for (const client of clients) {
      let rabbits = 0;
      let lastHand = 0;
      for (const view of views(client)) {
        const hand = view.hand;
        if (hand === null) continue;
        const rabbit = hand.rabbit ?? null;
        // Only after the hand, never on the board, every board short of five, the cards are new to that hand.
        if (rabbit !== null) {
          expect(hand.phase).toBe('complete');
          expect(rabbit.boards.map((cards, b) => cards.length + (hand.boards[b]?.length ?? 0))).toEqual(hand.boards.map(() => 5));
          const seen = new Set([...hand.boards.flat(), ...hand.seats.flatMap((seat) => seat.cards ?? [])]);
          expect(rabbit.boards.flat().filter((card) => seen.has(card))).toEqual([]);
          if (hand.handNo !== lastHand) rabbits += 1;
          lastHand = hand.handNo;
        }
      }
      expect(rabbits).toBeGreaterThanOrEqual(5);
      // Nothing was refused (a message that crossed the close of the table aside).
      expect(client.errors.filter((error) => error.code !== 'closed')).toEqual([]);
    }
    const file = (await (await fetch(`${running.base}/api/tables/${tableId}/reveal`)).json()) as { hands: unknown[] };
    const report = await verifyReveal(file);
    expect(report.hands.filter((hand) => !hand.ok)).toEqual([]);
    expect((file.hands as Array<{ rabbit?: unknown }>).filter((hand) => hand.rabbit !== undefined).length).toBeGreaterThanOrEqual(5);
  }, 200_000);
});

describe('stage D5 over the network: rabbit hunting, the random bomb pot and the straddle together', () => {
  it('200 hands of all games: the chips add up, nothing leaks before its time, every reveal checks out', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await openTable(running.base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 400 }, [
      { nick: 'Bob', pin: '2222', seat: 2, buyIn: 400 },
      { nick: 'Cat', pin: '3333', seat: 3, buyIn: 400 },
      { nick: 'Dan', pin: '4444', seat: 4, buyIn: 400 },
    ], { buyIn: 400, games: GAMES }, true);
    const [alice, bob] = clients as [ProgramClient, ProgramClient, ProgramClient, ProgramClient];
    alice.send({ type: 'set-config', changes: { straddle: true, bombPot: { enabled: true, bigBlinds: 3, chance: 30 } } });
    for (const client of clients) client.behaviour = { ...client.behaviour, straddle: true, allIn: 0.08, rebuy: 400 };
    alice.behaviour = { ...alice.behaviour, approve: true };
    bob.behaviour = { ...bob.behaviour, rabbit: 0.7 };
    for (const client of clients) client.poke();
    await alice.waitFor((view) => view.handsPlayed >= 200 && view.hand?.phase === 'complete' && rabbitsSeen(bob) > 10, 'two hundred hands with rabbits', 300_000);
    alice.send({ type: 'close-table' });
    await bob.waitFor((view) => view.closed !== null, 'closed', 30_000);

    const final = alice.view as NonNullable<typeof alice.view>;
    expect(final.players.reduce((sum, p) => sum + p.stack, 0)).toBe(final.players.reduce((sum, p) => sum + p.buyIns, 0));
    let straddles = 0;
    let bombs = 0;
    let rabbits = 0;
    for (const client of clients) {
      const seen = new Set<number>();
      for (const view of views(client)) {
        const hand = view.hand;
        if (hand === null) continue;
        const live = hand.phase !== 'complete';
        if (live && view.closed === null) {
          // V1: during the hand no card but mine and the board, no rabbit.
          for (const seat of hand.seats) if (seat.seat !== view.you?.seat) expect(seat.cards).toBeNull();
          expect(hand.rabbit ?? null).toBeNull();
        }
        if (client === alice && !seen.has(hand.handNo)) {
          seen.add(hand.handNo);
          if (hand.history.some((entry) => entry.type === 'straddle')) straddles += 1;
          if (hand.bombPot !== null && !hand.variant.endsWith('-double')) bombs += 1;
        }
      }
      // The host's program approves a rebuy for every view that shows it: the later answers find it gone.
      expect(client.errors.filter((error) => error.code !== 'closed' && error.code !== 'no-request')).toEqual([]);
    }
    const file = (await (await fetch(`${running.base}/api/tables/${tableId}/reveal`)).json()) as { hands: unknown[] };
    const report = await verifyReveal(file);
    expect(report.hands.length).toBeGreaterThanOrEqual(200);
    expect(report.hands.filter((hand) => !hand.ok)).toEqual([]);
    const hands = file.hands as Array<{ rabbit?: unknown; bomb?: { played: boolean }; variant: string }>;
    rabbits = hands.filter((hand) => hand.rabbit !== undefined).length;
    const drawn = hands.filter((hand) => hand.bomb !== undefined);
    expect(drawn.length).toBeGreaterThan(100);
    expect(drawn.filter((hand) => hand.bomb?.played).length).toBe(bombs);
    expect(bombs).toBeGreaterThan(20);
    expect(straddles).toBeGreaterThan(20);
    expect(rabbits).toBeGreaterThan(10);
  }, 400_000);
});
