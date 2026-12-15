import { afterEach, describe, expect, it } from 'vitest';
import { ProgramClient } from './client.js';
import { openTable, startServer, type Running } from './helpers.js';

const STEP = 1200;
const TIMING = { keyWindowMs: 300, turnMs: 60_000, pauseMs: 0, runoutStepMs: STEP, choiceMs: 60_000, discardMs: 60_000, runItTwiceMs: 60_000, rebuyMs: 0, hostAwayMs: 600_000 };

let running: Running | null = null;
afterEach(async () => {
  await running?.app.close();
  running = null;
});

const two = (base: string) =>
  openTable(base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 200 }, [{ nick: 'Bob', pin: '2222', seat: 2, buyIn: 200 }], { buyIn: 200 }, false);

describe('an all-in run-out over the network (D2)', () => {
  it('the shares at each step reach everyone, a late comer too; the next hand waits for the show', async () => {
    running = await startServer({ timing: TIMING });
    const { tableId, clients } = await two(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    // Both go all in at the first chance and never fold; the host lets the loser buy again.
    alice.behaviour = { ...alice.behaviour, allIn: 1, rebuy: 200, approve: true };
    bob.behaviour = { ...bob.behaviour, allIn: 1, rebuy: 200 };
    alice.send({ type: 'start' });
    const done = await alice.waitFor((view) => view.hand?.phase === 'complete', 'the first hand over');
    const endedAt = Date.now();
    const hand = done.hand!;
    const message = (await alice.waitForMessage((m) => m.type === 'equity' && m.handNo === hand.handNo, 'the shares')) as { steps: Array<Record<string, number>> };
    await bob.waitForMessage((m) => m.type === 'equity' && m.handNo === hand.handNo, 'the shares for bob');
    // All in before the flop: the hands, the flop, the turn, the river; and three more for a second run.
    expect(message.steps).toHaveLength(hand.secondRun === null ? 4 : 7);
    for (const step of message.steps) {
      expect(Object.keys(step).sort()).toEqual(['1', '2']);
      expect(Object.values(step).reduce((sum, value) => sum + value, 0)).toBe(100);
    }
    // On the last river the shares are that run's result.
    const results = hand.result?.pots[0]?.results ?? [];
    const lastRun = results[results.length - 1] ?? [];
    const river = message.steps[message.steps.length - 1] as Record<string, number>;
    if (lastRun.length === 1) expect(river[String(lastRun[0])]).toBe(100);
    else expect(river).toEqual({ 1: 50, 2: 50 });
    // Someone who comes in during the show gets the shares as well.
    const eve = new ProgramClient(running.base, tableId, 'Eve', '5555', 5);
    await eve.join();
    await eve.connect();
    await eve.waitForMessage((m) => m.type === 'equity' && m.handNo === hand.handNo, 'the shares for a late comer');
    eve.close();
    // The next hand waits for the show: a step each.
    await alice.waitFor((view) => view.attempt !== null || (view.hand?.handNo ?? 0) > hand.handNo, 'the next hand', 20_000);
    expect(Date.now() - endedAt).toBeGreaterThanOrEqual(message.steps.length * STEP - 300);
  }, 40_000);

  it('a hand won by a fold sends no shares', async () => {
    running = await startServer({ timing: TIMING });
    const { clients } = await two(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    for (const client of [alice, bob]) client.behaviour = { ...client.behaviour, act: false };
    alice.send({ type: 'start' });
    const first = await alice.waitFor((view) => view.hand?.legal != null || bob.view?.hand?.legal != null, 'a turn');
    const handNo = first.hand?.handNo as number;
    const actor = alice.view?.hand?.legal != null ? alice : bob;
    actor.send({ type: 'act', action: { type: 'fold' } });
    await alice.waitFor((view) => (view.hand?.handNo ?? 0) > handNo || view.attempt !== null, 'the next hand');
    expect(alice.messages.some((m) => m.type === 'equity')).toBe(false);
  }, 20_000);
});
