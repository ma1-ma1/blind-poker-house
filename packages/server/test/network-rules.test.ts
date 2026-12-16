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

describe('rabbit hunting over the network', () => {
  it('Bob asks after every hand won before the river: the cards reach everyone only after the hand, the verifier takes them', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await three(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient, ProgramClient];
    bob.behaviour = { ...bob.behaviour, rabbit: 1 };
    await alice.waitFor((view) => view.handsPlayed >= 30 && view.hand?.phase === 'complete', 'thirty hands', 120_000);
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
    const file = await (await fetch(`${running.base}/api/tables/${tableId}/reveal`)).json();
    const report = await verifyReveal(file);
    expect(report.hands.filter((hand) => !hand.ok)).toEqual([]);
    expect((file.hands as Array<{ rabbit?: unknown }>).filter((hand) => hand.rabbit !== undefined).length).toBeGreaterThanOrEqual(5);
  }, 200_000);
});
