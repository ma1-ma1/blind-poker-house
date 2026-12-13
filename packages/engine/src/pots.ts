/**
 * Pots and splitting, by specification 3 of the build plan.
 *
 * buildPots returns the uncalled part of the largest bet and cuts the rest
 * into a main pot and side pots by the distinct contributions of the players
 * still in. splitPot shares one pot among its winners in whole chips; odd
 * chips go one each to the winners closest to the dealer.
 */

export interface Contribution {
  readonly seat: number;
  /** Everything this player put in during the hand: c_p. */
  readonly amount: number;
  readonly folded: boolean;
}

export interface SeatAmount {
  seat: number;
  amount: number;
}

export interface Pot {
  amount: number;
  /** Players still in who can win this pot, in the order they were given. */
  contenders: number[];
}

export interface PotLayout {
  /** The part of the largest contribution nobody matched, given back before the pots. */
  returned: SeatAmount | null;
  /** Main pot first. */
  pots: Pot[];
}

function assertChips(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${what} must be a whole number of chips, got ${value}`);
  }
}

export function buildPots(contributions: readonly Contribution[]): PotLayout {
  const seats = new Set<number>();
  for (const { seat, amount } of contributions) {
    if (seats.has(seat)) throw new RangeError(`seat ${seat} is listed twice`);
    seats.add(seat);
    assertChips(amount, `contribution of seat ${seat}`);
  }
  if (!contributions.some((entry) => !entry.folded)) {
    throw new RangeError('nobody is left in the hand');
  }

  const amounts = contributions.map((entry) => entry.amount);
  const total = amounts.reduce((sum, amount) => sum + amount, 0);

  // Uncalled bet: whatever the single largest contribution has above the second largest.
  let top = 0;
  amounts.forEach((amount, index) => {
    if (amount > (amounts[top] as number)) top = index;
  });
  const second = Math.max(0, ...amounts.filter((_, index) => index !== top));
  let returned: SeatAmount | null = null;
  if ((amounts[top] as number) > second) {
    returned = { seat: (contributions[top] as Contribution).seat, amount: (amounts[top] as number) - second };
    amounts[top] = second;
  }

  // Levels: the distinct amounts of the players still in.
  const liveAmounts = contributions.flatMap((entry, index) => (entry.folded ? [] : [amounts[index] as number]));
  const levels = [...new Set(liveAmounts)].filter((level) => level > 0).sort((a, b) => a - b);

  const pots = levels.map((level, k) => {
    const below = k === 0 ? 0 : (levels[k - 1] as number);
    const amount = amounts.reduce((sum, paid) => sum + Math.min(paid, level) - Math.min(paid, below), 0);
    const contenders = contributions
      .filter((entry, index) => !entry.folded && (amounts[index] as number) >= level)
      .map((entry) => entry.seat);
    return { amount, contenders };
  });

  const accounted = pots.reduce((sum, pot) => sum + pot.amount, 0) + (returned?.amount ?? 0);
  if (accounted !== total) {
    throw new RangeError('chips above every player still in: no real hand ends like this');
  }
  return { returned, pots };
}

/**
 * Shares one pot among its winners. `closeness` lists the seats clockwise from
 * the first seat left of the button to the button: odd chips go in that order.
 * The result follows the same order.
 */
export function splitPot(amount: number, winners: readonly number[], closeness: readonly number[]): SeatAmount[] {
  return splitByResults(amount, [winners], closeness);
}

/**
 * Shares one pot that has several results: two boards, or two runs. Each
 * result gets an equal part of the pot, shared equally among its winners.
 * In whole chips, by the plan's formula: for winner counts w_1..w_k,
 * D = k * w_1 * ... * w_k, a player's numerator is the sum over the results
 * he won of the product of the other results' winner counts, and he gets
 * floor(amount * numerator / D). The chips left over (fewer than the winners)
 * go one each to the winners closest to the dealer, in `closeness` order.
 */
export function splitByResults(
  amount: number,
  results: ReadonlyArray<readonly number[]>,
  closeness: readonly number[],
): SeatAmount[] {
  assertChips(amount, 'pot');
  if (results.length === 0) throw new RangeError('a pot needs at least one result');
  for (const winners of results) {
    if (winners.length === 0) throw new RangeError('every result needs a winner');
    if (new Set(winners).size !== winners.length) throw new RangeError('a winner is listed twice');
    for (const seat of winners) {
      if (!closeness.includes(seat)) throw new RangeError(`winner ${seat} is not in the seating order`);
    }
  }

  const counts = results.map((winners) => winners.length);
  const denominator = results.length * counts.reduce((product, count) => product * count, 1);
  const ordered = closeness.filter((seat) => results.some((winners) => winners.includes(seat)));
  const shares = ordered.map((seat) => {
    const numerator = results.reduce(
      (sum, winners, r) =>
        winners.includes(seat) ? sum + counts.reduce((product, count, j) => (j === r ? product : product * count), 1) : sum,
      0,
    );
    return { seat, amount: Math.floor((amount * numerator) / denominator) };
  });

  let oddChips = amount - shares.reduce((sum, share) => sum + share.amount, 0);
  for (const share of shares) {
    if (oddChips === 0) break;
    share.amount += 1;
    oddChips -= 1;
  }
  return shares;
}
