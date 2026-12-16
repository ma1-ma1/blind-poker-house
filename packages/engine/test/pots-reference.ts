/**
 * A second, plain settlement of a finished hand, for the tests only.
 *
 * Written from the rules (poker-table-build.md, "Спецификация 3") without
 * looking at src/pots.ts or src/hands.ts and importing nothing from src: the
 * uncalled bet, the main pot and the side pots, the winners on every board or
 * run, the split in whole chips and the odd chips. Slow and obvious on
 * purpose. pots-reference.test.ts plays random hands of all seven games
 * through the engine and compares every seat's chips with this.
 */

export type RefCard = number;

export type RefGame = 'texas' | 'super-texas' | 'pineapple' | 'omaha-4' | 'omaha-5' | 'omaha-4-double' | 'omaha-5-double';

export interface RefSeat {
  seat: number;
  /** Every chip the seat put in as blinds, bombs, straddles and bets. */
  committed: number;
  folded: boolean;
  /** The cards the seat plays with: in pineapple the two it kept. */
  cards: RefCard[];
}

export interface RefHand {
  game: RefGame;
  /** Seats clockwise from the first seat after the button; the button is last. */
  order: number[];
  seats: RefSeat[];
  /** The boards the pots are decided on: one, two boards, or the two runs. Empty when the hand was won by a fold. */
  boards: RefCard[][];
  /** Chips paid for time: they go to the main pot and are nobody's bet. */
  dead: number;
}

export interface RefPot {
  amount: number;
  contenders: number[];
  /** What each seat gets from this pot. */
  paid: Map<number, number>;
}

export interface RefSettlement {
  returned: { seat: number; amount: number } | null;
  pots: RefPot[];
  /** Seat to every chip that comes back to it: the uncalled bet and its shares of the pots. */
  received: Map<number, number>;
}

// ---------------------------------------------------------------------------
// Five cards
// ---------------------------------------------------------------------------

const rankOf = (card: RefCard): number => card % 13;
const suitOf = (card: RefCard): number => Math.floor(card / 13);

/** A value compared item by item: the category first (8 straight flush … 0 high card), then the ranks that decide. */
export function valueOfFive(cards: readonly RefCard[]): number[] {
  if (cards.length !== 5) throw new Error('five cards make a hand');
  const ranks = cards.map(rankOf).sort((a, b) => b - a);
  const flush = cards.every((card) => suitOf(card) === suitOf(cards[0] as RefCard));
  const counts = new Map<number, number>();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  // Ranks by how many of them there are, then by rank.
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const shape = groups.map(([, count]) => count).join('');
  const byGroup = groups.map(([rank]) => rank);

  let straightTop = -1;
  if (counts.size === 5) {
    if ((ranks[0] as number) - (ranks[4] as number) === 4) straightTop = ranks[0] as number;
    // A-2-3-4-5: the five is the top card.
    else if (ranks.join(',') === '12,3,2,1,0') straightTop = 3;
  }

  if (straightTop >= 0 && flush) return [8, straightTop];
  if (shape === '41') return [7, ...byGroup];
  if (shape === '32') return [6, ...byGroup];
  if (flush) return [5, ...ranks];
  if (straightTop >= 0) return [4, straightTop];
  if (shape === '311') return [3, ...byGroup];
  if (shape === '221') return [2, ...byGroup];
  if (shape === '2111') return [1, ...byGroup];
  return [0, ...ranks];
}

