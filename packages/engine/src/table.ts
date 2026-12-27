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

import { RUNOUT_STEP_MS, runoutSteps } from './runout.js';
import { cardFromString, cardToString, type Card } from './cards.js';
import { dealLayout, dealOrder, fitsDeck, type AllInStreet } from './deal.js';
import { bombDraw, commitmentOf, deriveDeck, fromHex, matchesCommitment, TABLE_ID_PATTERN } from './deck.js';
import {
  act,
  payForTime,
  legalActions,
  startHand,
  type HandAction,
  type HandSetup,
  type HandState,
  type HistoryEntry,
  type LegalActions,
} from './hand.js';
import type { SeatAmount } from './pots.js';
import {
  chooseGame,
  BOMB_CHANCE_GAMES,
  bombChanceApplies,
  bombPotAnte,
  DEFAULT_BOMB_POT,
  NEW_ROTATION,
  planGame,
  type BombPotSettings,
  type GamePlan,
  type GameRotation,
  type GameSchedule,
  type PlayedGame,
} from './games.js';
import { isVariantId, type VariantId } from './variants.js';

/** Stage 3 deals texas only. */
export const TABLE_VARIANT: VariantId = 'texas';
export const MAX_SEATS = 9;
/** Attempts in a row without a single key before the table pauses. */
export const EMPTY_ATTEMPTS_TO_PAUSE = 3;
/** Timeouts in a row before a player is put away. */
export const TIMEOUTS_TO_AWAY = 2;
export const NICK_MAX = 20;
/**
 * No buy-in, rebuy, blind, bomb or price is larger than this at a time (decided 16.12.2026: a million): beyond any
 * game here, it stops a slip of a few zeros, and every sum and every share of a pot stays an exact whole number.
 * Numbers without a limit made the deal throw after the journal was written.
 */
export const MAX_CHIPS = 1_000_000;
/** No wait the host sets is longer than an hour (decided 16.12.2026): a slip must not hold the table for a day. */
export const MAX_WAIT_MS = 3_600_000;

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
  /** Which games are played and how the next one is picked. */
  schedule: GameSchedule;
  /** The bomb pot of the two-board games. */
  bombPot: BombPotSettings;
  /** The table offers run it twice. */
  runItTwice: boolean;
  /** Time for the button to choose the game in dealer's choice. */
  choiceMs: number;
  /** Time for the pineapple discard. */
  discardMs: number;
  /** Time to answer run it twice. */
  runItTwiceMs: number;
  /** More time to act, bought once a turn: how long and for how many chips (into the main pot). */
  timeBank: { ms: number; price: number };
  /** Time to buy chips again after losing them all; 0: no such window. */
  rebuyMs: number;
  /** The table closes by itself after this long with nothing happening; 0: never. */
  idleMs: number;
  /** One step of the show of an all-in run-out (stage D2): the next hand waits for the show. */
  runoutStepMs: number;
  /**
   * The pause after a hand depends on how it ended (stage D3): half of pauseMs after a pot won without a showdown,
   * pauseMs after a showdown, a quarter more after a showdown on two boards. Off: pauseMs after every hand.
   */
  pauseByHand: boolean;
  /**
   * With the pause by hand, the pause after a pot won without a showdown (stage D7): new tables 3 s whatever the host
   * sets for the showdown, never longer than that; null (tables from before D7): half of pauseMs.
   */
  foldPauseMs: number | null;
  /**
   * Rabbit hunting (stage D5): after a hand that ended before the river, any player dealt in may have the board cards
   * that would have come shown to the table, once a hand.
   */
  rabbit: boolean;
  /** After a rabbit, the next hand waits at least this long. */
  rabbitMs: number;
  /** The straddle (stage D5): players may have the seat after the big blind put in 2 BB blind. */
  straddle: boolean;
}

/** What older journals left out: a texas-only table without run it twice, the time and rebuy rules of the plan. */
export const TABLE_DEFAULTS: Pick<
  TableConfig,
  | 'schedule'
  | 'bombPot'
  | 'runItTwice'
  | 'choiceMs'
  | 'discardMs'
  | 'runItTwiceMs'
  | 'timeBank'
  | 'rebuyMs'
  | 'idleMs'
  | 'runoutStepMs'
  | 'pauseByHand'
  | 'foldPauseMs'
  | 'rabbit'
  | 'rabbitMs'
  | 'straddle'
> = {
  schedule: { mode: 'sequence', games: ['texas'], change: { every: 'hand' } },
  bombPot: DEFAULT_BOMB_POT,
  runItTwice: false,
  choiceMs: 10_000,
  discardMs: 15_000,
  runItTwiceMs: 15_000,
  timeBank: { ms: 20_000, price: 10 },
  // A table created before the rebuy window deals on as it did: no window. New tables get 10 s from the server.
  rebuyMs: 0,
  // Nor does it close by itself: new tables get their idle time from the server.
  idleMs: 0,
  // Older tables show a run-out too: the client shows it whatever the table, so the pause waits for it.
  runoutStepMs: RUNOUT_STEP_MS,
  // An older table keeps one pause after every hand; new tables get the pause by hand from the server.
  pauseByHand: false,
  // An older table keeps half the pause after a pot without a showdown; new tables get 3 s from the server.
  foldPauseMs: null,
  // Older tables have no rabbit hunting; new tables get it from the server.
  rabbit: false,
  rabbitMs: 2500,
  straddle: false,
};

/** What the host may change during the game. */
export const SETTING_KEYS = ['smallBlind', 'bigBlind', 'buyIn', 'turnMs', 'pauseMs', 'timeBank', 'bombPot', 'schedule', 'runItTwice', 'rabbit', 'straddle'] as const;
export type TableSettings = Partial<Pick<TableConfig, (typeof SETTING_KEYS)[number]>>;

export type TableConfigInput = Omit<TableConfig, keyof typeof TABLE_DEFAULTS> & Partial<typeof TABLE_DEFAULTS>;

export const withDefaults = (config: TableConfigInput): TableConfig => ({ ...TABLE_DEFAULTS, ...config });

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
  /** Chips bought at this table: the first buy-in and every rebuy. */
  buyIns: number;
  /** The last buy-in or rebuy: the one-tap rebuy. */
  lastBuyIn: number | null;
  /** Left the seat: the stack is kept for his return. */
  left: boolean;
  /** Asked the host for chips. */
  rebuyRequest: number | null;
  /** Lost his chips: until then he may buy again at once, and the next hand waits. */
  rebuyUntil: number | null;
  /** Rebuy approved during a hand he folded: added when the hand ends. */
  pending: number;
  /** Hands in which he got chips from a pot (an uncalled bet coming back is not a win). */
  wins: number;
  /** Rebuys at this table; the first buy-in is not one. */
  rebuys: number;
  /** Straddle when I am the first after the big blind (stage D5): my switch, used at the deal. */
  straddle: boolean;
  /** The host took him off his seat: his stack waits, and he sits again only when the host seats him. */
  benched: boolean;
}

const newPlayer = (playerId: string, nick: string): TablePlayer => ({
  playerId,
  nick,
  seat: null,
  stack: 0,
  away: false,
  request: null,
  timeouts: 0,
  buyIns: 0,
  lastBuyIn: null,
  left: false,
  rebuyRequest: null,
  rebuyUntil: null,
  pending: 0,
  wins: 0,
  rebuys: 0,
  straddle: false,
  benched: false,
});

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
  /** The game, announced before the protocol, and where the rotation goes with it. */
  variant: VariantId;
  rotation: GameRotation;
  /** Fixed when the attempt started (17.12.2026); null in older journals, whose deal reads the table as it is then. */
  terms: AttemptTerms | null;
}

/**
 * What an attempt deals under, fixed when it starts and announced with it, before any key: during the exchange of keys
 * the server may already know the deck, so nothing done then may change the hand (the list "for a chat on Opus", 4).
 */
export interface AttemptTerms {
  /** The chance the random bomb pot is drawn at, in percent; 0: no draw (off, not this game, or a bomb pot by the rule). */
  bombChance: number;
  /** The seat that straddles unless the hand is a bomb pot; null: nobody. */
  straddle: number | null;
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
  variant: VariantId;
  /** Pineapple: the card each seat threw, once the hand is over. */
  discarded: Record<string, Card>;
  /** The second run: the street it ran from and its new cards only. */
  secondRun: { from: AllInStreet; cards: Card[] } | null;
  /** Rabbit hunting: the board cards that would have come, by board. */
  rabbit: Card[][] | null;
  /** The random bomb pot: the chance it was drawn at and whether it came; null when there was no draw. */
  bomb: { chance: number; played: boolean } | null;
}

