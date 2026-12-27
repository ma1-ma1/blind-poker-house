/**
 * The names of the hands on the cards (stage D10, 8): a line for each board, always both; in the show of an all-in the
 * percent of a board stands in its line, in the place of its number; and whose plate shines.
 */
import { describe, expect, it } from 'vitest';
import { boardShows, gainBeside, handLines, lineClass, lineEm, lineText, runoutLines, stepMarks } from '../src/table/showdown.js';
import { runoutPlan } from '../src/table/state.js';
import type { HandView, TableView } from '../src/table/types.js';
import { done, hand, view } from './fixtures.js';

const entry = (street: HandView['history'][number]['street'], seat: number, type: string, allIn = false) => ({ street, seat, type, amount: 0, to: 0, allIn });
const five = (cards: string) => ({ category: 'x', cards: cards.split(' ') });

/** 4-2: Боб (4) wins the first board, Аня (1) the second. */
const two = (over: Partial<HandView> = {}): HandView =>
  done({
    variant: 'omaha-4-double',
    bombPot: 6,
    boards: [
      ['Kd', 'Kh', '7c', '4s', '2d'],
      ['Qs', 'Js', 'Tc', '3h', '2c'],
    ],
    seats: done().seats.map((seat) => ({ ...seat, cards: seat.seat === 4 ? ['7d', '7h', '9c', '8c'] : seat.seat === 1 ? ['As', 'Kc', '5d', '6h'] : null })),
    history: [entry('flop', 1, 'raise', true), entry('flop', 4, 'call', true)],
    result: {
      ...done().result!,
      pots: [{ amount: 402, winners: [4, 1], shares: [{ seat: 4, amount: 201 }, { seat: 1, amount: 201 }], results: [[4], [1]] }],
      hands: [
        { seat: 4, ...five('7d 7h 7c Kd Kh'), results: [five('7d 7h 7c Kd Kh'), five('9c 8c Js Tc Qs')] },
        { seat: 1, ...five('Kc Kd Kh As 7c'), results: [five('Kc Kd Kh As 7c'), five('As Kc Qs Js Tc')] },
      ],
    },
    ...over,
  });
const texts = (lines: ReturnType<typeof handLines>) => lines.map(lineText);
const looks = (lines: ReturnType<typeof handLines>) => lines.map(lineClass);

