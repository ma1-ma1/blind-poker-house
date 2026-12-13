/**
 * Game engine: pure logic with no I/O, timers or randomness of its own.
 * Everything it needs arrives as arguments.
 */

/** Label mixed into every deck derivation. Changing the algorithm means changing this. */
export const DECK_PROTOCOL = 'bpt-deck-v1';

/** The seven game variants the table can deal. */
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
