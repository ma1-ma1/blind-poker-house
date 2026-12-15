import { describe, expect, it } from 'vitest';
import {
  EQUITY_RUNS,
  VARIANTS,
  VARIANT_IDS,
  handLuck,
  legalActions,
  maxPlayers,
  replayHand,
  startHand,
  act,
  type Card,
  type HandAction,
  type HandLuck,
  type HandSetup,
  type HandState,
  type VariantId,
} from '../src/index.js';
import { referenceEquity } from './equity-reference.js';
import { cardsOf, mulberry32, parseAction, table } from './helpers.js';

const BOARD_AT = { preflop: 0, flop: 3, turn: 4 } as const;

const luckOf = (setup: HandSetup, actions: string[], options: { seed: number; runs?: number } = { seed: 1 }): HandLuck | null =>
  handLuck(setup, actions.map(parseAction), options);

const seatLuck = (luck: HandLuck): Record<number, { expected: number; actual: number; luck: number }> =>
  Object.fromEntries(luck.seats.map(({ seat, ...rest }) => [seat, rest]));

const kept = (state: HandState, seat: number): Card[] => {
  const entry = state.seats.find((s) => s.seat === seat);
  if (entry === undefined) throw new Error(`no seat ${seat}`);
  return entry.hole.filter((card) => card !== entry.discarded);
};

/** Pot shares by the slow reference, from what was known when nobody could bet any more. */
function referenceShares(state: HandState, from: keyof typeof BOARD_AT, contenders: number[]): Map<number, number> {
  const live = state.seats.filter((seat) => !seat.folded).map((seat) => seat.seat);
  const dead = live.filter((seat) => !contenders.includes(seat)).flatMap((seat) => kept(state, seat));
  const boards = state.boards.map((board) => board.slice(0, BOARD_AT[from]));
  return referenceEquity(
    state.setup.variant,
    contenders.map((seat) => ({ seat, hole: kept(state, seat) })),
    boards,
    dead,
  );
}

function expectBalanced(luck: HandLuck): void {
  const potTotal = luck.pots.reduce((sum, pot) => sum + pot.amount, 0);
  expect(Math.abs(luck.seats.reduce((sum, seat) => sum + seat.luck, 0))).toBeLessThan(1e-6);
  expect(luck.seats.reduce((sum, seat) => sum + seat.actual, 0)).toBe(potTotal);
  expect(Math.abs(luck.seats.reduce((sum, seat) => sum + seat.expected, 0) - potTotal)).toBeLessThan(1e-6);
}