describe('the show of an all-in: a percent in each line', () => {
  const equity = {
    handNo: 3,
    steps: [{ 1: 48, 4: 52 }, { 1: 50, 4: 50 }, { 1: 50, 4: 50 }],
    boards: [[{ 1: 8, 4: 92 }, { 1: 96, 4: 4 }], [{ 1: 0, 4: 100 }, { 1: 100, 4: 0 }], [{ 1: 0, 4: 100 }, { 1: 100, 4: 0 }]],
  };

  it('two boards: each line has the percent of its board, the leader of each marked; the number is back when the cards are out', () => {
    const v = view({ hand: two() });
    expect(runoutPlan(v.hand)).toHaveLength(3);
    const first = runoutLines(v, 0, equity);
    expect(texts(first[4]!)).toEqual(['92% FULL HOUSE (7, K)', '4% STRAIGHT (Q)']);
    expect(texts(first[1]!)).toEqual(['8% THREE OF A KIND (K)', '96% STRAIGHT (A)']);
    expect(first[4]!.map((line) => [line.board, line.percent, line.leader, line.state])).toEqual([[0, 92, true, 'now'], [1, 4, false, 'now']]);
    expect(first[6]).toBeUndefined();
    expect(texts(runoutLines(v, 1, equity)[1]!)).toEqual(['0% THREE OF A KIND (K)', '100% STRAIGHT (A)']);
    const last = runoutLines(v, 2, equity);
    expect(texts(last[4]!)).toEqual(['1 · FULL HOUSE (7, K)', '2 · STRAIGHT (Q)']);
    // Nobody has won yet: the steps say who.
    expect(looks(last[4]!)).toEqual(['', '']);
  });

  it('one board: one line, no number; before the flop the percent alone', () => {
    const v = view({ hand: done() });
    const one = { handNo: 3, steps: [{ 1: 18, 4: 82 }, { 1: 9, 4: 91 }, { 1: 0, 4: 100 }, { 1: 0, 4: 100 }] };
    expect([0, 1, 2, 3].map((step) => texts(runoutLines(v, step, one)[4]!))).toEqual([['82%'], ['91% FULL HOUSE (7, K)'], ['100% FULL HOUSE (7, K)'], ['FULL HOUSE (7, K)']]);
    expect(runoutLines(v, 0, one)[4]![0]).toEqual({ board: null, percent: 82, leader: true, words: null, state: 'now' });
    expect(texts(runoutLines(v, 1, one)[1]!)).toEqual(['9% PAIR (K)']);
  });

  it('two boards before the flop: two percents', () => {
    const v = view({ hand: two({ bombPot: null, history: [entry('preflop', 1, 'raise', true), entry('preflop', 4, 'call', true)] }) });
    const boards = [[{ 1: 40, 4: 60 }, { 1: 55, 4: 45 }], ...equity.boards];
    expect(texts(runoutLines(v, 0, { handNo: 3, steps: [{ 1: 48, 4: 52 }, ...equity.steps], boards })[1]!)).toEqual(['40%', '55%']);
  });

  it('no shares yet, or another hand’s: the numbers and the names, and before the flop nothing', () => {
    expect(texts(runoutLines(view({ hand: two() }), 0, null)[4]!)).toEqual(['1 · FULL HOUSE (7, K)', '2 · STRAIGHT (Q)']);
    expect(texts(runoutLines(view({ hand: two() }), 0, { ...equity, handNo: 2 })[4]!)).toEqual(['1 · FULL HOUSE (7, K)', '2 · STRAIGHT (Q)']);
    expect(runoutLines(view({ hand: done() }), 0, null)[4]).toEqual([]);
  });

  it('run it twice: the percent is in the line of the run whose cards are coming', () => {
    const run = done({
      history: [...done().history, entry('flop', 4, 'check')],
      runItTwice: { from: 'flop', agreed: [1, 4] },
      secondRun: ['Kd', 'Kh', '7c', 'Ts', 'Tc'],
    });
    const v = view({ hand: run });
    expect(runoutPlan(run)).toHaveLength(5);
    const shares = { handNo: 3, steps: [{ 1: 3, 4: 97 }, { 1: 0, 4: 100 }, { 1: 0, 4: 100 }, { 1: 5, 4: 95 }, { 1: 100, 4: 0 }] };
    expect([0, 1, 2, 3, 4].map((step) => texts(runoutLines(v, step, shares)[1]!))).toEqual([
      ['3% PAIR (K)', '2 · PAIR (K)'],
      ['0% PAIR (K)', '2 · PAIR (K)'],
      // The first run is over: its number is back, the second has not begun.
      ['1 · PAIR (K)', '2 · PAIR (K)'],
      ['1 · PAIR (K)', '5% TWO PAIR (K)'],
      ['1 · PAIR (K)', '2 · FULL HOUSE (10, K)'],
    ]);
  });

  it('my own thrown pineapple card plays no part in the name', () => {
    const pine = done({
      variant: 'pineapple',
      seats: done().seats.map((seat) => (seat.seat === 1 ? { ...seat, cards: ['As', 'Td', '7s'], thrown: '7s' } : seat)),
      history: [...done().history, entry('flop', 1, 'discard'), entry('flop', 4, 'discard')],
    });
    expect(texts(runoutLines(view({ hand: pine }), 0, null)[1]!)).toEqual(['PAIR (K)']);
  });
});

