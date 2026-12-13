/**
 * Deal order: which deck index goes where.
 *
 * Cards come off the deck from index 0 upwards, with no burn cards. Players
 * are dealt one card at a time around the table, then the boards come out.
 * Every position is fixed by the variant and the number of players alone:
 * folds and discards never move a later card.
 */

import { DECK_SIZE } from './cards.js';
import { VARIANTS, isVariantId, type VariantId, type VariantSpec } from './variants.js';

/** Flop (3), turn, river. */
export const BOARD_CARDS = 5;
const FLOP_CARDS = 3;

/** The street on which the last bet of an all-in hand was called. */
export type AllInStreet = 'preflop' | 'flop' | 'turn';

/** How many cards of the first board are already out, and so shared by both runs. */
const SHARED_BOARD_CARDS: Readonly<Record<AllInStreet, number>> = {
  preflop: 0,
  flop: 3,
  turn: 4,
};

export interface DealLayout {
  /** hole[p]: deck indices of the p-th player in deal order, in the order received. */
  readonly hole: number[][];
  /** boards[b]: five deck indices of board b: flop (3), turn, river. */
  readonly boards: number[][];
}

function specOf(variant: VariantId): VariantSpec {
  if (!isVariantId(variant)) {
    throw new RangeError(`unknown variant: ${String(variant)}`);
  }
  return VARIANTS[variant];
}

function assertPlayers(players: number): void {
  if (!Number.isInteger(players) || players < 2) {
    throw new RangeError(`a hand needs at least two players, got ${players}`);
  }
}

/** Cards a full hand takes: players x hole cards + 5 per board. */
export function cardsNeeded(variant: VariantId, players: number): number {
  const spec = specOf(variant);
  return players * spec.holeCards + BOARD_CARDS * spec.boards;
}

export function fitsDeck(variant: VariantId, players: number): boolean {
  return cardsNeeded(variant, players) <= DECK_SIZE;
}

/** The most players the deck can serve in this variant. */
export function maxPlayers(variant: VariantId): number {
  const spec = specOf(variant);
  return Math.floor((DECK_SIZE - BOARD_CARDS * spec.boards) / spec.holeCards);
}

/**
 * Seats in the order they are dealt: clockwise, starting with the first seat
 * to the left of the button. Seat numbers grow clockwise. The button seat
 * need not be in the hand; if it is, it gets the last card.
 */
export function dealOrder(seats: readonly number[], button: number): number[] {
  for (const seat of [...seats, button]) {
    if (!Number.isSafeInteger(seat) || seat < 0) {
      throw new RangeError(`bad seat number: ${seat}`);
    }
  }
  if (new Set(seats).size !== seats.length) {
    throw new RangeError('a seat is listed twice');
  }
  const clockwise = [...seats].sort((a, b) => a - b);
  const afterButton = clockwise.filter((seat) => seat > button);
  const upToButton = clockwise.filter((seat) => seat <= button);
  return [...afterButton, ...upToButton];
}

/** Deck positions of every card of a hand. Throws if the game does not fit the deck. */
export function dealLayout(variant: VariantId, players: number): DealLayout {
  const spec = specOf(variant);
  assertPlayers(players);
  if (!fitsDeck(variant, players)) {
    throw new RangeError(
      `${variant} with ${players} players needs ${cardsNeeded(variant, players)} cards`,
    );
  }

  // One card to each player, then the second card to each, and so on.
  const hole = Array.from({ length: players }, (_, player) =>
    Array.from({ length: spec.holeCards }, (_, round) => round * players + player),
  );

  // Street by street across the boards: every flop, then every turn, then every river.
  const boards: number[][] = Array.from({ length: spec.boards }, () => []);
  let next = players * spec.holeCards;
  for (const streetCards of [FLOP_CARDS, 1, 1]) {
    for (const board of boards) {
      for (let card = 0; card < streetCards; card += 1) {
        board.push(next);
        next += 1;
      }
    }
  }

  return { hole, boards };
}

/**
 * Run it twice is offered only on one board and only when the deck still has
 * the cards for a second run after the first full board.
 */
export function canRunItTwice(variant: VariantId, players: number, allIn: AllInStreet): boolean {
  const spec = specOf(variant);
  assertPlayers(players);
  if (spec.boards !== 1) return false;
  const freshCards = BOARD_CARDS - SHARED_BOARD_CARDS[allIn];
  return cardsNeeded(variant, players) + freshCards <= DECK_SIZE;
}

/**
 * Deck indices of the second run's board. Cards already out before the all-in
 * are shared with the first run; the rest are the cards right after the last
 * card of the first full board, in street order.
 */
export function secondRunBoard(variant: VariantId, players: number, allIn: AllInStreet): number[] {
  if (!canRunItTwice(variant, players, allIn)) {
    throw new RangeError(`run it twice is not available: ${variant}, ${players} players, ${allIn}`);
  }
  const firstBoard = dealLayout(variant, players).boards[0] ?? [];
  const shared = firstBoard.slice(0, SHARED_BOARD_CARDS[allIn]);
  const afterFirstBoard = cardsNeeded(variant, players);
  const fresh = Array.from({ length: BOARD_CARDS - shared.length }, (_, i) => afterFirstBoard + i);
  return [...shared, ...fresh];
}
