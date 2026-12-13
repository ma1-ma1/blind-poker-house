import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  commitmentOf,
  deckMessage,
  deriveDeck,
  fromHex,
  matchesCommitment,
  shuffleDeck,
  toHex,
  uniformBelow,
  type DeckInput,
  type SeatKey,
} from '../src/index.js';

const bytes = (fill: number): Uint8Array => new Uint8Array(32).fill(fill);

const base: DeckInput = {
  serverSecret: Uint8Array.from({ length: 32 }, (_, i) => i),
  tableId: 'table-A',
  handNo: 4,
  variant: 'texas',
  keys: [
    { seat: 2, key: bytes(0x22) },
    { seat: 5, key: bytes(0x55) },
    { seat: 8, key: bytes(0x88) },
  ],
};

const flipBit = (source: Uint8Array, bit: number): Uint8Array => {
  const copy = Uint8Array.from(source);
  const index = bit >> 3;
  copy[index] = (copy[index] ?? 0) ^ (1 << (bit & 7));
  return copy;
};

/** Feeds a fixed list of 32-bit words, then fails loudly if more are requested. */
const wordFeed = (words: number[]): (() => number) => {
  let at = 0;
  return () => {
    const word = words[at];
    at += 1;
    if (word === undefined) throw new Error('word feed exhausted');
    return word;
  };
};

describe('D1: same inputs, same deck', () => {
  it('derives an identical deck twice', () => {
    expect(deriveDeck(base)).toEqual(deriveDeck(base));
  });

  it('does not depend on object identity of the inputs', () => {
    const copy: DeckInput = {
      ...base,
      serverSecret: Uint8Array.from(base.serverSecret),
      keys: base.keys.map(({ seat, key }) => ({ seat, key: Uint8Array.from(key) })),
    };
    expect(deriveDeck(copy)).toEqual(deriveDeck(base));
  });
});

describe('D2: any one-bit change gives another deck', () => {
  const reference = deriveDeck(base).join(',');
  const differs = (input: DeckInput): void => {
    expect(deriveDeck(input).join(',')).not.toBe(reference);
  };

  it('server secret, every bit', () => {
    for (let bit = 0; bit < 256; bit += 1) {
      differs({ ...base, serverSecret: flipBit(base.serverSecret, bit) });
    }
  });

  it('every player key, every bit', () => {
    base.keys.forEach((target, index) => {
      for (let bit = 0; bit < 256; bit += 1) {
        const keys = base.keys.map((entry, i) =>
          i === index ? { seat: entry.seat, key: flipBit(target.key, bit) } : entry,
        );
        differs({ ...base, keys });
      }
    });
  });

  it('table id', () => {
    // 'A' (0x41) and 'C' (0x43) differ in a single bit.
    differs({ ...base, tableId: 'table-C' });
  });

  it('hand number', () => {
    differs({ ...base, handNo: 5 });
  });

  it('variant', () => {
    differs({ ...base, variant: 'pineapple' });
  });

  it('seat number', () => {
    const keys = base.keys.map((entry) => (entry.seat === 2 ? { ...entry, seat: 3 } : entry));
    differs({ ...base, keys });
  });

  it('a key missing from the set', () => {
    differs({ ...base, keys: base.keys.slice(0, 2) });
  });
});

describe('D3: the deck is a permutation of 0..51', () => {
  it('holds for many hands', () => {
    const sorted = Array.from({ length: 52 }, (_, i) => i);
    for (let handNo = 1; handNo <= 500; handNo += 1) {
      const deck = deriveDeck({ ...base, handNo });
      expect([...deck].sort((a, b) => a - b)).toEqual(sorted);
    }
  });

  it('holds with a single key in the set', () => {
    const deck = deriveDeck({ ...base, keys: base.keys.slice(0, 1) });
    expect(new Set(deck).size).toBe(52);
    expect(Math.min(...deck)).toBe(0);
    expect(Math.max(...deck)).toBe(51);
  });
});