describe('the end of the hand: both lines always', () => {
  const v = view({ hand: two() });

  it('step by step: won in its colour, lost grey, a board not shown yet half transparent; then the whole picture', () => {
    expect(texts(handLines(v, 4, 0))).toEqual(['1 · FULL HOUSE (7, K)', '2 · STRAIGHT (Q)']);
    expect([looks(handLines(v, 4, 0)), looks(handLines(v, 1, 0))]).toEqual([['tag-b0', 'tag-later'], ['tag-lost', 'tag-later']]);
    expect([looks(handLines(v, 4, 1)), looks(handLines(v, 1, 1))]).toEqual([['tag-b0', 'tag-lost'], ['tag-lost', 'tag-b1']]);
    expect([looks(handLines(v, 4, null)), looks(handLines(v, 1, null))]).toEqual([['tag-b0', 'tag-lost'], ['tag-lost', 'tag-b1']]);
  });

  it('a board shared is won by each of them; one board is gold', () => {
    const shared = view({ hand: two({ result: { ...two().result!, pots: [{ amount: 400, winners: [4, 1], shares: [{ seat: 4, amount: 300 }, { seat: 1, amount: 100 }], results: [[4], [4, 1]] }] } }) });
    expect([looks(handLines(shared, 4, null)), looks(handLines(shared, 1, null))]).toEqual([['tag-b0', 'tag-b1'], ['tag-lost', 'tag-b1']]);
    expect([looks(handLines(view({ hand: done() }), 4, 0)), looks(handLines(view({ hand: done() }), 1, null))]).toEqual([['tag-gold'], ['tag-lost']]);
  });

  it('my hand that lost and was not turned up: I see its names, lost; a hand nobody opened has none', () => {
    const quiet = view({ hand: two({ result: { ...two().result!, shown: [4], hands: two().result!.hands.filter((one) => one.seat === 4), pots: [{ amount: 402, winners: [4], shares: [{ seat: 4, amount: 402 }], results: [[4], [4]] }] } }) });
    expect(texts(handLines(quiet, 1, 0))).toEqual(['1 · THREE OF A KIND (K)', '2 · STRAIGHT (A)']);
    expect(looks(handLines(quiet, 1, 0))).toEqual(['tag-lost', 'tag-later']);
    expect(handLines(quiet, 6, 0)).toEqual([]);
  });

  it('in play my own hand, plain; after a fold and before the flop none; won by folds it is still only a name', () => {
    const play = view({ hand: hand({ boards: [['Ad', '7c', '2h']], street: 'flop' }) });
    expect([texts(handLines(play, 1, null)), looks(handLines(play, 1, null))]).toEqual([['PAIR (A)'], ['']]);
    expect(handLines(view(), 1, null)).toEqual([]);
    const fold = hand({ phase: 'complete', toAct: null, legal: null, boards: [['Ad', '7c', '2h']], result: { wonByFold: true, returned: null, pots: [{ amount: 5, winners: [1], shares: [{ seat: 1, amount: 5 }], results: [[1]] }], shown: [], hands: [], net: [] } });
    expect([texts(handLines(view({ hand: fold }), 1, 0)), looks(handLines(view({ hand: fold }), 1, 0))]).toEqual([['PAIR (A)'], ['']]);
  });

  it('how wide a line is: every letter of every name is known, a longer line is wider', () => {
    const line = (words: string | null, percent: number | null) => lineEm({ board: 0, percent, leader: false, words, state: 'now' });
    expect(line('THREE OF A KIND (10)', null)).toBeCloseTo(11.6, 1);
    expect(line('THREE OF A KIND (10)', 100)).toBeGreaterThan(line('THREE OF A KIND (10)', null) + 1);
    expect(line(null, 82)).toBeCloseTo(2.13, 2);
    // A letter that is not in the table counts as a wide one: none of the names has such.
    const names = ['HIGH CARD', 'PAIR', 'TWO PAIR', 'THREE OF A KIND', 'STRAIGHT', 'FLUSH', 'FULL HOUSE', 'FOUR OF A KIND', 'STRAIGHT FLUSH'];
    for (const letter of new Set([...names, '(10, 98765432AKQJ)% ·'].join(''))) expect(lineEm({ board: null, percent: null, leader: false, words: letter, state: 'now' }), letter).not.toBe(0.82);
  });
});

describe('whose plate shines', () => {
  const shining = (v: TableView, step: number) => Object.entries(stepMarks(v, step)).filter(([, mark]) => mark.gain > 0).map(([seat]) => Number(seat));

  it('from the step that paid him to the next hand', () => {
    const v = view({ hand: two() });
    expect([shining(v, 0), shining(v, 1)]).toEqual([[4], [1, 4]]);
    expect(boardShows(v)).toHaveLength(2);
    expect(shining(view({ hand: done() }), 0)).toEqual([4]);
  });

  it('the winnings stand beside the stack while both fit in the plate', () => {
    expect([gainBeside('4\u00a0568', '+1\u00a0090'), gainBeside('520', '+60')]).toEqual([true, true]);
    expect([gainBeside('110\u00a0000', '+14\u00a0000'), gainBeside('53,5\u00a0BB', '+7,5\u00a0BB')]).toEqual([false, false]);
  });
});
