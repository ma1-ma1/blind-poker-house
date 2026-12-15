/**
 * A table as pure functions over its event journal.
 *
 * decide(state, command, now) checks a command against the state and returns
 * the events it causes, or an error. apply(state, event) folds one event into
 * a new state. The state of a table is the fold of its journal, so a server
 * that restarts replays the journal and has the same table, cards included.
 * Nothing here keeps time or draws randomness: the time comes with every
 * command and every event, the server secret with the command that starts an
 * attempt to deal.
 *
 * The fairness protocol of the build plan, per attempt to deal a hand:
 * attempt-started (the server's commitment C_s), committed (a player's c_i,
 * within the key window), commitments-fixed (the set), key-revealed (k_i,
 * within the key window), then hand-dealt once every key of the set is in and
 * matches. A key not revealed or not matching voids the attempt before any
 * card is dealt and puts that player away; an empty set voids it too. Three
 * empty sets in a row pause the table.
 *
 * The state holds everything, secrets included: it never leaves the server.
 * Players get viewFor(state, player), which shows a player his own cards, the
 * board, and other cards only when the hand turned them face up.
 */

import { cardToString, type Card } from './cards.js';
import { commitmentOf, deriveDeck, fromHex, matchesCommitment, TABLE_ID_PATTERN } from './deck.js';
import {
  act,
  legalActions,
  startHand,
  type HandAction,
  type HandSetup,
  type HandState,
  type HistoryEntry,
  type LegalActions,
} from './hand.js';
import type { SeatAmount } from './pots.js';
import type { VariantId } from './variants.js';

/** Stage 3 deals texas only. */
export const TABLE_VARIANT: VariantId = 'texas';
export const MAX_SEATS = 9;
/** Attempts in a row without a single key before the table pauses. */
export const EMPTY_ATTEMPTS_TO_PAUSE = 3;
/** Timeouts in a row before a player is put away. */
export const TIMEOUTS_TO_AWAY = 2;
export const NICK_MAX = 20;

const HEX_32 = /^[0-9a-f]{64}$/;

export interface TableConfig {
  tableId: string;
  smallBlind: number;
  bigBlind: number;
  /** The standard first buy-in. */
  buyIn: number;
  /** Seats 1..seats. */
  seats: number;
  /** Time for every player to send his key commitment, and then his key. */
  keyWindowMs: number;
  /** Time to act; then a check if there is nothing to call, otherwise a fold. */
  turnMs: number;
  /** Pause between the end of a hand and the next attempt to deal. */
  pauseMs: number;
}

export interface TablePlayer {
  playerId: string;
  nick: string;
  seat: number | null;
  /** Chips at the table; during a hand, the stack it started with. */
  stack: number;
  away: boolean;
  /** Asked to sit down: seat and first buy-in, waiting for the host. */
  request: { seat: number; buyIn: number } | null;
  /** Turns in a row that ran out of time. */
  timeouts: number;
}

export type AttemptPhase = 'commit' | 'reveal';

export interface Attempt {
  handNo: number;
  /** Attempts at this hand number, from 1. */
  attemptNo: number;
  /** Seats dealt in, ascending. */
  seats: number[];
  button: number;
  /** S in hex. Never leaves the server until the table closes. */
  serverSecret: string;
  /** C_s = SHA-256(S) in hex, announced first. */
  serverCommitment: string;
  phase: AttemptPhase;
  /** When the current phase ends. */
  deadline: number;
  /** Commitments received; in the reveal phase, the fixed set. */
  commitments: Record<string, string>;
  /** Keys revealed, matching or not. */
  keys: Record<string, string>;
}

export type VoidReason = 'no-keys' | 'key-missing' | 'key-mismatch' | 'restart';

export interface VoidedRecord {
  handNo: number;
  attemptNo: number;
  reason: VoidReason;
  serverCommitment: string;
  serverSecret: string;
  commitments: Record<string, string>;
  keys: Record<string, string>;
  /** Seats put away because their key did not come or did not match. */
  away: number[];
}

/** What the reveal needs of a dealt hand. */
export interface HandRecord {
  handNo: number;
  button: number;
  seats: number[];
  serverCommitment: string;
  serverSecret: string;
  commitments: Record<string, string>;
  keys: Record<string, string>;
  hole: Record<string, Card[]>;
  /** Board cards out, as of the end of the hand or now. */
  boards: Card[][];
  voided: VoidedRecord[];
}

export interface TableHand {
  handNo: number;
  setup: HandSetup;
  actions: HandAction[];
  state: HandState;
  /** When the player to act runs out of time; null outside the betting. */
  turnDeadline: number | null;
}