export interface TableHand {
  handNo: number;
  setup: HandSetup;
  actions: HandAction[];
  state: HandState;
  /** When the player to act runs out of time; null outside the betting. */
  turnDeadline: number | null;
  /** The seat that bought more time on this turn. */
  timeBought: number | null;
  /** Cards shown with the button after the hand: seat to cards. */
  shown: Record<string, Card[]>;
  /** Rabbit hunting after the hand: who asked and the cards that would have come, by board. */
  rabbit: { seat: number; boards: Card[][] } | null;
  /**
   * Who was dealt the cards of each seat: seat to player. A seat may change hands before the next deal; the cards of
   * this hand stay with the player they were dealt to, in every view and for every command about them.
   */
  owners: Record<string, string>;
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
  rotation: GameRotation;
  /** Dealer's choice: the coming button is choosing. */
  choosing: { chooser: number; options: VariantId[]; fallback: VariantId; deadline: number } | null;
  /** The game the next attempt deals: chosen, or kept from a voided attempt. */
  nextGame: PlayedGame | null;
  /** Who has the rights of the host now; the creator of the table is hostId. */
  actingHostId: string;
  hostReason: HostReason;
  /** Votes for a temporary host: voter to candidate. */
  votes: Record<string, string>;
  /** Settings changed during a hand: they apply when it ends. */
  pendingConfig: TableSettings | null;
  /** The table is closed: every secret is out, nothing more is dealt. */
  closed: { at: number; reason: 'host' | 'idle' } | null;
  /** The host closed it during a hand: it closes when the hand ends. */
  closing: boolean;
  /** Time of the last event: the idle clock. */
  lastActiveAt: number;
  /** The chat at the table, the last CHAT_KEPT messages. Not in the hand log, not in the reveal file. */
  chat: ChatMessage[];
}

export interface ChatMessage {
  seq: number;
  at: number;
  playerId: string;
  text: string;
}

export const CHAT_KEPT = 200;
export const CHAT_SHOWN = 50;
export const CHAT_MAX = 300;
/** At most this many messages from one player in CHAT_WINDOW_MS. */
export const CHAT_BURST = 5;
export const CHAT_WINDOW_MS = 10_000;

export type HostReason = 'owner' | 'transfer' | 'offline' | 'vote' | 'back';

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
      /** Missing in stage 3 journals: texas. */
      variant?: VariantId;
      rotation?: GameRotation;
      /** Missing before 17.12.2026: the deal reads the chance and the switches as they are then. */
      terms?: AttemptTerms;
    }
  | { type: 'committed'; at: number; seat: number; commitment: string }
  | { type: 'commitments-fixed'; at: number }
  | { type: 'key-revealed'; at: number; seat: number; key: string }
  | { type: 'attempt-voided'; at: number; reason: VoidReason; away: number[] }
  | { type: 'hand-dealt'; at: number }
  | { type: 'acted'; at: number; action: HandAction; timeout?: boolean; auto?: boolean }
  | { type: 'choice-started'; at: number; chooser: number; options: VariantId[]; fallback: VariantId }
  | { type: 'game-chosen'; at: number; game: VariantId; auto?: boolean }
  /** deferred: changed during the key exchange, so it waits for the end of the hand being dealt (journals before stage 9 have no such mark). */
  | { type: 'config-changed'; at: number; by: string; changes: TableSettings; deferred?: boolean }
  | { type: 'time-bought'; at: number; seat: number; price: number; ms: number }
  | { type: 'rebuy-requested'; at: number; playerId: string; amount: number }
  | { type: 'rebought'; at: number; playerId: string; amount: number; by: string | null }
  | { type: 'rebuy-declined'; at: number; playerId: string; by: string }
  | { type: 'seat-left'; at: number; playerId: string }
  /** The host took a player off his seat (between his hands): as if he left it, but back only through the host. */
  | { type: 'seat-cleared'; at: number; playerId: string; by: string }
  | { type: 'seat-returned'; at: number; playerId: string; seat: number }
  | { type: 'pin-reset'; at: number; by: string; target: string }
  | { type: 'host-changed'; at: number; to: string; reason: Exclude<HostReason, 'owner'>; by: string | null }
  | { type: 'host-voted'; at: number; voter: string; candidate: string }
  | { type: 'cards-shown'; at: number; seat: number; cards: Card[] }
  /** Rabbit hunting: the board cards that would have come, by board (stage D5). */
  | { type: 'rabbit-shown'; at: number; seat: number; boards: Card[][] }
  /** A player's straddle switch (stage D5). */
  | { type: 'straddle-set'; at: number; playerId: string; on: boolean }
  | { type: 'close-requested'; at: number; by: string }
  /** The server came back after a restart: whatever was on a clock gets its time again (stage 9). */
  | { type: 'restarted'; at: number }
  | { type: 'table-closed'; at: number; reason: 'host' | 'idle' }
  | { type: 'chat'; at: number; playerId: string; text: string };

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export type PlayerAction =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'raise'; to: number }
  | { type: 'discard'; card: string }
  | { type: 'run-it-twice'; agree: boolean };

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
  | { type: 'choose-game'; playerId: string; game: VariantId }
  | { type: 'set-config'; playerId: string; changes: TableSettings }
  | { type: 'buy-time'; playerId: string }
  | { type: 'rebuy'; playerId: string; amount: number }
  | { type: 'approve-rebuy'; playerId: string; target: string }
  | { type: 'decline-rebuy'; playerId: string; target: string }
  | { type: 'leave-seat'; playerId: string }
  | { type: 'unseat'; playerId: string; target: string }
  | { type: 'reset-pin'; playerId: string; target: string }
  | { type: 'transfer-host'; playerId: string; target: string }
  | { type: 'take-host'; playerId: string }
  /** The server fills in who is in touch. */
  | { type: 'vote-host'; playerId: string; candidate: string; connected: readonly string[] }
  | { type: 'show-cards'; playerId: string; cards: readonly string[] }
  | { type: 'rabbit'; playerId: string }
  | { type: 'set-straddle'; playerId: string; on: boolean }
  | { type: 'close-table'; playerId: string }
  | { type: 'chat'; playerId: string; text: string }
  // From the server itself:
  | { type: 'host-offline'; connected: readonly string[] }
  | { type: 'host-online'; playerId: string }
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
  | 'not-chooser'
  | 'bad-game'
  | 'nothing-due'
  | 'bad-config'
  | 'already-bought'
  | 'cannot-afford'
  | 'not-seated'
  | 'in-hand'
  | 'already-asked'
  | 'not-owner'
  | 'bad-card'
  | 'closed'
  | 'bad-message'
  | 'too-fast';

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
/** Chips a player or a host may name: whole, positive and within MAX_CHIPS. */
const isAmount = (value: unknown): value is number => isChips(value) && value <= MAX_CHIPS;

export function validateConfig(config: TableConfig): void {
  if (!TABLE_ID_PATTERN.test(config.tableId)) throw new RangeError(`bad table id: ${config.tableId}`);
  if (!isAmount(config.smallBlind) || !isAmount(config.bigBlind) || config.smallBlind > config.bigBlind) {
    throw new RangeError(`blinds must be whole chips with 1 <= small <= big <= ${MAX_CHIPS}`);
  }
  if (!isAmount(config.buyIn)) throw new RangeError(`the buy-in must be a whole number of chips, 1 to ${MAX_CHIPS}`);
  if (!Number.isInteger(config.seats) || config.seats < 2 || config.seats > MAX_SEATS) {
    throw new RangeError(`a table has 2 to ${MAX_SEATS} seats`);
  }
  const { schedule, bombPot } = config;
  if (schedule.mode !== 'sequence' && schedule.mode !== 'dealers-choice') throw new RangeError('the game mode is sequence or dealers-choice');
  if (!Array.isArray(schedule.games) || schedule.games.length === 0 || !schedule.games.every(isVariantId)) {
    throw new RangeError('a table plays at least one known game');
  }
  const every = (schedule.change as { every?: unknown }).every;
  if (every !== 'hand' && every !== 'round' && !(every === 'hands' && isChips((schedule.change as { count?: unknown }).count))) {
    throw new RangeError('the game changes every hand, every round or every N hands');
  }
  if (typeof bombPot.enabled !== 'boolean' || !isChips(bombPot.bigBlinds) || !isAmount(bombPot.bigBlinds * config.bigBlind)) {
    throw new RangeError(`a bomb is a whole number of big blinds, and at most ${MAX_CHIPS} chips`);
  }
  const chance = bombPot.chance ?? 0;
  if (!Number.isInteger(chance) || chance < 0 || chance > 100) throw new RangeError('the chance of a bomb pot is a whole percent, 0 to 100');
  if (bombPot.chanceIn !== undefined && !BOMB_CHANCE_GAMES.includes(bombPot.chanceIn)) {
    throw new RangeError(`the chance of a bomb pot plays in ${BOMB_CHANCE_GAMES.join(', ')}`);
  }
  if (typeof config.runItTwice !== 'boolean') throw new RangeError('run it twice is on or off');
  const { timeBank } = config;
  if (typeof timeBank !== 'object' || timeBank === null || !isAmount(timeBank.price) || !isChips(timeBank.ms) || timeBank.ms > MAX_WAIT_MS) {
    throw new RangeError('more time is a whole number of ms, an hour at most, for a whole number of chips');
  }
  for (const key of ['keyWindowMs', 'turnMs', 'pauseMs', 'choiceMs', 'discardMs', 'runItTwiceMs', 'rebuyMs', 'idleMs', 'runoutStepMs', 'rabbitMs'] as const) {
    if (!Number.isSafeInteger(config[key]) || config[key] < 0) throw new RangeError(`${key} must be a whole number of ms`);
    // The idle time is the server's, not the host's: the server keeps its timer within what a timer can take.
    if (key !== 'idleMs' && config[key] > MAX_WAIT_MS) throw new RangeError(`${key} is an hour at most`);
  }
  if (typeof config.pauseByHand !== 'boolean') throw new RangeError('the pause by hand is on or off');
  const { foldPauseMs } = config;
  if (foldPauseMs !== null && (!Number.isSafeInteger(foldPauseMs) || foldPauseMs < 0 || foldPauseMs > MAX_WAIT_MS)) {
    throw new RangeError('the pause after a pot without a showdown is a whole number of ms, an hour at most');
  }
  if (typeof config.rabbit !== 'boolean') throw new RangeError('rabbit hunting is on or off');
  if (typeof config.straddle !== 'boolean') throw new RangeError('the straddle is allowed or not');
}