describe('luck of a hand: scenes', () => {
  // Aces against a set of kings, all in on the turn: only the two last aces save the aces.
  const turnAllIn = table({
    players: [[1, 1000], [2, 1000]],
    button: 1,
    holes: { 1: 'As Ad', 2: 'Kh Kd' },
    board: 'Ks 7c 2d 9h 3s',
  });
  const turnActions = ['1 call', '2 check', '2 check', '1 check', '2 raise 990', '1 call'];

  it('all in on the turn: expected chips by the odds, actual chips by the river', () => {
    const luck = luckOf(turnAllIn, turnActions);
    expect(luck).not.toBeNull();
    if (luck === null) return;
    const reference = referenceEquity('texas', [
      { seat: 1, hole: cardsOf('As Ad') },
      { seat: 2, hole: cardsOf('Kh Kd') },
    ], [cardsOf('Ks 7c 2d 9h')]);
    expect(luck.from).toBe('turn');
    expect(luck.pots).toHaveLength(1);
    const pot = luck.pots[0];
    expect(pot?.amount).toBe(2000);
    expect(pot?.method).toBe('exact');
    const seats = seatLuck(luck);
    expect(seats[1]?.expected).toBeCloseTo(2000 * (reference.get(1) as number), 9);
    expect(seats[2]?.expected).toBeCloseTo(2000 * (reference.get(2) as number), 9);
    expect(seats[1]?.actual).toBe(0);
    expect(seats[2]?.actual).toBe(2000);
    expect(seats[1]?.luck).toBeCloseTo(-2000 * (reference.get(1) as number), 9);
    expectBalanced(luck);
  });

  it('three all in on the flop: the main pot and the side pot each by their own contenders', () => {
    const setup = table({
      players: [[1, 300], [2, 600], [3, 1000]],
      button: 3,
      holes: { 1: 'Ah Kh', 2: 'Qs Qc', 3: '7d 8d' },
      board: 'Th 9h 2c 5s 6s',
    });
    const actions = ['3 call', '1 call', '2 check', '1 raise 290', '2 raise 590', '3 call'];
    const luck = luckOf(setup, actions);
    const state = replayHand(setup, actions.map(parseAction));
    expect(luck?.from).toBe('flop');
    if (luck === null) return;
    expect(luck.pots.map((pot) => [pot.amount, pot.contenders])).toEqual([
      [900, [1, 2, 3]],
      [600, [2, 3]],
    ]);
    for (const pot of luck.pots) {
      // The side pot's odds count seat 1's known cards as out of the deck.
      const reference = referenceShares(state, 'flop', pot.contenders);
      for (const entry of pot.seats) {
        expect(entry.share).toBeCloseTo(reference.get(entry.seat) as number, 9);
        expect(entry.expected).toBeCloseTo(pot.amount * (reference.get(entry.seat) as number), 9);
      }
    }
    expectBalanced(luck);
  });

  it('the uncalled part of a bet is not counted', () => {
    const setup = table({ players: [[1, 1000], [2, 300]], button: 1, holes: { 1: 'Ah Kh', 2: 'Qs Qc' }, board: '2c 3d 4h 9s Td' });
    const luck = luckOf(setup, ['1 raise 1000', '2 call']);
    expect(luck?.from).toBe('preflop');
    expect(luck?.pots.map((pot) => pot.amount)).toEqual([600]);
    expect(luck?.pots[0]?.method).toBe('sample');
    if (luck !== null) expectBalanced(luck);
  });

  it('run it twice: the actual chips come from both runs, the odds from the turn', () => {
    const setup = table({
      players: [[1, 1000], [2, 1000]],
      button: 1,
      holes: { 1: 'As Ad', 2: 'Kh Kd' },
      board: 'Ks 7c 2d 9h Ac',
      after: '3s',
      runItTwice: true,
    });
    const luck = luckOf(setup, [...turnActions, '2 twice yes', '1 twice yes']);
    const once = luckOf(turnAllIn, turnActions);
    expect(luck?.from).toBe('turn');
    if (luck === null || once === null) return;
    const seats = seatLuck(luck);
    // The aces take the first run, the kings the second.
    expect(seats[1]?.actual).toBe(1000);
    expect(seats[2]?.actual).toBe(1000);
    expect(seats[1]?.expected).toBeCloseTo(seatLuck(once)[1]?.expected as number, 9);
    expectBalanced(luck);
  });

  it('pineapple all in before the flop: the odds are taken after the discard', () => {
    const setup = table({
      variant: 'pineapple',
      players: [[1, 500], [2, 500]],
      button: 1,
      holes: { 1: 'As Ad 7c', 2: 'Kh Kd 2s' },
      board: 'Ks 8c 3d 9h 4s',
    });
    const actions = ['1 raise 500', '2 call', '1 discard 7c', '2 discard 2s'];
    const luck = luckOf(setup, actions);
    expect(luck?.from).toBe('flop');
    if (luck === null) return;
    // Kept cards against the flop; the thrown cards are unknown, as good as still in the deck.
    const reference = referenceEquity('pineapple', [
      { seat: 1, hole: cardsOf('As Ad') },
      { seat: 2, hole: cardsOf('Kh Kd') },
    ], [cardsOf('Ks 8c 3d')]);
    expect(luck.pots[0]?.method).toBe('exact');
    for (const entry of luck.pots[0]?.seats ?? []) {
      expect(entry.share).toBeCloseTo(reference.get(entry.seat) as number, 9);
    }
    expectBalanced(luck);
  });

  it('pineapple with betting after the discard: the moment comes when the betting closes, not at the discard', () => {
    const setup = table({
      variant: 'pineapple',
      players: [[1, 500], [2, 500], [3, 500]],
      button: 3,
      holes: { 1: 'As Ad 7c', 2: 'Kh Kd 2s', 3: 'Qh Qd 3c' },
      board: 'Ks 8c 4d 9h 5s',
    });
    const discards = ['1 discard 7c', '2 discard 2s', '3 discard 3c'];
    const preflop = ['3 call', '1 call', '2 check'];
    const allInOnTurn = [...preflop, ...discards, '1 check', '2 check', '3 check', '1 raise 490', '2 call', '3 fold'];
    expect(luckOf(setup, allInOnTurn)?.from).toBe('turn');
    const folded = [...preflop, ...discards, '1 raise 30', '2 fold', '3 fold'];
    expect(luckOf(setup, folded)).toBeNull();
  });

  it('two boards: a 4-2 bomb pot all in on the turn', () => {
    const setup = table({
      variant: 'omaha-4-double',
      players: [[1, 40], [2, 40]],
      button: 1,
      bombPot: 20,
      holes: { 1: 'As Ah Kd Qc', 2: 'Ks Kh 9d 8c' },
      boards: ['Ad 7h 2c 3s 4d', '9s 8h 5c Tc Jh'],
    });
    const actions = ['2 check', '1 check', '2 raise 20', '1 call'];
    const luck = luckOf(setup, actions);
    const state = replayHand(setup, actions.map(parseAction));
    expect(luck?.from).toBe('turn');
    if (luck === null) return;
    const reference = referenceShares(state, 'turn', [2, 1]);
    for (const entry of luck.pots[0]?.seats ?? []) {
      expect(entry.share).toBeCloseTo(reference.get(entry.seat) as number, 9);
    }
    expectBalanced(luck);
  });

  it('a bomb that puts everyone all in: the odds are taken on the flop with no action at all', () => {
    const setup = table({ variant: 'omaha-4-double', players: [[1, 30], [2, 30], [3, 30]], button: 1, bombPot: 30 });
    const luck = handLuck(setup, [], { seed: 1 });
    expect(luck?.from).toBe('flop');
    expect(luck?.pots[0]?.method).toBe('exact');
    if (luck !== null) expectBalanced(luck);
  });

  it('blinds that put both all in: the odds are taken before the flop', () => {
    const setup = table({ players: [[1, 5], [2, 10]], button: 1, blinds: [5, 10] });
    const luck = handLuck(setup, [], { seed: 1 });
    expect(luck?.from).toBe('preflop');
    expect(luck?.pots.map((pot) => pot.amount)).toEqual([10]);
    if (luck !== null) expectBalanced(luck);
  });

  it('no luck to measure: won by a fold, an all-in called on the river, a showdown after the river betting', () => {
    expect(luckOf(turnAllIn, ['1 fold'])).toBeNull();
    const river = ['1 call', '2 check', '2 check', '1 check', '2 check', '1 check', '2 raise 990', '1 call'];
    expect(luckOf(turnAllIn, river)).toBeNull();
    const checkdown = ['1 call', '2 check', '2 check', '1 check', '2 check', '1 check', '2 check', '1 check'];
    expect(luckOf(turnAllIn, checkdown)).toBeNull();
  });

  it('refuses a hand that is not over or an action the hand refuses', () => {
    expect(() => luckOf(turnAllIn, ['1 call'])).toThrow(/not over/);
    expect(() => luckOf(turnAllIn, ['2 call'])).toThrow(/refused/);
  });

  it('the seed reaches the sampling: same seed, same numbers', () => {
    const setup = table({ players: [[1, 1000], [2, 300]], button: 1, holes: { 1: 'Ah Kh', 2: 'Qs Qc' } });
    const a = luckOf(setup, ['1 raise 1000', '2 call'], { seed: 3, runs: 200 });
    const b = luckOf(setup, ['1 raise 1000', '2 call'], { seed: 3, runs: 200 });
    const c = luckOf(setup, ['1 raise 1000', '2 call'], { seed: 4, runs: 200 });
    expect(a).toEqual(b);
    expect(a?.seats).not.toEqual(c?.seats);
    expect(EQUITY_RUNS).toBeGreaterThan(200);
  });
});

