/**
 * One hand of any of the seven games, as pure functions.
 *
 * startHand(setup) deals the cards from the given deck and posts the blinds,
 * or the bombs of a bomb pot (then the hand starts on the flop). act(state,
 * action) applies one action and moves the hand on by itself: to the next
 * player, the next street, the pineapple discard after the flop, the offer to
 * run it twice once nobody can bet any more, the automatic run-out and the
 * showdown on one board, two boards or two runs.
 *
 * Nothing here keeps time or draws randomness, and act never changes the
 * state it is given: the state after a list of actions is a function of the
 * setup and that list alone (replayHand). A hand's log is therefore its setup
 * plus the accepted actions.
 */

import { DECK_SIZE, type Card } from './cards.js';
import { canRunItTwice, dealLayout, dealOrder, secondRunBoard, type AllInStreet } from './deal.js';
import { bestHand, type HandCategory } from './hands.js';
import { buildPots, splitByResults, type SeatAmount } from './pots.js';
import { VARIANTS, isVariantId, type VariantId, type VariantSpec } from './variants.js';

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
  /** A bomb pot: everyone puts in this many chips instead of blinds, and the hand starts on the flop. */
  readonly bombPot?: number;
  /** Offer to run it twice when nobody can bet any more. Off unless set. */
  readonly runItTwice?: boolean;
  /**
   * The straddle (stage D5): the first player after the big blind puts in two big blinds blind, before the cards. He
   * acts last before the flop, with the option, as the big blind does; the bet to call is 2 BB, a raise goes to 4 BB
   * at least. Only with blinds, at least three players, and a stack of more than two big blinds.
   */
  readonly straddle?: boolean;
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
  /** Has acted on this street. Posting a blind or a bomb is not acting. */
  acted: boolean;
  /** The street's bet to match right after this player's last action on it. */
  actedLevel: number;
  /** Every card dealt to this seat, in the order received. */
  hole: Card[];
  /** Pineapple: the card thrown away, still listed in `hole`. */
  discarded: Card | null;
}

export type HandAction =
  | { readonly seat: number; readonly type: 'fold' }
  | { readonly seat: number; readonly type: 'check' }
  | { readonly seat: number; readonly type: 'call' }
  /** Bet or raise to this total for the street; a bet is a raise from zero. */
  | { readonly seat: number; readonly type: 'raise'; readonly to: number }
  /** Pineapple, after the flop: the card to throw away. */
  | { readonly seat: number; readonly type: 'discard'; readonly card: Card }
  /** The answer to the offer to run it twice. */
  | { readonly seat: number; readonly type: 'run-it-twice'; readonly agree: boolean };

export interface HistoryEntry {
  street: Street;
  seat: number;
  type:
    | 'ante'
    | 'small-blind'
    | 'big-blind'
    | 'straddle'
    | 'fold'
    | 'check'
    | 'call'
    | 'bet'
    | 'raise'
    | 'discard'
    | 'run-it-twice-yes'
    | 'run-it-twice-no';
  /** Chips this entry put in. */
  amount: number;
  /** The seat's bet on the street afterwards. */
  to: number;
  allIn: boolean;
}

export type HandPhase = 'betting' | 'discard' | 'run-it-twice' | 'complete';

export interface PotResult {
  amount: number;
  /** In deal order. */
  contenders: number[];
  /** Everyone who won any part of the pot, in deal order. */
  winners: number[];
  /**
   * Winners on each board or run, in deal order: one entry per board in 4-2 and
   * 5-2, two after running it twice, otherwise one. A pot nobody contested has
   * a single entry: its only contender.
   */
  results: number[][];
  /** What each winner gets, in deal order. */
  shares: SeatAmount[];
  /** False when a single contender took the pot without a showdown. */
  showdown: boolean;
}

export interface PlayedHand {
  category: HandCategory;
  score: number;
  /** The five cards that play, most significant first. */
  cards: Card[];
}

export interface ShowdownHand {
  seat: number;
  /** The best hand on each board or run, in the same order as PotResult.results. */
  results: PlayedHand[];
}

