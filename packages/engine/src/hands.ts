/**
 * Hand ranking: the standard order of poker hands from high card up to a
 * straight flush. A-2-3-4-5 is the lowest straight; suits never break a tie.
 *
 * Every five-card hand gets a score: a larger score is a better hand and
 * equal scores tie. The score packs the category and up to five ranks in
 * order of significance, four bits each.
 */

import { rankOf, suitOf, type Card } from './cards.js';
import { VARIANTS, type VariantId } from './variants.js';

export const HAND_CATEGORIES = [
  'high-card',
  'pair',
  'two-pair',
  'three-of-a-kind',
  'straight',
  'flush',
  'full-house',
  'four-of-a-kind',
  'straight-flush',
] as const;

export type HandCategory = (typeof HAND_CATEGORIES)[number];

export interface HandValue {
  /** Larger is better; equal scores tie. */
  readonly score: number;
  readonly category: HandCategory;
  /** The five cards of the hand, most significant first. */
  readonly cards: Card[];
}

const HAND_SIZE = 5;
const ACE = 12;
const FIVE = 3;
const STRAIGHT = 4;
const STRAIGHT_FLUSH = 8;
/** 16^5: the category sits above five four-bit ranks. */
const CATEGORY_UNIT = 0x100000;

interface Ranked {
  category: number;
  /** Ranks that decide between two hands of the same category, most significant first. */
  ranks: number[];
}

function rankFive(cards: readonly Card[]): Ranked {
  if (cards.length !== HAND_SIZE) {
    throw new RangeError(`a hand is five cards, got ${cards.length}`);
  }
  const counts = new Array<number>(13).fill(0);
  const firstSuit = suitOf(cards[0] as Card);
  let flush = true;
  for (let i = 0; i < HAND_SIZE; i += 1) {
    const card = cards[i] as Card;
    for (let j = 0; j < i; j += 1) {
      if (cards[j] === card) throw new RangeError(`card ${card} appears twice`);
    }
    const rank = rankOf(card);
    counts[rank] = (counts[rank] as number) + 1;
    if (suitOf(card) !== firstSuit) flush = false;
  }

  // [count, rank]: most cards first, higher rank first within the same count.
  const groups: Array<[number, number]> = [];
  for (let rank = ACE; rank >= 0; rank -= 1) {
    const count = counts[rank] as number;
    if (count > 0) groups.push([count, rank]);
  }
  groups.sort((a, b) => b[0] - a[0]);
  const ranks = groups.map(([, rank]) => rank);
  const most = (groups[0] as [number, number])[0];
  const next = (groups[1] as [number, number])[0];

  if (groups.length === HAND_SIZE) {
    const high = ranks[0] as number;
    let straightHigh = -1;
    if (high - (ranks[4] as number) === 4) straightHigh = high;
    else if (high === ACE && ranks[1] === FIVE) straightHigh = FIVE;
    if (straightHigh >= 0) {
      return { category: flush ? STRAIGHT_FLUSH : STRAIGHT, ranks: [straightHigh] };
    }
  }
  if (most === 4) return { category: 7, ranks };
  if (most === 3 && next === 2) return { category: 6, ranks };
  if (flush) return { category: 5, ranks };
  if (most === 3) return { category: 3, ranks };
  if (most === 2 && next === 2) return { category: 2, ranks };
  if (most === 2) return { category: 1, ranks };
  return { category: 0, ranks };
}

function scoreOf({ category, ranks }: Ranked): number {
  let score = category;
  for (let i = 0; i < HAND_SIZE; i += 1) score = score * 16 + (ranks[i] ?? 0);
  return score;
}

/** Score of exactly five cards. */
export function scoreFive(cards: readonly Card[]): number {
  return scoreOf(rankFive(cards));
}

/** The category a score belongs to. */
export function categoryOf(score: number): HandCategory {
  const category = HAND_CATEGORIES[Math.floor(score / CATEGORY_UNIT)];
  if (category === undefined) throw new RangeError(`not a hand score: ${score}`);
  return category;
}

