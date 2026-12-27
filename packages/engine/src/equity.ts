/**
 * Equity: each player's expected share of a pot from the cards known so far,
 * in any of the seven games, on one board or two.
 *
 * The known cards are the hands of the players contending, the board cards
 * out, and any other cards known to be gone (the hands of players still in
 * who do not contend for this pot). Every other card is unknown, a folded
 * player's cards included, and is as likely as any other to come.
 *
 * On each board the expected share is the average, over the ways the board
 * can be finished, of 1/w for each of the w best hands by bestHandFor, and 0
 * for the rest. On two boards the pot is split in half, so the share is the
 * mean of the two boards' shares: each board on its own is finished uniformly
 * from the unknown cards, and an expected value of a sum is the sum of
 * expected values, so the two boards can be walked one at a time.
 *
 * A board with at most `runs` ways to be finished is walked exactly;
 * otherwise `runs` finishes are drawn from a generator seeded by the caller.
 * The engine still has no randomness of its own: the same seed gives the
 * same answer.
 */

import { DECK_SIZE, cardToString, type Card } from './cards.js';
import { bestHandFor } from './hands.js';
import { VARIANTS, isVariantId, type VariantId } from './variants.js';

/** Finishes drawn per board when sampling, and the most a board is walked exactly. */
export const EQUITY_RUNS = 2000;

const BOARD_CARDS = 5;
const MAX_SEED = 0xffffffff;

export type EquityMethod = 'exact' | 'sample';

export interface EquityInput {
  readonly variant: VariantId;
  /** The players contending for the pot and the cards they play: in pineapple the two kept. */
  readonly players: ReadonlyArray<{ readonly seat: number; readonly hole: readonly Card[] }>;
  /** Cards out on each board: one board, or two in 4-2 and 5-2; 0, 3, 4 or 5, the same on both. */
  readonly boards: ReadonlyArray<readonly Card[]>;
  /** Other cards known not to be in the deck. */
  readonly dead?: readonly Card[];
}

export interface EquityOptions {
  /** Seeds the sampling: a whole number from 0 to 2^32 - 1. */
  readonly seed: number;
  /** Finishes per board when sampling; a board with no more ways than this is walked exactly. */
  readonly runs?: number;
  /** Walk or sample regardless of the count. */
  readonly method?: EquityMethod;
}

export interface EquityShare {
  seat: number;
  /** Expected share of the pot, 0 to 1. */
  share: number;
}

export interface EquityResult {
  method: EquityMethod;
  /** Finishes looked at on each board: every one when exact. */
  runs: number;
  /** In the order the players were given; the shares add up to 1. */
  shares: EquityShare[];
  /** The same on each board by itself: what a player expects of the half that board pays (stage D9). */
  boards: EquityShare[][];
}

function binomial(n: number, k: number): number {
  let ways = 1;
  for (let i = 0; i < k; i += 1) ways = (ways * (n - i)) / (i + 1);
  return Math.round(ways);
}

const isCard = (card: unknown): card is Card =>
  Number.isInteger(card) && (card as number) >= 0 && (card as number) < DECK_SIZE;

function validateOptions(options: EquityOptions): { runs: number; method: EquityMethod | undefined } {
  const { seed, runs = EQUITY_RUNS, method } = (options ?? {}) as Partial<EquityOptions>;
  if (!Number.isInteger(seed) || (seed as number) < 0 || (seed as number) > MAX_SEED) {
    throw new RangeError(`seed must be a whole number from 0 to 2^32 - 1, got ${String(seed)}`);
  }
  if (!Number.isSafeInteger(runs) || runs < 1) throw new RangeError(`runs must be a positive whole number, got ${runs}`);
  if (method !== undefined && method !== 'exact' && method !== 'sample') {
    throw new RangeError(`method must be exact or sample, got ${String(method)}`);
  }
  return { runs, method };
}