export interface HandResult {
  /** Everyone else folded: no showdown and no cards turned up. */
  wonByFold: boolean;
  returned: SeatAmount | null;
  /** Main pot first. */
  pots: PotResult[];
  /** Everyone still in at the showdown, in deal order; empty when won by a fold. */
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
  /** Each board as dealt so far: one, or two in 4-2 and 5-2. */
  boards: Card[][];
  /** After running it twice: the street it was run from and the full board of the second run. */
  secondRun: { from: AllInStreet; board: Card[] } | null;
  phase: HandPhase;
  /** The bet to match on this street. */
  level: number;
  /** The last full raise on this street: a raise must add at least this. */
  minRaise: number;
  /** Seat to bet, or null outside the betting. */
  toAct: number | null;
  /** Seats that still have to discard, or to answer the offer to run it twice, in deal order. */
  pending: number[];
  /** The offer to run it twice, once made: from which street, and who has agreed so far. */
  runItTwice: { from: AllInStreet; agreed: number[] } | null;
  history: HistoryEntry[];
  result: HandResult | null;
  /** Chips paid for time: in the main pot, not a bet of anyone. */
  dead: number;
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
  | 'wrong-phase'
  | 'not-your-turn'
  | 'cannot-check'
  | 'nothing-to-call'
  | 'cannot-raise'
  | 'bad-amount'
  | 'bad-card';

export interface ActError {
  code: ActErrorCode;
  message: string;
}

export type ActResult = { ok: true; state: HandState } | { ok: false; error: ActError };

function must<T>(value: T | null | undefined, what: string): T {
  if (value === undefined || value === null) throw new Error(`internal error: no ${what}`);
  return value;
}

const specOf = (state: HandState): VariantSpec => VARIANTS[state.setup.variant];

// ---------------------------------------------------------------------------
// Starting a hand
// ---------------------------------------------------------------------------

function validateSetup(setup: HandSetup): void {
  if (!isVariantId(setup.variant)) throw new RangeError(`unknown variant: ${String(setup.variant)}`);

  const { smallBlind, bigBlind } = setup;
  if (!Number.isSafeInteger(smallBlind) || !Number.isSafeInteger(bigBlind) || smallBlind < 1 || smallBlind > bigBlind) {
    throw new RangeError(`blinds must be whole chips with 1 <= small <= big, got ${smallBlind}/${bigBlind}`);
  }
  if (setup.bombPot !== undefined && (!Number.isSafeInteger(setup.bombPot) || setup.bombPot < 1)) {
    throw new RangeError(`a bomb must be a positive whole number of chips, got ${setup.bombPot}`);
  }
  if (setup.runItTwice !== undefined && typeof setup.runItTwice !== 'boolean') {
    throw new RangeError('runItTwice must be true or false');
  }
  if (setup.straddle !== undefined && typeof setup.straddle !== 'boolean') throw new RangeError('straddle must be true or false');
  if (setup.straddle === true && setup.bombPot !== undefined) throw new RangeError('no straddle in a bomb pot');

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
  if (setup.straddle === true && (order.length < 3 || (stackOf.get(order[2] as number) ?? 0) <= 2 * setup.bigBlind)) {
    throw new RangeError('a straddle needs three players and a stack of more than two big blinds after the big blind');
  }
  const spec = VARIANTS[setup.variant];

  const state: HandState = {
    setup: {
      variant: setup.variant,
      button: setup.button,
      smallBlind: setup.smallBlind,
      bigBlind: setup.bigBlind,
      players: setup.players.map(({ seat, stack }) => ({ seat, stack })),
      deck: [...setup.deck],
      ...(setup.bombPot === undefined ? {} : { bombPot: setup.bombPot }),
      ...(setup.runItTwice === undefined ? {} : { runItTwice: setup.runItTwice }),
      ...(setup.straddle === undefined ? {} : { straddle: setup.straddle }),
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
      discarded: null,
    })),
    street: 'preflop',
    boards: Array.from({ length: spec.boards }, () => []),
    secondRun: null,
    phase: 'betting',
    // The full big blind is the bet to match even when the big blind is all-in for less.
    level: setup.bigBlind,
    minRaise: setup.bigBlind,
    toAct: null,
    pending: [],
    runItTwice: null,
    history: [],
    dead: 0,
    result: null,
  };

  if (setup.bombPot !== undefined) {
    // Everyone puts in the bomb; no betting before the flop.
    const bomb = setup.bombPot;
    state.seats.forEach((_, index) => post(state, index, bomb, 'ante'));
    openStreet(state, 'flop');
    enterStreet(state);
    return state;
  }

  // Heads-up the button posts the small blind; otherwise the two seats after the button.
  const headsUp = order.length === 2;
  const smallIndex = headsUp ? 1 : 0;
  const bigIndex = headsUp ? 0 : 1;
  post(state, smallIndex, setup.smallBlind, 'small-blind');
  post(state, bigIndex, setup.bigBlind, 'big-blind');
  if (setup.straddle === true) {
    // A third blind of 2 BB: the bet to call, and the step of a raise (to 4 BB at least).
    const straddleIndex = bigIndex + 1;
    post(state, straddleIndex, 2 * setup.bigBlind, 'straddle');
    state.level = 2 * setup.bigBlind;
    state.minRaise = 2 * setup.bigBlind;
    proceed(state, straddleIndex + 1);
    return state;
  }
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

