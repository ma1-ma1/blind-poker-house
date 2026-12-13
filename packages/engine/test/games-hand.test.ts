import { describe, expect, it } from 'vitest';
import { legalActions, startHand, type HandState } from '../src/index.js';
import { attempt, bySeat, cardsOf, checks, names, play, stacks, step, table } from './helpers.js';

const DRY = '9h 5c 3s Jd 8c';
const refusal = (state: HandState, text: string): string | null => {
  const result = attempt(state, text);
  return result.ok ? null : result.error.code;
};
const potsOf = (state: HandState) =>
  (state.result?.pots ?? []).map(({ amount, contenders, results, showdown }) => ({ amount, contenders, results, showdown }));

describe('B6: a bomb pot', () => {
  const bomb = () =>
    startHand(
      table({
        variant: 'omaha-4-double',
        players: [[1, 1000], [2, 1000], [3, 1000], [4, 1000]],
        button: 4,
        bombPot: 30,
      }),
    );

  it('everyone puts in the bomb instead of blinds and the hand starts on the flops', () => {
    const state = bomb();
    expect(state.history.map(({ seat, type, amount }) => `${seat} ${type} ${amount}`)).toEqual([
      '1 ante 30',
      '2 ante 30',
      '3 ante 30',
      '4 ante 30',
    ]);
    expect(state.street).toBe('flop');
    expect(state.boards.map((board) => board.length)).toEqual([3, 3]);
  });

  it('there is no betting before the flop: the first to act sits left of the button', () => {
    const state = bomb();
    expect(state.toAct).toBe(1);
    expect(legalActions(state)).toEqual({ seat: 1, canCheck: true, call: 0, raise: { min: 10, max: 120 } });
  });

  it('heads-up the player who is not on the button acts first', () => {
    const state = startHand(table({ variant: 'omaha-5-double', players: [[3, 500], [6, 500]], button: 6, bombPot: 30 }));
    expect(state.toAct).toBe(3);
  });
});

describe('P14: a bomb pot with a stack smaller than the bomb', () => {
  it('the short stack is all-in for what it has and plays for a main pot only', () => {
    const setup = table({
      players: [[1, 20], [2, 1000], [3, 1000]],
      button: 3,
      bombPot: 30,
      holes: { 1: 'Ah Ad', 2: 'Kc Kd', 3: '7s 2d' },
      board: DRY,
    });
    const start = startHand(setup);
    expect(start.history[0]).toEqual({ street: 'preflop', seat: 1, type: 'ante', amount: 20, to: 20, allIn: true });
    expect(start.toAct).toBe(2);
    const state = play(setup, checks(3, 2, 3));
    expect(potsOf(state)).toEqual([
      { amount: 60, contenders: [1, 2, 3], results: [[1]], showdown: true },
      { amount: 20, contenders: [2, 3], results: [[2]], showdown: true },
    ]);
    expect(stacks(state)).toEqual({ 1: 60, 2: 990, 3: 970 });
  });

  it('bombs that put everyone all-in deal the whole hand at once', () => {
    const state = startHand(table({ variant: 'omaha-4-double', players: [[1, 20], [2, 30]], button: 1, bombPot: 30 }));
    expect(state.result).not.toBeNull();
    expect(state.boards.map((board) => board.length)).toEqual([5, 5]);
    expect(state.result?.returned).toEqual({ seat: 2, amount: 10 });
  });
});

describe('P10: side pots on two boards', () => {
  // Seat 1 is all-in for 35; seats 2 and 3 play on for a side pot.
  const setup = table({
    variant: 'omaha-4-double',
    players: [[1, 35], [2, 1000], [3, 1000]],
    button: 3,
    holes: { 1: 'As Ad 8c 8d', 2: 'Kc Kh 5c 5d', 3: 'Qc Qh Jc Jd' },
    boards: ['Ac 7h 4s 3d 2c', 'Qd Js 9h 6c 2s'],
  });
  const state = play(setup, ['3 raise 35', '1 call', '2 call', '2 check', '3 raise 100', '2 call', ...checks(2, 2, 3)]);

  it('each pot is split by its own contenders on each board', () => {
    // Board 1: aces (1) > kings (2) > queens (3). Board 2: three queens (3) > aces > kings.
    expect(potsOf(state)).toEqual([
      { amount: 105, contenders: [1, 2, 3], results: [[1], [3]], showdown: true },
      { amount: 200, contenders: [2, 3], results: [[2], [3]], showdown: true },
    ]);
  });

  it('half of each pot per board, the odd chip to the winner closer to the dealer', () => {
    expect(state.result?.pots.map((pot) => bySeat(pot.shares))).toEqual([
      { 1: 53, 3: 52 },
      { 2: 100, 3: 100 },
    ]);
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: 18, 2: -35, 3: 17 });
  });

  it('every hand is evaluated on both boards with exactly two cards from the hand', () => {
    for (const hand of state.result?.hands ?? []) {
      expect(hand.results).toHaveLength(2);
      const hole = state.seats.find((seat) => seat.seat === hand.seat)?.hole ?? [];
      for (const played of hand.results) {
        expect(played.cards.filter((card) => hole.includes(card))).toHaveLength(2);
      }
    }
  });

  it('with an all-in still in, every hand is shown', () => {
    expect(state.result?.shown).toEqual([1, 2, 3]);
  });
});