/**
 * The pause between the end of a hand and the next deal, before any run-out show is added (stage D3, as measured at
 * PokerNow: 3 s after a pot without a showdown, 6 s after one, 7.7 on two boards — with pauseMs 6000: 3, 6 and 7.5 s).
 * Since D7 the host's pause is the showdown's alone: after a pot without one, new tables wait foldPauseMs.
 */
export function pauseAfter(config: TableConfig, hand: HandState): number {
  if (!config.pauseByHand) return config.pauseMs;
  if (hand.result === null || hand.result.wonByFold) {
    return config.foldPauseMs === null ? Math.round(config.pauseMs / 2) : Math.min(config.foldPauseMs, config.pauseMs);
  }
  return hand.boards.length > 1 ? Math.round(config.pauseMs * 1.25) : config.pauseMs;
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

/** The game of the next hand: kept, played in turn, chosen by the coming button, or none that fits. */
export function planNext(state: TableState): GamePlan {
  const seats = eligibleSeats(state);
  // A game picked already, by the button or before a voided attempt, is dealt unless somebody came back since and the
  // deck no longer serves everyone: then it is planned again.
  if (state.nextGame !== null && fitsDeck(state.nextGame.game, seats.length)) return { kind: 'play', ...state.nextGame };
  return planGame(state.config.schedule, state.rotation, { button: nextButton(seats, state.button), players: seats.length });
}

export function nextDue(state: TableState): Due | null {
  if (state.closed !== null) return null;
  const due = dueToPlay(state);
  // Nothing in play: the idle clock runs.
  if (state.config.idleMs <= 0 || state.attempt !== null || state.choosing !== null || handInPlay(state)) return due;
  const idle = state.lastActiveAt + state.config.idleMs;
  return due !== null && due.at <= idle ? due : { kind: 'tick', at: idle };
}

function dueToPlay(state: TableState): Due | null {
  if (state.attempt !== null) return { kind: 'tick', at: state.attempt.deadline };
  if (state.choosing !== null) return { kind: 'tick', at: state.choosing.deadline };
  if (handInPlay(state)) {
    const deadline = state.hand?.turnDeadline ?? null;
    return deadline === null ? null : { kind: 'tick', at: deadline };
  }
  if (!state.running || state.paused || eligibleSeats(state).length < 2) return null;
  if (planNext(state).kind === 'none') return null;
  // A player who lost his chips has a few seconds to buy again: the hand waits.
  const windows = state.players.flatMap((player) => (player.rebuyUntil === null ? [] : [player.rebuyUntil]));
  return { kind: 'start-attempt', at: Math.max(state.nextAttemptAt, ...windows) };
}

// ---------------------------------------------------------------------------
// decide
// ---------------------------------------------------------------------------

export function createTable(input: TableConfigInput, host: { playerId: string; nick: string }, now: number): TableEvent[] {
  const config = withDefaults(input);
  validateConfig(config);
  const nick = normalizeNick(host.nick);
  if (nick === null) throw new RangeError('bad nick');
  return [{ type: 'table-created', at: now, config: { ...config }, host: { playerId: host.playerId, nick } }];
}

export function decide(state: TableState, command: TableCommand, now: number): DecideResult {
  if (state.closed !== null) {
    switch (command.type) {
      case 'join':
      case 'chat':
        break;
      case 'connected':
      case 'close-table':
      case 'restart':
      case 'host-online':
      case 'host-offline':
        return ok();
      case 'tick':
      case 'start-attempt':
        return fail('nothing-due', 'the table is closed');
      default:
        return fail('closed', 'the table is closed');
    }
  }
  switch (command.type) {
    case 'join':
      return decideJoin(state, command, now);
    case 'request-seat':
      return decideRequestSeat(state, command, now);
    case 'approve':
    case 'decline':
      return decideApproval(state, command, now);
    case 'start':
      if (command.playerId !== state.actingHostId) return fail('not-host', 'only the host starts the game');
      return state.running ? ok() : ok({ type: 'started', at: now });
    case 'away':
    case 'back': {
      const player = playerOf(state, command.playerId);
      if (player === undefined) return fail('unknown-player', 'no such player at this table');
      const away = command.type === 'away';
      return player.away === away ? ok() : ok({ type: 'away', at: now, playerId: player.playerId, away });
    }
    case 'resume':
      if (command.playerId !== state.actingHostId) return fail('not-host', 'only the host lifts the pause');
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
    case 'choose-game': {
      const choosing = state.choosing;
      if (choosing === null) return fail('wrong-phase', 'nobody is choosing a game');
      if (playerOf(state, command.playerId)?.seat !== choosing.chooser) return fail('not-chooser', 'the button chooses the game');
      if (!choosing.options.includes(command.game)) return fail('bad-game', 'this game is not on the list');
      return ok({ type: 'game-chosen', at: now, game: command.game });
    }
    case 'set-config':
      return decideSetConfig(state, command, now);
    case 'buy-time':
      return decideBuyTime(state, command.playerId, now);
    case 'rebuy':
      return decideRebuy(state, command, now);
    case 'approve-rebuy':
    case 'decline-rebuy': {
      if (command.playerId !== state.actingHostId) return fail('not-host', 'only the host approves chips');
      const target = playerOf(state, command.target);
      if (target === undefined) return fail('unknown-player', 'no such player at this table');
      if (target.rebuyRequest === null) return fail('no-request', 'this player has not asked for chips');
      return command.type === 'approve-rebuy'
        ? ok({ type: 'rebought', at: now, playerId: target.playerId, amount: target.rebuyRequest, by: command.playerId })
        : ok({ type: 'rebuy-declined', at: now, playerId: target.playerId, by: command.playerId });
    }
    case 'leave-seat': {
      const player = playerOf(state, command.playerId);
      if (player === undefined) return fail('unknown-player', 'no such player at this table');
      if (player.seat === null) return fail('not-seated', 'you have no seat');
      if (dealtIn(state, player.seat)) return fail('in-hand', 'leave the seat when the hand is over');
      return ok({ type: 'seat-left', at: now, playerId: player.playerId });
    }
    case 'unseat': {
      // A player who keeps holding his key back holds the table on voided attempts: the host takes him off his seat.
      if (command.playerId !== state.actingHostId) return fail('not-host', 'only the host takes a player off his seat');
      const target = playerOf(state, command.target);
      if (target === undefined) return fail('unknown-player', 'no such player at this table');
      if (target.playerId === command.playerId) return fail('refused', 'the host leaves his seat himself');
      if (target.seat === null) return fail('not-seated', 'this player has no seat');
      if (dealtIn(state, target.seat)) return fail('in-hand', 'take him off when his hand is over');
      return ok({ type: 'seat-cleared', at: now, playerId: target.playerId, by: command.playerId });
    }
    case 'reset-pin': {
      // The creator of the table alone, not whoever has the host's right now: with a reset pin anybody signs in under
      // that nick, sees its cards and plays its chips, and a temporary host is a player like the others.
      if (command.playerId !== state.hostId) return fail('not-owner', 'only the creator of the table resets a pin');
      if (playerOf(state, command.target) === undefined) return fail('unknown-player', 'no such player at this table');
      return ok({ type: 'pin-reset', at: now, by: command.playerId, target: command.target });
    }
    case 'transfer-host': {
      if (command.playerId !== state.actingHostId && command.playerId !== state.hostId) return fail('not-host', 'only the host passes his right');
      const target = playerOf(state, command.target);
      if (target === undefined) return fail('unknown-player', 'no such player at this table');
      if (target.seat === null) return fail('not-seated', 'the host is a player at the table');
      if (target.playerId === state.actingHostId) return ok();
      return ok({ type: 'host-changed', at: now, to: target.playerId, reason: 'transfer', by: command.playerId });
    }
    case 'take-host':
      if (command.playerId !== state.hostId) return fail('not-owner', 'only the creator of the table takes the right back');
      return state.actingHostId === state.hostId ? ok() : ok({ type: 'host-changed', at: now, to: state.hostId, reason: 'back', by: command.playerId });
    case 'vote-host':
      return decideVote(state, command, now);
    case 'show-cards':
      return decideShowCards(state, command, now);
    case 'rabbit':
      return decideRabbit(state, command, now);
    case 'set-straddle': {
      if (!state.config.straddle) return fail('refused', 'the straddle is not allowed at this table');
      const me = playerOf(state, command.playerId);
      if (me === undefined) return fail('unknown-player', 'no such player at this table');
      if (me.seat === null) return fail('not-seated', 'only a player at the table straddles');
      if (typeof command.on !== 'boolean') return fail('bad-command', 'the straddle is on or off');
      return me.straddle === command.on ? ok() : ok({ type: 'straddle-set', at: now, playerId: command.playerId, on: command.on });
    }
    case 'chat':
      return decideChat(state, command, now);
    case 'close-table':
      // The creator of the table alone (decided 16.12.2026): closing ends the game for good and opens every card of
      // every hand, and a temporary host is a player like the others. A table left alone closes by itself when idle.
      if (command.playerId !== state.hostId) return fail('not-owner', 'only the creator of the table closes it');
      if (state.closing) return ok();
      return handInPlay(state) || state.attempt !== null || state.choosing !== null
        ? ok({ type: 'close-requested', at: now, by: command.playerId })
        : ok({ type: 'table-closed', at: now, reason: 'host' });
    case 'host-offline':
      return decideHostOffline(state, command.connected, now);
    case 'host-online':
      return command.playerId === state.hostId && state.actingHostId !== state.hostId
        ? ok({ type: 'host-changed', at: now, to: state.hostId, reason: 'back', by: null })
        : ok();
    case 'start-attempt':
      return decideStartAttempt(state, command.serverSecret, now);
    case 'tick':
      return decideTick(state, now);
    case 'restart': {
      // The server was away for nobody knows how long. An attempt to deal is voided; a turn, a discard, an answer, a
      // choice of the game or a window to buy chips that ran out meanwhile would cost a player his hand for the
      // server's own absence, so each of them gets its time again. A table with nothing on a clock is left as it is.
      const events: TableEvent[] = [];
      if (state.attempt !== null) events.push({ type: 'attempt-voided', at: now, reason: 'restart', away: [] });
      const onClock = state.attempt !== null || handInPlay(state) || state.choosing !== null || state.players.some((player) => player.rebuyUntil !== null);
      if (onClock) events.push({ type: 'restarted', at: now });
      return ok(...events);
    }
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
  // Back after leaving the seat: the same stack, any free seat, no host needed.
  if (player.left && !player.benched) return ok({ type: 'seat-returned', at: now, playerId: player.playerId, seat });
  // Taken off by the host: the same stack, but the host seats him.
  if (player.benched) {
    const events: TableEvent[] = [{ type: 'seat-requested', at: now, playerId: player.playerId, seat, buyIn: player.stack }];
    if (player.playerId === state.actingHostId) events.push({ type: 'seat-approved', at: now, playerId: player.playerId });
    return ok(...events);
  }
  if (!isAmount(buyIn)) return fail('bad-amount', `a buy-in is a whole number of chips, 1 to ${MAX_CHIPS}`);
  const events: TableEvent[] = [{ type: 'seat-requested', at: now, playerId: player.playerId, seat, buyIn }];
  // The host needs nobody's approval but his own.
  if (player.playerId === state.actingHostId) events.push({ type: 'seat-approved', at: now, playerId: player.playerId });
  return ok(...events);
}

function decideApproval(
  state: TableState,
  command: Extract<TableCommand, { type: 'approve' | 'decline' }>,
  now: number,
): DecideResult {
  if (command.playerId !== state.actingHostId) return fail('not-host', 'only the host seats players');
  const target = playerOf(state, command.target);
  if (target === undefined) return fail('unknown-player', 'no such player at this table');
  if (target.request === null) return fail('no-request', 'this player has not asked for a seat');
  if (command.type === 'decline') return ok({ type: 'seat-declined', at: now, playerId: target.playerId });
  if (playerAt(state, target.request.seat) !== undefined) return fail('seat-taken', `seat ${target.request.seat} is taken`);
  return ok({ type: 'seat-approved', at: now, playerId: target.playerId });
}

/** The seat is in the attempt to deal or in the hand being played. */
function dealtIn(state: TableState, seat: number): boolean {
  if (state.attempt !== null && state.attempt.seats.includes(seat)) return true;
  return handInPlay(state) && (state.hand?.state.order.includes(seat) ?? false);
}

/** The seat this player was dealt in at, in this hand, or null: by the deal, not by who sits where now. */
function dealtSeat(hand: TableHand, playerId: string): number | null {
  const seat = Object.keys(hand.owners).find((key) => hand.owners[key] === playerId);
  return seat === undefined ? null : Number(seat);
}

function decideChat(state: TableState, command: Extract<TableCommand, { type: 'chat' }>, now: number): DecideResult {
  const player = playerOf(state, command.playerId);
  if (player === undefined) return fail('unknown-player', 'no such player at this table');
  // Everyone the host let in: seated once, away, or out of his seat now.
  if (player.playerId !== state.hostId && player.buyIns === 0 && player.seat === null) {
    return fail('not-seated', 'the chat is for the players the host let in');
  }
  const text = typeof command.text === 'string' ? command.text.replace(/\s+/g, ' ').trim() : '';
  if (text.length === 0 || [...text].length > CHAT_MAX) return fail('bad-message', `a message is 1 to ${CHAT_MAX} characters`);
  const recent = state.chat.filter((message) => message.playerId === player.playerId && message.at > now - CHAT_WINDOW_MS);
  if (recent.length >= CHAT_BURST) return fail('too-fast', 'too many messages at once');
  return ok({ type: 'chat', at: now, playerId: player.playerId, text });
}

function decideShowCards(state: TableState, command: Extract<TableCommand, { type: 'show-cards' }>, now: number): DecideResult {
  const hand = state.hand;
  // After the hand and until the cards of the next one are out (27.12.2026): the button choosing a game and the keys of
  // the next attempt take their seconds, and the last hand is still the hand on the table then.
  if (hand === null || hand.state.phase !== 'complete') {
    return fail('wrong-phase', 'cards are shown after the hand, until the next one is dealt');
  }
  const seat = dealtSeat(hand, command.playerId);
  const dealt = seat === null ? undefined : hand.state.seats.find((entry) => entry.seat === seat);
  if (dealt === undefined) return fail('not-in-hand', 'you were not dealt in this hand');
  if (!Array.isArray(command.cards) || command.cards.length === 0) return fail('bad-command', 'show at least one card');
  const kept = dealt.hole.filter((card) => card !== dealt.discarded);
  const cards: Card[] = [];
  for (const name of command.cards) {
    let card: Card;
    try {
      card = cardFromString(String(name));
    } catch {
      return fail('bad-card', 'not a card');
    }
    // In pineapple the thrown card stays hidden until the table closes.
    if (!kept.includes(card)) return fail('bad-card', 'you can show only the cards you played with');
    if (!cards.includes(card)) cards.push(card);
  }
  return ok({ type: 'cards-shown', at: now, seat: dealt.seat, cards });
}

/**
 * Rabbit hunting: in the window of showing cards, a player dealt in has the board cards that would have come shown to
 * the table — the next places of every board in the deck of this hand (dealLayout), once a hand. Never while the hand
 * is in play: before the event no such card is in anybody's view.
 */
function decideRabbit(state: TableState, command: Extract<TableCommand, { type: 'rabbit' }>, now: number): DecideResult {
  if (!state.config.rabbit) return fail('refused', 'rabbit hunting is off at this table');
  const hand = state.hand;
  if (hand === null || hand.state.phase !== 'complete' || state.attempt !== null || state.choosing !== null) {
    return fail('wrong-phase', 'rabbit hunting is after the hand, before the next one');
  }
  const seat = dealtSeat(hand, command.playerId);
  if (seat === null) return fail('not-in-hand', 'you were not dealt in this hand');
  if (hand.rabbit !== null) return fail('already-sent', 'the rabbit of this hand is out');
  const hs = hand.state;
  if (hs.boards.every((board) => board.length >= 5)) return fail('wrong-phase', 'the board is out to the river');
  const layout = dealLayout(hs.setup.variant, hs.order.length);
  const boards = hs.boards.map((board, b) => must(layout.boards[b], 'board layout').slice(board.length).map((index) => must(hs.setup.deck[index], 'card')));
  return ok({ type: 'rabbit-shown', at: now, seat, boards });
}

function decideSetConfig(state: TableState, command: Extract<TableCommand, { type: 'set-config' }>, now: number): DecideResult {
  if (command.playerId !== state.actingHostId) return fail('not-host', 'only the host changes the table');
  const { changes } = command;
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) return fail('bad-config', 'nothing to change');
  const keys = Object.keys(changes);
  if (keys.length === 0 || !keys.every((key) => (SETTING_KEYS as readonly string[]).includes(key))) {
    return fail('bad-config', `the host may change ${SETTING_KEYS.join(', ')}`);
  }
  try {
    validateConfig({ ...state.config, ...state.pendingConfig, ...changes });
  } catch (error) {
    return fail('bad-config', error instanceof Error ? error.message : 'not a valid table');
  }
  // During the key exchange the hand is as good as dealt: what it is played with was promised when the attempt started.
  const deferred = state.attempt !== null ? { deferred: true } : {};
  return ok({ type: 'config-changed', at: now, by: command.playerId, changes: structuredClone(changes), ...deferred });
}

function decideBuyTime(state: TableState, playerId: string, now: number): DecideResult {
  const hand = state.hand;
  const seat = hand === null ? null : dealtSeat(hand, playerId);
  if (hand === null || !handInPlay(state) || seat === null || hand.state.phase !== 'betting' || hand.state.toAct !== seat) {
    return fail('not-your-turn', 'time is bought on your own turn');
  }
  if (hand.timeBought === seat) return fail('already-bought', 'more time once a turn');
  const { price, ms } = state.config.timeBank;
  const stack = hand.state.seats.find((entry) => entry.seat === seat)?.stack ?? 0;
  if (stack <= price) return fail('cannot-afford', `more time costs ${price}, and you need chips to play`);
  return ok({ type: 'time-bought', at: now, seat, price, ms });
}

function decideRebuy(state: TableState, command: Extract<TableCommand, { type: 'rebuy' }>, now: number): DecideResult {
  const player = playerOf(state, command.playerId);
  if (player === undefined) return fail('unknown-player', 'no such player at this table');
  if (player.seat === null) return fail('not-seated', 'take a seat first');
  if (!isAmount(command.amount)) return fail('bad-amount', `chips are a whole number, 1 to ${MAX_CHIPS}`);
  if (player.rebuyRequest !== null) return fail('already-asked', 'the host has your request already');
  // In a hand: only once folded. The chips come when the hand is over.
  const hand = state.hand;
  if (state.attempt !== null && state.attempt.seats.includes(player.seat)) return fail('in-hand', 'ask for chips when the hand is over');
  if (hand !== null && handInPlay(state)) {
    const seat = hand.state.seats.find((entry) => entry.seat === player.seat);
    if (seat !== undefined && !seat.folded) return fail('in-hand', 'ask for chips when you are not in the hand');
  }
  const open = player.rebuyUntil !== null && now < player.rebuyUntil;
  if (open && command.amount <= Math.max(state.config.buyIn, player.lastBuyIn ?? 0)) {
    return ok({ type: 'rebought', at: now, playerId: player.playerId, amount: command.amount, by: null });
  }
  return ok({ type: 'rebuy-requested', at: now, playerId: player.playerId, amount: command.amount });
}

const seatedIds = (state: TableState): string[] =>
  state.players.filter((player) => player.seat !== null).map((player) => player.playerId);

function decideVote(state: TableState, command: Extract<TableCommand, { type: 'vote-host' }>, now: number): DecideResult {
  const voter = playerOf(state, command.playerId);
  if (voter === undefined) return fail('unknown-player', 'no such player at this table');
  if (voter.seat === null) return fail('not-seated', 'the players at the table vote');
  const candidate = playerOf(state, command.candidate);
  if (candidate === undefined) return fail('unknown-player', 'no such player at this table');
  if (candidate.seat === null) return fail('not-seated', 'the host is a player at the table');
  if (candidate.playerId === state.actingHostId) return fail('bad-command', 'this player is the host already');
  const events: TableEvent[] = [{ type: 'host-voted', at: now, voter: voter.playerId, candidate: candidate.playerId }];
  // The majority of the players at the table and in touch.
  const voters = seatedIds(state).filter((id) => command.connected.includes(id) || id === voter.playerId);
  const votes = { ...state.votes, [voter.playerId]: candidate.playerId };
  const count = voters.filter((id) => votes[id] === candidate.playerId).length;
  if (count * 2 > voters.length) events.push({ type: 'host-changed', at: now, to: candidate.playerId, reason: 'vote', by: null });
  return ok(...events);
}

function decideHostOffline(state: TableState, connected: readonly string[], now: number): DecideResult {
  if (connected.includes(state.actingHostId)) return ok();
  // The next player in touch clockwise from the host who is not.
  const from = playerOf(state, state.actingHostId)?.seat ?? playerOf(state, state.hostId)?.seat ?? 0;
  const candidates = state.players
    .filter((player) => player.seat !== null && player.playerId !== state.actingHostId && connected.includes(player.playerId))
    .sort((a, b) => (a.seat as number) - (b.seat as number));
  const next = candidates.find((player) => (player.seat as number) > from) ?? candidates[0];
  return next === undefined ? ok() : ok({ type: 'host-changed', at: now, to: next.playerId, reason: 'offline', by: null });
}

function decideStartAttempt(state: TableState, serverSecret: string, now: number): DecideResult {
  if (!HEX_32.test(serverSecret)) return fail('bad-key', 'the server secret is 32 bytes of hex');
  const due = nextDue(state);
  if (due === null || due.kind !== 'start-attempt' || now < due.at) return fail('nothing-due', 'no hand to start');
  const plan = planNext(state);
  if (plan.kind === 'none') return fail('nothing-due', 'no game fits the table');
  if (plan.kind === 'choose') {
    return ok({ type: 'choice-started', at: now, chooser: plan.chooser, options: [...plan.options], fallback: plan.fallback });
  }
  const seats = eligibleSeats(state);
  const handNo = state.handNo + 1;
  const attemptNo = state.voided.filter((attempt) => attempt.handNo === handNo).length + 1;
  const button = nextButton(seats, state.button);
  return ok({
    variant: plan.game,
    rotation: plan.rotation,
    type: 'attempt-started',
    at: now,
    handNo,
    attemptNo,
    seats,
    button,
    serverSecret,
    serverCommitment: commitmentOf(fromHex(serverSecret)),
    terms: attemptTerms(state, plan.game, seats, button),
  });
}

/** The terms an attempt deals under, as the table stands when it starts. */
function attemptTerms(state: TableState, variant: VariantId, seats: readonly number[], button: number): AttemptTerms {
  const { config } = state;
  const chance = config.bombPot.chance ?? 0;
  const drawn = bombPotAnte(variant, config.bigBlind, config.bombPot) === null && chance > 0 && bombChanceApplies(variant, config.bombPot);
  // The straddle: blinds, at least three dealt in, the first after the big blind has his switch on and more than 2 BB.
  const order = dealOrder([...seats], button);
  const utg = order.length >= 3 ? playerAt(state, order[2] as number) : undefined;
  const straddles = config.straddle && utg !== undefined && utg.straddle && utg.stack > 2 * config.bigBlind;
  return { bombChance: drawn ? chance : 0, straddle: straddles ? (order[2] as number) : null };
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
  const choosing = state.choosing;
  if (choosing !== null) {
    if (now < choosing.deadline) return fail('nothing-due', 'the button still has time to choose');
    return ok({ type: 'game-chosen', at: now, game: choosing.fallback, auto: true });
  }
  const hand = state.hand;
  if (hand !== null && hand.turnDeadline !== null && hand.state.phase === 'discard') {
    if (now < hand.turnDeadline) return fail('nothing-due', 'the discard is still open');
    // Decided 14.12.2026: the last card dealt goes.
    return ok(
      ...hand.state.pending.map((seat): TableEvent => {
        const hole = must(hand.state.seats.find((entry) => entry.seat === seat), `seat ${seat}`).hole;
        return { type: 'acted', at: now, action: { seat, type: 'discard', card: must(hole[hole.length - 1], 'last card') }, auto: true };
      }),
    );
  }
  if (hand !== null && hand.turnDeadline !== null && hand.state.phase === 'run-it-twice') {
    if (now < hand.turnDeadline) return fail('nothing-due', 'run it twice is still open');
    // Decided 14.12.2026: no answer is a refusal, and one refusal means one run.
    const seat = must(hand.state.pending[0], 'a player to answer');
    return ok({ type: 'acted', at: now, action: { seat, type: 'run-it-twice', agree: false }, auto: true });
  }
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
  if (state.config.idleMs > 0 && !handInPlay(state) && now >= state.lastActiveAt + state.config.idleMs) {
    return ok({ type: 'table-closed', at: now, reason: 'idle' });
  }
  return fail('nothing-due', 'nothing is waiting for time');
}

function decideAct(state: TableState, command: Extract<TableCommand, { type: 'act' }>, now: number): DecideResult {
  const hand = state.hand;
  // One refusal ends run it twice at once: an answer that crossed it on the way has nothing left to answer.
  if (command.action?.type === 'run-it-twice' && (hand === null || hand.state.phase !== 'run-it-twice')) return ok();
  if (hand === null || hand.state.phase === 'complete') return fail('not-in-hand', 'no hand is being played');
  const seat = dealtSeat(hand, command.playerId);
  if (seat === null) return fail('not-in-hand', 'you are not in this hand');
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
    case 'discard': {
      let card: Card;
      try {
        card = cardFromString(String(action.card));
      } catch {
        return fail('bad-command', 'not a card');
      }
      handAction = { seat, type: 'discard', card };
      break;
    }
    case 'run-it-twice':
      if (typeof action.agree !== 'boolean') return fail('bad-command', 'the answer is yes or no');
      handAction = { seat, type: 'run-it-twice', agree: action.agree };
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
    // A stage 3 journal has no games in its config: texas only, as it was played.
    config: withDefaults(event.config),
    hostId: event.host.playerId,
    actingHostId: event.host.playerId,
    hostReason: 'owner',
    votes: {},
    pendingConfig: null,
    closed: null,
    closing: false,
    lastActiveAt: event.at,
    chat: [],
    players: [newPlayer(event.host.playerId, event.host.nick)],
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
    rotation: NEW_ROTATION,
    choosing: null,
    nextGame: null,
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
        : {
            ...state.attempt,
            seats: [...state.attempt.seats],
            commitments: { ...state.attempt.commitments },
            keys: { ...state.attempt.keys },
            terms: state.attempt.terms === null ? null : { ...state.attempt.terms },
          },
    choosing: state.choosing === null ? null : { ...state.choosing, options: [...state.choosing.options] },
    hand: state.hand === null ? null : { ...state.hand, actions: [...state.hand.actions] },
    // Records of finished hands never change; the current one is replaced, not edited.
    hands: [...state.hands],
    voided: [...state.voided],
  };
}

