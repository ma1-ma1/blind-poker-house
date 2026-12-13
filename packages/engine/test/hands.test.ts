import { describe, expect, it } from 'vitest';
import {
  HAND_CATEGORIES,
  bestFive,
  categoryOf,
  evaluateFive,
  scoreFive,
  type HandCategory,
} from '../src/index.js';
import { cardsOf, names } from './helpers.js';

const five = (text: string) => evaluateFive(cardsOf(text));
const best = (text: string) => bestFive(cardsOf(text));

describe('E1: the order of hand categories', () => {
  // For every category: its weakest and its strongest hand.
  const ladder: Array<[HandCategory, string, string]> = [
    ['high-card', '7s 5d 4h 3c 2s', 'As Kd Qh Jc 9s'],
    ['pair', '2s 2d 5h 4c 3s', 'As Ad Kh Qc Js'],
    ['two-pair', '3s 3d 2h 2c 4s', 'As Ad Kh Kc Qs'],
    ['three-of-a-kind', '2s 2d 2h 4c 3s', 'As Ad Ah Kc Qs'],
    ['straight', 'As 2d 3h 4c 5s', 'Ts Jd Qh Kc As'],
    ['flush', '2h 3h 4h 5h 7h', 'Ah Kh Qh Jh 9h'],
    ['full-house', '2s 2d 2h 3c 3s', 'As Ad Ah Kc Ks'],
    ['four-of-a-kind', '2s 2d 2h 2c 3s', 'As Ad Ah Ac Ks'],
    ['straight-flush', 'As 2s 3s 4s 5s', 'Ts Js Qs Ks As'],
  ];

  it('names every category', () => {
    for (const [category, weakest, strongest] of ladder) {
      expect(five(weakest).category).toBe(category);
      expect(five(strongest).category).toBe(category);
    }
    expect(ladder.map(([category]) => category)).toEqual([...HAND_CATEGORIES]);
  });

  it('the weakest hand of each category beats the strongest of the one below', () => {
    for (let k = 1; k < ladder.length; k += 1) {
      const below = five((ladder[k - 1] as [HandCategory, string, string])[2]);
      const above = five((ladder[k] as [HandCategory, string, string])[1]);
      expect(above.score, `${above.category} over ${below.category}`).toBeGreaterThan(below.score);
    }
  });

  it(
    'all 2 598 960 hands: the textbook count per category and 7462 distinct ranks',
    () => {
      const count = new Map<HandCategory, number>();
      const ranksIn = new Map<HandCategory, Set<number>>();
      const hand = [0, 0, 0, 0, 0];
      for (let a = 0; a < 52; a += 1)
        for (let b = a + 1; b < 52; b += 1)
          for (let c = b + 1; c < 52; c += 1)
            for (let d = c + 1; d < 52; d += 1)
              for (let e = d + 1; e < 52; e += 1) {
                hand[0] = a;
                hand[1] = b;
                hand[2] = c;
                hand[3] = d;
                hand[4] = e;
                const score = scoreFive(hand);
                const category = categoryOf(score);
                count.set(category, (count.get(category) ?? 0) + 1);
                const set = ranksIn.get(category) ?? new Set<number>();
                set.add(score);
                ranksIn.set(category, set);
              }
      expect(Object.fromEntries(count)).toEqual({
        'high-card': 1302540,
        pair: 1098240,
        'two-pair': 123552,
        'three-of-a-kind': 54912,
        straight: 10200,
        flush: 5108,
        'full-house': 3744,
        'four-of-a-kind': 624,
        'straight-flush': 40,
      });
      expect(Object.fromEntries([...ranksIn].map(([category, set]) => [category, set.size]))).toEqual({
        'high-card': 1277,
        pair: 2860,
        'two-pair': 858,
        'three-of-a-kind': 858,
        straight: 10,
        flush: 1277,
        'full-house': 156,
        'four-of-a-kind': 156,
        'straight-flush': 10,
      });
    },
    120_000,
  );
});

describe('E2: A-2-3-4-5 is the lowest straight', () => {
  it('is a straight, five high', () => {
    const wheel = five('As 2d 3h 4c 5s');
    expect(wheel.category).toBe('straight');
    expect(names(wheel.cards)).toBe('5s 4c 3h 2d As');
  });

  it('loses to 2-3-4-5-6 and beats three of a kind', () => {
    expect(five('As 2d 3h 4c 5s').score).toBeLessThan(five('2s 3d 4h 5c 6s').score);
    expect(five('As 2d 3h 4c 5s').score).toBeGreaterThan(five('As Ad Ah Kc Qs').score);
  });

  it('as a straight flush it is the lowest straight flush, still above four of a kind', () => {
    const steel = five('As 2s 3s 4s 5s');
    expect(steel.category).toBe('straight-flush');
    expect(steel.score).toBeLessThan(five('2h 3h 4h 5h 6h').score);
    expect(steel.score).toBeGreaterThan(five('As Ad Ah Ac Ks').score);
  });

  it('a straight does not wrap round the ace', () => {
    expect(five('Qs Kd Ah 2c 3s').category).toBe('high-card');
  });

  it('out of seven cards the six-high straight is taken over the wheel', () => {
    const hand = best('As 2d 3h 4c 5s 6d Kh');
    expect(hand.category).toBe('straight');
    expect(names(hand.cards)).toBe('6d 5s 4c 3h 2d');
  });
});

