import { afterEach, describe, expect, it } from 'vitest';
import { verifyReveal } from '@bph/verifier';
import type { ProgramClient } from './client.js';
import { openTable, startServer, type Running } from './helpers.js';

const FAST = { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 300, runoutStepMs: 0, choiceMs: 60_000, discardMs: 60_000, runItTwiceMs: 60_000, rebuyMs: 0, hostAwayMs: 600_000 };

let running: Running | null = null;
afterEach(async () => {
  await running?.app.close();
  running = null;
});

const three = (base: string, start = true) =>
  openTable(base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 200 }, [
    { nick: 'Bob', pin: '2222', seat: 2, buyIn: 200 },
    { nick: 'Cat', pin: '3333', seat: 3, buyIn: 200 },
  ], { buyIn: 200 }, start);

describe('closing the table over the network', () => {
  it('the host closes; the reveal file opens only then and checks out; every card is seen (V3)', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await three(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    await alice.waitFor((view) => view.handsPlayed >= 6 && view.hand?.phase === 'complete', 'six hands', 30_000);
    expect((await fetch(`${running.base}/api/tables/${tableId}/reveal`)).status).toBe(403);
    alice.send({ type: 'close-table' });
    await bob.waitFor((view) => view.closed !== null, 'closed', 20_000);
    for (const client of clients) client.behaviour.act = false;
    const response = await fetch(`${running.base}/api/tables/${tableId}/reveal`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toMatch(/attachment; filename="bph-.*\.json"/);
    const file = await response.json();
    const report = await verifyReveal(file);
    expect(report.hands.length).toBeGreaterThanOrEqual(6);
    expect(report.hands.filter((h) => !h.ok)).toEqual([]);
    // The last hand on every screen: all the cards.
    const last = bob.view?.hand;
    expect(last?.seats.every((seat) => seat.cards !== null)).toBe(true);
    // The log after closing: every card of every hand.
    bob.send({ type: 'get-log' });
    const log = await bob.waitForMessage((message) => message.type === 'log', 'the log');
    const hands = (log as { entries: Array<{ kind: string; hands?: Array<{ cards: string[] | null }> }> }).entries.filter((e) => e.kind === 'hand');
    expect(hands.length).toBe(report.hands.length);
    expect(hands.every((h) => h.hands?.every((seat) => seat.cards !== null))).toBe(true);
    expect(clients.flatMap((c) => c.errors)).toEqual([]);
  });

  it('the log before closing: own cards and what was shown; shown cards reach everyone', async () => {
    running = await startServer({ timing: { ...FAST, pauseMs: 60_000 } });
    const { clients } = await three(running.base);
    const [alice, bob, cat] = clients as [ProgramClient, ProgramClient, ProgramClient];
    await alice.waitFor((view) => view.handsPlayed >= 1 && view.hand?.phase === 'complete', 'a hand', 30_000);
    await cat.waitFor((view) => view.handsPlayed >= 1 && view.hand?.phase === 'complete', 'a hand', 30_000);
    await bob.waitFor((view) => view.handsPlayed >= 1 && view.hand?.phase === 'complete', 'a hand', 30_000);
    const mine = cat.view?.hand?.seats.find((s) => s.seat === cat.view?.you?.seat)?.cards as string[];
    const shownAtShowdown = new Set(cat.view?.hand?.result?.shown ?? []);
    cat.send({ type: 'show-cards', cards: mine.slice(0, 2) });
    await bob.waitFor((view) => view.hand?.seats.find((s) => s.playerId === cat.playerId)?.cards?.length === 2, 'cat shows', 10_000);
    bob.send({ type: 'get-log' });
    const log = (await bob.waitForMessage((message) => message.type === 'log', 'the log')) as {
      entries: Array<{ kind: string; event?: string; hands?: Array<{ seat: number; cards: string[] | null; shown: string | null }> }>;
    };
    const hand = log.entries.find((e) => e.kind === 'hand');
    for (const seat of hand?.hands ?? []) {
      if (seat.seat === bob.view?.you?.seat) expect(seat.cards).not.toBeNull();
      else if (seat.seat === cat.view?.you?.seat) expect(seat.cards).toEqual(mine);
      else if (!shownAtShowdown.has(seat.seat)) expect(seat.cards).toBeNull();
    }
    expect(log.entries.some((e) => e.event === 'cards-shown')).toBe(true);
    // Nothing of the secrets in the log.
    expect(JSON.stringify(log)).not.toMatch(/serverSecret|"keys"/);
  });

  it('closes by itself when idle', async () => {
    running = await startServer({ timing: { ...FAST, idleMs: 500 } });
    const { clients } = await three(running.base, false);
    const alice = clients[0] as ProgramClient;
    await alice.waitFor((view) => view.closed?.reason === 'idle', 'closed when idle', 10_000);
  });
});
