/**
 * The seven game variants the table can deal.
 *
 * Only what the deal needs lives here for now: how many cards each player
 * gets and how many boards come out. Betting limits, the pineapple discard
 * and hand-ranking rules join in later stages.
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

export interface VariantSpec {
  /** Cards dealt to each player. A pineapple discard does not change this. */
  readonly holeCards: number;
  /** Community boards: two for 4-2 and 5-2. */
  readonly boards: 1 | 2;
}

export const VARIANTS: Readonly<Record<VariantId, VariantSpec>> = {
  texas: { holeCards: 2, boards: 1 },
  'super-texas': { holeCards: 3, boards: 1 },
  pineapple: { holeCards: 3, boards: 1 },
  'omaha-4': { holeCards: 4, boards: 1 },
  'omaha-5': { holeCards: 5, boards: 1 },
  'omaha-4-double': { holeCards: 4, boards: 2 },
  'omaha-5-double': { holeCards: 5, boards: 2 },
};

export function isVariantId(value: unknown): value is VariantId {
  return typeof value === 'string' && (VARIANT_IDS as readonly string[]).includes(value);
}
