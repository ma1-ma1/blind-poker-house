/**
 * What the server sends and accepts at a table, as the client sees it.
 * The engine has the same shapes; the web client never imports the engine,
 * so they are written out here. A server test assigns the engine's view to
 * these types, so the two cannot drift apart without a type error.
 */

export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export type HandPhase = 'betting' | 'discard' | 'run-it-twice' | 'complete';

export interface SeatAmount {
  seat: number;
  amount: number;
}

export interface LegalActions {
  seat: number;
  canCheck: boolean;
  /** Chips a call puts in; 0 when there is nothing to call. */
  call: number;
  /** Street totals a raise may go to, or null. */
  raise: { min: number; max: number } | null;
}

export interface HistoryEntry {
  street: Street;
  seat: number;
  type: string;
  amount: number;
  to: number;
  allIn: boolean;
}

export interface SeatView {
  seat: number;
  playerId: string | null;
  nick: string | null;
  stack: number;
  bet: number;
  committed: number;
  folded: boolean;
  allIn: boolean;
  cards: string[] | null;
  /** Pineapple: the card I threw; never another player's. */
  thrown: string | null;
}

export interface HandResultView {
  wonByFold: boolean;
  returned: SeatAmount | null;
  pots: Array<{ amount: number; winners: number[]; shares: SeatAmount[]; results: number[][] }>;
  shown: number[];
  hands: Array<{ seat: number; category: string; cards: string[]; results: Array<{ category: string; cards: string[] }> }>;
  net: SeatAmount[];
}

export interface HandView {
  handNo: number;
  variant: string;
  button: number;
  smallBlind: number;
  bigBlind: number;
  serverCommitment: string;
  commitments: Record<string, string>;
  seats: SeatView[];
  boards: string[][];
  street: Street;
  phase: HandPhase;
  toAct: number | null;
  turnDeadline: number | null;
  pot: number;
  legal: LegalActions | null;
  history: HistoryEntry[];
  bombPot: number | null;
  pending: number[];
  runItTwice: { from: 'preflop' | 'flop' | 'turn'; agreed: number[] } | null;
  secondRun: string[] | null;
  dead: number;
  timeBought: number | null;
  /** Rabbit hunting after the hand: who asked and the cards that would have come, by board (stage D5). */
  rabbit?: { seat: number; boards: string[][] } | null;
  result: HandResultView | null;
}

export interface AttemptView {
  handNo: number;
  attemptNo: number;
  variant: string;
  seats: number[];
  serverCommitment: string;
  phase: 'commit' | 'reveal';
  deadline: number;
  committed: number[];
  commitments: Record<string, string> | null;
  revealed: number[];
  /** Fixed when the attempt started (the list "for a chat on Opus", point 4); older servers did not send them. */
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
  /** Created the table. */
  owner: boolean;
  connected: boolean;
  request: { seat: number; buyIn: number } | null;
  buyIns: number;
  left: boolean;
  /** Taken off his seat by the host (the list "for a chat on Opus", point 2); older servers did not send it. */
  benched?: boolean;
  rebuyRequest: number | null;
  rebuyUntil: number | null;
  lastBuyIn: number | null;
  /** Hands won and rebuys at this table (stage D3); a server before it sends neither. */
  wins?: number;
  rebuys?: number;
  /** The player's straddle switch (stage D5). */
  straddle?: boolean;
}

export interface TableConfigView {
  tableId: string;
  smallBlind: number;
  bigBlind: number;
  buyIn: number;
  seats: number;
  keyWindowMs: number;
  turnMs: number;
  pauseMs: number;
  schedule: { mode: 'sequence' | 'dealers-choice'; games: readonly string[]; change: { every: 'hand' } | { every: 'round' } | { every: 'hands'; count: number } };
  /** chance: the random bomb pot in percent (stage D5); older servers did not send it. */
  /** chanceIn: where the chance plays (all games, Omaha, the two-board games); older servers did not send it — all. */
  bombPot: { enabled: boolean; bigBlinds: number; chance?: number; chanceIn?: BombChanceGames };
  runItTwice: boolean;
  choiceMs: number;
  discardMs: number;
  runItTwiceMs: number;
  timeBank: { ms: number; price: number };
  rebuyMs: number;
  idleMs: number;
  /** One step of the show of an all-in run-out; older servers did not send it. */
  runoutStepMs?: number;
  /** Rabbit hunting (stage D5); older servers did not send it. */
  rabbit?: boolean;
  /** The pause after a hand by how it ended (stage D3); older servers did not send it. */
  pauseByHand?: boolean;
  /** With it, the pause after a pot without a showdown (stage D7): 3 s; null or not sent (older tables): half the pause. */
  foldPauseMs?: number | null;
  /** After a rabbit the next hand waits at least this long (stage D5); older servers did not send it. */
  rabbitMs?: number;
  /** The straddle is allowed (stage D5). */
  straddle?: boolean;
}