describe('D4: rejection sampling', () => {
  // For 52 outcomes: 2^32 = 82595524 * 52 + 48, so the top 48 values are thrown away.
  const limit52 = 4294967248;

  it('accepts the last value below the limit', () => {
    expect(uniformBelow(52, wordFeed([limit52 - 1]))).toBe((limit52 - 1) % 52);
  });

  it('discards a value at the limit and takes the next four bytes', () => {
    expect(uniformBelow(52, wordFeed([limit52, 5]))).toBe(5);
  });

  it('discards repeatedly', () => {
    expect(uniformBelow(52, wordFeed([0xffffffff, limit52, 0xfffffff0, 51]))).toBe(51);
  });

  it('never discards when the range divides 2^32', () => {
    expect(uniformBelow(2, wordFeed([0xffffffff]))).toBe(1);
    expect(uniformBelow(32, wordFeed([0xffffffff]))).toBe(31);
  });

  it('a discarded word does not change the shuffle', () => {
    const words = Array.from({ length: 51 }, (_, i) => (i * 2654435761) >>> 0);
    const withDiscard = [0xffffffff, ...words];
    expect(shuffleDeck(wordFeed(withDiscard))).toEqual(shuffleDeck(wordFeed(words)));
  });

  it('shuffles from the top index down, swapping with the drawn position', () => {
    // All-zero words: r is always 0, so each step swaps deck[i] with deck[0].
    const deck = shuffleDeck(wordFeed(new Array<number>(51).fill(0)));
    expect(deck[51]).toBe(0);
    expect(deck[50]).toBe(51);
    expect(deck[1]).toBe(2);
    expect(deck[0]).toBe(1);
  });
});

describe('D5: rough uniformity', () => {
  it(
    'card 0 lands everywhere equally often over 100 000 shuffles',
    () => {
      const shuffles = 100_000;
      const positionOfCard0 = new Array<number>(52).fill(0);
      const cardOnTop = new Array<number>(52).fill(0);
      const input: DeckInput = { ...base, keys: [{ seat: 1, key: bytes(0x5a) }] };

      for (let handNo = 1; handNo <= shuffles; handNo += 1) {
        const deck = deriveDeck({ ...input, handNo });
        const position = deck.indexOf(0);
        positionOfCard0[position] = (positionOfCard0[position] ?? 0) + 1;
        const top = deck[0] ?? -1;
        cardOnTop[top] = (cardOnTop[top] ?? 0) + 1;
      }

      const expected = shuffles / 52;
      const chiSquare = (counts: number[]): number =>
        counts.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);

      // 51 degrees of freedom: mean 51, the 99.99th percentile is about 96.
      expect(chiSquare(positionOfCard0)).toBeLessThan(100);
      expect(chiSquare(cardOnTop)).toBeLessThan(100);
    },
    120_000,
  );
});

describe('D7: commitments', () => {
  it('a commitment is the SHA-256 of the secret, in lowercase hex', () => {
    const secret = base.serverSecret;
    const expected = createHash('sha256').update(secret).digest('hex');
    expect(commitmentOf(secret)).toBe(expected);
    expect(matchesCommitment(secret, expected)).toBe(true);
    expect(matchesCommitment(secret, expected.toUpperCase())).toBe(true);
  });

  it('a secret that differs in one bit does not match', () => {
    const commitment = commitmentOf(base.serverSecret);
    expect(matchesCommitment(flipBit(base.serverSecret, 0), commitment)).toBe(false);
  });

  it('a malformed commitment never matches', () => {
    expect(matchesCommitment(base.serverSecret, '')).toBe(false);
    expect(matchesCommitment(base.serverSecret, 'zz')).toBe(false);
  });
});

