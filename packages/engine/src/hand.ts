/**
 * One hand of no-limit Texas hold'em as pure functions.
 *
 * startHand(setup) deals the cards from the given deck and posts the blinds.
 * act(state, action) applies one player action and moves the hand on by
 * itself: to the next player, the next street, the automatic run-out when
 * nobody can bet any more, and the showdown. Nothing here keeps time or
 * draws randomness, and act never changes the state it is given: the state
 * after a list of actions is a function of the setup and that list alone
 * (replayHand). A hand's log is therefore its setup plus accepted actions.
 */

import { DECK_SIZE, type Card } from './cards.js';
import { dealLayout, dealOrder } from './deal.js';
import { bestFive, type HandCategory } from './hands.js';
import { buildPots, splitPot, type SeatAmount } from './pots.js';
import { isVariantId, type VariantId } from './variants.js';

export type Street = 'preflop' | 'flop' | 'turn' | 'river';

const NEXT_STREET: Readonly<Record<Street, Street | null>> = {
  preflop: 'flop',
  flop: 'turn',
  turn: 'river',
  river: null,
};

/** Board cards out once a street is dealt. */
const BOARD_CARDS: Readonly<Record<Street, number>> = { preflop: 0, flop: 3, turn: 4, river: 5 };

export interface HandSetup {
  readonly variant: VariantId;
  /** Seat of the button. It must be dealt in. */
  readonly button: number;
  readonly smallBlind: number;
  readonly bigBlind: number;
  /** Everyone dealt in, in any order. Every stack is at least one chip. */
  readonly players: ReadonlyArray<{ readonly seat: number; readonly stack: number }>;
  /** The hand's deck: 52 cards, index 0 dealt first. */
  readonly deck: readonly Card[];
}

export interface SeatState {
  seat: number;
  /** Chips behind, not yet put in. */
  stack: number;
  /** Chips put in on the current street. */
  bet: number;
  /** Chips put in over the whole hand: c_p of the pot rules. */
  committed: number;
  folded: boolean;
  allIn: boolean;
  /** Has acted on this street. Posting a blind is not acting. */
  acted: boolean;
  /** The street's bet to match right after this player's last action on it. */
  actedLevel: number;
  hole: Card[];
}

export type HandAction =
  | { readonly seat: number; readonly type: 'fold' }
  | { readonly seat: number; readonly type: 'check' }
  | { readonly seat: number; readonly type: 'call' }
  /** Bet or raise to this total for the street; a bet is a raise from zero. */
  | { readonly seat: number; readonly type: 'raise'; readonly to: number };

export interface HistoryEntry {
  street: Street;
  seat: number;
  type: 'small-blind' | 'big-blind' | 'fold' | 'check' | 'call' | 'bet' | 'raise';
  /** Chips this entry put in. */
  amount: number;
  /** The seat's bet on the street afterwards. */
  to: number;
  allIn: boolean;
}

export interface PotResult {
  amount: number;
  /** In deal order. */
  contenders: number[];
  /** In deal order. */
  winners: number[];
  /** What each winner gets, in deal order: odd chips to the first. */
  shares: SeatAmount[];
  /** False when a single contender took the pot without a showdown. */
  showdown: boolean;
}

export interface ShowdownHand {
  seat: number;
  category: HandCategory;
  score: number;
  /** The five cards that play, most significant first. */
  cards: Card[];
}

export interface HandResult {
  /** Everyone else folded: no showdown and no cards turned up. */
  wonByFold: boolean;
  returned: SeatAmount | null;
  /** Main pot first. */
  pots: PotResult[];
  /** Best hand of everyone still in at the showdown, in deal order; empty when won by a fold. */
  hands: ShowdownHand[];
  /** Seats whose cards are turned face up, in deal order. */
  shown: number[];
  /** Final stack minus starting stack, every seat, in deal order. */
  net: SeatAmount[];
}

export interface HandState {
  setup: HandSetup;
  /** Seats in deal order: first to the left of the button, the button last. */
  order: number[];
  /** One entry per seat, in deal order. */
  seats: SeatState[];
  street: Street;
  board: Card[];
  /** The bet to match on this street. */
  level: number;
  /** The last full raise on this street: a raise must add at least this. */
  minRaise: number;
  /** Seat to act, or null once the hand is over. */
  toAct: number | null;
  history: HistoryEntry[];
  result: HandResult | null;
}