describe('P11 and the showdown on two boards', () => {
  const twoBoards = (holes: Record<number, string>, boards: string[]) =>
    play(table({ variant: 'omaha-4-double', players: [[1, 1000], [2, 1000], [3, 1000]], button: 3, holes, boards }), [
      '3 call',
      '1 call',
      '2 check',
      ...checks(3, 1, 2, 3),
    ]);

  it('one hand can take both boards', () => {
    const state = twoBoards(
      { 1: 'As Ad 8c 8d', 2: 'Kc Kh 5c 5d', 3: 'Qc Qh Jc 2d' },
      ['Ac 7h 4s 3d 2c', 'Ah 9s 6d 3h 2h'],
    );
    expect(potsOf(state)).toEqual([{ amount: 30, contenders: [1, 2, 3], results: [[1], [1]], showdown: true }]);
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: 20, 2: -10, 3: -10 });
    expect(state.result?.shown).toEqual([1]);
  });

  it('without an all-in, the winners of either board are shown, the rest stay closed', () => {
    const state = twoBoards(
      { 1: 'As Ad 8c 8d', 2: 'Kc Kh 5c 5d', 3: 'Qc Qh Jc 2d' },
      ['Ac 7h 4s 3d 2c', 'Ks 9s 6d 3h 2h'],
    );
    expect(state.result?.pots[0]?.results).toEqual([[1], [2]]);
    expect(state.result?.shown).toEqual([1, 2]);
  });
});

describe('pineapple: one card is thrown away after the flop, before the flop betting', () => {
  const holes = { 1: 'As Ad Ah', 2: 'Kc Kd 4s', 3: '7s 2d 3c' };
  const setup = table({ variant: 'pineapple', players: [[1, 1000], [2, 1000], [3, 1000]], button: 3, holes, board: 'Ac 9d 5s 3h 2c' });
  const onFlop = () => play(setup, ['3 call', '1 call', '2 check']);

  it('after the flop everyone still in discards, all at once and in any order', () => {
    const state = onFlop();
    expect(state.street).toBe('flop');
    expect(state.boards[0]).toHaveLength(3);
    expect(state.phase).toBe('discard');
    expect(state.pending).toEqual([1, 2, 3]);
    expect(state.toAct).toBeNull();
    expect(legalActions(state)).toBeNull();
    const after = step(step(step(state, '2 discard 4s'), '3 discard 3c'), '1 discard Ah');
    expect(after.phase).toBe('betting');
    expect(after.toAct).toBe(1);
    expect(after.seats.map((seat) => seat.discarded)).toEqual(cardsOf('Ah 4s 3c'));
  });

  it('refuses a card the player does not hold, a second discard, and betting during the discard', () => {
    const state = onFlop();
    expect(refusal(state, '2 discard As')).toBe('bad-card');
    expect(refusal(state, '1 check')).toBe('wrong-phase');
    expect(refusal(step(state, '2 discard 4s'), '2 discard Kc')).toBe('not-your-turn');
  });

  it('E6: the discarded card takes no part in the hand', () => {
    const state = play(setup, [
      '3 call',
      '1 call',
      '2 check',
      '1 discard Ah',
      '2 discard 4s',
      '3 discard 3c',
      ...checks(3, 1, 2, 3),
    ]);
    // Seat 1 kept two aces: with the board ace that is three of a kind, not four.
    const hand = state.result?.hands.find((entry) => entry.seat === 1);
    expect(hand?.results[0]?.category).toBe('three-of-a-kind');
    expect(hand?.results[0]?.cards).not.toContain(cardsOf('Ah')[0]);
    expect(state.result?.pots[0]?.results).toEqual([[1]]);
  });

  it('a player who folded does not discard', () => {
    const state = play(setup, ['3 fold', '1 call', '2 check']);
    expect(state.pending).toEqual([1, 2]);
  });

  it('players already all-in discard too, then the board runs out', () => {
    let state = play(table({ variant: 'pineapple', players: [[1, 500], [2, 500]], button: 1 }), ['1 raise 500', '2 call']);
    expect(state.phase).toBe('discard');
    expect(state.pending).toEqual([2, 1]);
    const [two, one] = [state.seats[0]?.hole[2], state.seats[1]?.hole[2]] as [number, number];
    state = step(state, `2 discard ${names([two])}`);
    state = step(state, `1 discard ${names([one])}`);
    expect(state.result).not.toBeNull();
    expect(state.boards[0]).toHaveLength(5);
  });

  it('in a bomb pot the discard comes right after the bombs', () => {
    const state = startHand(table({ variant: 'pineapple', players: [[1, 500], [2, 500], [3, 500]], button: 3, bombPot: 30 }));
    expect(state.phase).toBe('discard');
    expect(state.pending).toEqual([1, 2, 3]);
  });
});

