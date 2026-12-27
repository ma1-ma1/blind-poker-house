/**
 * Stage D11, point 1: two boards lie one over the other — the second row over the lower 45 % of the first, a little to
 * the right — so the cards are bigger in a block no higher than before. A second run shows the cards both runs share
 * once, and doubles only the streets dealt twice. At a step of the showdown the board shown comes to the front.
 */
import { describe, expect, it } from 'vitest';
import { BOARD_LAP, BOARD_SHIFT, boardBlock, boardRows, boardShape, runoutPlan } from '../src/table/state.js';
import { done, hand } from './fixtures.js';

const one = ['As', 'Kd', '7c', '4s', '2d'];
const two = ['9h', '9c', '3s', 'Jd', 'Qc'];

describe('how the rows of the board lie', () => {
  it('one board: a row, no labels', () => {
    expect(boardShape(boardRows(hand({ boards: [one] })), null)).toEqual({ shared: 0, front: 0, labels: 'none' });
    expect(boardShape([], null)).toEqual({ shared: 0, front: 0, labels: 'none' });
  });

  it('two boards: the second lies over the first, the labels at the left, nothing shared', () => {
    const rows = boardRows(hand({ variant: 'omaha-5-double', boards: [one, two] }));
    expect(boardShape(rows, null)).toEqual({ shared: 0, front: 1, labels: 'left' });
    // Before the flop both rows are empty: still two boards.
    expect(boardShape(boardRows(hand({ variant: 'omaha-4-double', boards: [[], []] })), null)).toEqual({ shared: 0, front: 1, labels: 'left' });
  });

  it('the showdown, a board at a time: the board of the step comes to the front, and after the steps the second is over the first again', () => {
    const rows = boardRows(hand({ variant: 'omaha-5-double', boards: [one, two] }));
    expect(boardShape(rows, 0).front).toBe(0);
    expect(boardShape(rows, 1).front).toBe(1);
    expect(boardShape(rows, null).front).toBe(1);
  });

  it('a second run: the cards out before the all-in are shared and stand once; the labels go to the doubled cards', () => {
    const flop = hand({ boards: [one], secondRun: [...one.slice(0, 3), 'Jd', 'Qc'] });
    expect(boardShape(boardRows(flop), null)).toEqual({ shared: 3, front: 1, labels: 'right' });
    const turn = hand({ boards: [one], secondRun: [...one.slice(0, 4), 'Qc'] });
    expect(boardShape(boardRows(turn), null)).toEqual({ shared: 4, front: 1, labels: 'right' });
    // All in before the flop: every street is dealt twice — two whole rows, as on two boards.
    const pre = hand({ boards: [one], secondRun: two });
    expect(boardShape(boardRows(pre), null)).toEqual({ shared: 0, front: 1, labels: 'left' });
    expect(boardShape(boardRows(flop), 0)).toMatchObject({ shared: 3, front: 0 });
  });

  it('the all-in show of a second run, street by street: the shared cards are shared from the first step', () => {
    const over = done();
    const steps = runoutPlan({
      ...over,
      boards: [one],
      secondRun: [...one.slice(0, 3), 'Jd', 'Qc'],
      runItTwice: { from: 'flop', agreed: [1, 4] } as never,
      history: [{ street: 'flop', seat: 1, type: 'bet', amount: 10, to: 10, allIn: true }],
    });
    expect(steps).not.toBeNull();
    for (const step of steps ?? []) expect(boardShape(step.rows, null)).toMatchObject({ shared: 3, labels: 'right' });
  });

  it('two different cards in the same place are never shared, and a place one row has not reached is not', () => {
    expect(boardShape([{ label: '1', cards: ['As', 'Kd', '7c'] }, { label: '2', cards: ['As', 'Kd', '8c'] }], null).shared).toBe(2);
    expect(boardShape([{ label: '1', cards: ['As', 'Kd', '7c', '4s'] }, { label: '2', cards: ['As', 'Kd', '7c'] }], null).shared).toBe(3);
  });
});

describe('the size of the block', () => {
  it('the second row covers the lower 45 % of the first and stands 8 px to the right', () => {
    expect(BOARD_LAP).toBe(0.45);
    expect(BOARD_SHIFT).toBe(8);
  });

  it('the rank and the small suit of the first row stay clear: they end 0.67 W down a card 1.22 W high', () => {
    expect((1 - BOARD_LAP) * 1.22).toBeGreaterThanOrEqual(0.67);
  });

  it('a phone of 390×844: cards of 58 instead of 54, and the block is lower than the two rows were', () => {
    const before = 2 * 1.22 * 54 + 5;
    const now = boardBlock(2, 58, 4);
    expect(now.height).toBeLessThan(before);
    expect(Math.round(now.height)).toBe(110);
    // Five cards, four gaps and the shift: inside the table of 374 px, with the label at the left.
    expect(now.width).toBe(5 * 58 + 4 * 4 + 8);
    expect(now.width + 25).toBeLessThanOrEqual(374);
  });

  it('one board is one row', () => {
    expect(boardBlock(1, 60, 5)).toEqual({ width: 5 * 60 + 4 * 5, height: 1.22 * 60 });
  });
});