export interface TableView {
  tableId: string;
  seq: number;
  serverTime: number;
  you: PlayerView | null;
  config: TableConfigView;
  running: boolean;
  paused: boolean;
  players: PlayerView[];
  attempt: AttemptView | null;
  hand: HandView | null;
  handsPlayed: number;
  /** The place of the last dealt hand in the list of games (stage D9); older servers did not send it. */
  gameIndex?: number;
  choosing: { chooser: number; options: string[]; fallback: string; deadline: number } | null;
  noGame: boolean;
  votes: Record<string, number>;
  myVote: string | null;
  configNext: TableSettingsView | null;
  closed: { at: number; reason: 'host' | 'idle' } | null;
  closing: boolean;
  chat: Array<{ seq: number; at: number; playerId: string; nick: string; text: string }>;
}

export type PlayerAction =
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'raise'; to: number }
  | { type: 'discard'; card: string }
  | { type: 'run-it-twice'; agree: boolean };

/** Messages to the server over the table's socket. */
export type ClientMessage =
  | { type: 'hello'; token: string }
  | { type: 'request-seat'; seat: number; buyIn: number }
  | { type: 'approve'; playerId: string }
  | { type: 'decline'; playerId: string }
  | { type: 'start' }
  | { type: 'away' }
  | { type: 'back' }
  | { type: 'resume' }
  | { type: 'commit'; handNo: number; attemptNo: number; commitment: string }
  | { type: 'reveal'; handNo: number; attemptNo: number; key: string }
  | { type: 'act'; action: PlayerAction }
  | { type: 'choose-game'; game: string }
  | { type: 'set-config'; changes: TableSettingsView }
  | { type: 'buy-time' }
  | { type: 'rebuy'; amount: number }
  | { type: 'approve-rebuy'; playerId: string }
  | { type: 'decline-rebuy'; playerId: string }
  | { type: 'leave-seat' }
  | { type: 'reset-pin'; playerId: string }
  | { type: 'transfer-host'; playerId: string }
  | { type: 'take-host' }
  | { type: 'vote-host'; playerId: string }
  | { type: 'show-cards'; cards: string[] }
  | { type: 'rabbit' }
  | { type: 'set-straddle'; on: boolean }
  | { type: 'close-table' }
  | { type: 'get-log' }
  | { type: 'unseat'; playerId: string }
  | { type: 'chat'; text: string }
  | { type: 'react'; emoji: string };

/** The quick reactions, in the order of the buttons. */
export const REACTIONS = ['👍', '👏', '😂', '😮', '😢', '🔥'] as const;

/** What the host may change during the game. */
export type TableSettingsView = Partial<
  Pick<TableConfigView, 'smallBlind' | 'bigBlind' | 'buyIn' | 'turnMs' | 'pauseMs' | 'timeBank' | 'bombPot' | 'schedule' | 'runItTwice' | 'rabbit' | 'straddle'>
>;

/** Messages from the server. */
export type ServerMessage =
  | { type: 'view'; view: TableView }
  | { type: 'error'; code: string; message: string }
  | { type: 'notice'; text: string }
  | { type: 'log'; entries: LogEntryView[] }
  | { type: 'reaction'; seat: number; emoji: string }
  /**
   * An all-in run-out: each player's share of the pot, in whole percents, at each step of the show (seat to percent). On
   * two boards also the share on each: by step, by board (stage D9; an older server sends none).
   */
  | { type: 'equity'; handNo: number; steps: Array<Record<string, number>>; boards?: Array<Array<Record<string, number>>> };

/** One entry of the table log, as the server sends it. */
export type LogEntryView =
  | {
      kind: 'hand';
      handNo: number;
      variant: string;
      button: number;
      at: number;
      /**
       * The feed of the log (stage D10, 5): when the hand was dealt, when each action was done and each street came out,
       * the bet given back, the answers to Run it twice, who threw a card and who showed by the button, and when. A
       * server older than that sent none of these: the feed then has the hand's end for every time.
       */
      startedAt?: number;
      players: Array<{ seat: number; nick: string; stack: number }>;
      actions: Array<{ street: string; seat: number; type: string; amount: number; to: number; allIn: boolean; at?: number }>;
      streets?: Array<{ street: 'flop' | 'turn' | 'river'; at: number }>;
      boards: string[][];
      secondRun: string[] | null;
      pots: Array<{ amount: number; winners: number[]; results: number[][]; shares?: Array<{ seat: number; amount: number }> }>;
      returned?: { seat: number; amount: number } | null;
      runItTwice?: { answers: Array<{ seat: number; agree: boolean }>; at: number } | null;
      discards?: Array<{ seat: number; at: number }>;
      shows?: Array<{ seat: number; at: number }>;
      hands: Array<{ seat: number; cards: string[] | null; discarded: string | null; shown: 'showdown' | 'button' | null }>;
      net: Array<{ seat: number; amount: number }>;
      dead: number;
      serverCommitment: string;
      /** Rabbit hunting after the hand (stage D5); older servers did not send it. */
      rabbit?: { seat: number; boards: string[][] } | null;
    }
  | { kind: 'note'; at: number; event: string; nick: string | null; detail: Record<string, unknown> };

/** Where the random bomb pot plays. */
export type BombChanceGames = 'all' | 'omaha' | 'two-boards';
