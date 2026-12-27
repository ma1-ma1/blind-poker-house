import { describe, expect, it } from 'vitest';
import { handTagsOn, runoutPlan, runoutSeats, runoutStatus } from '../src/table/state.js';
import type { HandView } from '../src/table/types.js';
import { PLAYERS, done, hand, view as base } from './fixtures.js';

// After the hand the table has paid the pot: Боб 402, Аня 0, Кэт as she was.
const paid = PLAYERS.map((p) => (p.playerId === 'bob' ? { ...p, stack: 402 } : p.playerId === 'ann' ? { ...p, stack: 0 } : p));
const view: typeof base = (over = {}, you) => base({ players: paid, ...over }, you);

const entry = (street: HandView['history'][number]['street'], seat: number, type: string) => ({ street, seat, type, amount: 0, to: 0, allIn: false });
const BOARD = ['Kd', 'Kh', '7c', '4s', '2d'];

describe('the steps of an all-in run-out', () => {
  it('all in before the flop: the hands, then the flop, the turn, the river; the next places dashed', () => {
    const plan = runoutPlan(done());
    expect(plan?.map((step) => step.rows[0]?.cards.length)).toEqual([0, 3, 4, 5]);
    expect(plan?.map((step) => step.coming)).toEqual([[3], [1], [1], [0]]);
    expect(plan?.map((step) => step.next)).toEqual(['флоп', 'тёрн', 'ривер', null]);
    expect(plan?.[2]?.rows).toEqual([{ label: null, cards: ['Kd', 'Kh', '7c', '4s'] }]);
  });

  it('from the street of the last bet; nothing to show after a fold or bets on the river', () => {
    const flop = done({ history: [...done().history, entry('flop', 4, 'check')] });
    expect(runoutPlan(flop)?.map((s) => s.rows[0]?.cards.length)).toEqual([3, 4, 5]);
    const turn = done({ history: [...done().history, entry('turn', 4, 'call')] });
    expect(runoutPlan(turn)?.map((s) => s.rows[0]?.cards.length)).toEqual([4, 5]);
    expect(runoutPlan(done({ history: [...done().history, entry('river', 4, 'check')] }))).toBeNull();
    expect(runoutPlan(done({ result: { ...done().result!, wonByFold: true } }))).toBeNull();
    expect(runoutPlan(hand())).toBeNull();
    expect(runoutPlan(null)).toBeNull();
  });

  it('a bomb pot from the flop, pineapple from the flop it threw on, two boards side by side', () => {
    const bomb = done({ bombPot: 30, history: [entry('flop', 1, 'ante'), entry('flop', 4, 'ante')], variant: 'omaha-4-double', boards: [BOARD, ['Qs', 'Js', 'Tc', '3h', '2c']] });
    const plan = runoutPlan(bomb);
    expect(plan?.map((s) => s.rows.map((row) => row.cards.length))).toEqual([[3, 3], [4, 4], [5, 5]]);
    expect(plan?.[0]?.rows.map((row) => row.label)).toEqual(['1', '2']);
    expect(plan?.[0]?.coming).toEqual([1, 1]);
    expect(runoutPlan(done({ variant: 'pineapple' }))?.map((s) => s.rows[0]?.cards.length)).toEqual([3, 4, 5]);
  });

  it('run twice: the first run to the river, then the second under it from the shared cards', () => {
    const twice = done({
      history: [...done().history, entry('turn', 4, 'call')],
      runItTwice: { from: 'turn', agreed: [1, 4] },
      secondRun: ['Kd', 'Kh', '7c', '4s', 'As'],
    });
    const plan = runoutPlan(twice);
    expect(plan?.map((s) => s.rows.map((row) => row.cards.length))).toEqual([[4, 4], [5, 4], [5, 5]]);
    expect(plan?.map((s) => s.coming)).toEqual([[1, 0], [0, 1], [0, 0]]);
    expect(plan?.map((s) => s.next)).toEqual(['ривер', 'ривер', null]);
    expect(runoutStatus(view({ hand: twice }), 1)).toEqual({ text: 'All-in · выходит ривер', right: 'Run twice' });
    expect(runoutStatus(view({ hand: twice }), 2)).toEqual({ text: 'All-in · вскрытие', right: 'Run twice' });
    expect(runoutStatus(view({ hand: done({ runItTwice: { from: 'preflop', agreed: [1] } }) }), 0)).toEqual({ text: 'All-in · выходит флоп', right: 'Run once' });
    expect(runoutStatus(view({ hand: done() }), 0).right).toBeNull();
  });
});