// ---------------------------------------------------------------------------
// Random hands of every game, played towards all-ins
// ---------------------------------------------------------------------------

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

describe('luck of a hand: random hands of all seven games', () => {
  it('pots split by the odds add up to what was won, and luck sums to zero', () => {
    const rand = mulberry32(1512);
    const seen = {
      byGame: Object.fromEntries(VARIANT_IDS.map((variant) => [variant, 0])) as Record<VariantId, number>,
      byStreet: { preflop: 0, flop: 0, turn: 0 },
      twoBoards: 0,
      bombPots: 0,
      secondRuns: 0,
      pineappleBeforeDiscard: 0,
      sidePots: 0,
      noMoment: 0,
      checkedByReference: 0,
    };
    for (let n = 0; n < 300; n += 1) {
      const setup = randomSetup(rand);
      const actions: HandAction[] = [];
      let state = startHand(setup);
      while (state.phase !== 'complete') {
        const action = randomAction(state, rand);
        const result = act(state, action);
        if (!result.ok) throw new Error(`hand ${n}: ${result.error.message}`);
        actions.push(action);
        state = result.state;
      }
      // Five runs a board: these checks hold however few runs there are.
      const luck = handLuck(setup, actions, { seed: n, runs: 5 });
      if (luck === null) {
        seen.noMoment += 1;
        continue;
      }
      const result = state.result;
      if (result === null) throw new Error('no result');
      expect(result.wonByFold).toBe(false);

      // The pots are the hand's pots, without the uncalled part of a bet.
      expect(luck.pots.map((pot) => [pot.amount, pot.contenders])).toEqual(result.pots.map((pot) => [pot.amount, pot.contenders]));
      const committed = state.seats.reduce((sum, seat) => sum + seat.committed, 0);
      expect(luck.pots.reduce((sum, pot) => sum + pot.amount, 0)).toBe(committed - (result.returned?.amount ?? 0));

      luck.pots.forEach((pot, k) => {
        const paid = result.pots[k];
        expect(Math.abs(pot.seats.reduce((sum, entry) => sum + entry.share, 0) - 1)).toBeLessThan(1e-9);
        for (const entry of pot.seats) {
          expect(entry.expected).toBeCloseTo(pot.amount * entry.share, 9);
          expect(entry.actual).toBe(paid?.shares.find((share) => share.seat === entry.seat)?.amount ?? 0);
        }
      });
      expectBalanced(luck);

      // On the turn every river can be walked: the exact odds against the slow reference,
      // which takes what was known, and when, from the hand on its own. Two boards on the turn
      // are slow for the reference; one scene above has them.
      const boards = VARIANTS[setup.variant].boards;
      if (luck.from === 'turn' && boards === 1) {
        const exact = handLuck(setup, actions, { seed: n, method: 'exact' });
        if (exact === null) throw new Error('the moment depends on the method');
        expectBalanced(exact);
        for (const pot of exact.pots) {
          if (pot.contenders.length < 2) continue;
          const reference = referenceShares(state, 'turn', pot.contenders);
          for (const entry of pot.seats) expect(entry.share).toBeCloseTo(reference.get(entry.seat) as number, 9);
        }
        seen.checkedByReference += 1;
      }

      seen.byGame[setup.variant] += 1;
      seen.byStreet[luck.from] += 1;
      if (boards === 2) seen.twoBoards += 1;
      if (setup.bombPot !== undefined) seen.bombPots += 1;
      if (state.secondRun !== null) seen.secondRuns += 1;
      if (luck.pots.length > 1) seen.sidePots += 1;
      const flopBetting = state.history.some((entry) => entry.street === 'flop' && entry.type !== 'discard');
      if (setup.variant === 'pineapple' && luck.from === 'flop' && setup.bombPot === undefined && !flopBetting) {
        seen.pineappleBeforeDiscard += 1;
      }
    }
    for (const variant of VARIANT_IDS) expect(seen.byGame[variant], variant).toBeGreaterThan(20);
    expect(seen.byStreet.preflop).toBeGreaterThan(50);
    expect(seen.byStreet.flop).toBeGreaterThan(50);
    expect(seen.byStreet.turn).toBeGreaterThan(20);
    expect(seen.twoBoards).toBeGreaterThan(40);
    expect(seen.bombPots).toBeGreaterThan(40);
    expect(seen.secondRuns).toBeGreaterThan(15);
    expect(seen.pineappleBeforeDiscard).toBeGreaterThan(5);
    expect(seen.sidePots).toBeGreaterThan(50);
    expect(seen.noMoment).toBeGreaterThan(25);
    expect(seen.checkedByReference).toBeGreaterThan(15);
  }, 120_000);
});