export function compareValues(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? -1) - (b[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

function choose<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const [first, ...rest] = items;
  return [...choose(rest, k - 1).map((tail) => [first as T, ...tail]), ...choose(rest, k)];
}

/** How many of his own cards a player may use in each game. */
const FROM_HAND: Record<RefGame, number[]> = {
  texas: [0, 1, 2],
  pineapple: [0, 1, 2],
  'super-texas': [0, 1, 2],
  'omaha-4': [2],
  'omaha-5': [2],
  'omaha-4-double': [2],
  'omaha-5-double': [2],
};

/** The best five cards a player can make on one board by the rule of the game. */
export function bestValue(game: RefGame, cards: readonly RefCard[], board: readonly RefCard[]): number[] {
  if (board.length !== 5) throw new Error('a showdown needs a full board');
  let best: number[] | null = null;
  for (const own of FROM_HAND[game]) {
    for (const mine of choose(cards, own)) {
      for (const shared of choose(board, 5 - own)) {
        const value = valueOfFive([...mine, ...shared]);
        if (best === null || compareValues(value, best) > 0) best = value;
      }
    }
  }
  if (best === null) throw new Error('no hand can be made');
  return best;
}

// ---------------------------------------------------------------------------
// The chips
// ---------------------------------------------------------------------------

/**
 * One pot between the winners of its results (boards or runs): every result is
 * worth an equal part, shared equally by its winners; whole chips, the odd
 * ones one by one starting with the winner closest to the dealer.
 */
export function sharePot(amount: number, results: readonly number[][], order: readonly number[]): Map<number, number> {
  const everyone = order.filter((seat) => results.some((winners) => winners.includes(seat)));
  // amount / results.length / winners of the result, over a common denominator.
  const denominator = results.reduce((product, winners) => product * winners.length, results.length);
  const paid = new Map<number, number>();
  let given = 0;
  for (const seat of everyone) {
    let numerator = 0;
    results.forEach((winners, r) => {
      if (!winners.includes(seat)) return;
      numerator += results.reduce((product, others, j) => (j === r ? product : product * others.length), 1);
    });
    const part = Math.floor((amount * numerator) / denominator);
    paid.set(seat, part);
    given += part;
  }
  let odd = amount - given;
  if (odd < 0 || odd >= Math.max(1, everyone.length)) throw new Error(`odd chips out of range: ${odd} among ${everyone.length}`);
  for (const seat of everyone) {
    if (odd === 0) break;
    paid.set(seat, (paid.get(seat) ?? 0) + 1);
    odd -= 1;
  }
  return paid;
}

export function settleReference(hand: RefHand): RefSettlement {
  const put = new Map(hand.seats.map((seat) => [seat.seat, seat.committed]));
  const live = hand.seats.filter((seat) => !seat.folded);
  if (live.length === 0) throw new Error('nobody is left in the hand');

  // The uncalled part of the largest bet goes back before any pot is made.
  let returned: RefSettlement['returned'] = null;
  const sorted = [...hand.seats].sort((a, b) => b.committed - a.committed);
  const top = sorted[0] as RefSeat;
  const second = sorted[1]?.committed ?? 0;
  if (top.committed > second) {
    returned = { seat: top.seat, amount: top.committed - second };
    put.set(top.seat, second);
  }

  // The levels are what the players still in have put in; a pot takes from everyone up to its level.
  const levels = [...new Set(live.map((seat) => put.get(seat.seat) as number))].filter((level) => level > 0).sort((a, b) => a - b);
  const pots: RefPot[] = [];
  let below = 0;
  for (const level of levels) {
    let amount = 0;
    for (const seat of hand.seats) {
      const chips = put.get(seat.seat) as number;
      amount += Math.min(chips, level) - Math.min(chips, below);
    }
    const contenders = hand.order.filter((seat) => live.some((entry) => entry.seat === seat && (put.get(seat) as number) >= level));
    pots.push({ amount, contenders, paid: new Map() });
    below = level;
  }
  const inPots = pots.reduce((sum, pot) => sum + pot.amount, 0);
  const all = [...put.values()].reduce((sum, chips) => sum + chips, 0);
  if (inPots !== all) throw new Error(`chips outside every pot: ${all - inPots}`);
  if (hand.dead > 0) {
    if (pots[0] === undefined) throw new Error('chips for time and no pot to put them in');
    pots[0].amount += hand.dead;
  }

  for (const pot of pots) {
    if (pot.contenders.length === 1) {
      pot.paid.set(pot.contenders[0] as number, pot.amount);
      continue;
    }
    if (hand.boards.length === 0) throw new Error('a contested pot and no board to decide it');
    const results = hand.boards.map((board) => {
      const values = pot.contenders.map((seat) => {
        const cards = (hand.seats.find((entry) => entry.seat === seat) as RefSeat).cards;
        return { seat, value: bestValue(hand.game, cards, board) };
      });
      const best = values.reduce((a, b) => (compareValues(b.value, a.value) > 0 ? b : a)).value;
      return values.filter((entry) => compareValues(entry.value, best) === 0).map((entry) => entry.seat);
    });
    pot.paid = sharePot(pot.amount, results, hand.order);
  }

  const received = new Map<number, number>(hand.seats.map((seat) => [seat.seat, 0]));
  if (returned !== null) received.set(returned.seat, (received.get(returned.seat) ?? 0) + returned.amount);
  for (const pot of pots) for (const [seat, chips] of pot.paid) received.set(seat, (received.get(seat) ?? 0) + chips);
  return { returned, pots, received };
}