describe('E5: texas: the board can play', () => {
  it('two players playing the board tie', () => {
    const board = 'Ts Jh Qd Kc Ad';
    const first = best(`2c 3h ${board}`);
    const second = best(`4s 5d ${board}`);
    expect(first.category).toBe('straight');
    expect(first.score).toBe(second.score);
    expect(names(first.cards)).toBe(names(cardsOf('Ad Kc Qd Jh Ts')));
  });

  it('a board pair with board kickers ties when no hole card plays', () => {
    const board = 'As Ad Kc Qh Jd';
    expect(best(`2c 3h ${board}`).score).toBe(best(`4s 5d ${board}`).score);
  });

  it('one hole card can play with four from the board', () => {
    const hand = best('Ac 2d As Kd 9h 7c 3s');
    expect(hand.category).toBe('pair');
    expect(names(hand.cards)).toBe('Ac As Kd 9h 7c');
  });
});

describe('E7: kickers and ties', () => {
  const better: Array<[string, string]> = [
    ['As Ad Kh 7c 3s', 'Ac Ah Qd Jc 9s'],
    ['As Ad Kh 7c 4s', 'Ac Ah Kd 7d 3c'],
    ['Ks Kd Qh Qc Js', 'Kc Kh Qd Qs Ts'],
    ['Ks Kd 2h 2c 3s', 'Qs Qd Jh Jc As'],
    ['Ks Kd 5h 5c 3s', 'Kc Kh 4d 4s As'],
    ['7s 7d 7h Ac 2s', '7c 7s 7d Kc Qs'],
    ['Ah Kh 9h 7h 3h', 'Ad Kd 9d 7d 2d'],
    ['As Kd 9h 7c 3s', 'Ac Kh 9d 7s 2c'],
    ['4s 4d 4h 2c 2s', '3s 3d 3h Ac As'],
    ['As Ad Ah Ac Ks', 'As Ad Ah Ac Qs'],
    ['Ks Qd Jh Tc 9s', 'Qs Jd Th 9c 8s'],
  ];

  it.each(better)('%s beats %s', (strong, weak) => {
    expect(five(strong).score).toBeGreaterThan(five(weak).score);
  });

  it.each([
    ['As Kd 9h 7c 3s', 'Ah Kc 9d 7s 3h'],
    ['Ks Kd Qh Qc Js', 'Kh Kc Qd Qs Jd'],
    ['Ah Kh 9h 7h 3h', 'As Ks 9s 7s 3s'],
  ])('%s ties %s: suits never break a tie', (a, b) => {
    expect(five(a).score).toBe(five(b).score);
  });

  it('three pairs: the two highest and the best kicker', () => {
    const hand = best('Ks Kd Qh Qc 2s 2d Ah');
    expect(hand.category).toBe('two-pair');
    expect(names(hand.cards)).toBe('Kd Ks Qc Qh Ah');
  });

  it('two sets of three: a full house of the higher over the lower', () => {
    const hand = best('Ks Kd Kh Qc Qs Qd 2h');
    expect(hand.category).toBe('full-house');
    // Any two of the three queens make the same hand; only the ranks matter.
    expect(names(hand.cards).replace(/[cdhs]/g, '')).toBe('K K K Q Q');
  });

  it('six cards of a suit: the five highest', () => {
    expect(names(best('Ah Kh 9h 7h 3h 2h Qs').cards)).toBe('Ah Kh 9h 7h 3h');
  });

  it('seven in a row: the highest straight', () => {
    expect(names(best('4s 5d 6h 7c 8s 9d Th').cards)).toBe('Th 9d 8s 7c 6h');
  });

  it('a hole card kicker decides', () => {
    const board = 'Ad Ac 9h 7c 3s';
    expect(best(`Kh 2d ${board}`).score).toBeGreaterThan(best(`Qh Jd ${board}`).score);
  });

  it('the fifth kicker counts', () => {
    const board = 'As Kd 9h 7c 2s';
    expect(best(`5h 3d ${board}`).score).toBeGreaterThan(best(`4h 3c ${board}`).score);
  });

  it('a kicker below the board does not play', () => {
    const board = 'As Ad Kh Qc Js';
    expect(best(`9h 2d ${board}`).score).toBe(best(`8h 3d ${board}`).score);
  });

  it('lists the cards most significant first', () => {
    expect(names(five('2s Kc 2d Kd Ks').cards)).toBe('Kc Kd Ks 2d 2s');
    expect(names(five('3c 9d 3h 9s 4h').cards)).toBe('9d 9s 3c 3h 4h');
  });
});

describe('input checks', () => {
  it('a hand is exactly five different cards', () => {
    expect(() => evaluateFive(cardsOf('As Kd Qh Jc'))).toThrow();
    expect(() => evaluateFive(cardsOf('As Kd Qh Jc Ts 9s'))).toThrow();
    expect(() => evaluateFive(cardsOf('As As Qh Jc Ts'))).toThrow();
    expect(() => bestFive(cardsOf('As Kd Qh Jc'))).toThrow();
    expect(() => bestFive(cardsOf('As Kd Qh Jc Ts As'))).toThrow();
  });

  it('rejects numbers that are not cards', () => {
    expect(() => evaluateFive([0, 1, 2, 3, 52])).toThrow();
  });
});
