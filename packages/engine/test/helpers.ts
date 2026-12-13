/**
 * Shared test helpers: building hands from readable card lists and running
 * them from short action strings like "3 raise 30" or "1 fold".
 */

import {
  act,
  cardFromString,
  cardToString,
  dealLayout,
  dealOrder,
  replayHand,
  type ActResult,
  type Card,
  type HandAction,
  type HandSetup,
  type HandState,
  type SeatAmount,
} from '../src/index.js';

export const cardsOf = (text: string): Card[] =>
  text.trim() === '' ? [] : text.trim().split(/\s+/).map(cardFromString);

export const names = (cards: readonly Card[]): string => cards.map(cardToString).join(' ');

/**
 * A 52-card deck that deals the given hole cards and board, wherever the
 * deal order puts them. Every other position gets the lowest unused card.
 */
export function deckFor(order: readonly number[], holes: Record<number, string>, board: string): Card[] {
  const layout = dealLayout('texas', order.length);
  const deck: Array<Card | undefined> = new Array<Card | undefined>(52).fill(undefined);
  const used = new Set<Card>();
  const place = (index: number, card: Card): void => {
    if (used.has(card)) throw new Error(`card ${cardToString(card)} is used twice`);
    deck[index] = card;
    used.add(card);
  };
  order.forEach((seat, position) => {
    const hole = holes[seat];
    if (hole === undefined) return;
    cardsOf(hole).forEach((card, k) => place(layout.hole[position]?.[k] as number, card));
  });
  cardsOf(board).forEach((card, k) => place(layout.boards[0]?.[k] as number, card));
  let next = 0;
  for (let i = 0; i < 52; i += 1) {
    if (deck[i] !== undefined) continue;
    while (used.has(next)) next += 1;
    place(i, next);
  }
  return deck as Card[];
}

export interface TableSpec {
  /** [seat, stack] pairs. */
  players: Array<[number, number]>;
  button: number;
  blinds?: [number, number];
  holes?: Record<number, string>;
  board?: string;
}

export function table(spec: TableSpec): HandSetup {
  const [smallBlind, bigBlind] = spec.blinds ?? [5, 10];
  const order = dealOrder(
    spec.players.map(([seat]) => seat),
    spec.button,
  );
  return {
    variant: 'texas',
    button: spec.button,
    smallBlind,
    bigBlind,
    players: spec.players.map(([seat, stack]) => ({ seat, stack })),
    deck: deckFor(order, spec.holes ?? {}, spec.board ?? ''),
  };
}

/** "3 raise 30", "1 call", "2 check", "4 fold". */
export function parseAction(text: string): HandAction {
  const [seatText, type, amount] = text.trim().split(/\s+/);
  const seat = Number(seatText);
  if (type === 'raise') return { seat, type: 'raise', to: Number(amount) };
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
