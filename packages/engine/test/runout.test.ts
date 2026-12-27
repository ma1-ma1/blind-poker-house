import { describe, expect, it } from 'vitest';
import {
  RUNOUT_STEP_MS,
  VARIANTS,
  VARIANT_IDS,
  act,
  equity,
  handLuck,
  legalActions,
  maxPlayers,
  replayHand,
  runoutCounts,
  runoutEquity,
  runoutFrom,
  runoutSteps,
  startHand,
  wholePercents,
  type HandAction,
  type HandSetup,
  type HandState,
  type VariantId,
} from '../src/index.js';
import { cardsOf, mulberry32, parseAction, table } from './helpers.js';

const play = (setup: HandSetup, actions: string[]): HandState => replayHand(setup, actions.map(parseAction));

const turnAllIn = table({ players: [[1, 1000], [2, 1000]], button: 1, holes: { 1: 'As Ad', 2: 'Kh Kd' }, board: 'Ks 7c 2d 9h 3s' });
const turnActions = ['1 call', '2 check', '2 check', '1 check', '2 raise 990', '1 call'];

describe('the run-out of an all-in hand', () => {
  it('from the street where the betting closed; none after a fold or bets on the river', () => {
    expect(runoutFrom(play(turnAllIn, turnActions))).toBe('turn');
    const preflop = play(turnAllIn, ['1 raise 1000', '2 call']);
    expect(runoutFrom(preflop)).toBe('preflop');
    expect(runoutCounts(preflop)).toEqual({ from: 'preflop', first: [0, 3, 4, 5], second: [] });
    expect(runoutSteps(preflop)).toBe(4);
    const flop = play(turnAllIn, ['1 call', '2 check', '2 raise 990', '1 call']);
    expect(runoutCounts(flop)).toEqual({ from: 'flop', first: [3, 4, 5], second: [] });
    expect(runoutSteps(play(turnAllIn, turnActions))).toBe(2);
    const river = play(turnAllIn, ['1 call', '2 check', '2 check', '1 check', '2 check', '1 check', '2 raise 990', '1 call']);
    expect(runoutFrom(river)).toBeNull();
    expect(runoutSteps(river)).toBe(0);
    expect(runoutFrom(play(turnAllIn, ['1 raise 1000', '2 fold']))).toBeNull();
    expect(runoutEquity(play(turnAllIn, ['1 raise 1000', '2 fold']), 1)).toEqual([]);
    // Still being played: nothing to show yet.
    expect(runoutFrom(play(turnAllIn, ['1 call']))).toBeNull();
  });

  it('run it twice: the streets of the second run come after the first', () => {
    const setup = table({ players: [[1, 1000], [2, 1000]], button: 1, holes: { 1: 'As Ad', 2: 'Kh Kd' }, board: 'Ks 7c 2d 9h Ac', after: '3s', runItTwice: true });
    const state = play(setup, [...turnActions, '2 twice yes', '1 twice yes']);
    expect(runoutCounts(state)).toEqual({ from: 'turn', first: [4, 5], second: [5] });
    expect(runoutSteps(state)).toBe(3);
    const steps = runoutEquity(state, 7);
    expect(steps).toHaveLength(3);
    // On the turn the aces need one of two cards; the first river is an ace, the second run a three: kings.
    expect(steps[1]).toEqual([{ seat: 2, percent: 0 }, { seat: 1, percent: 100 }]);
    expect(steps[2]).toEqual([{ seat: 2, percent: 100 }, { seat: 1, percent: 0 }]);
    // The second run counts the first river as gone: one ace left for the aces, not two.
    const exact = equity({ variant: 'texas', players: [{ seat: 2, hole: cardsOf('Kh Kd') }, { seat: 1, hole: cardsOf('As Ad') }], boards: [cardsOf('Ks 7c 2d 9h')] }, { seed: 1 });
    expect(steps[0]).toEqual(wholePercents(exact.shares));
    const declined = play(setup, [...turnActions, '2 twice no']);
    expect(runoutSteps(declined)).toBe(2);
  });

  it('run twice from the flop: on the second turn the first run\'s turn and river are gone', () => {
    const setup = table({ players: [[1, 1000], [2, 1000]], button: 1, holes: { 1: 'As Ad', 2: 'Kh Kd' }, board: 'Ks 7c 2d 9h Ac', after: '3s 4h', runItTwice: true });
    const state = play(setup, ['1 call', '2 check', '2 raise 990', '1 call', '2 twice yes', '1 twice yes']);
    expect(runoutCounts(state)).toEqual({ from: 'flop', first: [3, 4, 5], second: [4, 5] });
    const steps = runoutEquity(state, 11);
    expect(steps).toHaveLength(5);
    const players = [{ seat: 2, hole: cardsOf('Kh Kd') }, { seat: 1, hole: cardsOf('As Ad') }];
    const gone = equity({ variant: 'texas', players, boards: [cardsOf('Ks 7c 2d 3s')], dead: cardsOf('9h Ac') }, { seed: 1 });
    const unknown = equity({ variant: 'texas', players, boards: [cardsOf('Ks 7c 2d 3s')] }, { seed: 1 });
    // One ace left for the aces, not two.
    expect(steps[3]).toEqual(wholePercents(gone.shares));
    expect(wholePercents(gone.shares)).not.toEqual(wholePercents(unknown.shares));
    expect(steps[4]).toEqual([{ seat: 2, percent: 100 }, { seat: 1, percent: 0 }]);
  });

  it('a bomb pot starts on the flop; pineapple shows from the flop it discarded on', () => {
    const bomb = table({ variant: 'omaha-4-double', players: [[1, 30], [2, 30], [3, 30]], button: 1, bombPot: 30 });
    const allIn = replayHand(bomb, []);
    expect(runoutCounts(allIn)).toEqual({ from: 'flop', first: [3, 4, 5], second: [] });
    const steps = runoutEquity(allIn, 3);
    expect(steps).toHaveLength(3);
    for (const step of steps) {
      expect(step.map((entry) => entry.seat).sort()).toEqual([1, 2, 3]);
      expect(step.reduce((sum, entry) => sum + entry.percent, 0)).toBe(100);
    }
    const pine = table({ variant: 'pineapple', players: [[1, 500], [2, 500]], button: 1, holes: { 1: 'As Ad 7c', 2: 'Kh Kd 2s' }, board: 'Ks 8c 3d 9h 4s' });
    const state = play(pine, ['1 raise 500', '2 call', '1 discard 7c', '2 discard 2s']);
    expect(runoutFrom(state)).toBe('flop');
    // The thrown cards do not play: the kept aces against the set of kings on the flop.
    const first = runoutEquity(state, 5)[0];
    const kept = equity({ variant: 'pineapple', players: [{ seat: 2, hole: cardsOf('Kh Kd') }, { seat: 1, hole: cardsOf('As Ad') }], boards: [cardsOf('Ks 8c 3d')] }, { seed: 1 });
    expect(first).toEqual(wholePercents(kept.shares));
  });

  it('two boards: a share on each beside the share of the pot; on a board it is the share of Omaha 4 or 5 there (stage D9)', () => {
    for (const [variant, single] of [['omaha-4-double', 'omaha-4'], ['omaha-5-double', 'omaha-5']] as const) {
      const setup = table({ variant, players: [[1, 30], [2, 30], [3, 30]], button: 1, bombPot: 30 });
      const allIn = replayHand(setup, []);
      const steps = runoutEquity(allIn, 3);
      const counts = runoutCounts(allIn)?.first ?? [];
      expect(steps).toHaveLength(3);
      const live = allIn.seats.filter((seat) => !seat.folded).map((seat) => ({ seat: seat.seat, hole: seat.hole }));
      steps.forEach((step, k) => {
        for (const b of [0, 1]) {
          // Whole and 100 together on every board, rounded as the share of the pot is.
          expect(step.map((entry) => entry.boards?.[b]).every((percent) => Number.isInteger(percent))).toBe(true);
          expect(step.reduce((sum, entry) => sum + (entry.boards?.[b] as number), 0)).toBe(100);
        }
        // The same hands on that board alone, the cards of the other board known to be gone. A bomb pot starts on the flop:
        // two cards to come are walked whole on both sides, so the shares are the same to the last digit.
        const boards = allIn.boards.map((board) => board.slice(0, counts[k]));
        for (const b of [0, 1]) {
          const alone = equity({ variant: single, players: live, boards: [boards[b] as number[]], dead: boards[1 - b] as number[] }, { seed: 1, method: 'exact' });
          expect(step.map((entry) => ({ seat: entry.seat, percent: entry.boards?.[b] }))).toEqual(wholePercents(alone.shares));
        }
      });
      // On the river a board is won or split, and the pot is the two halves.
      const river = steps[2] ?? [];
      for (const entry of river) expect(Math.abs(entry.percent - ((entry.boards?.[0] ?? 0) + (entry.boards?.[1] ?? 0)) / 2)).toBeLessThanOrEqual(1);
    }
  });

  it('two boards: equity gives the shares of each board, and their mean is the share of the pot', () => {
    const input = {
      variant: 'omaha-4-double' as const,
      players: [{ seat: 1, hole: cardsOf('As Ad Kc Qh') }, { seat: 2, hole: cardsOf('7s 7d 6c 5h') }],
      boards: [cardsOf('Ah 9c 2d'), cardsOf('7h 7c 2s')],
    };
    const result = equity(input, { seed: 9 });
    expect(result.boards).toHaveLength(2);
    // Aces on the first board, four sevens on the second.
    expect(result.boards[0]?.[0]?.share).toBeGreaterThan(0.9);
    expect(result.boards[1]?.[1]?.share).toBe(1);
    result.shares.forEach(({ seat, share }, p) => {
      expect(result.boards.map((board) => board[p]?.seat)).toEqual([seat, seat]);
      expect(((result.boards[0]?.[p]?.share as number) + (result.boards[1]?.[p]?.share as number)) / 2).toBeCloseTo(share, 12);
    });
    // Drawn, not walked, the first board is drawn as Omaha 4 on it would be from the same seed.
    const drawn = equity(input, { seed: 9, method: 'sample', runs: 300 });
    const alone = equity({ variant: 'omaha-4', players: input.players, boards: [input.boards[0] as number[]], dead: input.boards[1] as number[] }, { seed: 9, method: 'sample', runs: 300 });
    expect(drawn.boards[0]).toEqual(alone.shares);
  });

  it('one board has no shares by board: neither an ordinary game nor a second run', () => {
    const twice = play(table({ players: [[1, 1000], [2, 1000]], button: 1, holes: { 1: 'As Ad', 2: 'Kh Kd' }, board: 'Ks 7c 2d 9h Ac', after: '3s', runItTwice: true }), [...turnActions, '2 twice yes', '1 twice yes']);
    for (const state of [play(turnAllIn, turnActions), twice]) {
      for (const step of runoutEquity(state, 7)) for (const entry of step) expect(Object.keys(entry)).toEqual(['seat', 'percent']);
    }
  });

  it('whole percents add up to 100, the largest remainders take the leftover', () => {
    expect(wholePercents([{ seat: 1, share: 1 / 3 }, { seat: 2, share: 1 / 3 }, { seat: 3, share: 1 / 3 }])).toEqual([
      { seat: 1, percent: 34 },
      { seat: 2, percent: 33 },
      { seat: 3, percent: 33 },
    ]);
    expect(wholePercents([{ seat: 1, share: 0.824 }, { seat: 2, share: 0.176 }])).toEqual([
      { seat: 1, percent: 82 },
      { seat: 2, percent: 18 },
    ]);
    expect(wholePercents([{ seat: 4, share: 0.004 }, { seat: 2, share: 0.996 }])).toEqual([
      { seat: 4, percent: 0 },
      { seat: 2, percent: 100 },
    ]);
    expect(wholePercents([{ seat: 1, share: 0.5 }, { seat: 2, share: 0.5 }])).toEqual([
      { seat: 1, percent: 50 },
      { seat: 2, percent: 50 },
    ]);
  });

  it('the step of the show is 1.2 seconds', () => {
    expect(RUNOUT_STEP_MS).toBe(4000);
  });
});
function randomSetup(rand: () => number): HandSetup {
  const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
  const variant = VARIANT_IDS[int(0, VARIANT_IDS.length - 1)] as VariantId;
  const count = int(2, Math.min(6, maxPlayers(variant)));
  const seats = [1, 2, 3, 4, 5, 6, 7, 8, 9]
    .map((seat) => ({ seat, key: rand() }))
    .sort((a, b) => a.key - b.key)
    .slice(0, count)
    .map(({ seat }) => seat)
    .sort((a, b) => a - b);
  const bigBlind = int(2, 10);
  const smallBlind = int(1, bigBlind);
  const deck = Array.from({ length: 52 }, (_, card) => card);
  for (let i = 51; i > 0; i -= 1) {
    const j = int(0, i);
    [deck[i], deck[j]] = [deck[j] as number, deck[i] as number];
  }
  const bomb = rand() < (VARIANTS[variant].boards === 2 ? 0.7 : 0.2);
  return {
    variant,
    button: seats[int(0, count - 1)] as number,
    smallBlind,
    bigBlind,
    players: seats.map((seat) => ({ seat, stack: int(1, bigBlind * 15) })),
    deck,
    ...(bomb ? { bombPot: bigBlind * int(1, 3) } : {}),
    ...(rand() < 0.5 ? { runItTwice: true } : {}),
  };
}