describe('D8: keys enter the data by ascending seat', () => {
  const k = (seat: number, fill: number): SeatKey => ({ seat, key: bytes(fill) });
  const arrival = [k(10, 0xaa), k(2, 0xbb), k(7, 0xcc)];
  const message = deckMessage({ ...base, keys: arrival });

  it('builds the exact data string', () => {
    expect(message).toBe(
      `bpt-deck-v1|table-A|4|texas|2:${'bb'.repeat(32)}|7:${'cc'.repeat(32)}|10:${'aa'.repeat(32)}|`,
    );
  });

  it('orders seats numerically, not as text', () => {
    expect(message.indexOf('|2:')).toBeLessThan(message.indexOf('|10:'));
  });

  it('gives the same deck for any arrival order', () => {
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    const decks = orders.map((order) =>
      deriveDeck({ ...base, keys: order.map((i) => arrival[i] as SeatKey) }).join(','),
    );
    expect(new Set(decks).size).toBe(1);
  });

  it('one key is the smallest set a hand can be dealt from', () => {
    expect(deckMessage({ ...base, keys: [k(6, 0xdd)] })).toBe(
      `bpt-deck-v1|table-A|4|texas|6:${'dd'.repeat(32)}|`,
    );
  });
});

describe('byte stream', () => {
  it('is HMAC-SHA256(S, data + "#" + j), read as big-endian 32-bit words', () => {
    // Recompute the stream by hand and replay it through the bare shuffle.
    const data = deckMessage(base);
    const stream = Buffer.concat(
      Array.from({ length: 8 }, (_, j) =>
        createHmac('sha256', base.serverSecret).update(`${data}#${j}`, 'ascii').digest(),
      ),
    );
    let offset = 0;
    const nextWord = (): number => {
      const word = stream.readUInt32BE(offset);
      offset += 4;
      return word;
    };
    expect(deriveDeck(base)).toEqual(shuffleDeck(nextWord));
  });
});

describe('input checks', () => {
  it('rejects secrets and keys that are not 32 bytes', () => {
    expect(() => deriveDeck({ ...base, serverSecret: new Uint8Array(31) })).toThrow();
    expect(() => deriveDeck({ ...base, keys: [{ seat: 1, key: new Uint8Array(16) }] })).toThrow();
  });

  it('rejects table ids that could blur the field separators', () => {
    for (const tableId of ['', 'a|b', 'a#1', 'a:b', 'стол', 'a b']) {
      expect(() => deriveDeck({ ...base, tableId }), tableId).toThrow();
    }
  });

  it('rejects bad hand numbers, seats and variants', () => {
    expect(() => deriveDeck({ ...base, handNo: 0 })).toThrow();
    expect(() => deriveDeck({ ...base, handNo: 1.5 })).toThrow();
    expect(() => deriveDeck({ ...base, keys: [{ seat: -1, key: bytes(1) }] })).toThrow();
    expect(() => deriveDeck({ ...base, keys: [{ seat: 1.5, key: bytes(1) }] })).toThrow();
    expect(() =>
      deriveDeck({ ...base, variant: 'draw' as unknown as DeckInput['variant'] }),
    ).toThrow();
  });

  it('rejects an empty key set: no hand is dealt without a player key', () => {
    expect(() => deckMessage({ ...base, keys: [] })).toThrow();
    expect(() => deriveDeck({ ...base, keys: [] })).toThrow();
  });

  it('rejects two keys for one seat', () => {
    const keys = [
      { seat: 3, key: bytes(1) },
      { seat: 3, key: bytes(2) },
    ];
    expect(() => deriveDeck({ ...base, keys })).toThrow();
  });
});

describe('hex helpers', () => {
  it('round-trips bytes', () => {
    const sample = Uint8Array.from([0, 1, 15, 16, 171, 255]);
    expect(toHex(sample)).toBe('00010f10abff');
    expect(fromHex('00010F10ABFF')).toEqual(sample);
  });

  it('rejects malformed hex', () => {
    expect(() => fromHex('abc')).toThrow();
    expect(() => fromHex('zz')).toThrow();
  });
});