/** Checks the input and returns the unknown cards, lowest first. */
function unknownCards(input: EquityInput): Card[] {
  const { variant, players, boards, dead = [] } = input;
  if (!isVariantId(variant)) throw new RangeError(`unknown variant: ${String(variant)}`);
  const spec = VARIANTS[variant];
  if (!Array.isArray(players) || players.length < 2) throw new RangeError('a pot needs at least two players');

  const seen = new Set<Card>();
  const take = (card: unknown): void => {
    if (!isCard(card)) throw new RangeError(`not a card: ${String(card)}`);
    if (seen.has(card)) throw new RangeError(`card ${cardToString(card)} appears twice`);
    seen.add(card);
  };

  // How many cards a hand holds, bestHandFor checks.
  const seats = new Set<number>();
  for (const { seat, hole } of players) {
    if (!Number.isSafeInteger(seat) || seat < 0) throw new RangeError(`bad seat number: ${seat}`);
    if (seats.has(seat)) throw new RangeError(`seat ${seat} is listed twice`);
    seats.add(seat);
    if (!Array.isArray(hole)) throw new RangeError(`seat ${seat}: the hand must be a list of cards`);
    hole.forEach(take);
  }

  if (!Array.isArray(boards) || boards.length !== spec.boards) {
    throw new RangeError(`${variant} has ${spec.boards} board${spec.boards === 1 ? '' : 's'}, got ${Array.isArray(boards) ? boards.length : 'none'}`);
  }
  let missing = 0;
  for (const board of boards) {
    if (!Array.isArray(board) || ![0, 3, 4, 5].includes(board.length)) {
      throw new RangeError(`a board has 0, 3, 4 or 5 cards, got ${Array.isArray(board) ? board.length : 'none'}`);
    }
    if (board.length !== (boards[0] as readonly Card[]).length) {
      throw new RangeError('both boards of a hand have the same number of cards out');
    }
    board.forEach(take);
    missing += BOARD_CARDS - board.length;
  }
  if (!Array.isArray(dead)) throw new RangeError('dead cards must be a list of cards');
  dead.forEach(take);

  const unknown: Card[] = [];
  for (let card = 0; card < DECK_SIZE; card += 1) if (!seen.has(card)) unknown.push(card);
  if (missing > unknown.length) {
    throw new RangeError(`${missing} cards to come, only ${unknown.length} left in the deck`);
  }
  return unknown;
}

/** A small generator from a 32-bit seed (mulberry32): numbers from 0 up to, not including, 1. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Calls visit with every k-card subset of cards, in index order. The array passed is reused. */
function forEachSubset(cards: readonly Card[], k: number, visit: (subset: Card[]) => void): void {
  const subset: Card[] = new Array<Card>(k);
  const walk = (start: number, depth: number): void => {
    if (depth === k) {
      visit(subset);
      return;
    }
    for (let i = start; i <= cards.length - (k - depth); i += 1) {
      subset[depth] = cards[i] as Card;
      walk(i + 1, depth + 1);
    }
  };
  walk(0, 0);
}

export function equity(input: EquityInput, options: EquityOptions): EquityResult {
  const { runs, method: forced } = validateOptions(options);
  const unknown = unknownCards(input);
  const { variant, players, boards } = input;

  // Every board has the same number of cards to come, so the same number of ways to finish.
  const ways = binomial(unknown.length, BOARD_CARDS - (boards[0] as readonly Card[]).length);
  const method: EquityMethod = forced ?? (ways <= runs ? 'exact' : 'sample');
  const random = seeded(options.seed);
  const n = players.length;
  const shares = new Array<number>(n).fill(0);
  const byBoard: number[][] = [];

  for (const out of boards) {
    const missing = BOARD_CARDS - out.length;
    // wins[p * (n + 1) + w]: finishes in which player p was one of w best hands.
    const wins = new Array<number>(n * (n + 1)).fill(0);
    let finishes = 0;
    const scores = new Array<number>(n);
    const board: Card[] = [...out, ...new Array<Card>(missing).fill(0)];

    const visit = (fresh: readonly Card[]): void => {
      for (let i = 0; i < missing; i += 1) board[out.length + i] = fresh[i] as Card;
      let top = -1;
      let winners = 0;
      for (let p = 0; p < n; p += 1) {
        const score = bestHandFor(variant, (players[p] as EquityInput['players'][number]).hole, board).score;
        scores[p] = score;
        if (score > top) {
          top = score;
          winners = 1;
        } else if (score === top) {
          winners += 1;
        }
      }
      for (let p = 0; p < n; p += 1) {
        if (scores[p] === top) wins[p * (n + 1) + winners] = (wins[p * (n + 1) + winners] as number) + 1;
      }
      finishes += 1;
    };

    if (method === 'exact') {
      forEachSubset(unknown, missing, visit);
    } else {
      // Each run: the first `missing` cards of a partial shuffle of the unknown cards.
      const pool = [...unknown];
      const fresh: Card[] = new Array<Card>(missing);
      for (let run = 0; run < runs; run += 1) {
        for (let i = 0; i < missing; i += 1) {
          const j = i + Math.floor(random() * (pool.length - i));
          const card = pool[j] as Card;
          pool[j] = pool[i] as Card;
          pool[i] = card;
          fresh[i] = card;
        }
        visit(fresh);
      }
    }

    const here: number[] = [];
    for (let p = 0; p < n; p += 1) {
      let share = 0;
      for (let w = 1; w <= n; w += 1) share += (wins[p * (n + 1) + w] as number) / w;
      here.push(share / finishes);
      shares[p] = (shares[p] as number) + share / finishes / boards.length;
    }
    byBoard.push(here);
  }

  return {
    method,
    runs: method === 'exact' ? ways : runs,
    shares: players.map(({ seat }, p) => ({ seat, share: shares[p] as number })),
    boards: byBoard.map((here) => players.map(({ seat }, p) => ({ seat, share: here[p] as number }))),
  };
}
