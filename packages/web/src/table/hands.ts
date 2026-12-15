/**
 * The name of a hand for the table: "PAIR (K)". The client does not import the
 * engine, so the five-card ranking is written out here once more, small: it only
 * names my own hand during play and the hands the server already turned up.
 * Who wins is never decided here.
 */

const ORDER = '23456789TJQKA';

export const CATEGORY_WORDS = [
  'High Card',
  'Pair',
  'Two Pair',
  'Three of a Kind',
  'Straight',
  'Flush',
  'Full House',
  'Four of a Kind',
  'Straight Flush',
] as const;

const CATEGORY_KEYS = [
  'high-card',
  'pair',
  'two-pair',
  'three-of-a-kind',
  'straight',
  'flush',
  'full-house',
  'four-of-a-kind',
  'straight-flush',
];

interface Five {
  /** 0 high card … 8 straight flush. */
  category: number;
  /** Ranks that decide it, strongest first (2 = 0 … A = 12). */
  ranks: number[];
}

const rankWord = (value: number): string => {
  const char = ORDER.charAt(value);
  return char === 'T' ? '10' : char;
};

function scoreFive(cards: readonly string[]): Five {
  const values = cards.map((card) => ORDER.indexOf(card.charAt(0))).sort((a, b) => b - a);
  const flush = cards.every((card) => card.charAt(1) === cards[0]?.charAt(1));
  const unique = [...new Set(values)];
  let straightTop = -1;
  if (unique.length === 5) {
    if ((values[0] as number) - (values[4] as number) === 4) straightTop = values[0] as number;
    // The wheel: A-2-3-4-5 is a five-high straight.
    else if (values[0] === 12 && values[1] === 3) straightTop = 3;
  }
  if (straightTop >= 0) return { category: flush ? 8 : 4, ranks: [straightTop] };
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const ranks = groups.map(([value]) => value);
  const shape = groups.map(([, count]) => count).join('');
  if (shape === '41') return { category: 7, ranks };
  if (shape === '32') return { category: 6, ranks };
  if (flush) return { category: 5, ranks };
  if (shape === '311') return { category: 3, ranks };
  if (shape === '221') return { category: 2, ranks };
  if (shape === '2111') return { category: 1, ranks };
  return { category: 0, ranks };
}

const stronger = (a: Five, b: Five): boolean => {
  if (a.category !== b.category) return a.category > b.category;
  for (let k = 0; k < Math.max(a.ranks.length, b.ranks.length); k += 1) {
    const x = a.ranks[k] ?? -1;
    const y = b.ranks[k] ?? -1;
    if (x !== y) return x > y;
  }
  return false;
};

function combinations<T>(items: readonly T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (items.length < size) return [];
  const [first, ...rest] = items as [T, ...T[]];
  return [...combinations(rest, size - 1).map((tail) => [first, ...tail]), ...combinations(rest, size)];
}

/** How many own cards may play: Omaha exactly two, Super Texas none to two, the rest any. */
function holeCounts(variant: string, hole: number): number[] {
  if (variant.startsWith('omaha')) return [2];
  if (variant === 'super-texas') return [0, 1, 2].filter((n) => n <= hole);
  return Array.from({ length: hole + 1 }, (_, k) => k);
}

/** The best five cards for this game, or null with fewer than five to choose from. */
export function bestFive(variant: string, hole: readonly string[], board: readonly string[]): { five: string[]; score: Five } | null {
  let best: { five: string[]; score: Five } | null = null;
  for (const fromHole of holeCounts(variant, hole.length)) {
    const fromBoard = 5 - fromHole;
    if (fromBoard < 0 || fromBoard > board.length) continue;
    for (const mine of combinations(hole, fromHole)) {
      for (const shared of combinations(board, fromBoard)) {
        const five = [...mine, ...shared];
        const score = scoreFive(five);
        if (best === null || stronger(score, best.score)) best = { five, score };
      }
    }
  }
  return best;
}

/** "Pair (K)", "Full House (7, K)", "Straight (5)". */
export function handWords(five: readonly string[]): string {
  const { category, ranks } = scoreFive(five);
  const word = CATEGORY_WORDS[category] as string;
  const shown = category === 6 ? ranks.slice(0, 2) : ranks.slice(0, 1);
  return `${word} (${shown.map(rankWord).join(', ')})`;
}

/** The same in the capitals of the felt: "PAIR (K)". */
export const handTag = (five: readonly string[]): string => handWords(five).toUpperCase();

/** Words for an engine category key, for a hand with no cards to read. */
export const categoryWord = (key: string): string => {
  const at = CATEGORY_KEYS.indexOf(key);
  return at < 0 ? key : (CATEGORY_WORDS[at] as string);
};
