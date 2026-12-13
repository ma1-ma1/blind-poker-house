import { describe, expect, it } from 'vitest';
import { cardFromString, cardToString, rankOf, suitOf } from '../src/index.js';

describe('card encoding', () => {
  it('rank is n % 13, suit is floor(n / 13)', () => {
    expect([rankOf(0), suitOf(0)]).toEqual([0, 0]);
    expect([rankOf(12), suitOf(12)]).toEqual([12, 0]);
    expect([rankOf(13), suitOf(13)]).toEqual([0, 1]);
    expect([rankOf(51), suitOf(51)]).toEqual([12, 3]);
  });

  it('writes rank then suit', () => {
    expect(cardToString(0)).toBe('2c');
    expect(cardToString(12)).toBe('Ac');
    expect(cardToString(21)).toBe('Td');
    expect(cardToString(26)).toBe('2h');
    expect(cardToString(51)).toBe('As');
  });

  it('round-trips all 52 cards to distinct names', () => {
    const names = Array.from({ length: 52 }, (_, card) => cardToString(card));
    expect(new Set(names).size).toBe(52);
    names.forEach((name, card) => expect(cardFromString(name)).toBe(card));
  });

  it('rejects anything that is not a card', () => {
    for (const bad of [-1, 52, 1.5, Number.NaN]) {
      expect(() => cardToString(bad)).toThrow();
    }
    for (const bad of ['', 'A', 'as', 'AS', '1s', 'Asx', '10s']) {
      expect(() => cardFromString(bad), bad).toThrow();
    }
  });
});