/** Score, category and the cards in order of significance. */
export function evaluateFive(cards: readonly Card[]): HandValue {
  const ranked = rankFive(cards);
  const { category, ranks } = ranked;
  // A straight reads from its top card down; the wheel's ace comes last.
  const sequence =
    category === STRAIGHT || category === STRAIGHT_FLUSH
      ? [0, 1, 2, 3, 4].map((k) => ((ranks[0] as number) - k + 13) % 13)
      : ranks;
  const ordered = [...cards].sort(
    (a, b) => sequence.indexOf(rankOf(a)) - sequence.indexOf(rankOf(b)) || suitOf(a) - suitOf(b),
  );
  return { score: scoreOf(ranked), category: categoryOf(scoreOf(ranked)), cards: ordered };
}

/** The best five-card hand out of five or more cards, any of them allowed. */
export function bestFive(cards: readonly Card[]): HandValue {
  const n = cards.length;
  if (n < HAND_SIZE) throw new RangeError(`need at least five cards, got ${n}`);
  if (new Set(cards).size !== n) throw new RangeError('a card appears twice');

  let bestScore = -1;
  let bestHand: Card[] = [];
  const hand: Card[] = [0, 0, 0, 0, 0];
  for (let a = 0; a < n; a += 1)
    for (let b = a + 1; b < n; b += 1)
      for (let c = b + 1; c < n; c += 1)
        for (let d = c + 1; d < n; d += 1)
          for (let e = d + 1; e < n; e += 1) {
            hand[0] = cards[a] as Card;
            hand[1] = cards[b] as Card;
            hand[2] = cards[c] as Card;
            hand[3] = cards[d] as Card;
            hand[4] = cards[e] as Card;
            const score = scoreFive(hand);
            if (score > bestScore) {
              bestScore = score;
              bestHand = [...hand];
            }
          }
  return evaluateFive(bestHand);
}

/** Calls `visit` with every k-card subset of `cards`, in index order. The array passed is reused. */
function forEachSubset(cards: readonly Card[], k: number, visit: (subset: Card[]) => void): void {
  const subset: Card[] = [];
  const walk = (start: number): void => {
    if (subset.length === k) {
      visit(subset);
      return;
    }
    for (let i = start; i <= cards.length - (k - subset.length); i += 1) {
      subset.push(cards[i] as Card);
      walk(i + 1);
      subset.pop();
    }
  };
  walk(0);
}

/**
 * The best five-card hand that uses between `fromHole.min` and `fromHole.max`
 * of the player's own cards and the rest from the board.
 */
export function bestHand(
  hole: readonly Card[],
  board: readonly Card[],
  fromHole: { readonly min: number; readonly max: number },
): HandValue {
  const all = [...hole, ...board];
  if (new Set(all).size !== all.length) throw new RangeError('a card appears twice');
  let bestScore = -1;
  let bestCards: Card[] = [];
  for (let k = fromHole.min; k <= fromHole.max; k += 1) {
    if (k > hole.length || HAND_SIZE - k > board.length || HAND_SIZE - k < 0) continue;
    forEachSubset(hole, k, (mine) => {
      forEachSubset(board, HAND_SIZE - k, (shared) => {
        const cards = [...mine, ...shared];
        const score = scoreFive(cards);
        if (score > bestScore) {
          bestScore = score;
          bestCards = cards;
        }
      });
    });
  }
  if (bestScore < 0) {
    throw new RangeError(`no five-card hand from ${hole.length} own cards and a board of ${board.length}`);
  }
  return evaluateFive(bestCards);
}

/**
 * The best hand by the rules of a game. `hole` is what the player still holds:
 * in pineapple the two cards kept after the discard.
 */
export function bestHandFor(variant: VariantId, hole: readonly Card[], board: readonly Card[]): HandValue {
  const spec = VARIANTS[variant];
  if (spec === undefined) throw new RangeError(`unknown variant: ${String(variant)}`);
  const kept = spec.holeCards - spec.discards;
  if (hole.length !== kept) throw new RangeError(`${variant} plays with ${kept} cards in the hand, got ${hole.length}`);
  return bestHand(hole, board, spec.fromHole);
}