function post(state: HandState, index: number, chips: number, type: 'ante' | 'small-blind' | 'big-blind' | 'straddle'): void {
  const seat = must(state.seats[index], 'posting seat');
  const amount = Math.min(chips, seat.stack);
  pay(seat, amount);
  record(state, seat, type, amount);
}

// ---------------------------------------------------------------------------
// Moving the hand on
// ---------------------------------------------------------------------------

const canAct = (seat: SeatState): boolean => !seat.folded && !seat.allIn;
const liveSeats = (state: HandState): SeatState[] => state.seats.filter((seat) => !seat.folded);

/** The next seat that has to bet, searching clockwise from `from`, or null if the round is over. */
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
  const layout = dealLayout(state.setup.variant, state.seats.length);
  state.boards = layout.boards.map((board) =>
    board.slice(0, BOARD_CARDS[street]).map((index) => must(state.setup.deck[index], 'board card')),
  );
}

/** A street has just been dealt: in pineapple the flop brings the discard, otherwise the betting. */
function enterStreet(state: HandState): void {
  if (needsDiscard(state)) {
    startDiscard(state);
    return;
  }
  proceed(state, 0);
}

function needsDiscard(state: HandState): boolean {
  return specOf(state).discards > 0 && state.street === 'flop' && liveSeats(state).some((seat) => seat.discarded === null);
}

function startDiscard(state: HandState): void {
  state.phase = 'discard';
  state.toAct = null;
  state.pending = liveSeats(state).map((seat) => seat.seat);
}

/** After an action, the blinds or a discard: find who bets next, or end the round. */
function proceed(state: HandState, from: number): void {
  const next = nextToAct(state, from);
  if (next !== null) {
    state.phase = 'betting';
    state.toAct = next.seat;
    return;
  }
  state.toAct = null;
  endOfRound(state);
}

function endOfRound(state: HandState): void {
  const bettors = state.seats.filter(canAct).length;
  const following = NEXT_STREET[state.street];
  if (bettors >= 2 && following !== null) {
    openStreet(state, following);
    enterStreet(state);
    return;
  }
  if (following === null) {
    settle(state, true);
    return;
  }
  // Nobody can bet any more. In pineapple the flop comes first, for the discard.
  if (specOf(state).discards > 0 && state.street === 'preflop') {
    openStreet(state, 'flop');
    startDiscard(state);
    return;
  }
  if (offerRunItTwice(state)) return;
  runOutAndSettle(state);
}

function offerRunItTwice(state: HandState): boolean {
  if (state.setup.runItTwice !== true || state.runItTwice !== null) return false;
  const live = liveSeats(state);
  if (live.length < 2 || state.street === 'river') return false;
  const from = state.street;
  // canRunItTwice also rules out the two-board games.
  if (!canRunItTwice(state.setup.variant, state.seats.length, from)) return false;
  state.runItTwice = { from, agreed: [] };
  state.phase = 'run-it-twice';
  state.toAct = null;
  state.pending = live.map((seat) => seat.seat);
  return true;
}