export interface LegalActions {
  seat: number;
  /** Folding is always allowed. */
  canCheck: boolean;
  /** Chips a call puts in; 0 when there is nothing to call. Never more than the stack. */
  call: number;
  /** Street totals a raise may go to, or null when this player may not raise. */
  raise: { min: number; max: number } | null;
}

export type ActErrorCode =
  | 'hand-over'
  | 'bad-action'
  | 'not-your-turn'
  | 'cannot-check'
  | 'nothing-to-call'
  | 'cannot-raise'
  | 'bad-amount';

export interface ActError {
  code: ActErrorCode;
  message: string;
}

export type ActResult = { ok: true; state: HandState } | { ok: false; error: ActError };

function must<T>(value: T | null | undefined, what: string): T {
  if (value === undefined || value === null) throw new Error(`internal error: no ${what}`);
  return value;
}

// ---------------------------------------------------------------------------
// Starting a hand
// ---------------------------------------------------------------------------

function validateSetup(setup: HandSetup): void {
  if (!isVariantId(setup.variant)) throw new RangeError(`unknown variant: ${String(setup.variant)}`);
  if (setup.variant !== 'texas') throw new RangeError(`${setup.variant} is not dealt yet: only texas so far`);

  const { smallBlind, bigBlind } = setup;
  if (!Number.isSafeInteger(smallBlind) || !Number.isSafeInteger(bigBlind) || smallBlind < 1 || smallBlind > bigBlind) {
    throw new RangeError(`blinds must be whole chips with 1 <= small <= big, got ${smallBlind}/${bigBlind}`);
  }

  if (!Array.isArray(setup.players) || setup.players.length < 2) {
    throw new RangeError('a hand needs at least two players');
  }
  let chips = 0;
  for (const { seat, stack } of setup.players) {
    if (!Number.isSafeInteger(stack) || stack < 1) {
      throw new RangeError(`seat ${seat}: a stack must be a positive whole number of chips`);
    }
    chips += stack;
  }
  if (!Number.isSafeInteger(chips)) throw new RangeError('too many chips at the table');
  if (!setup.players.some((player) => player.seat === setup.button)) {
    throw new RangeError(`the button seat ${setup.button} is not dealt in`);
  }

  const { deck } = setup;
  const isCard = (card: unknown): boolean => Number.isInteger(card) && (card as number) >= 0 && (card as number) < DECK_SIZE;
  if (!Array.isArray(deck) || deck.length !== DECK_SIZE || !deck.every(isCard) || new Set(deck).size !== DECK_SIZE) {
    throw new RangeError('the deck must be the 52 cards 0..51, each once');
  }
}

export function startHand(setup: HandSetup): HandState {
  validateSetup(setup);
  // dealOrder rejects repeated or malformed seats, dealLayout a game that does not fit the deck.
  const order = dealOrder(
    setup.players.map((player) => player.seat),
    setup.button,
  );
  const layout = dealLayout(setup.variant, order.length);
  const stackOf = new Map(setup.players.map((player) => [player.seat, player.stack]));

  const state: HandState = {
    setup: {
      variant: setup.variant,
      button: setup.button,
      smallBlind: setup.smallBlind,
      bigBlind: setup.bigBlind,
      players: setup.players.map(({ seat, stack }) => ({ seat, stack })),
      deck: [...setup.deck],
    },
    order,
    seats: order.map((seat, position) => ({
      seat,
      stack: must(stackOf.get(seat), 'stack'),
      bet: 0,
      committed: 0,
      folded: false,
      allIn: false,
      acted: false,
      actedLevel: 0,
      hole: must(layout.hole[position], 'hole cards').map((index) => must(setup.deck[index], 'card')),
    })),
    street: 'preflop',
    board: [],
    // The full big blind is the bet to match even when the big blind is all-in for less.
    level: setup.bigBlind,
    minRaise: setup.bigBlind,
    toAct: null,
    history: [],
    result: null,
  };

  // Heads-up the button posts the small blind; otherwise the two seats after the button.
  const headsUp = order.length === 2;
  const smallIndex = headsUp ? 1 : 0;
  const bigIndex = headsUp ? 0 : 1;
  post(state, smallIndex, setup.smallBlind, 'small-blind');
  post(state, bigIndex, setup.bigBlind, 'big-blind');
  proceed(state, bigIndex + 1);
  return state;
}

function pay(seat: SeatState, amount: number): void {
  seat.stack -= amount;
  seat.bet += amount;
  seat.committed += amount;
  if (seat.stack === 0) seat.allIn = true;
}

