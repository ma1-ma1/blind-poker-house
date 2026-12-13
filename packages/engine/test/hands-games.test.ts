import { describe, expect, it } from 'vitest';
import { VARIANTS, bestHand, bestHandFor } from '../src/index.js';
import { cardsOf, names } from './helpers.js';

const fromHoleCount = (cards: readonly number[], hole: readonly number[]): number =>
  cards.filter((card) => hole.includes(card)).length;

describe('hand rules by game', () => {
  it('each game says how many of its own cards a hand may use', () => {
    expect(VARIANTS.texas.fromHole).toEqual({ min: 0, max: 2 });
    expect(VARIANTS['super-texas'].fromHole).toEqual({ min: 0, max: 2 });
    expect(VARIANTS.pineapple.fromHole).toEqual({ min: 0, max: 2 });
    for (const omaha of ['omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'] as const) {
      expect(VARIANTS[omaha].fromHole).toEqual({ min: 2, max: 2 });
    }
  });
});

describe('E3: omaha uses exactly two of its own cards', () => {
  it('four of a suit on the board and one in the hand is not a flush', () => {
    const hole = cardsOf('Ah Kc 9d 2s');
    const board = cardsOf('Qh Jh 7h 4h 3c');
    expect(bestHandFor('omaha-4', hole, board).category).not.toBe('flush');
    // Under the texas rule the same cards make a flush.
    expect(bestHand(hole, board, { min: 0, max: 2 }).category).toBe('flush');
  });

  it('four of a kind on the board does not play', () => {
    const hole = cardsOf('As Ad 7c 8c');
    const board = cardsOf('Ks Kd Kh Kc 2d');
    const hand = bestHandFor('omaha-4', hole, board);
    expect(hand.category).toBe('full-house');
    // Which three kings play does not matter; only the ranks do.
    expect(names(hand.cards).replace(/[cdhs]/g, '')).toBe('K K K A A');
    expect(bestHand(hole, board, { min: 0, max: 2 }).category).toBe('four-of-a-kind');
  });

  it('a straight on the board does not play either', () => {
    const hand = bestHandFor('omaha-4', cardsOf('2c 3h 4s 5d'), cardsOf('Ts Jh Qd Kc Ad'));
    expect(hand.category).toBe('high-card');
  });

  it('the same with five cards in the hand, on one board or two', () => {
    const hole = cardsOf('Ah Kc 9d 2s 3d');
    const board = cardsOf('Qh Jh 7h 4h 5c');
    for (const game of ['omaha-5', 'omaha-5-double'] as const) {
      const hand = bestHandFor(game, hole, board);
      expect(hand.category, game).not.toBe('flush');
      expect(fromHoleCount(hand.cards, hole), game).toBe(2);
    }
  });

  it('always exactly two from the hand, whatever plays best', () => {
    const hole = cardsOf('As Ks Qs Js');
    const hand = bestHandFor('omaha-4', hole, cardsOf('Ts 9s 8s 3c 4h'));
    // Queen-high straight flush: Q and J from the hand, T 9 8 from the board.
    expect(hand.category).toBe('straight-flush');
    expect(fromHoleCount(hand.cards, hole)).toBe(2);
  });
});

describe('E4: super texas uses at most two of its own cards', () => {
  it('three of a suit in the hand and two on the board is not a flush', () => {
    const hole = cardsOf('Ah Kh 9h');
    const board = cardsOf('Qh 2h 7c 5d 3s');
    expect(bestHandFor('super-texas', hole, board).category).not.toBe('flush');
    expect(bestHand(hole, board, { min: 0, max: 3 }).category).toBe('flush');
  });

  it('three of a kind in the hand counts as a pair', () => {
    const hand = bestHandFor('super-texas', cardsOf('7s 7d 7h'), cardsOf('As Kd 9c 4h 2s'));
    expect(hand.category).toBe('pair');
    expect(names(hand.cards).replace(/[cdhs]/g, '')).toBe('7 7 A K 9');
  });

  it('the board alone may play', () => {
    const hand = bestHandFor('super-texas', cardsOf('2c 3h 4s'), cardsOf('Ts Jh Qd Kc Ad'));
    expect(hand.category).toBe('straight');
    expect(fromHoleCount(hand.cards, cardsOf('2c 3h 4s'))).toBe(0);
  });

  it('one card from the hand may play', () => {
    const hole = cardsOf('As 2c 3d');
    const hand = bestHandFor('super-texas', hole, cardsOf('Ad Kc 9h 7s 4c'));
    expect(hand.category).toBe('pair');
    expect(fromHoleCount(hand.cards, hole)).toBe(1);
  });
});

describe('E6: pineapple plays like texas with the two cards kept', () => {
  it('the kept two follow the texas rule', () => {
    const kept = cardsOf('As Ad');
    expect(bestHandFor('pineapple', kept, cardsOf('Ac 9d 5s 3h 2c')).category).toBe('three-of-a-kind');
  });

  it('three cards are refused: the discard must come first', () => {
    expect(() => bestHandFor('pineapple', cardsOf('As Ad Ah'), cardsOf('Ac 9d 5s 3h 2c'))).toThrow();
  });
});

describe('input checks', () => {
  it('refuses repeated cards, short boards and impossible rules', () => {
    expect(() => bestHand(cardsOf('As Kd'), cardsOf('As 9d 5s 3h 2c'), { min: 0, max: 2 })).toThrow();
    expect(() => bestHandFor('omaha-4', cardsOf('As Kd Qh Jc'), cardsOf('9d 5s'))).toThrow();
    expect(() => bestHand(cardsOf('As'), cardsOf('Kd Qh Jc'), { min: 2, max: 2 })).toThrow();
  });
});