export function apply(state: TableState, event: TableEvent): TableState {
  const next = copy(state);
  next.seq += 1;
  next.lastActiveAt = event.at;
  const player = (playerId: string): TablePlayer => must(playerOf(next, playerId), `player ${playerId}`);

  switch (event.type) {
    case 'table-created':
      throw new Error('table-created starts a journal');
    case 'player-joined':
      next.players.push(newPlayer(event.playerId, event.nick));
      break;
    case 'seat-requested':
      player(event.playerId).request = { seat: event.seat, buyIn: event.buyIn };
      break;
    case 'seat-approved': {
      const seated = player(event.playerId);
      const request = must(seated.request, 'seat request');
      seated.seat = request.seat;
      if (seated.benched) {
        // Back with the stack he had: no buy-in.
        seated.benched = false;
        seated.left = false;
      } else {
        seated.stack = request.buyIn;
        seated.buyIns += request.buyIn;
        seated.lastBuyIn = request.buyIn;
      }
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
      // The time to buy chips again is over.
      for (const waiting of next.players) waiting.rebuyUntil = null;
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
        variant: event.variant ?? TABLE_VARIANT,
        rotation: event.rotation ?? next.rotation,
        terms: event.terms === undefined ? null : { ...event.terms },
      };
      break;
    case 'choice-started':
      next.choosing = {
        chooser: event.chooser,
        options: [...event.options],
        fallback: event.fallback,
        deadline: event.at + next.config.choiceMs,
      };
      break;
    case 'game-chosen': {
      const choosing = must(next.choosing, 'choice');
      next.nextGame = chooseGame({ kind: 'choose', chooser: choosing.chooser, options: choosing.options, fallback: choosing.fallback }, event.game);
      next.choosing = null;
      next.nextAttemptAt = event.at;
      break;
    }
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
    case 'config-changed':
      // The hand in play keeps its blinds and its clock.
      if (handInPlay(next) || event.deferred === true) next.pendingConfig = { ...next.pendingConfig, ...structuredClone(event.changes) };
      else next.config = { ...next.config, ...structuredClone(event.changes) };
      break;
    case 'time-bought': {
      const hand = must(next.hand, 'hand');
      const paid = payForTime(hand.state, event.seat, event.price);
      if (!paid.ok) throw new Error(`journal time refused: ${paid.error.message}`);
      hand.state = paid.state;
      hand.turnDeadline = must(hand.turnDeadline, 'turn deadline') + event.ms;
      hand.timeBought = event.seat;
      break;
    }
    case 'rebuy-requested': {
      const asking = player(event.playerId);
      asking.rebuyRequest = event.amount;
      asking.rebuyUntil = null;
      break;
    }
    case 'rebought': {
      const buyer = player(event.playerId);
      const inHand = handInPlay(next) && buyer.seat !== null && (next.hand?.state.order.includes(buyer.seat) ?? false);
      if (inHand) buyer.pending += event.amount;
      else buyer.stack += event.amount;
      buyer.buyIns += event.amount;
      buyer.rebuys += 1;
      buyer.lastBuyIn = event.amount;
      buyer.rebuyRequest = null;
      buyer.rebuyUntil = null;
      if (next.attempt === null && !handInPlay(next)) next.nextAttemptAt = Math.max(next.nextAttemptAt, event.at);
      break;
    }
    case 'rebuy-declined':
      player(event.playerId).rebuyRequest = null;
      break;
    case 'seat-left':
    case 'seat-cleared': {
      const leaving = player(event.playerId);
      leaving.seat = null;
      leaving.left = true;
      leaving.benched = event.type === 'seat-cleared';
      leaving.away = false;
      leaving.timeouts = 0;
      leaving.request = null;
      leaving.rebuyRequest = null;
      leaving.rebuyUntil = null;
      // His vote, and the votes for him, go with the seat.
      next.votes = Object.fromEntries(
        Object.entries(next.votes).filter(([voter, candidate]) => voter !== leaving.playerId && candidate !== leaving.playerId),
      );
      break;
    }
    case 'seat-returned': {
      const back = player(event.playerId);
      back.seat = event.seat;
      back.left = false;
      back.request = null;
      for (const other of next.players) if (other.request?.seat === event.seat) other.request = null;
      if (next.attempt === null && !handInPlay(next)) next.nextAttemptAt = Math.max(next.nextAttemptAt, event.at);
      break;
    }
    case 'pin-reset':
      // The server forgets the pin; the table only keeps the record.
      break;
    case 'host-changed':
      next.actingHostId = event.to;
      next.hostReason = event.reason;
      next.votes = {};
      break;
    case 'host-voted':
      next.votes = { ...next.votes, [event.voter]: event.candidate };
      break;
    case 'straddle-set':
      player(event.playerId).straddle = event.on;
      break;
    case 'rabbit-shown': {
      const hand = must(next.hand, 'hand');
      hand.rabbit = { seat: event.seat, boards: event.boards.map((board) => [...board]) };
      // Records are replaced, not edited.
      const k = next.hands.findIndex((entry) => entry.handNo === hand.handNo);
      const record = next.hands[k];
      if (record !== undefined) next.hands[k] = { ...record, rabbit: event.boards.map((board) => [...board]) };
      // The table has a moment to look at them.
      next.nextAttemptAt = Math.max(next.nextAttemptAt, event.at + next.config.rabbitMs);
      break;
    }
    case 'cards-shown': {
      const hand = must(next.hand, 'hand');
      const before = hand.shown[String(event.seat)] ?? [];
      hand.shown = { ...hand.shown, [String(event.seat)]: [...before, ...event.cards.filter((card) => !before.includes(card))] };
      break;
    }
    case 'close-requested':
      next.closing = true;
      break;
    case 'restarted': {
      const { config } = next;
      const hand = next.hand;
      // Never less time than was left: time bought before the restart stays bought.
      if (hand !== null && hand.turnDeadline !== null) {
        const window = hand.state.phase === 'discard' ? config.discardMs : hand.state.phase === 'run-it-twice' ? config.runItTwiceMs : config.turnMs;
        hand.turnDeadline = Math.max(hand.turnDeadline, event.at + window);
      }
      if (next.choosing !== null) next.choosing.deadline = Math.max(next.choosing.deadline, event.at + config.choiceMs);
      for (const waiting of next.players) {
        if (waiting.rebuyUntil !== null) waiting.rebuyUntil = Math.max(waiting.rebuyUntil, event.at + config.rebuyMs);
      }
      // The players need a moment to come back before the next deal.
      next.nextAttemptAt = Math.max(next.nextAttemptAt, event.at + config.pauseMs);
      break;
    }
    case 'table-closed':
      next.closed = { at: event.at, reason: event.reason };
      next.closing = false;
      break;
    case 'chat':
      next.chat = [...next.chat, { seq: next.seq, at: event.at, playerId: event.playerId, text: event.text }].slice(-CHAT_KEPT);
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
  // What the host changed during the key exchange waited for this hand; there is no hand, so it applies now.
  if (next.pendingConfig !== null) {
    next.config = { ...next.config, ...next.pendingConfig };
    next.pendingConfig = null;
  }
  // The next attempt deals the same game.
  next.nextGame = { game: attempt.variant, rotation: attempt.rotation };
  next.attempt = null;
  // The next attempt goes at once: to the table this was a short delay.
  next.nextAttemptAt = event.at;
  // The host closed the table while the cards were being dealt: no cards came, it closes now.
  if (next.closing) {
    next.closed = { at: event.at, reason: 'host' };
    next.closing = false;
  }
}

function applyDealt(next: TableState, at: number): void {
  const attempt = must(next.attempt, 'attempt');
  const { config } = next;
  const keys = Object.entries(attempt.keys).map(([seat, key]) => ({ seat: Number(seat), key: fromHex(key) }));
  const input = {
    serverSecret: fromHex(attempt.serverSecret),
    tableId: config.tableId,
    handNo: attempt.handNo,
    variant: attempt.variant,
    keys,
  };
  const deck = deriveDeck(input);
  let bomb = bombPotAnte(attempt.variant, config.bigBlind, config.bombPot);
  // The terms fixed when the attempt started; an older journal has none and reads the table as it is now, as it did.
  const terms = attempt.terms ?? attemptTerms(next, attempt.variant, attempt.seats, attempt.button);
  // The random bomb pot: a draw from the same keys and secret, under its own label; the table learns it with the deal.
  let drawn: HandRecord['bomb'] = null;
  if (bomb === null && terms.bombChance > 0) {
    const played = bombDraw(input) < terms.bombChance;
    drawn = { chance: terms.bombChance, played };
    if (played) bomb = config.bombPot.bigBlinds * config.bigBlind;
  }
  const straddle = bomb === null && terms.straddle !== null;
  const setup: HandSetup = {
    variant: attempt.variant,
    button: attempt.button,
    smallBlind: config.smallBlind,
    bigBlind: config.bigBlind,
    players: attempt.seats.map((seat) => ({ seat, stack: must(playerAt(next, seat), `player at seat ${seat}`).stack })),
    deck,
    ...(bomb === null ? {} : { bombPot: bomb }),
    ...(config.runItTwice ? { runItTwice: true } : {}),
    ...(straddle ? { straddle: true } : {}),
  };
  const handState = startHand(setup);
  next.handNo = attempt.handNo;
  next.button = attempt.button;
  next.emptyAttempts = 0;
  next.rotation = attempt.rotation;
  next.nextGame = null;
  const owners = Object.fromEntries(attempt.seats.map((seat) => [String(seat), must(playerAt(next, seat), `player at seat ${seat}`).playerId]));
  next.hand = { handNo: attempt.handNo, setup, actions: [], state: handState, turnDeadline: null, timeBought: null, shown: {}, rabbit: null, owners };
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
    variant: attempt.variant,
    discarded: {},
    secondRun: null,
    rabbit: null,
    bomb: drawn,
  });
  next.voided = next.voided.filter((voided) => voided.handNo !== attempt.handNo);
  next.attempt = null;
  afterHandStep(next, at, null);
}