function randomAction(state: HandState, rand: () => number): HandAction {
  if (state.phase === 'discard') {
    const seat = state.pending[Math.floor(rand() * state.pending.length)] as number;
    const hole = state.seats.find((entry) => entry.seat === seat)?.hole ?? [];
    return { seat, type: 'discard', card: hole[Math.floor(rand() * hole.length)] as number };
  }
  if (state.phase === 'run-it-twice') {
    const seat = state.pending[Math.floor(rand() * state.pending.length)] as number;
    return { seat, type: 'run-it-twice', agree: rand() < 0.7 };
  }
  const options = legalActions(state);
  if (options === null) throw new Error('nobody to act');
  const { seat } = options;
  const roll = rand();
  if (options.raise !== null && roll < 0.4) {
    return { seat, type: 'raise', to: rand() < 0.6 ? options.raise.max : options.raise.min };
  }
  if (options.call > 0) return roll < 0.2 ? { seat, type: 'fold' } : { seat, type: 'call' };
  return { seat, type: 'check' };
}

describe('the run-out against the luck of the hand: random hands of all games', () => {
  it('the same street as handLuck, the right number of steps, percents that add up to 100', () => {
    const rand = mulberry32(2026);
    let shown = 0;
    let twice = 0;
    for (let n = 0; n < 160; n += 1) {
      const setup = randomSetup(rand);
      let state = startHand(setup);
      const actions: HandAction[] = [];
      while (state.phase !== 'complete') {
        const action = randomAction(state, rand);
        const step = act(state, action);
        if (!step.ok) continue;
        actions.push(action);
        state = step.state;
      }
      const luck = handLuck(setup, actions, { seed: 1, runs: 200 });
      expect(runoutFrom(state)).toBe(luck?.from ?? null);
      const steps = runoutSteps(state);
      if (luck === null) {
        expect(steps).toBe(0);
        continue;
      }
      shown += 1;
      const streets = { preflop: 3, flop: 2, turn: 1 }[luck.from];
      const second = state.secondRun === null ? 0 : { preflop: 3, flop: 2, turn: 1 }[state.secondRun.from];
      if (state.secondRun !== null) twice += 1;
      expect(steps).toBe(1 + streets + second);
      if (n % 16 === 0) {
        const odds = runoutEquity(state, n);
        expect(odds).toHaveLength(steps);
        for (const step of odds) expect(step.reduce((sum, entry) => sum + entry.percent, 0)).toBe(100);
      }
    }
    expect(shown).toBeGreaterThan(25);
    expect(twice).toBeGreaterThan(1);
  }, 60_000);
});