function runOutAndSettle(state: HandState): void {
  for (let street = NEXT_STREET[state.street]; street !== null; street = NEXT_STREET[street]) {
    openStreet(state, street);
  }
  settle(state, true);
}

// ---------------------------------------------------------------------------
// The end of the hand
// ---------------------------------------------------------------------------

const keptCards = (seat: SeatState): Card[] => seat.hole.filter((card) => card !== seat.discarded);

function settle(state: HandState, showdown: boolean): void {
  state.phase = 'complete';
  state.toAct = null;
  state.pending = [];
  const spec = specOf(state);
  const { returned, pots } = buildPots(
    state.seats.map(({ seat, committed, folded }) => ({ seat, amount: committed, folded })),
  );
  // Chips paid for time belong to the main pot.
  if (state.dead > 0) {
    const main = must(pots[0], 'main pot');
    pots[0] = { ...main, amount: main.amount + state.dead };
  }
  const live = liveSeats(state);

  // The boards a pot is decided on: both boards, both runs, or the one board.
  const boards: Card[][] = showdown
    ? state.secondRun !== null
      ? [must(state.boards[0], 'first board'), state.secondRun.board]
      : state.boards
    : [];
  const hands: ShowdownHand[] = live.map((seat) => ({
    seat: seat.seat,
    results: boards.map((board) => {
      const value = bestHand(keptCards(seat), board, spec.fromHole);
      return { category: value.category, score: value.score, cards: value.cards };
    }),
  }));
  const scoreOf = (seat: number, r: number): number =>
    must(hands.find((hand) => hand.seat === seat)?.results[r], `score of seat ${seat}`).score;

  const results: PotResult[] = pots.map(({ amount, contenders }) => {
    const contested = contenders.length > 1;
    const perBoard = contested
      ? boards.map((_, r) => {
          const top = Math.max(...contenders.map((seat) => scoreOf(seat, r)));
          return contenders.filter((seat) => scoreOf(seat, r) === top);
        })
      : [contenders];
    return {
      amount,
      contenders,
      winners: state.order.filter((seat) => perBoard.some((winners) => winners.includes(seat))),
      results: perBoard,
      shares: splitByResults(amount, perBoard, state.order),
      showdown: contested,
    };
  });

  const seatOf = (seat: number): SeatState => must(state.seats.find((entry) => entry.seat === seat), `seat ${seat}`);
  if (returned !== null) seatOf(returned.seat).stack += returned.amount;
  for (const pot of results) {
    for (const share of pot.shares) seatOf(share.seat).stack += share.amount;
  }

  // An all-in still in means the betting ended with an all-in call: every hand is turned up.
  // Otherwise only hands that won some of a contested pot are.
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
    hands: showdown ? hands : [],
    shown,
    net: state.seats.map((seat) => ({ seat: seat.seat, amount: seat.stack - must(startOf.get(seat.seat), 'start stack') })),
  };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** What the player to bet may do, or null outside the betting. */
export function legalActions(state: HandState): LegalActions | null {
  if (state.phase !== 'betting' || state.toAct === null) return null;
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
  if (!someoneCanAnswer || !reopened || seat.stack <= owed) {
    return { seat: seat.seat, canCheck: owed === 0, call, raise: null };
  }

  const allIn = seat.bet + seat.stack;
  const fullRaise = state.level + state.minRaise;
  let max = allIn;
  if (specOf(state).limit === 'pot-limit') {
    // To the bet to match plus the pot after calling: what was in before the street,
    // every bet of the street, and this player's call. The chips paid for time are in the pot too (27.12.2026): the
    // limit is the pot the table shows, and it only grew by them, so an older journal plays as it did.
    const before = state.seats.reduce((sum, entry) => sum + entry.committed - entry.bet, 0);
    const street = state.seats.reduce((sum, entry) => sum + entry.bet, 0);
    const pot = state.level + before + street + owed + state.dead;
    // The smallest full bet or raise is always allowed, even when the pot is smaller.
    max = Math.min(allIn, Math.max(pot, fullRaise));
  }
  return { seat: seat.seat, canCheck: owed === 0, call, raise: { min: Math.min(fullRaise, max), max } };
}

