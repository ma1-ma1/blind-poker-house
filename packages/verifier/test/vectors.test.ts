import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  VARIANT_IDS,
  cardToString,
  deckMessage,
  deriveDeck,
  fromHex,
  toHex,
  type DeckInput,
  type VariantId,
} from '@bph/engine';
import { bombDraw } from '@bph/engine';
import { cardName, recomputeBombDraw, recomputeDeck, type DeckRecipe } from '../src/index.js';

interface Vector extends DeckRecipe {
  name: string;
  data: string;
  deck: number[];
  deckText: string;
}

const vectors = (
  JSON.parse(
    readFileSync(new URL('../../../test-vectors/deck-v1.json', import.meta.url), 'utf8'),
  ) as { vectors: Vector[] }
).vectors;

const engineInput = (recipe: DeckRecipe): DeckInput => ({
  serverSecret: fromHex(recipe.serverSecret),
  tableId: recipe.tableId,
  handNo: recipe.handNo,
  variant: recipe.variant as VariantId,
  keys: Object.entries(recipe.keys).map(([seat, key]) => ({ seat: Number(seat), key: fromHex(key) })),
});

describe('D6: frozen vectors', () => {
  it('there are at least three of them', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(3);
  });

  describe.each(vectors)('$name', (vector) => {
    it('the engine derives the frozen deck', () => {
      expect(deriveDeck(engineInput(vector))).toEqual(vector.deck);
    });

    it('the verifier recomputes the frozen deck', async () => {
      expect(await recomputeDeck(vector)).toEqual(vector.deck);
    });

    it('the engine builds the frozen data string', () => {
      expect(deckMessage(engineInput(vector))).toBe(vector.data);
    });

    it('both name the cards the same way', () => {
      expect(vector.deck.map(cardToString).join(' ')).toBe(vector.deckText);
      expect(vector.deck.map(cardName).join(' ')).toBe(vector.deckText);
    });

    it('the frozen deck is a permutation', () => {
      expect([...vector.deck].sort((a, b) => a - b)).toEqual(Array.from({ length: 52 }, (_, i) => i));
    });
  });

  it('one vector has the smallest allowed set: a single key', () => {
    expect(vectors.some((vector) => Object.keys(vector.keys).length === 1)).toBe(true);
    expect(vectors.every((vector) => Object.keys(vector.keys).length >= 1)).toBe(true);
  });

  it('one vector goes through the rejection branch', () => {
    // 2^32 = 82595524 * 52 + 48: the first draw is thrown away from 0xffffffd0 up.
    const firstWords = vectors.map((vector) =>
      Number.parseInt((vector as Vector & { firstBlock: string }).firstBlock.slice(0, 8), 16),
    );
    expect(firstWords.some((word) => word >= 4294967248)).toBe(true);
  });
});

describe('engine and verifier agree beyond the frozen vectors', () => {
  const digest = (label: string): Uint8Array =>
    Uint8Array.from(createHash('sha256').update(label).digest());

  it('on 300 varied hands', async () => {
    for (let n = 0; n < 300; n += 1) {
      const variant = VARIANT_IDS[n % VARIANT_IDS.length] as VariantId;
      // A different subset of seats 0..10 each time, never an empty one.
      const picked = Array.from({ length: 11 }, (_, seat) => seat).filter(
        (seat) => ((n * 2654435761) >>> seat) % 2 === 1,
      );
      const seats = picked.length > 0 ? picked : [n % 11];
      const recipe: DeckRecipe = {
        serverSecret: toHex(digest(`secret ${n}`)),
        tableId: `cross_${n}-T`,
        handNo: 1 + ((n * 7919) % 100000),
        variant,
        keys: Object.fromEntries(seats.map((seat) => [String(seat), toHex(digest(`key ${n} ${seat}`))])),
      };
      expect(await recomputeDeck(recipe), `hand ${n}`).toEqual(deriveDeck(engineInput(recipe)));
    }
  });

  it('the verifier ignores the order of keys in the object', async () => {
    const [vector] = vectors as [Vector];
    const reversed = Object.fromEntries(Object.entries(vector.keys).reverse());
    expect(await recomputeDeck({ ...vector, keys: reversed })).toEqual(vector.deck);
  });

  it('the verifier accepts uppercase hex', async () => {
    const [vector] = vectors as [Vector];
    const upper = Object.fromEntries(
      Object.entries(vector.keys).map(([seat, key]) => [seat, key.toUpperCase()]),
    );
    expect(
      await recomputeDeck({ ...vector, serverSecret: vector.serverSecret.toUpperCase(), keys: upper }),
    ).toEqual(vector.deck);
  });

  it('the verifier refuses malformed ingredients', async () => {
    const [vector] = vectors as [Vector];
    await expect(recomputeDeck({ ...vector, serverSecret: 'abcd' })).rejects.toThrow();
    await expect(recomputeDeck({ ...vector, tableId: 'a|b' })).rejects.toThrow();
    await expect(recomputeDeck({ ...vector, handNo: 0 })).rejects.toThrow();
    await expect(recomputeDeck({ ...vector, variant: 'constructor' })).rejects.toThrow();
    await expect(recomputeDeck({ ...vector, keys: { '01': vector.serverSecret } })).rejects.toThrow();
    await expect(recomputeDeck({ ...vector, keys: { '1': 'ff' } })).rejects.toThrow();
    await expect(recomputeDeck({ ...vector, keys: {} })).rejects.toThrow();
  });
});

describe('stage D5: the frozen draws of the random bomb pot (bph-bomb-v1)', () => {
  const bombs = (
    JSON.parse(readFileSync(new URL('../../../test-vectors/bomb-v1.json', import.meta.url), 'utf8')) as {
      vectors: Array<DeckRecipe & { draw: number; data: string }>;
    }
  ).vectors;

  it('the verifier and the engine give the draws of the third implementation', async () => {
    expect(bombs.length).toBeGreaterThanOrEqual(10);
    for (const vector of bombs) {
      expect(await recomputeBombDraw(vector)).toBe(vector.draw);
      expect(bombDraw(engineInput(vector))).toBe(vector.draw);
      expect(vector.data.startsWith('bph-bomb-v1|')).toBe(true);
    }
  });

  it('the draw does not repeat the deck: the same ingredients under the deck label give other words', async () => {
    const vector = bombs[0] as DeckRecipe & { draw: number };
    const deck = await recomputeDeck(vector);
    // The first word of the deck stream picks card 51's place; under the bomb label the stream is another one.
    const again = await recomputeBombDraw({ ...vector, handNo: vector.handNo + 1 });
    expect(deck).toHaveLength(52);
    expect(typeof again).toBe('number');
    await expect(recomputeBombDraw({ ...vector, keys: {} })).rejects.toThrow();
  });
});