function applyActed(next: TableState, event: Extract<TableEvent, { type: 'acted' }>): void {
  const hand = must(next.hand, 'hand');
  const result = act(hand.state, event.action);
  if (!result.ok) throw new Error(`journal action refused: ${result.error.message}`);
  const before = hand.state.phase;
  hand.state = result.state;
  hand.actions.push(event.action);
  const actor = playerAt(next, event.action.seat);
  // A turn played counts, a turn timed out counts against; what the server filled in counts neither way.
  if (actor !== undefined && event.auto !== true) actor.timeouts = event.timeout === true ? actor.timeouts + 1 : 0;
  afterHandStep(next, event.at, before);
}

/** After a deal or an action: the turn clock, and the end of the hand. */
/** Board cards out when a second run starts from this street. */
const SHARED: Record<AllInStreet, number> = { preflop: 0, flop: 3, turn: 4 };

function afterHandStep(next: TableState, at: number, before: HandState['phase'] | null): void {
  const hand = must(next.hand, 'hand');
  const record = must(next.hands[next.hands.length - 1], 'hand record');
  const hs = hand.state;
  next.hands[next.hands.length - 1] = {
    ...record,
    boards: hs.boards.map((board) => [...board]),
    discarded: Object.fromEntries(hs.seats.flatMap((seat) => (seat.discarded === null ? [] : [[String(seat.seat), seat.discarded]]))),
    secondRun: hs.secondRun === null ? null : { from: hs.secondRun.from, cards: hs.secondRun.board.slice(SHARED[hs.secondRun.from]) },
  };
  // The clock: a turn for every turn; the discard and run it twice once, when they open.
  if (hs.phase === 'betting') {
    hand.turnDeadline = hs.toAct === null ? null : at + next.config.turnMs;
    hand.timeBought = null;
    return;
  }
  if (hs.phase === 'discard') {
    if (before !== 'discard') hand.turnDeadline = at + next.config.discardMs;
    return;
  }
  if (hs.phase === 'run-it-twice') {
    if (before !== 'run-it-twice') hand.turnDeadline = at + next.config.runItTwiceMs;
    return;
  }
  hand.turnDeadline = null;
  hand.timeBought = null;
  // A won hand for everyone who got chips from a pot, once a hand.
  const winners = new Set((hs.result?.pots ?? []).flatMap((pot) => pot.shares.filter((share) => share.amount > 0).map((share) => share.seat)));
  for (const seat of winners) {
    const owner = playerAt(next, seat);
    if (owner !== undefined) owner.wins += 1;
  }
  for (const seat of hand.state.seats) {
    const owner = playerAt(next, seat.seat);
    if (owner === undefined) continue;
    owner.stack = seat.stack + owner.pending;
    owner.pending = 0;
    // Lost it all: a few seconds to buy again before the next hand.
    if (owner.stack === 0 && next.config.rebuyMs > 0) owner.rebuyUntil = at + next.config.rebuyMs;
  }
  // What the host changed during the hand applies now.
  if (next.pendingConfig !== null) {
    next.config = { ...next.config, ...next.pendingConfig };
    next.pendingConfig = null;
  }
  // An all-in hand is shown street by street: the pause waits for the show (stage D2).
  next.nextAttemptAt = at + pauseAfter(next.config, hand.state) + runoutSteps(hand.state) * next.config.runoutStepMs;
  // The host closed the table during the hand: it closes now.
  if (next.closing) {
    next.closed = { at, reason: 'host' };
    next.closing = false;
  }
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
  /** Own cards always; other cards only once the hand turned them face up, and never a thrown card. */
  cards: string[] | null;
  /** Pineapple: the card I threw. Another player's thrown card is never shown. */
  thrown: string | null;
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
  /** The bomb each player put in, in a bomb pot. */
  bombPot: number | null;
  /** Who still has to throw a card, or to answer run it twice. */
  pending: number[];
  runItTwice: { from: AllInStreet; agreed: number[] } | null;
  /** The whole board of the second run, when there was one. */
  secondRun: string[] | null;
  /** Chips paid for time, in the main pot. */
  dead: number;
  /** The seat that bought more time on this turn. */
  timeBought: number | null;
  /** Rabbit hunting after the hand: who asked and the cards that would have come, by board; null before that. */
  rabbit: { seat: number; boards: string[][] } | null;
  result: null | {
    wonByFold: boolean;
    returned: SeatAmount | null;
    /** results: the winners on each board, or on each run. */
    pots: Array<{ amount: number; winners: number[]; shares: SeatAmount[]; results: number[][] }>;
    shown: number[];
    /** The hands turned face up: their category and the five cards that play. */
    hands: Array<{ seat: number; category: string; cards: string[]; results: Array<{ category: string; cards: string[] }> }>;
    net: SeatAmount[];
  };
}