describe('P15: run it twice', () => {
  // Seat 3 shoves, seat 1 folds, seat 2 calls: both all-in before the flop.
  const allIn = (runItTwice = true) =>
    play(
      table({
        players: [[1, 1000], [2, 500], [3, 500]],
        button: 3,
        holes: { 1: '7s 2d', 2: 'Ah Ad', 3: 'Kc Kd' },
        board: DRY,
        after: 'Ks 7h 4d 2s Tc',
        runItTwice,
      }),
      ['3 raise 500', '1 fold', '2 call'],
    );

  it('is offered to everyone still in, once nobody can bet', () => {
    const state = allIn();
    expect(state.phase).toBe('run-it-twice');
    expect(state.pending).toEqual([2, 3]);
    expect(state.runItTwice).toEqual({ from: 'preflop', agreed: [] });
    expect(state.boards[0]).toEqual([]);
    expect(state.result).toBeNull();
  });

  it('when all agree, the second run takes the next cards of the same deck', () => {
    const state = step(step(allIn(), '2 twice yes'), '3 twice yes');
    expect(names(state.boards[0] ?? [])).toBe(DRY);
    expect(state.secondRun).toEqual({ from: 'preflop', board: cardsOf('Ks 7h 4d 2s Tc') });
  });

  it('is split by the same formula as two boards: the odd chip to the winner closer to the dealer', () => {
    const state = step(step(allIn(), '3 twice yes'), '2 twice yes');
    // Pot 1005: aces win the first run, kings make three of a kind on the second.
    expect(potsOf(state)).toEqual([{ amount: 1005, contenders: [2, 3], results: [[2], [3]], showdown: true }]);
    expect(bySeat(state.result?.pots[0]?.shares ?? [])).toEqual({ 2: 503, 3: 502 });
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: -5, 2: 3, 3: 2 });
    expect(state.result?.hands.map((hand) => hand.results.length)).toEqual([2, 2]);
  });

  it('one refusal means one run', () => {
    const state = step(allIn(), '3 twice no');
    expect(state.result).not.toBeNull();
    expect(state.secondRun).toBeNull();
    expect(potsOf(state)).toEqual([{ amount: 1005, contenders: [2, 3], results: [[2]], showdown: true }]);
  });

  it('refuses answers from players not asked, a second answer, and betting', () => {
    const state = allIn();
    expect(refusal(state, '1 twice yes')).toBe('not-your-turn');
    expect(refusal(state, '2 call')).toBe('wrong-phase');
    expect(refusal(step(state, '2 twice yes'), '2 twice yes')).toBe('not-your-turn');
  });

  it('from the flop the flop is shared and only the turn and river are run again', () => {
    const setup = table({
      players: [[1, 1000], [2, 300]],
      button: 1,
      holes: { 2: 'Ah Ad', 1: 'Kc Kd' },
      board: DRY,
      after: 'Ks 7h',
      runItTwice: true,
    });
    let state = play(setup, ['1 call', '2 check', '2 raise 290', '1 call']);
    expect(state.runItTwice).toEqual({ from: 'flop', agreed: [] });
    state = step(step(state, '1 twice yes'), '2 twice yes');
    expect(names(state.secondRun?.board ?? [])).toBe('9h 5c 3s Ks 7h');
  });

  it('is not offered unless the table turns it on', () => {
    expect(allIn(false).result).not.toBeNull();
  });

  it('is never offered on two boards', () => {
    const state = play(
      table({ variant: 'omaha-4-double', players: [[1, 30], [2, 30]], button: 1, runItTwice: true }),
      ['1 raise 30', '2 call'],
    );
    expect(state.result).not.toBeNull();
    expect(state.runItTwice).toBeNull();
  });

  it('is not offered when the deck has no cards for a second run', () => {
    // Omaha 5 for nine, all-in before the flop: 45 + 5 + 5 = 55 cards.
    const players = Array.from({ length: 9 }, (_, i) => [i + 1, 10] as [number, number]);
    const calls = [3, 4, 5, 6, 7, 8, 9, 1].map((seat) => `${seat} call`);
    const state = play(table({ variant: 'omaha-5', players, button: 9, runItTwice: true }), calls);
    expect(state.result).not.toBeNull();
    expect(state.runItTwice).toBeNull();
  });

  it('pineapple all-in before the flop: the discard first, then run it twice from the flop', () => {
    let state = play(table({ variant: 'pineapple', players: [[1, 500], [2, 500]], button: 1, runItTwice: true }), [
      '1 raise 500',
      '2 call',
    ]);
    expect(state.phase).toBe('discard');
    for (const seat of [...state.pending]) {
      const hole = state.seats.find((entry) => entry.seat === seat)?.hole ?? [];
      state = step(state, `${seat} discard ${names([hole[0] as number])}`);
    }
    expect(state.phase).toBe('run-it-twice');
    expect(state.runItTwice?.from).toBe('flop');
  });
});
