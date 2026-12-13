import { describe, expect, it } from 'vitest';
import { buildPots, splitPot, type Contribution } from '../src/index.js';

const live = (seat: number, amount: number): Contribution => ({ seat, amount, folded: false });
const out = (seat: number, amount: number): Contribution => ({ seat, amount, folded: true });

describe('P1: one pot, one winner', () => {
  it('everybody in for the same amount makes one pot', () => {
    expect(buildPots([live(1, 10), live(2, 10), out(3, 10)])).toEqual({
      returned: null,
      pots: [{ amount: 30, contenders: [1, 2] }],
    });
  });

  it('a single winner takes all of it', () => {
    expect(splitPot(30, [2], [1, 2, 3])).toEqual([{ seat: 2, amount: 30 }]);
  });
});

describe('P2: the uncalled part of a bet goes back', () => {
  it('a raise nobody called', () => {
    expect(buildPots([live(1, 100), out(2, 30), out(3, 0)])).toEqual({
      returned: { seat: 1, amount: 70 },
      pots: [{ amount: 60, contenders: [1] }],
    });
  });

  it('an all-in called by a shorter stack', () => {
    expect(buildPots([live(1, 500), live(2, 200)])).toEqual({
      returned: { seat: 1, amount: 300 },
      pots: [{ amount: 400, contenders: [1, 2] }],
    });
  });

  it('nothing goes back when two players share the largest amount', () => {
    expect(buildPots([live(1, 100), live(2, 100), out(3, 50)]).returned).toBeNull();
  });
});

describe('P3: three all-ins with different stacks', () => {
  it('a main pot and two side pots, each with its own contenders', () => {
    expect(buildPots([live(1, 50), live(2, 120), live(3, 200), live(4, 200)])).toEqual({
      returned: null,
      pots: [
        { amount: 200, contenders: [1, 2, 3, 4] },
        { amount: 210, contenders: [2, 3, 4] },
        { amount: 160, contenders: [3, 4] },
      ],
    });
  });
});

describe('P4: a folded player leaves his chips in', () => {
  it('his chips stay in the pot, he is not a contender', () => {
    expect(buildPots([out(1, 30), live(2, 130), live(3, 130)])).toEqual({
      returned: null,
      pots: [{ amount: 290, contenders: [2, 3] }],
    });
  });

  it('his chips above an all-in level go to the side pot', () => {
    expect(buildPots([live(1, 50), live(2, 150), out(3, 150)]).pots).toEqual([
      { amount: 150, contenders: [1, 2] },
      { amount: 200, contenders: [2] },
    ]);
  });
});

describe('P5: a tie splits the pot evenly', () => {
  it('two ways', () => {
    expect(splitPot(20, [2, 1], [2, 1])).toEqual([
      { seat: 2, amount: 10 },
      { seat: 1, amount: 10 },
    ]);
  });

  it('three ways', () => {
    expect(splitPot(30, [3, 1, 2], [1, 2, 3])).toEqual([
      { seat: 1, amount: 10 },
      { seat: 2, amount: 10 },
      { seat: 3, amount: 10 },
    ]);
  });
});

describe('P6: an odd chip goes to the winner closest to the dealer', () => {
  // Seats 2, 5, 8, 9 with the button on 5: clockwise from the button 8, 9, 2, 5.
  const closeness = [8, 9, 2, 5];

  it('pot 101, two winners: 51 to the closer one', () => {
    expect(splitPot(101, [5, 2], closeness)).toEqual([
      { seat: 2, amount: 51 },
      { seat: 5, amount: 50 },
    ]);
    expect(splitPot(101, [5, 9], closeness)).toEqual([
      { seat: 9, amount: 51 },
      { seat: 5, amount: 50 },
    ]);
  });

  it('two odd chips, one each, starting closest to the dealer', () => {
    expect(splitPot(101, [5, 2, 8], closeness)).toEqual([
      { seat: 8, amount: 34 },
      { seat: 2, amount: 34 },
      { seat: 5, amount: 33 },
    ]);
  });
});

describe('P16: a pot with one contender', () => {
  it('a folded big bet makes a side pot only one player can win', () => {
    expect(buildPots([live(1, 50), live(2, 300), out(3, 100)])).toEqual({
      returned: { seat: 2, amount: 200 },
      pots: [
        { amount: 150, contenders: [1, 2] },
        { amount: 100, contenders: [2] },
      ],
    });
  });
});

describe('input checks', () => {
  it('refuses amounts and seats that cannot be', () => {
    expect(() => buildPots([live(1, -1), live(2, 10)])).toThrow();
    expect(() => buildPots([live(1, 1.5), live(2, 10)])).toThrow();
    expect(() => buildPots([live(1, 10), live(1, 10)])).toThrow();
    expect(() => buildPots([out(1, 10), out(2, 10)])).toThrow();
  });

  it('refuses chips above every live player: no real hand ends like that', () => {
    expect(() => buildPots([out(1, 100), out(2, 100), live(3, 50)])).toThrow();
  });

  it('refuses winners outside the seating order', () => {
    expect(() => splitPot(10, [], [1, 2])).toThrow();
    expect(() => splitPot(10, [3], [1, 2])).toThrow();
    expect(() => splitPot(10, [1, 1], [1, 2])).toThrow();
    expect(() => splitPot(-1, [1], [1, 2])).toThrow();
  });
});