export interface TableState {
  config: TableConfig;
  hostId: string;
  players: TablePlayer[];
  /** The host has started the game. */
  running: boolean;
  /** No player key came three attempts in a row: "no connection with the players". */
  paused: boolean;
  emptyAttempts: number;
  /** Button of the last dealt hand. */
  button: number | null;
  /** Number of the last dealt hand. */
  handNo: number;
  attempt: Attempt | null;
  /** The hand being played, or the last one until the next is dealt. */
  hand: TableHand | null;
  /** Every dealt hand, for the reveal. */
  hands: HandRecord[];
  /** Attempts voided since the last deal: they belong to the next dealt hand. */
  voided: VoidedRecord[];
  /** When the next attempt to deal is due, if the table can deal. */
  nextAttemptAt: number;
  /** Events applied so far. */
  seq: number;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export type TableEvent =
  | { type: 'table-created'; at: number; config: TableConfig; host: { playerId: string; nick: string } }
  | { type: 'player-joined'; at: number; playerId: string; nick: string }
  | { type: 'seat-requested'; at: number; playerId: string; seat: number; buyIn: number }
  | { type: 'seat-approved'; at: number; playerId: string }
  | { type: 'seat-declined'; at: number; playerId: string }
  | { type: 'started'; at: number }
  | { type: 'away'; at: number; playerId: string; away: boolean }
  | { type: 'resumed'; at: number }
  | {
      type: 'attempt-started';
      at: number;
      handNo: number;
      attemptNo: number;
      seats: number[];
      button: number;
      serverSecret: string;
      serverCommitment: string;
    }
  | { type: 'committed'; at: number; seat: number; commitment: string }
  | { type: 'commitments-fixed'; at: number }
  | { type: 'key-revealed'; at: number; seat: number; key: string }
  | { type: 'attempt-voided'; at: number; reason: VoidReason; away: number[] }
  | { type: 'hand-dealt'; at: number }
  | { type: 'acted'; at: number; action: HandAction; timeout?: boolean };

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export type PlayerAction =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'raise'; to: number };

export type TableCommand =
  | { type: 'join'; playerId: string; nick: string }
  | { type: 'request-seat'; playerId: string; seat: number; buyIn: number }
  | { type: 'approve'; playerId: string; target: string }
  | { type: 'decline'; playerId: string; target: string }
  | { type: 'start'; playerId: string }
  | { type: 'away'; playerId: string }
  | { type: 'back'; playerId: string }
  | { type: 'resume'; playerId: string }
  | { type: 'commit'; playerId: string; handNo: number; attemptNo: number; commitment: string }
  | { type: 'reveal'; playerId: string; handNo: number; attemptNo: number; key: string }
  | { type: 'act'; playerId: string; action: PlayerAction }
  // From the server itself:
  | { type: 'start-attempt'; serverSecret: string }
  | { type: 'tick' }
  | { type: 'restart' }
  | { type: 'connected'; playerId: string };

export type TableErrorCode =
  | 'bad-command'
  | 'not-host'
  | 'unknown-player'
  | 'nick-taken'
  | 'bad-nick'
  | 'bad-seat'
  | 'seat-taken'
  | 'bad-amount'
  | 'already-seated'
  | 'no-request'
  | 'not-in-hand'
  | 'wrong-attempt'
  | 'wrong-phase'
  | 'already-sent'
  | 'bad-key'
  | 'not-your-turn'
  | 'refused'
  | 'nothing-due';

export interface TableError {
  code: TableErrorCode;
  message: string;
}

export type DecideResult = { ok: true; events: TableEvent[] } | { ok: false; error: TableError };

const fail = (code: TableErrorCode, message: string): DecideResult => ({ ok: false, error: { code, message } });
const ok = (...events: TableEvent[]): DecideResult => ({ ok: true, events });

function must<T>(value: T | null | undefined, what: string): T {
  if (value === undefined || value === null) throw new Error(`internal error: no ${what}`);
  return value;
}

const isChips = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

export function validateConfig(config: TableConfig): void {
  if (!TABLE_ID_PATTERN.test(config.tableId)) throw new RangeError(`bad table id: ${config.tableId}`);
  if (!isChips(config.smallBlind) || !isChips(config.bigBlind) || config.smallBlind > config.bigBlind) {
    throw new RangeError('blinds must be whole chips with 1 <= small <= big');
  }
  if (!isChips(config.buyIn)) throw new RangeError('the buy-in must be a positive whole number of chips');
  if (!Number.isInteger(config.seats) || config.seats < 2 || config.seats > MAX_SEATS) {
    throw new RangeError(`a table has 2 to ${MAX_SEATS} seats`);
  }
  for (const key of ['keyWindowMs', 'turnMs', 'pauseMs'] as const) {
    if (!Number.isSafeInteger(config[key]) || config[key] < 0) throw new RangeError(`${key} must be a whole number of ms`);
  }
}