describe('the players during the show', () => {
  const equity = { handNo: 3, steps: [{ 1: 18, 4: 82 }, { 1: 9, 4: 91 }, { 1: 0, 4: 100 }, { 1: 0, 4: 100 }] };

  it('the share of each player still in at the step, the leader marked, the hand on the board so far, the stack before the pot', () => {
    const seats = runoutSeats(view({ hand: done() }), 1, equity);
    expect(Object.keys(seats).sort()).toEqual(['1', '4']); // Кэт folded
    // The flop K K 7 gives Боб his full house at once; Аня has the pair of kings.
    expect(seats[4]).toEqual({ percent: 91, leader: true, tags: ['FULL HOUSE (7, K)'], stack: 0 });
    expect(seats[1]).toEqual({ percent: 9, leader: false, tags: ['PAIR (K)'], stack: 0 });
    // Before the flop: no hand names yet.
    expect(runoutSeats(view({ hand: done() }), 0, equity)[4]?.tags).toEqual([]);
  });

  it('my own thrown pineapple card plays no part in my hand\'s name', () => {
    const pine = done({
      variant: 'pineapple',
      seats: done().seats.map((seat) => (seat.seat === 1 ? { ...seat, cards: ['As', 'Td', '7s'], thrown: '7s' } : seat)),
      history: [...done().history, entry('flop', 1, 'discard'), entry('flop', 4, 'discard')],
    });
    // With the thrown seven Аня would have two pair, kings and sevens, on K K 7.
    expect(runoutSeats(view({ hand: pine }), 0, equity)[1]?.tags).toEqual(['PAIR (K)']);
  });

  it('no shares yet, or the shares of another hand: no percent', () => {
    expect(runoutSeats(view({ hand: done() }), 0, null)[4]?.percent).toBeNull();
    expect(runoutSeats(view({ hand: done() }), 0, { ...equity, handNo: 2 })[4]?.percent).toBeNull();
    expect(runoutSeats(view({ hand: done() }), 9, equity)).toEqual({});
    expect(runoutSeats(view({ hand: hand() }), 0, equity)).toEqual({});
  });

  it('a split is no lead; nobody leads with nothing', () => {
    const even = { handNo: 3, steps: [{ 1: 50, 4: 50 }] };
    const seats = runoutSeats(view({ hand: done() }), 0, even);
    expect(seats[1]?.leader && seats[4]?.leader).toBe(true);
    const zero = runoutSeats(view({ hand: done() }), 0, { handNo: 3, steps: [{ 1: 0, 4: 0 }] });
    expect(zero[1]?.leader).toBe(false);
  });

  it('hand names on the rows shown, by board when there are two', () => {
    expect(handTagsOn('texas', ['As', 'Td'], [{ label: null, cards: ['Ad', '7c', '2h'] }])).toEqual(['PAIR (A)']);
    expect(handTagsOn('texas', ['As', 'Td'], [{ label: null, cards: [] }])).toEqual([]);
    expect(
      handTagsOn('omaha-4-double', ['As', 'Ad', 'Kh', '3c'], [
        { label: '1', cards: ['Ac', '7c', '2h'] },
        { label: '2', cards: ['Ts', '9s', '8s'] },
      ]),
    ).toEqual(['1 · THREE OF A KIND (A)', '2 · PAIR (A)']);
  });
});

describe('two boards: a percent for each (stage D9)', () => {
  const flop = ['Kd', 'Kh', '7c'];
  const two = done({
    variant: 'omaha-4-double',
    bombPot: 6,
    boards: [[...flop, '4s', '2d'], ['9s', '9d', '3c', '5h', 'Jc']],
    seats: done().seats.map((seat) => (seat.seat === 4 ? { ...seat, cards: ['7d', '7h', 'Qs', 'Js'] } : seat.seat === 1 ? { ...seat, cards: ['As', 'Td', '9h', '9c'] } : seat)),
    history: [{ street: 'flop', seat: 1, type: 'raise', amount: 200, to: 200, allIn: true }, { street: 'flop', seat: 4, type: 'call', amount: 200, to: 200, allIn: true }],
  });
  const equity = {
    handNo: 3,
    steps: [{ 1: 48, 4: 52 }, { 1: 50, 4: 50 }, { 1: 50, 4: 50 }],
    boards: [[{ 1: 0, 4: 100 }, { 1: 96, 4: 4 }], [{ 1: 0, 4: 100 }, { 1: 100, 4: 0 }], [{ 1: 50, 4: 50 }, { 1: 100, 4: 0 }]],
  };

  it('each player has the share on the first board and on the second, the leader of each marked', () => {
    const seats = runoutSeats(view({ hand: two }), 0, equity);
    expect(seats[1]?.boards).toEqual([{ percent: 0, leader: false }, { percent: 96, leader: true }]);
    expect(seats[4]?.boards).toEqual([{ percent: 100, leader: true }, { percent: 4, leader: false }]);
    // Even on a board: both lead there, as with one board.
    const last = runoutSeats(view({ hand: two }), 2, equity);
    expect([last[1]?.boards?.[0]?.leader, last[4]?.boards?.[0]?.leader]).toEqual([true, true]);
    expect(last[4]?.boards?.[1]?.leader).toBe(false);
  });

  it('one board, a second run and a server that sends no shares by board: the one share of the pot, as before', () => {
    const { boards: _none, ...older } = equity;
    expect(runoutSeats(view({ hand: two }), 0, older)[1]).toMatchObject({ percent: 48, leader: false });
    const twice = done({ secondRun: ['Kd', 'Kh', '7c', '9s', '9d'], runItTwice: { from: 'flop', agreed: [1, 4] } });
    for (const seats of [
      runoutSeats(view({ hand: two }), 0, older),
      runoutSeats(view({ hand: done() }), 0, { handNo: 3, steps: [{ 1: 18, 4: 82 }] }),
      runoutSeats(view({ hand: twice }), 0, { handNo: 3, steps: [{ 1: 18, 4: 82 }] }),
      // Of another hand, or not here yet.
      runoutSeats(view({ hand: two }), 0, { ...equity, handNo: 2 }),
      runoutSeats(view({ hand: two }), 0, null),
    ]) {
      expect(seats[1]?.boards).toBeUndefined();
    }
  });
});