function record(state: HandState, seat: SeatState, type: HistoryEntry['type'], amount: number): void {
  state.history.push({ street: state.street, seat: seat.seat, type, amount, to: seat.bet, allIn: seat.allIn });
}

function post(state: HandState, index: number, blind: number, type: 'small-blind' | 'big-blind'): void {
  const seat = must(state.seats[index], 'blind seat');
  const amount = Math.min(blind, seat.stack);
  pay(seat, amount);
  record(state, seat, type, amount);
}

// ---------------------------------------------------------------------------
// Whose turn, and moving the hand on
// ---------------------------------------------------------------------------

const canAct = (seat: SeatState): boolean => !seat.folded && !seat.allIn;

/** The next seat that has to act, searching clockwise from `from`, or null if the round is over. */
function nextToAct(state: HandState, from: number): SeatState | null {
  const actors = state.seats.filter(canAct);
  if (actors.length === 0) return null;
  if (actors.length === 1) {
    // Alone with chips: he acts only if there is something to call.
    const only = actors[0] as SeatState;
    const highest = Math.max(0, ...state.seats.filter((seat) => !seat.folded && seat !== only).map((seat) => seat.bet));
    return only.bet < highest ? only : null;
  }
  const n = state.seats.length;
  for (let k = 0; k < n; k += 1) {
    const seat = state.seats[(from + k) % n] as SeatState;
    if (canAct(seat) && (!seat.acted || seat.bet < state.level)) return seat;
  }
  return null;
}

function openStreet(state: HandState, street: Street): void {
  state.street = street;
  state.level = 0;
  state.minRaise = state.setup.bigBlind;
  for (const seat of state.seats) {
    seat.bet = 0;
    seat.acted = false;
    seat.actedLevel = 0;
  }
  const board = must(dealLayout(state.setup.variant, state.seats.length).boards[0], 'board');
  state.board = board.slice(0, BOARD_CARDS[street]).map((index) => must(state.setup.deck[index], 'board card'));
}

/** After an action (or the blinds): find who acts next, or end the round and move on. */
function proceed(state: HandState, from: number): void {
  const next = nextToAct(state, from);
  if (next !== null) {
    state.toAct = next.seat;
    return;
  }
  state.toAct = null;
  const bettors = state.seats.filter(canAct).length;
  const following = NEXT_STREET[state.street];
  if (bettors >= 2 && following !== null) {
    openStreet(state, following);
    proceed(state, 0);
    return;
  }
  // Nobody can bet any more: the rest of the board comes out, then the showdown.
  for (let street = NEXT_STREET[state.street]; street !== null; street = NEXT_STREET[street]) {
    openStreet(state, street);
  }
  settle(state, true);
}

// ---------------------------------------------------------------------------
// The end of the hand
// ---------------------------------------------------------------------------

