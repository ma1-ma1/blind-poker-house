/**
 * Independent deck verifier.
 *
 * This package must never import from @bph/engine. The deck algorithm is
 * written here a second time, from the specification alone, so that two
 * separate implementations agreeing on the same decks is part of the proof.
 */

/** Deck protocol this verifier understands. Kept as its own literal on purpose. */
export const SUPPORTED_DECK_PROTOCOL = 'bpt-deck-v1';
