import { describe, expect, it } from 'vitest';
import {
  VARIANTS,
  VARIANT_IDS,
  canRunItTwice,
  cardsNeeded,
  dealLayout,
  dealOrder,
  fitsDeck,
  maxPlayers,
  secondRunBoard,
} from '../src/index.js';

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('L1: texas, three players', () => {
  const layout = dealLayout('texas', 3);

  it('deals one card at a time around the table', () => {
    expect(layout.hole).toEqual([
      [0, 3],
      [1, 4],
      [2, 5],
    ]);
  });

  it('puts the flop, turn and river right after the hands', () => {
    expect(layout.boards).toEqual([[6, 7, 8, 9, 10]]);
  });
});

describe('L2: 5-2, eight players', () => {
  const layout = dealLayout('omaha-5-double', 8);

  it('uses indices 0-39 for the hands', () => {
    expect(layout.hole.flat().sort((a, b) => a - b)).toEqual(range(0, 39));
    expect(layout.hole[0]).toEqual([0, 8, 16, 24, 32]);
    expect(layout.hole[7]).toEqual([7, 15, 23, 31, 39]);
  });

  it('interleaves the two boards street by street', () => {
    const [first, second] = layout.boards;
    // flop 1: 40-42, flop 2: 43-45, turn 1: 46, turn 2: 47, river 1: 48, river 2: 49
    expect(first).toEqual([40, 41, 42, 46, 48]);
    expect(second).toEqual([43, 44, 45, 47, 49]);
  });
});

describe('L3: a game that does not fit the deck is refused', () => {
  it.each([
    ['omaha-5-double', 9],
    ['omaha-5', 10],
    ['omaha-4-double', 11],
  ] as const)('%s with %i players', (variant, players) => {
    expect(cardsNeeded(variant, players)).toBeGreaterThan(52);
    expect(fitsDeck(variant, players)).toBe(false);
    expect(() => dealLayout(variant, players)).toThrow();
    expect(fitsDeck(variant, players - 1)).toBe(true);
  });

  it('matches the table of maximum players from the rules', () => {
    expect(Object.fromEntries(VARIANT_IDS.map((id) => [id, maxPlayers(id)]))).toEqual({
      texas: 23,
      'super-texas': 15,
      pineapple: 15,
      'omaha-4': 11,
      'omaha-5': 9,
      'omaha-4-double': 10,
      'omaha-5-double': 8,
    });
  });

  it('needs at least two players', () => {
    expect(() => dealLayout('texas', 1)).toThrow();
    expect(() => dealLayout('texas', 2.5)).toThrow();
  });

  it('never hands out the same index twice', () => {
    for (const variant of VARIANT_IDS) {
      for (let players = 2; players <= maxPlayers(variant); players += 1) {
        const layout = dealLayout(variant, players);
        const used = [...layout.hole.flat(), ...layout.boards.flat()];
        expect(new Set(used).size, `${variant} x${players}`).toBe(used.length);
        expect([...used].sort((a, b) => a - b)).toEqual(range(0, cardsNeeded(variant, players) - 1));
      }
    }
  });
});

describe('L4: run it twice takes the cards right after the first full board', () => {
  // Texas, three players: hands 0-5, first board 6-10.
  it('all-in before the flop: five new cards', () => {
    expect(secondRunBoard('texas', 3, 'preflop')).toEqual([11, 12, 13, 14, 15]);
  });

  it('all-in on the flop: the flop stays, new turn and river', () => {
    expect(secondRunBoard('texas', 3, 'flop')).toEqual([6, 7, 8, 11, 12]);
  });

  it('all-in on the turn: only a new river', () => {
    expect(secondRunBoard('texas', 3, 'turn')).toEqual([6, 7, 8, 9, 11]);
  });

  it('works the same for omaha', () => {
    // Omaha 4, six players: hands 0-23, first board 24-28.
    expect(secondRunBoard('omaha-4', 6, 'preflop')).toEqual([29, 30, 31, 32, 33]);
    expect(secondRunBoard('omaha-4', 6, 'flop')).toEqual([24, 25, 26, 29, 30]);
  });
});

describe('L5: run it twice is not offered without enough cards', () => {
  it('omaha 5, nine players, all-in before the flop', () => {
    // 45 hand cards + 5 + 5 = 55.
    expect(canRunItTwice('omaha-5', 9, 'preflop')).toBe(false);
    expect(() => secondRunBoard('omaha-5', 9, 'preflop')).toThrow();
  });

  it('the same table can still run the turn and river twice', () => {
    // 45 + 5 + 2 = 52: exactly the whole deck.
    expect(canRunItTwice('omaha-5', 9, 'flop')).toBe(true);
    expect(secondRunBoard('omaha-5', 9, 'flop')).toEqual([45, 46, 47, 50, 51]);
    expect(canRunItTwice('omaha-5', 9, 'turn')).toBe(true);
  });

  it('is never offered on two boards', () => {
    for (const street of ['preflop', 'flop', 'turn'] as const) {
      expect(canRunItTwice('omaha-4-double', 2, street)).toBe(false);
      expect(canRunItTwice('omaha-5-double', 2, street)).toBe(false);
    }
  });
});

describe('L6: the pineapple discard does not move the board', () => {
  it('keeps all three dealt cards in the deck order', () => {
    const layout = dealLayout('pineapple', 4);
    expect(layout.hole).toEqual([
      [0, 4, 8],
      [1, 5, 9],
      [2, 6, 10],
      [3, 7, 11],
    ]);
    // The board sits after three cards per player, whatever is thrown away later.
    expect(layout.boards).toEqual([[12, 13, 14, 15, 16]]);
  });

  it('has the same layout as super texas, which has no discard', () => {
    for (let players = 2; players <= 15; players += 1) {
      expect(dealLayout('pineapple', players)).toEqual(dealLayout('super-texas', players));
    }
  });

  it('the layout is fixed by the game and the head count alone', () => {
    // No discard information can reach the layout: it takes two arguments.
    expect(dealLayout.length).toBe(2);
    expect(VARIANTS.pineapple).toMatchObject({ holeCards: 3, boards: 1 });
  });
});

describe('deal order', () => {
  it('starts with the first seat to the left of the button', () => {
    expect(dealOrder([2, 5, 8], 5)).toEqual([8, 2, 5]);
    expect(dealOrder([2, 5, 8], 8)).toEqual([2, 5, 8]);
    expect(dealOrder([8, 2, 5], 2)).toEqual([5, 8, 2]);
  });

  it('heads-up: the button gets the last card', () => {
    expect(dealOrder([3, 7], 7)).toEqual([3, 7]);
    expect(dealOrder([3, 7], 3)).toEqual([7, 3]);
  });

  it('works when the button seat itself is not in the hand', () => {
    expect(dealOrder([1, 4, 9], 5)).toEqual([9, 1, 4]);
  });

  it('rejects repeated or malformed seats', () => {
    expect(() => dealOrder([1, 1, 2], 1)).toThrow();
    expect(() => dealOrder([1, -2], 1)).toThrow();
  });
});
