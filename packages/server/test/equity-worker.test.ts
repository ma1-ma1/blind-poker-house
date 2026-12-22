/**
 * The shares of an all-in run-out off the main thread (the list "for a chat on Opus", point 8): up to two seconds for
 * 5-2 all in before the flop with many players, during which the server answered no table at all.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, legalActions, runoutEquity, startHand, type HandState, type VariantId } from '@bph/engine';
import { EquityWorker } from '../src/equity.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
// The worker runs the engine as it is built: build it from the sources under test.
beforeAll(() => {
  execFileSync('npx', ['tsc', '-p', 'packages/engine/tsconfig.json'], { cwd: root, stdio: 'ignore' });
}, 60_000);

const workers: EquityWorker[] = [];
afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.close();
});

/** Everybody all in before the flop: the hand is complete, its run-out to be shown. */
function allIn(variant: VariantId, players: number, seed: number): HandState {
  const deck = Array.from({ length: 52 }, (_, k) => k);
  let a = seed;
  for (let i = 51; i > 0; i -= 1) {
    a = (a * 1103515245 + 12345) % 2 ** 31;
    const j = a % (i + 1);
    [deck[i], deck[j]] = [deck[j] as number, deck[i] as number];
  }
  let state = startHand({ variant, button: 1, smallBlind: 1, bigBlind: 2, players: Array.from({ length: players }, (_, k) => ({ seat: k + 1, stack: 100 + k })), deck });
  for (let guard = 0; guard < 50 && state.phase !== 'complete'; guard += 1) {
    const legal = legalActions(state);
    if (legal === null) break;
    const result = act(state, legal.raise !== null ? { seat: legal.seat, type: 'raise', to: legal.raise.max } : { seat: legal.seat, type: 'call' });
    if (!result.ok) throw new Error(result.error.message);
    state = result.state;
  }
  if (state.phase !== 'complete') throw new Error('the hand did not run out');
  return state;
}

/** The longest the main thread went without running a timer while the work was done. */
async function longestGap<T>(work: () => Promise<T>): Promise<{ result: T; gap: number; took: number }> {
  let last = performance.now();
  let gap = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
  }, 10);
  const start = performance.now();
  // Let the timer run once before the work.
  await new Promise((resolve) => setTimeout(resolve, 30));
  const result = await work();
  const took = performance.now() - start;
  await new Promise((resolve) => setTimeout(resolve, 30));
  clearInterval(timer);
  return { result, gap, took };
}

describe('the shares of a run-out in a thread of their own', () => {
  it('are the shares runoutEquity gives, step by step, for every game', async () => {
    const worker = new EquityWorker();
    workers.push(worker);
    for (const [k, variant] of (['texas', 'super-texas', 'omaha-4', 'omaha-5-double'] as VariantId[]).entries()) {
      const state = allIn(variant, 3, 100 + k);
      expect(await worker.compute(state, 77)).toEqual(runoutEquity(state, 77));
    }
    expect(worker.kind).toBe('thread');
  });

  it('5-2 all in before the flop, six players: the main thread keeps answering while it is worked out', async () => {
    const state = allIn('omaha-5-double', 6, 9);
    const inline = await longestGap(async () => runoutEquity(state, 5));
    // The work itself is heavy: done on the main thread, nothing else ran meanwhile.
    expect(inline.gap).toBeGreaterThan(300);
    const worker = new EquityWorker();
    workers.push(worker);
    const threaded = await longestGap(() => worker.compute(state, 5));
    expect(threaded.result).toEqual(inline.result);
    expect(threaded.gap).toBeLessThan(150);
    console.info(`run-out shares: inline ${Math.round(inline.took)} ms, longest gap ${Math.round(inline.gap)} ms; thread, longest gap ${Math.round(threaded.gap)} ms`);
  }, 60_000);

  it('without its file the work is done as before, on the main thread', async () => {
    const worker = new EquityWorker(new URL('file:///no/such/equity-worker.js'));
    workers.push(worker);
    const state = allIn('texas', 2, 3);
    expect(await worker.compute(state, 1)).toEqual(runoutEquity(state, 1));
    expect(worker.kind).toBe('inline');
  });

  it('a hand whose shares cannot be worked out, in the thread or here, has none: an answer, a line in the log, the process goes on', async () => {
    // No such hand is known; whatever makes one, an exception in a message handler would take every table down.
    const broken = { ...allIn('texas', 2, 3), history: null } as unknown as HandState;
    expect(() => runoutEquity(broken, 1)).toThrow();
    const said: string[] = [];
    const log = (message: string): void => void said.push(message);
    const threaded = new EquityWorker(undefined, log);
    const inline = new EquityWorker(new URL('file:///no/such/equity-worker.js'), log);
    workers.push(threaded, inline);

    // The thread answers with the error, and the main thread fails on the same hand.
    expect(await threaded.compute(broken, 1)).toEqual([]);
    expect(threaded.kind).toBe('thread');
    // No thread at all.
    expect(await inline.compute(broken, 1)).toEqual([]);
    expect(said).toHaveLength(2);
    expect(said[0]).toMatch(/shares/);
    // The next hand is worked out in the same thread as ever.
    const good = allIn('texas', 2, 3);
    expect(await threaded.compute(good, 1)).toEqual(runoutEquity(good, 1));
    // The thread stops with the hand unanswered: it is settled here, the ones after it too.
    const left = [threaded.compute(broken, 1), threaded.compute(good, 1)];
    await threaded.close();
    expect(await Promise.all(left)).toEqual([[], runoutEquity(good, 1)]);
    expect(said).toHaveLength(3);
  });
});