export interface AttemptView {
  handNo: number;
  attemptNo: number;
  variant: VariantId;
  seats: number[];
  serverCommitment: string;
  phase: AttemptPhase;
  deadline: number;
  committed: number[];
  /** The fixed set, once fixed. */
  commitments: Record<string, string> | null;
  revealed: number[];
  /** The terms it deals under, fixed at its start: the chance of the random bomb pot, the seat that straddles. */
  bombChance?: number;
  straddle?: number | null;
}

export interface PlayerView {
  playerId: string;
  nick: string;
  seat: number | null;
  stack: number;
  away: boolean;
  /** Has the rights of the host now. */
  host: boolean;
  /** Created the table: takes the right back. */
  owner: boolean;
  connected: boolean;
  request: { seat: number; buyIn: number } | null;
  buyIns: number;
  left: boolean;
  rebuyRequest: number | null;
  rebuyUntil: number | null;
  lastBuyIn: number | null;
  /** Hands won (got chips from a pot) and rebuys at this table (stage D3). */
  wins: number;
  rebuys: number;
  /** The player's straddle switch (stage D5). */
  straddle: boolean;
  /** Taken off his seat by the host: back only when the host seats him. */
  benched: boolean;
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
  /**
   * The place of the last dealt hand in the list of games, from 0 (stage D9): a game may be in the list more than once,
   * and what comes next follows its place. -1 before the first hand and for a game the button chose.
   */
  gameIndex: number;
  /** Dealer's choice: the coming button chooses the next game. */
  choosing: { chooser: number; options: VariantId[]; fallback: VariantId; deadline: number } | null;
  /** The table could deal but no allowed game fits it. */
  noGame: boolean;
  /** Votes for a temporary host: candidate to the number of votes. */
  votes: Record<string, number>;
  myVote: string | null;
  /** What the host changed during the hand: it applies when the hand ends. */
  configNext: TableSettings | null;
  closed: { at: number; reason: 'host' | 'idle' } | null;
  /** The host closed the table during a hand: it closes when the hand ends. */
  closing: boolean;
  /** The last messages of the chat. */
  chat: Array<{ seq: number; at: number; playerId: string; nick: string; text: string }>;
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
    host: player.playerId === state.actingHostId,
    owner: player.playerId === state.hostId,
    connected: connected.has(player.playerId),
    request: player.request === null ? null : { ...player.request },
    buyIns: player.buyIns,
    left: player.left,
    rebuyRequest: player.rebuyRequest,
    rebuyUntil: player.rebuyUntil,
    lastBuyIn: player.lastBuyIn,
    wins: player.wins,
    rebuys: player.rebuys,
    straddle: player.straddle,
    benched: player.benched,
  }));
  const votes: Record<string, number> = {};
  for (const candidate of Object.values(state.votes)) votes[candidate] = (votes[candidate] ?? 0) + 1;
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
            variant: attempt.variant,
            seats: [...attempt.seats],
            serverCommitment: attempt.serverCommitment,
            phase: attempt.phase,
            deadline: attempt.deadline,
            committed: seatsOf(attempt.commitments),
            commitments: attempt.phase === 'reveal' ? { ...attempt.commitments } : null,
            revealed: seatsOf(attempt.keys),
            ...(attempt.terms === null ? {} : { bombChance: attempt.terms.bombChance, straddle: attempt.terms.straddle }),
          },
    hand: state.hand === null ? null : handView(state, state.hand, playerId),
    handsPlayed: state.hands.length,
    gameIndex: state.rotation.index,
    choosing: state.choosing === null ? null : { ...state.choosing, options: [...state.choosing.options] },
    noGame:
      state.running && !state.paused && state.attempt === null && state.choosing === null && !handInPlay(state) &&
      eligibleSeats(state).length >= 2 && planNext(state).kind === 'none',
    votes,
    myVote: state.votes[playerId] ?? null,
    configNext: state.pendingConfig === null ? null : structuredClone(state.pendingConfig),
    closed: state.closed === null ? null : { ...state.closed },
    closing: state.closing,
    chat: state.chat.slice(-CHAT_SHOWN).map((message) => ({
      ...message,
      nick: state.players.find((player) => player.playerId === message.playerId)?.nick ?? '',
    })),
  };
}

