/**
 * The seven game variants the table can deal, and what makes each one:
 * cards per player, boards, the pineapple discard, how many of a player's
 * own cards a hand may use, and the betting limit.
 */

export const VARIANT_IDS = [
  'texas',
  'super-texas',
  'pineapple',
  'omaha-4',
  'omaha-5',
  'omaha-4-double',
  'omaha-5-double',
] as const;

export type VariantId = (typeof VARIANT_IDS)[number];

export type BettingLimit = 'no-limit' | 'pot-limit';

export interface VariantSpec {
  /** Cards dealt to each player, the pineapple card to be discarded included. */
  readonly holeCards: number;
  /** Community boards: two for 4-2 and 5-2. */
  readonly boards: 1 | 2;
  /** Cards each player throws away after the flop, before the flop betting. */
  readonly discards: 0 | 1;
  /** How many of the player's own cards a five-card hand may use. */
  readonly fromHole: { readonly min: number; readonly max: number };
  readonly limit: BettingLimit;
}

const ANY = { min: 0, max: 2 } as const;
const EXACTLY_TWO = { min: 2, max: 2 } as const;

export const VARIANTS: Readonly<Record<VariantId, VariantSpec>> = {
  texas: { holeCards: 2, boards: 1, discards: 0, fromHole: ANY, limit: 'no-limit' },
  // Three cards, at most two of them in the hand.
  'super-texas': { holeCards: 3, boards: 1, discards: 0, fromHole: ANY, limit: 'no-limit' },
  // Three cards, one thrown away: then texas with the two kept.
  pineapple: { holeCards: 3, boards: 1, discards: 1, fromHole: ANY, limit: 'no-limit' },
  'omaha-4': { holeCards: 4, boards: 1, discards: 0, fromHole: EXACTLY_TWO, limit: 'pot-limit' },
  'omaha-5': { holeCards: 5, boards: 1, discards: 0, fromHole: EXACTLY_TWO, limit: 'pot-limit' },
  'omaha-4-double': { holeCards: 4, boards: 2, discards: 0, fromHole: EXACTLY_TWO, limit: 'pot-limit' },
  'omaha-5-double': { holeCards: 5, boards: 2, discards: 0, fromHole: EXACTLY_TWO, limit: 'pot-limit' },
};

export function isVariantId(value: unknown): value is VariantId {
  return typeof value === 'string' && (VARIANT_IDS as readonly string[]).includes(value);
}