function settle(state: HandState, showdown: boolean): void {
  state.toAct = null;
  const { returned, pots } = buildPots(
    state.seats.map(({ seat, committed, folded }) => ({ seat, amount: committed, folded })),
  );
  const live = state.seats.filter((seat) => !seat.folded);

  const hands: ShowdownHand[] = showdown
    ? live.map(({ seat, hole }) => {
        const value = bestFive([...hole, ...state.board]);
        return { seat, category: value.category, score: value.score, cards: value.cards };
      })
    : [];
  const scoreOf = new Map(hands.map((hand) => [hand.seat, hand.score]));

  const results: PotResult[] = pots.map(({ amount, contenders }) => {
    const contested = contenders.length > 1;
    let winners = contenders;
    if (contested) {
      const top = Math.max(...contenders.map((seat) => must(scoreOf.get(seat), 'score')));
      winners = contenders.filter((seat) => scoreOf.get(seat) === top);
    }
    return { amount, contenders, winners, shares: splitPot(amount, winners, state.order), showdown: contested };
  });

  const seatOf = (seat: number): SeatState => must(state.seats.find((entry) => entry.seat === seat), `seat ${seat}`);
  if (returned !== null) seatOf(returned.seat).stack += returned.amount;
  for (const pot of results) {
    for (const share of pot.shares) seatOf(share.seat).stack += share.amount;
  }

  // An all-in still in means the betting ended with an all-in call: every hand is turned up.
  // Otherwise only hands that won a contested pot are.
  let shown: number[] = [];
  if (showdown) {
    shown = live.some((seat) => seat.allIn)
      ? live.map((seat) => seat.seat)
      : state.order.filter((seat) => results.some((pot) => pot.showdown && pot.winners.includes(seat)));
  }

  const startOf = new Map(state.setup.players.map((player) => [player.seat, player.stack]));
  state.result = {
    wonByFold: !showdown,
    returned,
    pots: results,
    hands,
    shown,
    net: state.seats.map((seat) => ({ seat: seat.seat, amount: seat.stack - must(startOf.get(seat.seat), 'start stack') })),
  };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** What the player to act may do, or null when the hand is over. */
export function legalActions(state: HandState): LegalActions | null {
  if (state.result !== null || state.toAct === null) return null;
  const seat = must(
    state.seats.find((entry) => entry.seat === state.toAct),
    'seat to act',
  );
  const owed = Math.max(0, state.level - seat.bet);
  const call = Math.min(owed, seat.stack);
  // Raising needs someone left who could answer it, chips beyond a call, and an open round:
  // either this player has not acted on the street yet, or the bet has gone up by at least a
  // full raise since he did. A short all-in alone does not reopen it.
  const someoneCanAnswer = state.seats.some((other) => other !== seat && canAct(other));
  const reopened = !seat.acted || state.level - seat.actedLevel >= state.minRaise;
  const max = seat.bet + seat.stack;
  const raise =
    someoneCanAnswer && reopened && seat.stack > owed ? { min: Math.min(state.level + state.minRaise, max), max } : null;
  return { seat: seat.seat, canCheck: owed === 0, call, raise };
}

function isAction(value: unknown): value is HandAction {
  if (typeof value !== 'object' || value === null) return false;
  const { seat, type, to } = value as Record<string, unknown>;
  if (typeof seat !== 'number' || !Number.isSafeInteger(seat)) return false;
  if (type === 'fold' || type === 'check' || type === 'call') return true;
  return type === 'raise' && typeof to === 'number';
}

const refuse = (code: ActErrorCode, message: string): ActResult => ({ ok: false, error: { code, message } });

export function act(state: HandState, action: HandAction): ActResult {
  if (state.result !== null || state.toAct === null) return refuse('hand-over', 'the hand is over');
  if (!isAction(action)) {
    return refuse('bad-action', 'an action is a seat and a type: fold, check, call, or raise with a "to" amount');
  }
  if (action.seat !== state.toAct) return refuse('not-your-turn', `seat ${state.toAct} is to act, not seat ${action.seat}`);

  const legal = must(legalActions(state), 'legal actions');
  if (action.type === 'check' && !legal.canCheck) return refuse('cannot-check', `there are ${legal.call} chips to call`);
  if (action.type === 'call' && legal.call === 0) return refuse('nothing-to-call', 'there is nothing to call: check instead');
  if (action.type === 'raise') {
    if (legal.raise === null) return refuse('cannot-raise', 'raising is not allowed here');
    const { min, max } = legal.raise;
    if (!Number.isSafeInteger(action.to) || action.to < min || action.to > max) {
      return refuse('bad-amount', `raise to a whole number of chips from ${min} to ${max}`);
    }
  }

  const next = structuredClone(state);
  const index = next.seats.findIndex((entry) => entry.seat === action.seat);
  const seat = must(next.seats[index], 'acting seat');

  switch (action.type) {
    case 'fold':
      seat.folded = true;
      record(next, seat, 'fold', 0);
      if (next.seats.filter((entry) => !entry.folded).length === 1) {
        settle(next, false);
        return { ok: true, state: next };
      }
      break;
    case 'check':
      record(next, seat, 'check', 0);
      break;
    case 'call':
      pay(seat, legal.call);
      record(next, seat, 'call', legal.call);
      break;
    case 'raise': {
      const type = next.level === 0 ? 'bet' : 'raise';
      const increment = action.to - next.level;
      // A full raise sets the new minimum; a short all-in raises the bet but not the minimum.
      if (increment >= next.minRaise) next.minRaise = increment;
      next.level = action.to;
      const amount = action.to - seat.bet;
      pay(seat, amount);
      record(next, seat, type, amount);
      break;
    }
  }
  seat.acted = true;
  seat.actedLevel = next.level;
  proceed(next, index + 1);
  return { ok: true, state: next };
}

/** The state after playing `actions` from `setup`. Throws on the first refused action. */
export function replayHand(setup: HandSetup, actions: readonly HandAction[]): HandState {
  let state = startHand(setup);
  actions.forEach((action, index) => {
    const result = act(state, action);
    if (!result.ok) {
      throw new Error(`action ${index + 1} (${JSON.stringify(action)}) refused: ${result.error.message}`);
    }
    state = result.state;
  });
  return state;
}