function isAction(value: unknown): value is HandAction {
  if (typeof value !== 'object' || value === null) return false;
  const { seat, type, to, card, agree } = value as Record<string, unknown>;
  if (typeof seat !== 'number' || !Number.isSafeInteger(seat)) return false;
  switch (type) {
    case 'fold':
    case 'check':
    case 'call':
      return true;
    case 'raise':
      return typeof to === 'number';
    case 'discard':
      return typeof card === 'number';
    case 'run-it-twice':
      return typeof agree === 'boolean';
    default:
      return false;
  }
}

const refuse = (code: ActErrorCode, message: string): ActResult => ({ ok: false, error: { code, message } });

export function act(state: HandState, action: HandAction): ActResult {
  if (state.phase === 'complete' || state.result !== null) return refuse('hand-over', 'the hand is over');
  if (!isAction(action)) {
    return refuse(
      'bad-action',
      'an action is a seat and a type: fold, check, call, raise (with "to"), discard (with "card") or run-it-twice (with "agree")',
    );
  }
  if (state.phase === 'discard') return discard(state, action);
  if (state.phase === 'run-it-twice') return answerRunItTwice(state, action);
  return bet(state, action);
}

/**
 * The player to bet pays for more time: the chips leave his stack and go to the main pot.
 * It is not a bet: what everyone has to call stays as it was. He keeps chips to play with.
 */
export function payForTime(state: HandState, seat: number, amount: number): ActResult {
  if (state.phase === 'complete' || state.result !== null) return refuse('hand-over', 'the hand is over');
  if (state.phase !== 'betting' || state.toAct !== seat) return refuse('not-your-turn', `seat ${seat} is not to bet`);
  const next = structuredClone(state);
  const payer = must(next.seats.find((entry) => entry.seat === seat), 'paying seat');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount >= payer.stack) {
    return refuse('bad-amount', `time costs a whole number of chips below the stack of ${payer.stack}`);
  }
  payer.stack -= amount;
  next.dead += amount;
  return { ok: true, state: next };
}

function discard(state: HandState, action: HandAction): ActResult {
  if (action.type !== 'discard') return refuse('wrong-phase', 'everyone still in is discarding one card now');
  if (!state.pending.includes(action.seat)) return refuse('not-your-turn', `seat ${action.seat} has nothing to discard`);
  const next = structuredClone(state);
  const seat = must(
    next.seats.find((entry) => entry.seat === action.seat),
    'discarding seat',
  );
  if (!seat.hole.includes(action.card)) return refuse('bad-card', `seat ${action.seat} does not hold that card`);
  seat.discarded = action.card;
  next.pending = next.pending.filter((pending) => pending !== action.seat);
  record(next, seat, 'discard', 0);
  if (next.pending.length === 0) proceed(next, 0);
  return { ok: true, state: next };
}

function answerRunItTwice(state: HandState, action: HandAction): ActResult {
  if (action.type !== 'run-it-twice') return refuse('wrong-phase', 'everyone still in is deciding whether to run it twice');
  if (!state.pending.includes(action.seat)) return refuse('not-your-turn', `seat ${action.seat} is not asked`);
  const next = structuredClone(state);
  const seat = must(
    next.seats.find((entry) => entry.seat === action.seat),
    'answering seat',
  );
  const offer = must(next.runItTwice, 'offer to run it twice');
  if (!action.agree) {
    // One refusal is enough: the board runs once.
    record(next, seat, 'run-it-twice-no', 0);
    runOutAndSettle(next);
    return { ok: true, state: next };
  }
  record(next, seat, 'run-it-twice-yes', 0);
  offer.agreed = next.order.filter((entry) => entry === action.seat || offer.agreed.includes(entry));
  next.pending = next.pending.filter((pending) => pending !== action.seat);
  if (next.pending.length === 0) {
    const indices = secondRunBoard(next.setup.variant, next.seats.length, offer.from);
    next.secondRun = { from: offer.from, board: indices.map((index) => must(next.setup.deck[index], 'second run card')) };
    runOutAndSettle(next);
  }
  return { ok: true, state: next };
}

function bet(state: HandState, action: HandAction): ActResult {
  if (action.type === 'discard' || action.type === 'run-it-twice') return refuse('wrong-phase', 'this is a betting round');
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
      if (liveSeats(next).length === 1) {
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
