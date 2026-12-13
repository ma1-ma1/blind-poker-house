/**
 * Shared test helpers: building hands from readable card lists and running
 * them from short action strings like "3 raise 30", "1 fold", "2 discard Ah"
 * or "1 twice yes".
 */

import {
  act,
  cardFromString,
  cardToString,
  cardsNeeded,
  dealLayout,
  dealOrder,
  replayHand,
  type ActResult,
  type Card,
  type HandAction,
  type HandSetup,
  type HandState,
  type SeatAmount,
  type VariantId,
} from '../src/index.js';

export const cardsOf = (text: string): Card[] =>
  text.trim() === '' ? [] : text.trim().split(/\s+/).map(cardFromString);

export const names = (cards: readonly Card[]): string => cards.map(cardToString).join(' ');

/**
 * A 52-card deck that deals the given hole cards and boards wherever the deal
 * order puts them. `after` goes right after the last board card, where a
 * second run takes its cards from. Every other position gets the lowest
 * unused card.
 */
export function deckFor(
  variant: VariantId,
  order: readonly number[],
  holes: Record<number, string>,
  boards: readonly string[],
  after = '',
): Card[] {
  const layout = dealLayout(variant, order.length);
  const deck: Array<Card | undefined> = new Array<Card | undefined>(52).fill(undefined);
  const used = new Set<Card>();
  const place = (index: number, card: Card): void => {
    if (used.has(card)) throw new Error(`card ${cardToString(card)} is used twice`);
    if (deck[index] !== undefined) throw new Error(`deck position ${index} is filled twice`);
    deck[index] = card;
    used.add(card);
  };
  order.forEach((seat, position) => {
    const hole = holes[seat];
    if (hole === undefined) return;
    cardsOf(hole).forEach((card, k) => place(layout.hole[position]?.[k] as number, card));
  });
  boards.forEach((board, b) => {
    cardsOf(board).forEach((card, k) => place(layout.boards[b]?.[k] as number, card));
  });
  const start = cardsNeeded(variant, order.length);
  cardsOf(after).forEach((card, k) => place(start + k, card));
  let next = 0;
  for (let i = 0; i < 52; i += 1) {
    if (deck[i] !== undefined) continue;
    while (used.has(next)) next += 1;
    place(i, next);
  }
  return deck as Card[];
}

export interface TableSpec {
  variant?: VariantId;
  /** [seat, stack] pairs. */
  players: Array<[number, number]>;
  button: number;
  blinds?: [number, number];
  holes?: Record<number, string>;
  /** The first board. */
  board?: string;
  /** Every board, for two-board games. */
  boards?: string[];
  /** Cards right after the boards: the fresh cards of a second run. */
  after?: string;
  bombPot?: number;
  runItTwice?: boolean;
}

export function table(spec: TableSpec): HandSetup {
  const variant = spec.variant ?? 'texas';
  const [smallBlind, bigBlind] = spec.blinds ?? [5, 10];
  const order = dealOrder(
    spec.players.map(([seat]) => seat),
    spec.button,
  );
  const boards = spec.boards ?? (spec.board === undefined ? [] : [spec.board]);
  return {
    variant,
    button: spec.button,
    smallBlind,
    bigBlind,
    players: spec.players.map(([seat, stack]) => ({ seat, stack })),
    deck: deckFor(variant, order, spec.holes ?? {}, boards, spec.after),
    ...(spec.bombPot === undefined ? {} : { bombPot: spec.bombPot }),
    ...(spec.runItTwice === undefined ? {} : { runItTwice: spec.runItTwice }),
  };
}

/** "3 raise 30", "1 call", "2 check", "4 fold", "2 discard Ah", "1 twice yes". */
export function parseAction(text: string): HandAction {
  const [seatText, type, argument] = text.trim().split(/\s+/);
  const seat = Number(seatText);
  if (type === 'raise') return { seat, type: 'raise', to: Number(argument) };
  if (type === 'discard') return { seat, type: 'discard', card: cardFromString(argument ?? '') };
  if (type === 'twice') return { seat, type: 'run-it-twice', agree: argument === 'yes' };
  if (type === 'fold' || type === 'check' || type === 'call') return { seat, type };
  throw new Error(`cannot read action "${text}"`);
}

export const attempt = (state: HandState, text: string): ActResult => act(state, parseAction(text));

export function step(state: HandState, text: string): HandState {
  const result = attempt(state, text);
  if (!result.ok) throw new Error(`${text}: ${result.error.code}: ${result.error.message}`);
  return result.state;
}

export const play = (setup: HandSetup, actions: readonly string[]): HandState =>
  replayHand(setup, actions.map(parseAction));

/** The same seats checking in turn, `streets` times: checks(3, 1, 2) = 1 check, 2 check, x3. */
export const checks = (streets: number, ...seats: number[]): string[] =>
  Array.from({ length: streets }, () => seats.map((seat) => `${seat} check`)).flat();

export const bySeat = (list: readonly SeatAmount[]): Record<number, number> =>
  Object.fromEntries(list.map(({ seat, amount }) => [seat, amount]));

export const stacks = (state: HandState): Record<number, number> =>
  Object.fromEntries(state.seats.map(({ seat, stack }) => [seat, stack]));

/** A small seeded generator, so random tests are repeatable. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