/** A nick as it is kept: trimmed, 1 to 20 characters, no control characters. */
export function normalizeNick(nick: unknown): string | null {
  if (typeof nick !== 'string') return null;
  const trimmed = nick.trim().replace(/\s+/g, ' ');
  // eslint-disable-next-line no-control-regex
  if (trimmed.length < 1 || [...trimmed].length > NICK_MAX || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

const sameNick = (a: string, b: string): boolean => a.toLocaleLowerCase('ru') === b.toLocaleLowerCase('ru');

// ---------------------------------------------------------------------------
// Reading the state
// ---------------------------------------------------------------------------

export function playerOf(state: TableState, playerId: string): TablePlayer | undefined {
  return state.players.find((player) => player.playerId === playerId);
}

function playerAt(state: TableState, seat: number): TablePlayer | undefined {
  return state.players.find((player) => player.seat === seat);
}

/** Seats that would be dealt in now: seated, with chips, not away. Ascending. */
export function eligibleSeats(state: TableState): number[] {
  return state.players
    .filter((player) => player.seat !== null && player.stack > 0 && !player.away)
    .map((player) => player.seat as number)
    .sort((a, b) => a - b);
}

/** The next button: the first seat dealt in clockwise after the last button; the lowest at first. */
export function nextButton(seats: readonly number[], last: number | null): number {
  const first = must(seats[0], 'seat for the button');
  if (last === null) return first;
  return seats.find((seat) => seat > last) ?? first;
}

const handInPlay = (state: TableState): boolean => state.hand !== null && state.hand.state.phase !== 'complete';

/** The next thing the server must do by itself, and when. */
export type Due = { kind: 'start-attempt'; at: number } | { kind: 'tick'; at: number };

export function nextDue(state: TableState): Due | null {
  if (state.attempt !== null) return { kind: 'tick', at: state.attempt.deadline };
  if (handInPlay(state)) {
    const deadline = state.hand?.turnDeadline ?? null;
    return deadline === null ? null : { kind: 'tick', at: deadline };
  }
  if (!state.running || state.paused || eligibleSeats(state).length < 2) return null;
  return { kind: 'start-attempt', at: state.nextAttemptAt };
}

// ---------------------------------------------------------------------------
// decide
// ---------------------------------------------------------------------------

export function createTable(config: TableConfig, host: { playerId: string; nick: string }, now: number): TableEvent[] {
  validateConfig(config);
  const nick = normalizeNick(host.nick);
  if (nick === null) throw new RangeError('bad nick');
  return [{ type: 'table-created', at: now, config: { ...config }, host: { playerId: host.playerId, nick } }];
}

export function decide(state: TableState, command: TableCommand, now: number): DecideResult {
  switch (command.type) {
    case 'join':
      return decideJoin(state, command, now);
    case 'request-seat':
      return decideRequestSeat(state, command, now);
    case 'approve':
    case 'decline':
      return decideApproval(state, command, now);
    case 'start':
      if (command.playerId !== state.hostId) return fail('not-host', 'only the host starts the game');
      return state.running ? ok() : ok({ type: 'started', at: now });
    case 'away':
    case 'back': {
      const player = playerOf(state, command.playerId);
      if (player === undefined) return fail('unknown-player', 'no such player at this table');
      const away = command.type === 'away';
      return player.away === away ? ok() : ok({ type: 'away', at: now, playerId: player.playerId, away });
    }
    case 'resume':
      if (command.playerId !== state.hostId) return fail('not-host', 'only the host lifts the pause');
      return state.paused ? ok({ type: 'resumed', at: now }) : ok();
    case 'connected': {
      const player = playerOf(state, command.playerId);
      return state.paused && player?.seat != null ? ok({ type: 'resumed', at: now }) : ok();
    }
    case 'commit':
      return decideCommit(state, command, now);
    case 'reveal':
      return decideReveal(state, command, now);
    case 'act':
      return decideAct(state, command, now);
    case 'start-attempt':
      return decideStartAttempt(state, command.serverSecret, now);
    case 'tick':
      return decideTick(state, now);
    case 'restart':
      return state.attempt === null ? ok() : ok({ type: 'attempt-voided', at: now, reason: 'restart', away: [] });
    default:
      return fail('bad-command', 'unknown command');
  }
}

function decideJoin(state: TableState, command: Extract<TableCommand, { type: 'join' }>, now: number): DecideResult {
  const nick = normalizeNick(command.nick);
  if (nick === null) return fail('bad-nick', `a nick is 1 to ${NICK_MAX} characters`);
  if (playerOf(state, command.playerId) !== undefined) return fail('bad-command', 'this player has already joined');
  if (state.players.some((player) => sameNick(player.nick, nick))) return fail('nick-taken', 'this nick is taken at this table');
  return ok({ type: 'player-joined', at: now, playerId: command.playerId, nick });
}

function decideRequestSeat(
  state: TableState,
  command: Extract<TableCommand, { type: 'request-seat' }>,
  now: number,
): DecideResult {
  const player = playerOf(state, command.playerId);
  if (player === undefined) return fail('unknown-player', 'no such player at this table');
  if (player.seat !== null) return fail('already-seated', 'you already have a seat');
  const { seat, buyIn } = command;
  if (!Number.isInteger(seat) || seat < 1 || seat > state.config.seats) return fail('bad-seat', `seats are 1 to ${state.config.seats}`);
  if (playerAt(state, seat) !== undefined) return fail('seat-taken', `seat ${seat} is taken`);
  if (!isChips(buyIn)) return fail('bad-amount', 'a buy-in is a positive whole number of chips');
  const events: TableEvent[] = [{ type: 'seat-requested', at: now, playerId: player.playerId, seat, buyIn }];
  // The host needs nobody's approval but his own.
  if (player.playerId === state.hostId) events.push({ type: 'seat-approved', at: now, playerId: player.playerId });
  return ok(...events);
}

function decideApproval(
  state: TableState,
  command: Extract<TableCommand, { type: 'approve' | 'decline' }>,
  now: number,
): DecideResult {
  if (command.playerId !== state.hostId) return fail('not-host', 'only the host seats players');
  const target = playerOf(state, command.target);
  if (target === undefined) return fail('unknown-player', 'no such player at this table');
  if (target.request === null) return fail('no-request', 'this player has not asked for a seat');
  if (command.type === 'decline') return ok({ type: 'seat-declined', at: now, playerId: target.playerId });
  if (playerAt(state, target.request.seat) !== undefined) return fail('seat-taken', `seat ${target.request.seat} is taken`);
  return ok({ type: 'seat-approved', at: now, playerId: target.playerId });
}

function decideStartAttempt(state: TableState, serverSecret: string, now: number): DecideResult {
  if (!HEX_32.test(serverSecret)) return fail('bad-key', 'the server secret is 32 bytes of hex');
  const due = nextDue(state);
  if (due === null || due.kind !== 'start-attempt' || now < due.at) return fail('nothing-due', 'no hand to start');
  const seats = eligibleSeats(state);
  const handNo = state.handNo + 1;
  const attemptNo = state.voided.filter((attempt) => attempt.handNo === handNo).length + 1;
  return ok({
    type: 'attempt-started',
    at: now,
    handNo,
    attemptNo,
    seats,
    button: nextButton(seats, state.button),
    serverSecret,
    serverCommitment: commitmentOf(fromHex(serverSecret)),
  });
}

function attemptSeatOf(state: TableState, playerId: string, handNo: number, attemptNo: number): number | TableError {
  const attempt = state.attempt;
  if (attempt === null || attempt.handNo !== handNo || attempt.attemptNo !== attemptNo) {
    return { code: 'wrong-attempt', message: 'not the attempt being dealt' };
  }
  const seat = playerOf(state, playerId)?.seat ?? null;
  if (seat === null || !attempt.seats.includes(seat)) return { code: 'not-in-hand', message: 'you are not dealt in' };
  return seat;
}

function decideCommit(state: TableState, command: Extract<TableCommand, { type: 'commit' }>, now: number): DecideResult {
  const seat = attemptSeatOf(state, command.playerId, command.handNo, command.attemptNo);
  if (typeof seat !== 'number') return { ok: false, error: seat };
  const attempt = must(state.attempt, 'attempt');
  if (attempt.phase !== 'commit') return fail('wrong-phase', 'the commitments are already fixed');
  if (attempt.commitments[seat] !== undefined) return fail('already-sent', 'your commitment is in');
  if (typeof command.commitment !== 'string' || !HEX_32.test(command.commitment)) {
    return fail('bad-key', 'a commitment is SHA-256 in lowercase hex');
  }
  const events: TableEvent[] = [{ type: 'committed', at: now, seat, commitment: command.commitment }];
  if (Object.keys(attempt.commitments).length + 1 === attempt.seats.length) {
    events.push({ type: 'commitments-fixed', at: now });
  }
  return ok(...events);
}

function decideReveal(state: TableState, command: Extract<TableCommand, { type: 'reveal' }>, now: number): DecideResult {
  const seat = attemptSeatOf(state, command.playerId, command.handNo, command.attemptNo);
  if (typeof seat !== 'number') return { ok: false, error: seat };
  const attempt = must(state.attempt, 'attempt');
  if (attempt.phase !== 'reveal') return fail('wrong-phase', 'keys are revealed after the commitments are fixed');
  const commitment = attempt.commitments[seat];
  if (commitment === undefined) return fail('not-in-hand', 'your commitment is not in the set');
  if (attempt.keys[seat] !== undefined) return fail('already-sent', 'your key is in');
  if (typeof command.key !== 'string' || !HEX_32.test(command.key)) return fail('bad-key', 'a key is 32 bytes of lowercase hex');

  const events: TableEvent[] = [{ type: 'key-revealed', at: now, seat, key: command.key }];
  if (!matchesCommitment(fromHex(command.key), commitment)) {
    // The deal can no longer depend on this key: void it before any card is dealt.
    events.push({ type: 'attempt-voided', at: now, reason: 'key-mismatch', away: [seat] });
  } else if (Object.keys(attempt.keys).length + 1 === Object.keys(attempt.commitments).length) {
    events.push({ type: 'hand-dealt', at: now });
  }
  return ok(...events);
}

function decideTick(state: TableState, now: number): DecideResult {
  const attempt = state.attempt;
  if (attempt !== null) {
    if (now < attempt.deadline) return fail('nothing-due', 'the key window is still open');
    if (attempt.phase === 'commit') {
      const events: TableEvent[] = [{ type: 'commitments-fixed', at: now }];
      if (Object.keys(attempt.commitments).length === 0) {
        events.push({ type: 'attempt-voided', at: now, reason: 'no-keys', away: [] });
      }
      return ok(...events);
    }
    const missing = Object.keys(attempt.commitments)
      .map(Number)
      .filter((seat) => attempt.keys[seat] === undefined)
      .sort((a, b) => a - b);
    return ok({ type: 'attempt-voided', at: now, reason: 'key-missing', away: missing });
  }
  const hand = state.hand;
  if (hand !== null && hand.turnDeadline !== null && hand.state.toAct !== null) {
    if (now < hand.turnDeadline) return fail('nothing-due', 'the player still has time');
    const legal = must(legalActions(hand.state), 'legal actions');
    const action: HandAction = legal.canCheck ? { seat: legal.seat, type: 'check' } : { seat: legal.seat, type: 'fold' };
    const events: TableEvent[] = [{ type: 'acted', at: now, action, timeout: true }];
    const player = must(playerAt(state, legal.seat), 'player who timed out');
    if (player.timeouts + 1 >= TIMEOUTS_TO_AWAY && !player.away) {
      events.push({ type: 'away', at: now, playerId: player.playerId, away: true });
    }
    return ok(...events);
  }
  return fail('nothing-due', 'nothing is waiting for time');
}

function decideAct(state: TableState, command: Extract<TableCommand, { type: 'act' }>, now: number): DecideResult {
  const hand = state.hand;
  if (hand === null || hand.state.phase === 'complete') return fail('not-in-hand', 'no hand is being played');
  const seat = playerOf(state, command.playerId)?.seat ?? null;
  if (seat === null || !hand.state.order.includes(seat)) return fail('not-in-hand', 'you are not in this hand');
  const { action } = command;
  if (typeof action !== 'object' || action === null) return fail('bad-command', 'an action is fold, check, call or raise');
  let handAction: HandAction;
  switch (action.type) {
    case 'fold':
    case 'check':
    case 'call':
      handAction = { seat, type: action.type };
      break;
    case 'raise':
      handAction = { seat, type: 'raise', to: action.to };
      break;
    default:
      return fail('bad-command', 'an action is fold, check, call or raise');
  }
  const result = act(hand.state, handAction);
  if (!result.ok) {
    return fail(result.error.code === 'not-your-turn' ? 'not-your-turn' : 'refused', result.error.message);
  }
  return ok({ type: 'acted', at: now, action: handAction });
}

// ---------------------------------------------------------------------------
// apply
// ---------------------------------------------------------------------------

/** The state of a table made by its first event. */
export function initialState(event: TableEvent): TableState {
  if (event.type !== 'table-created') throw new Error('a journal starts with table-created');
  return {
    config: { ...event.config },
    hostId: event.host.playerId,
    players: [
      { playerId: event.host.playerId, nick: event.host.nick, seat: null, stack: 0, away: false, request: null, timeouts: 0 },
    ],
    running: false,
    paused: false,
    emptyAttempts: 0,
    button: null,
    handNo: 0,
    attempt: null,
    hand: null,
    hands: [],
    voided: [],
    nextAttemptAt: event.at,
    seq: 1,
  };
}

/** The state after the whole journal. */
export function replayTable(events: readonly TableEvent[]): TableState {
  const [first, ...rest] = events;
  let state = initialState(must(first, 'first event'));
  for (const event of rest) state = apply(state, event);
  return state;
}

function copy(state: TableState): TableState {
  return {
    ...state,
    config: { ...state.config },
    players: state.players.map((player) => ({ ...player, request: player.request === null ? null : { ...player.request } })),
    attempt:
      state.attempt === null
        ? null
        : { ...state.attempt, seats: [...state.attempt.seats], commitments: { ...state.attempt.commitments }, keys: { ...state.attempt.keys } },
    hand: state.hand === null ? null : { ...state.hand, actions: [...state.hand.actions] },
    // Records of finished hands never change; the current one is replaced, not edited.
    hands: [...state.hands],
    voided: [...state.voided],
  };
}

export function apply(state: TableState, event: TableEvent): TableState {
  const next = copy(state);
  next.seq += 1;
  const player = (playerId: string): TablePlayer => must(playerOf(next, playerId), `player ${playerId}`);

  switch (event.type) {
    case 'table-created':
      throw new Error('table-created starts a journal');
    case 'player-joined':
      next.players.push({ playerId: event.playerId, nick: event.nick, seat: null, stack: 0, away: false, request: null, timeouts: 0 });
      break;
    case 'seat-requested':
      player(event.playerId).request = { seat: event.seat, buyIn: event.buyIn };
      break;
    case 'seat-approved': {
      const seated = player(event.playerId);
      const request = must(seated.request, 'seat request');
      seated.seat = request.seat;
      seated.stack = request.buyIn;
      seated.request = null;
      // Another request for the same seat can no longer be granted.
      for (const other of next.players) if (other.request?.seat === request.seat) other.request = null;
      if (next.attempt === null && !handInPlay(next)) next.nextAttemptAt = Math.max(next.nextAttemptAt, event.at);
      break;
    }
    case 'seat-declined':
      player(event.playerId).request = null;
      break;
    case 'started':
      next.running = true;
      next.nextAttemptAt = event.at;
      break;
    case 'away': {
      const changed = player(event.playerId);
      changed.away = event.away;
      if (!event.away) changed.timeouts = 0;
      break;
    }
    case 'resumed':
      next.paused = false;
      next.emptyAttempts = 0;
      next.nextAttemptAt = event.at;
      break;
    case 'attempt-started':
      next.attempt = {
        handNo: event.handNo,
        attemptNo: event.attemptNo,
        seats: [...event.seats],
        button: event.button,
        serverSecret: event.serverSecret,
        serverCommitment: event.serverCommitment,
        phase: 'commit',
        deadline: event.at + next.config.keyWindowMs,
        commitments: {},
        keys: {},
      };
      break;
    case 'committed':
      must(next.attempt, 'attempt').commitments[event.seat] = event.commitment;
      break;
    case 'commitments-fixed': {
      const attempt = must(next.attempt, 'attempt');
      attempt.phase = 'reveal';
      attempt.deadline = event.at + next.config.keyWindowMs;
      break;
    }
    case 'key-revealed':
      must(next.attempt, 'attempt').keys[event.seat] = event.key;
      break;
    case 'attempt-voided':
      applyVoided(next, event);
      break;
    case 'hand-dealt':
      applyDealt(next, event.at);
      break;
    case 'acted':
      applyActed(next, event);
      break;
  }
  return next;
}

function applyVoided(next: TableState, event: Extract<TableEvent, { type: 'attempt-voided' }>): void {
  const attempt = must(next.attempt, 'attempt');
  next.voided.push({
    handNo: attempt.handNo,
    attemptNo: attempt.attemptNo,
    reason: event.reason,
    serverCommitment: attempt.serverCommitment,
    serverSecret: attempt.serverSecret,
    commitments: { ...attempt.commitments },
    keys: { ...attempt.keys },
    away: [...event.away],
  });
  for (const seat of event.away) {
    const away = playerAt(next, seat);
    if (away !== undefined) away.away = true;
  }
  if (event.reason === 'no-keys') {
    next.emptyAttempts += 1;
    if (next.emptyAttempts >= EMPTY_ATTEMPTS_TO_PAUSE) next.paused = true;
  } else if (event.reason !== 'restart') {
    next.emptyAttempts = 0;
  }
  next.attempt = null;
  // The next attempt goes at once: to the table this was a short delay.
  next.nextAttemptAt = event.at;
}

function applyDealt(next: TableState, at: number): void {
  const attempt = must(next.attempt, 'attempt');
  const { config } = next;
  const keys = Object.entries(attempt.keys).map(([seat, key]) => ({ seat: Number(seat), key: fromHex(key) }));
  const deck = deriveDeck({
    serverSecret: fromHex(attempt.serverSecret),
    tableId: config.tableId,
    handNo: attempt.handNo,
    variant: TABLE_VARIANT,
    keys,
  });
  const setup: HandSetup = {
    variant: TABLE_VARIANT,
    button: attempt.button,
    smallBlind: config.smallBlind,
    bigBlind: config.bigBlind,
    players: attempt.seats.map((seat) => ({ seat, stack: must(playerAt(next, seat), `player at seat ${seat}`).stack })),
    deck,
  };
  const handState = startHand(setup);
  next.handNo = attempt.handNo;
  next.button = attempt.button;
  next.emptyAttempts = 0;
  next.hand = { handNo: attempt.handNo, setup, actions: [], state: handState, turnDeadline: null };
  next.hands.push({
    handNo: attempt.handNo,
    button: attempt.button,
    seats: [...attempt.seats],
    serverCommitment: attempt.serverCommitment,
    serverSecret: attempt.serverSecret,
    commitments: { ...attempt.commitments },
    keys: { ...attempt.keys },
    hole: Object.fromEntries(handState.seats.map((seat) => [String(seat.seat), [...seat.hole]])),
    boards: handState.boards.map((board) => [...board]),
    voided: next.voided.filter((voided) => voided.handNo === attempt.handNo),
  });
  next.voided = next.voided.filter((voided) => voided.handNo !== attempt.handNo);
  next.attempt = null;
  afterHandStep(next, at);
}

function applyActed(next: TableState, event: Extract<TableEvent, { type: 'acted' }>): void {
  const hand = must(next.hand, 'hand');
  const result = act(hand.state, event.action);
  if (!result.ok) throw new Error(`journal action refused: ${result.error.message}`);
  hand.state = result.state;
  hand.actions.push(event.action);
  const actor = playerAt(next, event.action.seat);
  if (actor !== undefined) actor.timeouts = event.timeout === true ? actor.timeouts + 1 : 0;
  afterHandStep(next, event.at);
}

/** After a deal or an action: the turn clock, and the end of the hand. */
function afterHandStep(next: TableState, at: number): void {
  const hand = must(next.hand, 'hand');
  const record = must(next.hands[next.hands.length - 1], 'hand record');
  next.hands[next.hands.length - 1] = { ...record, boards: hand.state.boards.map((board) => [...board]) };
  if (hand.state.phase !== 'complete') {
    hand.turnDeadline = hand.state.toAct === null ? null : at + next.config.turnMs;
    return;
  }
  hand.turnDeadline = null;
  for (const seat of hand.state.seats) {
    const owner = playerAt(next, seat.seat);
    if (owner !== undefined) owner.stack = seat.stack;
  }
  next.nextAttemptAt = at + next.config.pauseMs;
}

// ---------------------------------------------------------------------------
// What a player sees
// ---------------------------------------------------------------------------

export interface SeatView {
  seat: number;
  playerId: string | null;
  nick: string | null;
  stack: number;
  bet: number;
  committed: number;
  folded: boolean;
  allIn: boolean;
  /** Own cards always; other cards only once the hand turned them face up. */
  cards: string[] | null;
}

export interface HandView {
  handNo: number;
  variant: VariantId;
  button: number;
  smallBlind: number;
  bigBlind: number;
  /** C_s of this hand and the fixed set of commitments: the client checks its own key against them. */
  serverCommitment: string;
  commitments: Record<string, string>;
  seats: SeatView[];
  boards: string[][];
  street: HandState['street'];
  phase: HandState['phase'];
  toAct: number | null;
  turnDeadline: number | null;
  /** Every chip put in so far. */
  pot: number;
  /** For the player to act, and only for him. */
  legal: LegalActions | null;
  history: HistoryEntry[];
  result: null | {
    wonByFold: boolean;
    returned: SeatAmount | null;
    pots: Array<{ amount: number; winners: number[]; shares: SeatAmount[] }>;
    shown: number[];
    /** The hands turned face up: their category and the five cards that play. */
    hands: Array<{ seat: number; category: string; cards: string[] }>;
    net: SeatAmount[];
  };
}

export interface AttemptView {
  handNo: number;
  attemptNo: number;
  seats: number[];
  serverCommitment: string;
  phase: AttemptPhase;
  deadline: number;
  committed: number[];
  /** The fixed set, once fixed. */
  commitments: Record<string, string> | null;
  revealed: number[];
}

export interface PlayerView {
  playerId: string;
  nick: string;
  seat: number | null;
  stack: number;
  away: boolean;
  host: boolean;
  connected: boolean;
  request: { seat: number; buyIn: number } | null;
}

export interface TableView {
  tableId: string;
  seq: number;
  /** Server time when the view was made: deadlines are in this clock. */
  serverTime: number;
  you: PlayerView | null;
  config: TableConfig;
  running: boolean;
  paused: boolean;
  players: PlayerView[];
  attempt: AttemptView | null;
  hand: HandView | null;
  /** Hands dealt so far. */
  handsPlayed: number;
}

const names = (cards: readonly Card[]): string[] => cards.map(cardToString);
const seatsOf = (record: Record<string, unknown>): number[] =>
  Object.keys(record)
    .map(Number)
    .sort((a, b) => a - b);

export function viewFor(state: TableState, playerId: string, connected: ReadonlySet<string>, now: number): TableView {
  const players: PlayerView[] = state.players.map((player) => ({
    playerId: player.playerId,
    nick: player.nick,
    seat: player.seat,
    stack: player.stack,
    away: player.away,
    host: player.playerId === state.hostId,
    connected: connected.has(player.playerId),
    request: player.request === null ? null : { ...player.request },
  }));
  const you = players.find((player) => player.playerId === playerId) ?? null;
  const attempt = state.attempt;
  return {
    tableId: state.config.tableId,
    seq: state.seq,
    serverTime: now,
    you,
    config: { ...state.config },
    running: state.running,
    paused: state.paused,
    players,
    attempt:
      attempt === null
        ? null
        : {
            handNo: attempt.handNo,
            attemptNo: attempt.attemptNo,
            seats: [...attempt.seats],
            serverCommitment: attempt.serverCommitment,
            phase: attempt.phase,
            deadline: attempt.deadline,
            committed: seatsOf(attempt.commitments),
            commitments: attempt.phase === 'reveal' ? { ...attempt.commitments } : null,
            revealed: seatsOf(attempt.keys),
          },
    hand: state.hand === null ? null : handView(state, state.hand, you?.seat ?? null),
    handsPlayed: state.hands.length,
  };
}

function handView(state: TableState, hand: TableHand, mySeat: number | null): HandView {
  const hs = hand.state;
  const record = must(
    state.hands.find((entry) => entry.handNo === hand.handNo),
    'hand record',
  );
  const result = hs.result;
  const shown = new Set(result?.shown ?? []);
  const legal = legalActions(hs);
  return {
    handNo: hand.handNo,
    variant: hs.setup.variant,
    button: hs.setup.button,
    smallBlind: hs.setup.smallBlind,
    bigBlind: hs.setup.bigBlind,
    serverCommitment: record.serverCommitment,
    commitments: { ...record.commitments },
    seats: hs.seats.map((seat) => {
      const owner = playerAt(state, seat.seat);
      const visible = seat.seat === mySeat || shown.has(seat.seat);
      return {
        seat: seat.seat,
        playerId: owner?.playerId ?? null,
        nick: owner?.nick ?? null,
        stack: seat.stack,
        bet: seat.bet,
        committed: seat.committed,
        folded: seat.folded,
        allIn: seat.allIn,
        cards: visible ? names(seat.hole) : null,
      };
    }),
    boards: hs.boards.map(names),
    street: hs.street,
    phase: hs.phase,
    toAct: hs.toAct,
    turnDeadline: hand.turnDeadline,
    pot: hs.seats.reduce((sum, seat) => sum + seat.committed, 0),
    legal: legal !== null && legal.seat === mySeat ? legal : null,
    history: hs.history.map((entry) => ({ ...entry })),
    result:
      result === null
        ? null
        : {
            wonByFold: result.wonByFold,
            returned: result.returned === null ? null : { ...result.returned },
            pots: result.pots.map((pot) => ({
              amount: pot.amount,
              winners: [...pot.winners],
              shares: pot.shares.map((share) => ({ ...share })),
            })),
            shown: [...result.shown],
            hands: result.hands
              .filter((entry) => shown.has(entry.seat))
              .map((entry) => {
                const played = must(entry.results[0], 'played hand');
                return { seat: entry.seat, category: played.category, cards: names(played.cards) };
              }),
            net: result.net.map((entry) => ({ ...entry })),
          },
  };
}

// ---------------------------------------------------------------------------
// The reveal file
// ---------------------------------------------------------------------------

/** The bph-reveal-v1 file of every hand dealt so far: what the table publishes when it closes. */
export function revealFile(state: TableState): {
  format: 'bph-reveal-v1';
  tableId: string;
  hands: Array<Record<string, unknown>>;
} {
  return {
    format: 'bph-reveal-v1',
    tableId: state.config.tableId,
    hands: state.hands.map((record) => ({
      handNo: record.handNo,
      variant: TABLE_VARIANT,
      button: record.button,
      seats: [...record.seats],
      serverCommitment: record.serverCommitment,
      serverSecret: record.serverSecret,
      commitments: { ...record.commitments },
      keys: { ...record.keys },
      hole: Object.fromEntries(Object.entries(record.hole).map(([seat, cards]) => [seat, names(cards)])),
      boards: record.boards.map(names),
      ...(record.voided.length === 0
        ? {}
        : {
            voided: record.voided.map((voided) => ({
              serverCommitment: voided.serverCommitment,
              serverSecret: voided.serverSecret,
              commitments: { ...voided.commitments },
              keys: { ...voided.keys },
            })),
          }),
    })),
  };
}
