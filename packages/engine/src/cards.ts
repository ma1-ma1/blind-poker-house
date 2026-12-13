/**
 * Card encoding.
 *
 * A card is an integer 0..51: rank = n % 13 (0 is a deuce, 12 is an ace),
 * suit = floor(n / 13) (0 clubs, 1 diamonds, 2 hearts, 3 spades).
 * As text: rank from `23456789TJQKA`, then suit from `cdhs`, e.g. `As`, `Td`.
 */

export type Card = number;

export const DECK_SIZE = 52;
export const RANK_CHARS = '23456789TJQKA';
export const SUIT_CHARS = 'cdhs';

const RANKS_PER_SUIT = RANK_CHARS.length;

function assertCard(card: number): void {
  if (!Number.isInteger(card) || card < 0 || card >= DECK_SIZE) {
    throw new RangeError(`not a card: ${card}`);
  }
}

/** 0 for a deuce up to 12 for an ace. */
export function rankOf(card: Card): number {
  assertCard(card);
  return card % RANKS_PER_SUIT;
}

/** 0 clubs, 1 diamonds, 2 hearts, 3 spades. */
export function suitOf(card: Card): number {
  assertCard(card);
  return Math.floor(card / RANKS_PER_SUIT);
}

export function cardToString(card: Card): string {
  return `${RANK_CHARS.charAt(rankOf(card))}${SUIT_CHARS.charAt(suitOf(card))}`;
}

export function cardFromString(text: string): Card {
  const rank = text.length === 2 ? RANK_CHARS.indexOf(text.charAt(0)) : -1;
  const suit = text.length === 2 ? SUIT_CHARS.indexOf(text.charAt(1)) : -1;
  if (rank < 0 || suit < 0) {
    throw new RangeError(`not a card: "${text}"`);
  }
  return suit * RANKS_PER_SUIT + rank;
}