function handView(state: TableState, hand: TableHand, viewer: string): HandView {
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
      // The player who was dealt these cards: the seat may be somebody else's by now, or nobody's.
      const owner = playerOf(state, hand.owners[String(seat.seat)] ?? '');
      const mine = owner !== undefined && owner.playerId === viewer;
      // After the table closed (V3), every card of the hand; before, own cards and what was shown.
      const open = state.closed !== null;
      const byButton = hand.shown[String(seat.seat)] ?? null;
      const visible = mine || open || shown.has(seat.seat) || byButton !== null;
      // A shown hand shows the cards it played with: the thrown card stays hidden.
      const cards =
        mine || open
          ? seat.hole
          : shown.has(seat.seat)
            ? seat.hole.filter((card) => card !== seat.discarded)
            : (byButton ?? []);
      return {
        seat: seat.seat,
        playerId: owner?.playerId ?? null,
        nick: owner?.nick ?? null,
        stack: seat.stack,
        bet: seat.bet,
        committed: seat.committed,
        folded: seat.folded,
        allIn: seat.allIn,
        cards: visible ? names(cards) : null,
        thrown: (mine || open) && seat.discarded !== null ? cardToString(seat.discarded) : null,
      };
    }),
    boards: hs.boards.map(names),
    street: hs.street,
    phase: hs.phase,
    toAct: hs.toAct,
    turnDeadline: hand.turnDeadline,
    // The chips paid for time are in the pot too.
    pot: hs.seats.reduce((sum, seat) => sum + seat.committed, 0) + hs.dead,
    legal: legal !== null && hand.owners[String(legal.seat)] === viewer ? legal : null,
    history: hs.history.map((entry) => ({ ...entry })),
    bombPot: hs.setup.bombPot ?? null,
    pending: [...hs.pending],
    runItTwice: hs.runItTwice === null ? null : { from: hs.runItTwice.from, agreed: [...hs.runItTwice.agreed] },
    secondRun: hs.secondRun === null ? null : names(hs.secondRun.board),
    dead: hs.dead,
    timeBought: hand.timeBought,
    // Only from the event: before it no card past the board is in any view.
    rabbit: hand.rabbit === null ? null : { seat: hand.rabbit.seat, boards: hand.rabbit.boards.map(names) },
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
              results: pot.results.map((winners) => [...winners]),
            })),
            shown: [...result.shown],
            hands: result.hands
              .filter((entry) => shown.has(entry.seat))
              .map((entry) => {
                const played = must(entry.results[0], 'played hand');
                return {
                  seat: entry.seat,
                  category: played.category,
                  cards: names(played.cards),
                  results: entry.results.map((one) => ({ category: one.category, cards: names(one.cards) })),
                };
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
  voided?: Array<Record<string, unknown>>;
} {
  // Attempts voided since the last deal: no hand came after them, they go after the hands (17.12.2026). Before, they
  // were left out; a file without them has no such field.
  const after = state.voided.map((voided) => ({
    handNo: voided.handNo,
    serverCommitment: voided.serverCommitment,
    serverSecret: voided.serverSecret,
    commitments: { ...voided.commitments },
    keys: { ...voided.keys },
  }));
  return {
    format: 'bph-reveal-v1',
    tableId: state.config.tableId,
    hands: state.hands.map((record) => ({
      handNo: record.handNo,
      variant: record.variant,
      button: record.button,
      seats: [...record.seats],
      serverCommitment: record.serverCommitment,
      serverSecret: record.serverSecret,
      commitments: { ...record.commitments },
      keys: { ...record.keys },
      hole: Object.fromEntries(Object.entries(record.hole).map(([seat, cards]) => [seat, names(cards)])),
      boards: record.boards.map(names),
      ...(record.secondRun === null ? {} : { secondRun: { from: record.secondRun.from, cards: names(record.secondRun.cards) } }),
      // Rabbit hunting: the cards that would have come, by board.
      ...(record.rabbit === null || record.rabbit === undefined ? {} : { rabbit: record.rabbit.map(names) }),
      // The random bomb pot: the chance and the outcome of the draw.
      ...(record.bomb === null || record.bomb === undefined ? {} : { bomb: { ...record.bomb } }),
      // Pineapple: the card each seat threw.
      ...(Object.keys(record.discarded).length === 0
        ? {}
        : { discarded: Object.fromEntries(Object.entries(record.discarded).map(([seat, card]) => [seat, cardToString(card)])) }),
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
    ...(after.length === 0 ? {} : { voided: after }),
  };
}
