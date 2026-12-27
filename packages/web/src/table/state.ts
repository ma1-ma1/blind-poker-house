/**
 * What the table screen shows, as pure functions of the view the server sent.
 * The components only lay these out; every decision about what to show and
 * what to say is made here, where it is tested.
 */

import { bestFive, categoryWord } from './hands.js';
import type { KeyMark } from './protocol.js';
import type { KeyRing } from './protocol.js';
import type { BombChanceGames, HandResultView, HandView, HistoryEntry, LegalActions, LogEntryView, TableConfigView, TableSettingsView, TableView } from './types.js';

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

export type SuitName = 'clubs' | 'diamonds' | 'hearts' | 'spades';

export interface CardFace {
  rank: string;
  suit: string;
  suitName: SuitName;
  /** For screen readers: "туз пик". */
  label: string;
}

const RANKS: Record<string, [string, string]> = {
  '2': ['2', 'двойка'],
  '3': ['3', 'тройка'],
  '4': ['4', 'четвёрка'],
  '5': ['5', 'пятёрка'],
  '6': ['6', 'шестёрка'],
  '7': ['7', 'семёрка'],
  '8': ['8', 'восьмёрка'],
  '9': ['9', 'девятка'],
  T: ['10', 'десятка'],
  J: ['J', 'валет'],
  Q: ['Q', 'дама'],
  K: ['K', 'король'],
  A: ['A', 'туз'],
};

const SUITS: Record<string, [string, SuitName, string]> = {
  c: ['♣', 'clubs', 'треф'],
  d: ['♦', 'diamonds', 'бубен'],
  h: ['♥', 'hearts', 'червей'],
  s: ['♠', 'spades', 'пик'],
};

export function cardFace(card: string): CardFace {
  const rank = RANKS[card.charAt(0)];
  const suit = SUITS[card.charAt(1)];
  if (card.length !== 2 || rank === undefined || suit === undefined) throw new RangeError(`not a card: ${card}`);
  return { rank: rank[0], suit: suit[0], suitName: suit[1], label: `${rank[1]} ${suit[2]}` };
}

/** Poker words stay English at the table: "Two Pair". */
export const categoryName = (category: string): string => categoryWord(category);

/** Cards each player is dealt, for the backs of hands nobody sees. */
const HOLE_CARDS: Record<string, number> = {
  texas: 2,
  'super-texas': 3,
  pineapple: 3,
  'omaha-4': 4,
  'omaha-5': 5,
  'omaha-4-double': 4,
  'omaha-5-double': 5,
};

// ---------------------------------------------------------------------------
// Seats
// ---------------------------------------------------------------------------

export interface SeatModel {
  seat: number;
  empty: boolean;
  playerId: string | null;
  nick: string | null;
  /** In a hand, the stack behind; otherwise the stack at the table. */
  stack: number;
  /** Chips in front on this street. */
  bet: number;
  me: boolean;
  host: boolean;
  away: boolean;
  connected: boolean;
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  button: boolean;
  toAct: boolean;
  /** Faces shown: mine, or a hand turned up. */
  cards: string[] | null;
  /** Backs to draw for a hand still in that nobody sees. */
  backs: number;
}

/** Cards a hidden hand holds: in pineapple three until its owner has thrown one. */
function backsOf(hand: HandView, seat: number): number {
  const dealt = HOLE_CARDS[hand.variant] ?? 2;
  if (hand.variant !== 'pineapple') return dealt;
  return hand.street === 'preflop' || hand.pending.includes(seat) ? dealt : dealt - 1;
}

/** Game names at the table, in English like the rest of the poker words. */
const GAME_TITLES: Record<string, string> = {
  texas: 'Texas',
  'super-texas': 'Super Texas',
  pineapple: 'Pineapple',
  'omaha-4': 'Omaha 4',
  'omaha-5': 'Omaha 5',
  'omaha-4-double': '4-2',
  'omaha-5-double': '5-2',
};

export const gameTitle = (variant: string): string => GAME_TITLES[variant] ?? variant;

/**
 * The most players a game can be dealt to: 52 cards, five for each board — as the engine's maxPlayers (web does not
 * import engine). 5-2 serves eight: nine would need 45 cards in the hands and 10 on the boards.
 */
export function gameMaxPlayers(variant: string): number {
  const boards = variant.endsWith('-double') ? 2 : 1;
  return Math.floor((52 - 5 * boards) / (HOLE_CARDS[variant] ?? 2));
}

/** The games of a list the deck cannot deal to this many players, each once, with the most it can. */
export function gamesTooBig(games: readonly string[], players: number): Array<{ game: string; max: number }> {
  return [...new Set(games)].filter((game) => gameMaxPlayers(game) < players).map((game) => ({ game, max: gameMaxPlayers(game) }));
}

/** The line under the games in the host's settings when the deck cannot deal some of them to everyone at the table. */
export function settingsGameNote(games: readonly string[], players: number): string | null {
  const big = gamesTooBig(games, players);
  if (big.length === 0) return null;
  const all = big.length === new Set(games).size;
  const list = big.map(({ game, max }) => `${gameTitle(game)} — до ${max}`).join(', ');
  const fate = all ? 'раздач не будет' : big.length === 1 ? 'её пропускают' : 'их пропускают';
  return `${list} игроков: пока за столом ${players}, ${fate}`;
}

/**
 * How many the next hand is dealt to, as the server counts them: seated, not away, with chips; and whoever is still in
 * the hand being played, though all in with nothing behind for now — he may win it.
 */
export function nextHandPlayers(view: TableView): number {
  const hand = view.hand;
  const live = hand !== null && hand.phase !== 'complete';
  const stillIn = new Set(live ? hand.seats.filter((seat) => !seat.folded).map((seat) => seat.seat) : []);
  return view.players.filter((player) => player.seat !== null && !player.away && (player.stack > 0 || stillIn.has(player.seat))).length;
}

/** Whether the random bomb pot is drawn in a game: as the engine's bombChanceApplies (web does not import engine). */
export function bombChanceApplies(variant: string, scope: BombChanceGames | undefined): boolean {
  if (scope === 'two-boards') return variant.endsWith('-double');
  if (scope === 'omaha') return variant.startsWith('omaha');
  return true;
}

/** The line under a game on the front door: how many cards, and the second board. */
const GAME_NOTES: Record<string, string> = {
  texas: '2 карты',
  'super-texas': '3 карты',
  pineapple: '3 карты, сброс',
  'omaha-4': '4 карты',
  'omaha-5': '5 карт',
  'omaha-4-double': '4 карты, 2\u00a0борда',
  'omaha-5-double': '5 карт, 2\u00a0борда',
};

export const gameNote = (variant: string): string => GAME_NOTES[variant] ?? '';

/** What the form «Открыть стол» starts with (Aleksandr, 16.12.2026: 5/10, buy-in 500). */
export const DOOR_DEFAULTS = {
  smallBlind: 5,
  bigBlind: 10,
  buyIn: 500,
  games: ['texas'],
  mode: 'sequence',
  runItTwice: true,
} as const;

export function tableGameName(hand: HandView): string {
  return hand.bombPot !== null ? `${gameTitle(hand.variant)} · Bomb Pot ${hand.bombPot}` : gameTitle(hand.variant);
}

/** The board rows to draw: one board; two boards; or a first and a second run, marked 1 and 2. */
export function boardRows(hand: HandView): Array<{ label: string | null; cards: string[] }> {
  if (hand.secondRun !== null) {
    return [
      { label: '1', cards: hand.boards[0] ?? [] },
      { label: '2', cards: hand.secondRun },
    ];
  }
  if (hand.boards.length === 1) return [{ label: null, cards: hand.boards[0] ?? [] }];
  return hand.boards.map((cards, k) => ({ label: String(k + 1), cards }));
}

/**
 * Two rows of the board lie one over the other (stage D11, 1): the second covers the lower 45 % of the first and stands
 * 8 px to the right. A card of the first row keeps its rank and small suit in sight; the big suit is covered.
 */
export const BOARD_LAP = 0.45;
export const BOARD_SHIFT = 8;

export interface BoardShape {
  /** The leading cards both rows hold — a second run after cards were out: they stand once. 0 on two boards and on one. */
  shared: number;
  /** The row on top. The second lies over the first; at a step of the showdown the board shown comes to the front. */
  front: number;
  /** The labels 1 and 2: left of two boards, at the doubled cards of a second run; none on one board. */
  labels: 'none' | 'left' | 'right';
}

/** How the rows lie; shown — the board of the showdown's step, null outside the steps. */
export function boardShape(rows: ReadonlyArray<{ label: string | null; cards: readonly string[] }>, shown: number | null): BoardShape {
  const [first, second] = rows;
  if (first === undefined || second === undefined) return { shared: 0, front: 0, labels: 'none' };
  let shared = 0;
  while (shared < 5 && first.cards[shared] !== undefined && first.cards[shared] === second.cards[shared]) shared += 1;
  return { shared, front: shown === 0 ? 0 : 1, labels: shared > 0 ? 'right' : 'left' };
}

/** The box the cards of the board fill, in px, for cards W wide and a gap between them. */
export function boardBlock(rows: number, w: number, gap: number): { width: number; height: number } {
  const row = 5 * w + 4 * gap;
  if (rows < 2) return { width: row, height: 1.22 * w };
  return { width: row + BOARD_SHIFT, height: 1.22 * w * (2 - BOARD_LAP) };
}

const myTurnIn = (view: TableView, phase: HandView['phase']): HandView | null => {
  const hand = view.hand;
  const seat = view.you?.seat ?? null;
  return hand !== null && seat !== null && hand.phase === phase && hand.pending.includes(seat) ? hand : null;
};

/** Pineapple: my cards to throw one of, while I still have to. */
export function discardPanel(view: TableView): { cards: string[] } | null {
  const hand = myTurnIn(view, 'discard');
  const mine = hand?.seats.find((seat) => seat.seat === view.you?.seat)?.cards ?? null;
  return hand === null || mine === null ? null : { cards: mine };
}

/** Run it twice: the question, while I have not answered. */
export function ritPanel(view: TableView): { from: 'preflop' | 'flop' | 'turn' } | null {
  const hand = myTurnIn(view, 'run-it-twice');
  return hand?.runItTwice == null ? null : { from: hand.runItTwice.from };
}

/** Dealer's choice: the games I may pick, when I am the button choosing. */
export function choicePanel(view: TableView): { options: Array<{ game: string; name: string }>; fallback: string } | null {
  const choosing = view.choosing;
  if (choosing === null || view.you?.seat == null || choosing.chooser !== view.you.seat) return null;
  return { options: choosing.options.map((game) => ({ game, name: gameTitle(game) })), fallback: gameTitle(choosing.fallback) };
}

/** Table seats in screen order: mine first (at the bottom), then clockwise. */
function seatOrder(view: TableView): number[] {
  const count = view.config.seats;
  const first = view.you?.seat ?? 1;
  return Array.from({ length: count }, (_, k) => ((first - 1 + k) % count) + 1);
}

export function seatModels(view: TableView): SeatModel[] {
  const hand = view.hand;
  const live = hand !== null && hand.phase !== 'complete';
  return seatOrder(view).map((seat) => {
    const player = view.players.find((p) => p.seat === seat) ?? null;
    const inHand = hand?.seats.find((s) => s.seat === seat) ?? null;
    const me = player !== null && player.playerId === view.you?.playerId;
    const folded = inHand?.folded ?? false;
    const cards = inHand?.cards ?? null;
    return {
      seat,
      empty: player === null,
      playerId: player?.playerId ?? null,
      nick: player?.nick ?? null,
      stack: inHand !== null && live ? inHand.stack : (player?.stack ?? 0),
      bet: inHand !== null && live ? inHand.bet : 0,
      me,
      host: player?.host ?? false,
      away: player?.away ?? false,
      connected: player?.connected ?? false,
      inHand: inHand !== null,
      folded,
      allIn: inHand?.allIn ?? false,
      button: hand !== null && hand.button === seat,
      toAct: live && hand?.toAct === seat,
      cards,
      backs: live && inHand !== null && !folded && cards === null ? backsOf(hand, seat) : 0,
    };
  });
}

/**
 * The seats a screen draws (a phone since stage D9, a laptop since D11). A player at the table sees the seats taken and no others, mine first and then
 * clockwise: everyone with a seat, in Away or out of chips too, and the seats of the hand still on the table, though
 * their player has got up since. They are laid out as a table of so many seats; the numbers stay the table's own.
 * Whoever has no seat sees the whole table: the free places are his to choose from.
 */
export function takenSeats(view: TableView): SeatModel[] {
  const all = seatModels(view);
  if (view.you?.seat == null) return all;
  return all.flatMap((model) => {
    if (!model.empty) return [model];
    const dealt = view.hand?.seats.find((seat) => seat.seat === model.seat);
    return dealt === undefined ? [] : [{ ...model, empty: false, nick: dealt.nick, stack: dealt.stack, connected: true }];
  });
}

/**
 * Where seat k of `count` sits on the oval, in percent of its box: k = 0 at the
 * bottom middle, then clockwise on the screen.
 */
export function seatSpots(count: number): Array<{ x: number; y: number }> {
  const round = (value: number): number => Math.round(value * 100) / 100;
  return Array.from({ length: count }, (_, k) => {
    const angle = Math.PI / 2 + (2 * Math.PI * k) / count;
    return { x: round(50 + 50 * Math.cos(angle)), y: round(50 + 50 * Math.sin(angle)) };
  });
}

/** What each seat did last on this street, in words. */
export function lastActions(hand: HandView): Record<number, string> {
  const words = (entry: HistoryEntry): string => {
    if (entry.allIn && entry.type !== 'small-blind' && entry.type !== 'big-blind' && entry.type !== 'ante' && entry.type !== 'straddle') return 'All-in';
    switch (entry.type) {
      case 'straddle':
        // The chips in front show the 2 BB; the word says what they are (stage D5).
        return 'Straddle';
      case 'small-blind':
      case 'big-blind':
      case 'ante':
        // The chips in front show the blinds; the bomb pot ante is in the pot.
        return '';
      case 'fold':
        return 'Fold';
      case 'check':
        return 'Check';
      case 'call':
        return 'Call';
      case 'bet':
        return 'Bet';
      case 'raise':
        return 'Raise';
      default:
        return '';
    }
  };
  const out: Record<number, string> = {};
  for (const entry of hand.history) {
    if (entry.street !== hand.street) continue;
    const text = words(entry);
    if (text !== '') out[entry.seat] = text;
  }
  return out;
}

/** The pot on the felt: every chip in during the hand; once it is over, what the pots paid, without a bet nobody called. */
export function potAmount(hand: HandView): number {
  return hand.result === null ? hand.pot : hand.result.pots.reduce((sum, pot) => sum + pot.amount, 0);
}

/**
 * The pot as the felt shows it (stage D10, 9). In the capsule — what the streets already played gathered, with the
 * antes of a bomb pot and the chips paid for time, without the bets of this street; "всего" — the pot with them, while
 * there is a bet on the felt (the blinds are bets too). The sizes of a raise and the limit count from the whole, as
 * before. After the hand: what the pots paid.
 */
export function potParts(hand: HandView): { pot: number; total: number | null } {
  if (hand.result !== null) return { pot: potAmount(hand), total: null };
  const bets = hand.seats.reduce((sum, seat) => sum + seat.bet, 0);
  return { pot: hand.pot - bets, total: bets > 0 ? hand.pot : null };
}

// ---------------------------------------------------------------------------
// Acting
// ---------------------------------------------------------------------------

export interface ActionPanel {
  canCheck: boolean;
  /** Chips a call puts in; 0 when there is nothing to call. */
  call: number;
  /** The call takes the whole stack. */
  callAllIn: boolean;
  /** allIn: the raise that puts in the whole stack; in pot-limit games it can be above max. */
  raise: { min: number; max: number; allIn: number; word: 'Bet' | 'Raise' } | null;
}

/** The buttons for the player to act, or null when it is not his turn. */
export function actionPanel(view: TableView): ActionPanel | null {
  const hand = view.hand;
  const legal = hand?.legal ?? null;
  if (hand === null || legal === null) return null;
  const me = hand.seats.find((seat) => seat.seat === legal.seat);
  const level = Math.max(0, ...hand.seats.map((seat) => seat.bet));
  return {
    canCheck: legal.canCheck,
    call: legal.call,
    callAllIn: legal.call > 0 && me !== undefined && legal.call >= me.stack,
    raise:
      legal.raise === null
        ? null
        : { ...legal.raise, allIn: (me?.bet ?? 0) + (me?.stack ?? 0), word: level === 0 ? 'Bet' : 'Raise' },
  };
}

/** The words on the button that makes the bet: All-in only for the whole stack; the pot-limit top is "Pot". */
export function raiseLabel(raise: NonNullable<ActionPanel['raise']>, to: number, sum: (value: number) => string = chips): string {
  if (to === raise.allIn) return `All-in ${sum(to)}`;
  if (to === raise.max && raise.max < raise.allIn) return `Pot ${sum(to)}`;
  return raise.word === 'Bet' ? `Bet ${sum(to)}` : `Raise to ${sum(to)}`;
}

/**
 * Quick sizes: the minimum, half, three quarters of the pot, the pot and all in, each once, inside the limits. A size
 * that takes the whole stack is called All-in; in a pot-limit game whose stack is above the limit there is no All-in.
 */
export function betPresets(view: TableView): Array<{ label: string; to: number }> {
  const hand = view.hand;
  const legal = hand?.legal ?? null;
  const raise = actionPanel(view)?.raise ?? null;
  if (hand === null || legal === null || raise === null) return [];
  const { min, max } = raise;
  const level = Math.max(0, ...hand.seats.map((seat) => seat.bet));
  // A pot-sized raise: the bet to match plus the pot after calling it.
  const potAfterCall = hand.pot + legal.call;
  const candidates = [
    { label: 'Min', to: min },
    { label: '½ Pot', to: Math.floor(level + potAfterCall / 2) },
    { label: '¾ Pot', to: Math.floor(level + (potAfterCall * 3) / 4) },
    { label: 'Pot', to: level + potAfterCall },
    { label: 'All-in', to: raise.allIn },
  ];
  const out: Array<{ label: string; to: number }> = [];
  for (const candidate of candidates) {
    if (candidate.label === 'All-in' && raise.allIn > max) continue;
    const to = Math.min(max, Math.max(min, candidate.to));
    const label = to === raise.allIn ? 'All-in' : candidate.label;
    if (!out.some((entry) => entry.to === to)) out.push({ label, to });
  }
  return out;
}

/** A bet in big blinds beside the amount: "7,5 BB", whole ones without a comma. */
export function inBigBlinds(amount: number, bigBlind: number): string {
  if (!(bigBlind > 0)) return '';
  const tenths = Math.round((amount / bigBlind) * 10) / 10;
  return `${String(tenths).replace('.', ',')} BB`;
}

export function clampRaise(value: number, legal: LegalActions): number {
  const raise = legal.raise;
  if (raise === null) return 0;
  if (!Number.isFinite(value)) return raise.min;
  return Math.min(raise.max, Math.max(raise.min, Math.round(value)));
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

export const nickAt = (view: TableView, seat: number): string =>
  view.hand?.seats.find((s) => s.seat === seat)?.nick ?? view.players.find((p) => p.seat === seat)?.nick ?? `место ${seat}`;

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} и ${names[names.length - 1]}`;
}

/** Who won each pot of the hand on the table. */
export function resultLines(view: TableView): string[] {
  const result = view.hand?.result ?? null;
  if (result === null) return [];
  return result.pots.map((pot) => {
    const names = pot.winners.map((seat) => nickAt(view, seat));
    if (pot.results.length > 1) {
      const word = view.hand?.secondRun != null ? 'прогон' : 'борд';
      const parts = pot.results.map((winners, k) => `${k === 0 ? 'первый' : 'второй'} ${word} — ${joinNames(winners.map((seat) => nickAt(view, seat)))}`);
      return `Банк ${pot.amount}: ${parts.join(', ')}`;
    }
    if (result.wonByFold) return `${names[0]} забирает ${pot.amount}, остальные спасовали`;
    const shown = result.hands.find((entry) => entry.seat === pot.winners[0]);
    const what = shown === undefined ? '' : `: ${categoryName(shown.category)}`;
    const verb = names.length === 1 ? 'забирает' : 'делят';
    return `${joinNames(names)} ${verb} ${pot.amount}${what}`;
  });
}

/** The one line that says what the table is waiting for. */
/**
 * The line of the bottom zone while I wait (stage D11, 10). A phone, upright and on its side, does not write whose turn
 * it is: the white plate with the bar of time says it. `clock`: whether the seconds of the turn stand beside the words.
 */
export function zoneStatus(view: TableView, layout: Layout): { text: string; clock: boolean } {
  const hand = view.hand;
  const others = hand !== null && hand.phase === 'betting' && hand.toAct !== null && hand.toAct !== view.you?.seat;
  if (others && layout !== 'laptop' && view.closed === null && view.you?.seat != null) return { text: '', clock: false };
  return { text: statusLine(view), clock: others };
}

export function statusLine(view: TableView): string {
  const you = view.you;
  if (view.closed !== null) return view.closed.reason === 'idle' ? 'Стол закрыт: долго ничего не происходило' : 'Стол закрыт';
  if (you === null) return 'Войдите, чтобы сесть за стол';
  if (view.paused) return 'Нет связи с игроками. Пауза, пока кто-нибудь не вернётся';
  if (you.request !== null) return `Ждём, когда хост подтвердит место ${you.request.seat} и закуп ${you.request.buyIn}`;
  if (you.seat === null) {
    return you.left ? `Вы вышли из-за стола со стеком ${you.stack}. Выберите место, чтобы вернуться` : 'Выберите свободное место';
  }
  const hand = view.hand;
  const live = hand !== null && hand.phase !== 'complete';
  if (live && hand.toAct === you.seat) return 'Ваш ход';
  if (live && hand.phase === 'discard') return hand.pending.includes(you.seat) ? 'Сбросьте карту' : 'Ждём, пока все сбросят карту';
  if (live && hand.phase === 'run-it-twice') {
    return hand.pending.includes(you.seat) ? 'Run it twice?' : 'Ждём ответа: Run it twice';
  }
  if (view.choosing !== null) return view.choosing.chooser === you.seat ? 'Выберите игру' : `${nickAt(view, view.choosing.chooser)} выбирает игру`;
  if (view.noGame) {
    const players = nextHandPlayers(view);
    const big = gamesTooBig(view.config.schedule.games, players);
    if (big.length === 0) return 'Ни одна игра из списка не подходит к столу';
    // One line on a phone: why, in short.
    return `За столом ${players}, а ${big.map(({ game, max }) => `${gameTitle(game)} — до ${max}`).join(', ')} игроков`;
  }
  const playing = live && hand.seats.some((seat) => seat.seat === you.seat && !seat.folded);
  if (!playing && you.rebuyRequest !== null) return `Ждём, когда хост подтвердит докуп ${you.rebuyRequest}`;
  if (!playing && you.stack === 0) {
    return you.rebuyUntil !== null && you.rebuyUntil > view.serverTime
      ? `Докупить фишки? Не больше ${rebuyLimit(view)} — сразу, больше — через хоста`
      : 'Фишки кончились. Докуп — через хоста';
  }
  if (you.away) return 'Вы в Away';
  if (!view.running) return you.host ? 'Начните игру, когда все сядут' : 'Ждём, когда хост начнёт игру';
  const stalled = waitingForPlayers(view);
  if (stalled !== null) return stalled;
  if (live && view.closing) return 'Стол закроется после этой раздачи';
  if (live && hand.toAct !== null) return `Ходит ${nickAt(view, hand.toAct)}`;
  if (live) return 'Открываем карты';
  if (view.attempt !== null) return 'Сдаём следующую раздачу';
  if (hand !== null) return resultLines(view)[0] ?? 'Раздача окончена';
  return 'Ждём второго игрока с фишками';
}

/**
 * The next hand cannot start: fewer than two seated players are in with chips.
 * Who it waits for: the players in Away, else those out of chips.
 */
export function waitingForPlayers(view: TableView): string | null {
  if (!view.running || view.paused || view.closed !== null || view.attempt !== null || view.choosing !== null) return null;
  if (view.hand !== null && view.hand.phase !== 'complete') return null;
  const seated = view.players.filter((player) => player.seat !== null);
  if (seated.filter((player) => !player.away && player.stack > 0).length >= 2) return null;
  const away = seated.filter((player) => player.away && player.stack > 0).map((player) => player.nick);
  if (away.length > 0) return `Ждём игроков: ${joinNames(away)} в Away`;
  const broke = seated.filter((player) => !player.away && player.stack === 0).map((player) => player.nick);
  if (broke.length > 0) return `Ждём докупа: ${joinNames(broke)}`;
  return 'Ждём второго игрока с фишками';
}

/** Why I am in Away, when the table put me there; null when I went myself or it is not known. */
export function awayNote(reason: 'turns' | 'key' | null): string | null {
  if (reason === 'turns') return 'Вы пропустили два хода подряд, стол перевёл вас в Away';
  if (reason === 'key') return 'Ваш ключ не дошёл вовремя, стол перевёл вас в Away';
  return null;
}

/** The last ten seconds of my own clock: the bar and the status line turn red. */
export const isUrgent = (seconds: number | null): boolean => seconds !== null && seconds <= 10;

export function keyNotice(mark: KeyMark | null): string | null {
  switch (mark) {
    case 'included':
      return 'Ваш ключ в колоде этой раздачи';
    case 'missing':
      return 'Ваш ключ не успел в колоду этой раздачи';
    case 'replaced':
      return 'В колоде не ваш ключ с вашего места';
    case 'changed':
      return 'Раздача сдана не из того набора ключей, в который ушёл ваш: колоду мог выбрать сервер';
    case 'altered':
      return 'На экране было не то, что объявлено или записано в файле раскрытия';
    default:
      return null;
  }
}

export function hostRequests(view: TableView): Array<{ playerId: string; nick: string; seat: number; buyIn: number }> {
  if (view.you?.host !== true) return [];
  return view.players.flatMap((player) =>
    player.request === null ? [] : [{ playerId: player.playerId, nick: player.nick, seat: player.request.seat, buyIn: player.request.buyIn }],
  );
}

// ---------------------------------------------------------------------------
// Chips and the host
// ---------------------------------------------------------------------------

const rebuyLimit = (view: TableView): number => Math.max(view.config.buyIn, view.you?.lastBuyIn ?? 0);

export interface ChartRow {
  playerId: string;
  nick: string;
  buyIns: number;
  stack: number;
  /** Stack less buy-ins: what the player is up or down. */
  result: number;
  note: string | null;
  me: boolean;
  /** Hands won and rebuys (stage D3). */
  wins: number;
  rebuys: number;
}

/** Everyone who bought chips: seated by seat, then those who left. */
export function tableChart(view: TableView): ChartRow[] {
  const bought = view.players.filter((player) => player.buyIns > 0);
  const seated = bought.filter((player) => player.seat !== null).sort((a, b) => (a.seat as number) - (b.seat as number));
  const gone = bought.filter((player) => player.seat === null);
  return [...seated, ...gone].map((player) => ({
    playerId: player.playerId,
    nick: player.nick,
    buyIns: player.buyIns,
    stack: player.stack,
    result: player.stack - player.buyIns,
    note: player.left ? `вышел с ${player.stack}` : player.away ? 'отошёл' : null,
    me: player.playerId === view.you?.playerId,
    wins: player.wins ?? 0,
    rebuys: player.rebuys ?? 0,
  }));
}

/** Hands played to the end: numbers do not skip voided attempts, so it is the last hand's number, less one in play. */
export function handsDone(view: TableView): number {
  const inPlay = view.hand !== null && view.hand.phase !== 'complete';
  return Math.max(0, view.handsPlayed - (inPlay ? 1 : 0));
}

export const handsLine = (view: TableView): string => `Сыграно раздач: ${handsDone(view)}`;

/** The pills at a plate on the laptop: hands won, always, and rebuys when there were any. */
export function platePills(view: TableView, seat: number): { wins: number; rebuys: number | null } | null {
  const player = view.players.find((entry) => entry.seat === seat);
  if (player === undefined) return null;
  const rebuys = player.rebuys ?? 0;
  return { wins: player.wins ?? 0, rebuys: rebuys > 0 ? rebuys : null };
}

export interface RebuyPanel {
  /** The one-tap amount: the last buy-in. */
  quick: number;
  /** In the window: up to this goes at once. */
  limit: number | null;
  secondsLeft: number | null;
  /** Asked the host for this much. */
  waiting: number | null;
}

/** Buying chips: when I am seated and not playing in a hand. */
export function rebuyPanel(view: TableView, elapsedMs: number): RebuyPanel | null {
  const you = view.you;
  if (you === null || you.seat === null) return null;
  const hand = view.hand;
  if (hand !== null && hand.phase !== 'complete' && hand.seats.some((seat) => seat.seat === you.seat && !seat.folded)) return null;
  const left = you.rebuyUntil === null ? 0 : Math.ceil((you.rebuyUntil - view.serverTime - elapsedMs) / 1000);
  const open = left > 0;
  return {
    quick: you.lastBuyIn ?? view.config.buyIn,
    limit: open ? rebuyLimit(view) : null,
    secondsLeft: open ? left : null,
    waiting: you.rebuyRequest,
  };
}

/**
 * Leave seat goes through now only when I am not dealt into anything: no hand in play with me in it (a fold still
 * counts until the hand ends) and no deal being set up with me. Otherwise the screen keeps it until then.
 */
export function canLeaveSeat(view: TableView): boolean {
  const seat = view.you?.seat ?? null;
  if (seat === null || view.closed !== null) return false;
  if (view.attempt !== null && view.attempt.seats.includes(seat)) return false;
  const hand = view.hand;
  return !(hand !== null && hand.phase !== 'complete' && hand.seats.some((entry) => entry.seat === seat));
}

/** For the host: who asks for chips. */
export function rebuyRequests(view: TableView): Array<{ playerId: string; nick: string; amount: number }> {
  if (view.you?.host !== true) return [];
  return view.players.flatMap((player) =>
    player.rebuyRequest === null ? [] : [{ playerId: player.playerId, nick: player.nick, amount: player.rebuyRequest }],
  );
}

/** More time: on my turn, once, if I keep chips to play with. */
export function timeBankButton(view: TableView): { label: string } | null {
  const hand = view.hand;
  const seat = view.you?.seat ?? null;
  if (hand === null || seat === null || hand.phase !== 'betting' || hand.toAct !== seat || hand.legal === null) return null;
  if (hand.timeBought !== null) return null;
  const { ms, price } = view.config.timeBank;
  const stack = hand.seats.find((entry) => entry.seat === seat)?.stack ?? 0;
  return stack > price ? { label: `+${Math.round(ms / 1000)} с за ${price}` } : null;
}

/** Who may be voted the temporary host: the players at the table but the host. */
export function voteOptions(view: TableView): Array<{ playerId: string; nick: string; votes: number; mine: boolean }> {
  return view.players
    .filter((player) => player.seat !== null && !player.host)
    .sort((a, b) => (a.seat as number) - (b.seat as number))
    .map((player) => ({ playerId: player.playerId, nick: player.nick, votes: view.votes[player.playerId] ?? 0, mine: view.myVote === player.playerId }));
}

export interface SettingsForm {
  smallBlind: number;
  bigBlind: number;
  buyIn: number;
  turnSeconds: number;
  pauseSeconds: number;
  timeSeconds: number;
  timePrice: number;
  bombPot: boolean;
  bombBigBlinds: number;
  /** The random bomb pot, in percent (stage D5), and where it plays. */
  bombChance: number;
  bombChanceIn: BombChanceGames;
  games: string[];
  mode: 'sequence' | 'dealers-choice';
  runItTwice: boolean;
  /** Rabbit hunting (stage D5). */
  rabbit: boolean;
  /** The straddle allowed (stage D5). */
  straddle: boolean;
}

export function settingsForm(config: TableConfigView): SettingsForm {
  return {
    smallBlind: config.smallBlind,
    bigBlind: config.bigBlind,
    buyIn: config.buyIn,
    turnSeconds: Math.round(config.turnMs / 1000),
    pauseSeconds: Math.round(config.pauseMs / 1000),
    timeSeconds: Math.round(config.timeBank.ms / 1000),
    timePrice: config.timeBank.price,
    bombPot: config.bombPot.enabled,
    bombBigBlinds: config.bombPot.bigBlinds,
    bombChance: config.bombPot.chance ?? 0,
    bombChanceIn: config.bombPot.chanceIn ?? 'all',
    games: [...config.schedule.games],
    mode: config.schedule.mode,
    runItTwice: config.runItTwice,
    rabbit: config.rabbit === true,
    straddle: config.straddle === true,
  };
}

/** The show of a showdown, in seconds: the host's four buttons (stage D7, as PokerNow's 3, 6 and 9, and 12). */
export const SHOWDOWN_SECONDS = [3, 6, 9, 12] as const;

/** The button shown for the pause the form holds: the nearest one, for a number saved before D7. */
export function shownShowdown(form: SettingsForm): number {
  return SHOWDOWN_SECONDS.reduce((best, one) => (Math.abs(one - form.pauseSeconds) < Math.abs(best - form.pauseSeconds) ? one : best));
}

/** The host pressed a button: the number changes only for another button than the one the table shows. */
export function pickShowdown(form: SettingsForm, config: TableConfigView, seconds: number): SettingsForm {
  const was = settingsForm(config).pauseSeconds;
  return { ...form, pauseSeconds: seconds === shownShowdown({ ...form, pauseSeconds: was }) ? was : seconds };
}

/** The number fields of the host's settings. */
export type SettingsNumber =
  | 'smallBlind'
  | 'bigBlind'
  | 'buyIn'
  | 'turnSeconds'
  | 'timeSeconds'
  | 'timePrice'
  | 'bombBigBlinds'
  | 'bombChance';

/** The seven games, in the order of their buttons. */
export const ALL_GAMES: readonly string[] = ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'];

/** The longest row of games the screen makes (stage D9). */
export const MAX_STEPS = 30;

/**
 * A press on a game's button in the settings and on the front door. In turn, the game goes to the end of the row, as many
 * times as it is pressed (stage D9); where the button chooses, it goes in or out.
 */
export function pressGame(games: readonly string[], mode: SettingsForm['mode'], game: string): string[] {
  if (mode === 'sequence') return games.length < MAX_STEPS ? [...games, game] : [...games];
  return ALL_GAMES.filter((one) => (one === game ? !games.includes(game) : games.includes(one)));
}

/** Which game comes next is asked with two games in the row, and whenever the button chooses: else the row could not come back. */
export function asksOrder({ games, mode }: Pick<SettingsForm, 'games' | 'mode'>): boolean {
  return games.length > 1 || mode === 'dealers-choice';
}

/** A press on a game in the row takes that one out. */
export function dropStep(games: readonly string[], at: number): string[] {
  return games.filter((_, k) => k !== at);
}

/** The games as they are saved: the row as it stands, or, where the button chooses, every game once in the order of the buttons. */
export function scheduledGames(games: readonly string[], mode: SettingsForm['mode']): string[] {
  return mode === 'sequence' ? [...games] : ALL_GAMES.filter((game) => games.includes(game));
}

/** What the host has typed into the number fields, where it is not yet the number in the form (an emptied field). */
export type SettingsTexts = Partial<Record<SettingsNumber, string>>;

/**
 * A number typed into the host's settings: only its digits count («1 000», «30 с»). An emptied field stays empty, so the
 * new number can be typed into it, and keeps the number it had until one is.
 */
export function typeSetting(form: SettingsForm, texts: SettingsTexts, key: SettingsNumber, typed: string): { form: SettingsForm; texts: SettingsTexts } {
  const digits = typed.replace(/\D/g, '');
  return { form: digits === '' ? form : { ...form, [key]: Number(digits) }, texts: { ...texts, [key]: digits } };
}

/** The settings can be saved with a game in them and no field left empty. */
export function settingsSaveable(form: SettingsForm, texts: SettingsTexts): boolean {
  return form.games.length > 0 && Object.values(texts).every((text) => text !== '');
}

/**
 * What the sheet of the host's settings shows only when it means something: which game comes next, with more than one
 * game; the bomb pot's fee, when a bomb pot can play (always in 4-2 and 5-2, or by chance); where the chance plays, with
 * a chance; and the button the players will see to buy time.
 */
export function settingsParts(form: SettingsForm): { order: boolean; fee: boolean; chanceIn: boolean; timeButton: string } {
  return {
    order: asksOrder(form),
    fee: form.bombPot || form.bombChance > 0,
    chanceIn: form.bombChance > 0,
    timeButton: `+${form.timeSeconds} с за ${form.timePrice}`,
  };
}

/** Only what the host changed, in the table's own terms. */
export function settingsChanges(form: SettingsForm, config: TableConfigView): TableSettingsView {
  const changes: TableSettingsView = {};
  if (form.smallBlind !== config.smallBlind) changes.smallBlind = form.smallBlind;
  if (form.bigBlind !== config.bigBlind) changes.bigBlind = form.bigBlind;
  if (form.buyIn !== config.buyIn) changes.buyIn = form.buyIn;
  if (form.turnSeconds * 1000 !== config.turnMs) changes.turnMs = form.turnSeconds * 1000;
  if (form.pauseSeconds * 1000 !== config.pauseMs) changes.pauseMs = form.pauseSeconds * 1000;
  if (form.timeSeconds * 1000 !== config.timeBank.ms || form.timePrice !== config.timeBank.price) {
    changes.timeBank = { ms: form.timeSeconds * 1000, price: form.timePrice };
  }
  const chance = config.bombPot.chance ?? 0;
  const chanceIn = config.bombPot.chanceIn ?? 'all';
  if (
    form.bombPot !== config.bombPot.enabled ||
    form.bombBigBlinds !== config.bombPot.bigBlinds ||
    form.bombChance !== chance ||
    form.bombChanceIn !== chanceIn
  ) {
    changes.bombPot = {
      enabled: form.bombPot,
      bigBlinds: form.bombBigBlinds,
      ...(form.bombChance !== 0 || chance !== 0 ? { chance: form.bombChance } : {}),
      // Where it plays is sent once it is not every game, or was not before.
      ...(form.bombChanceIn !== 'all' || config.bombPot.chanceIn !== undefined ? { chanceIn: form.bombChanceIn } : {}),
    };
  }
  const games = scheduledGames(form.games, form.mode);
  if (form.mode !== config.schedule.mode || games.join() !== scheduledGames(config.schedule.games, config.schedule.mode).join()) {
    changes.schedule = { mode: form.mode, games, change: config.schedule.change };
  }
  if (form.runItTwice !== config.runItTwice) changes.runItTwice = form.runItTwice;
  if (form.rabbit !== (config.rabbit === true)) changes.rabbit = form.rabbit;
  if (form.straddle !== (config.straddle === true)) changes.straddle = form.straddle;
  return changes;
}

// ---------------------------------------------------------------------------
// Showing cards, the log and the end of the game
// ---------------------------------------------------------------------------

/**
 * After the hand, for as long as it is the hand on the table (27.12.2026: through the keys of the next one and the
 * button's choice of the game): my cards the table has not seen, the thrown one left out.
 */
export function showPanel(view: TableView): { cards: string[] } | null {
  const hand = view.hand;
  const seat = view.you?.seat ?? null;
  if (view.closed !== null || hand === null || hand.phase !== 'complete') return null;
  if (seat === null || (hand.result?.shown ?? []).includes(seat)) return null;
  const mine = hand.seats.find((entry) => entry.seat === seat);
  if (mine?.cards == null) return null;
  return { cards: mine.cards.filter((card) => card !== mine.thrown) };
}

/** The same cards when the zone is taken by something I have to do: the button to show them stands beside it. */
export function showBeside(view: TableView): { cards: string[] } | null {
  return ['choice', 'away', 'rebuy', 'requests'].includes(bottomZone(view)) ? showPanel(view) : null;
}

const minus = (value: number): string => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

/** The result for the bot, one message: everyone who bought in. */
export function summaryText(view: TableView, date: string): string {
  const rows = tableChart(view);
  const total = rows.reduce((sum, row) => sum + row.result, 0);
  return [
    `Blind Poker House, стол ${view.tableId}, ${date}`,
    handsLine(view),
    ...rows.map((row) => `${row.nick}: закуп ${row.buyIns}, стек ${row.stack}, ${minus(row.result)}`),
    `Сумма итогов: ${minus(total)}`,
  ].join('\n');
}

/** What the check of my keys against the published file found. */
export interface KeysCheck {
  /** Keys of mine published as I sent them. */
  matched: number;
  /** Hands where the published key of my seat is not mine. */
  mismatched: number[];
  /** Keys of mine that are not in the file and need not be: a commitment that came late, an attempt voided after the last hand. */
  missing: number;
  /** Hands where the server commitment or the set of commitments in the file is not what was announced before my key left. */
  changed: number[];
  /** Hands with an attempt my key took part in that the file leaves out. */
  hidden: number[];
  /** Hands dealt at another chance of the random bomb pot than the one announced before my key left (point 4). */
  terms: number[];
}

interface PublishedAttempt {
  serverCommitment?: unknown;
  commitments?: unknown;
  keys?: Record<string, string>;
  bomb?: { chance?: unknown };
}

const sameSeats = (mine: Readonly<Record<string, string>>, published: unknown): boolean => {
  if (typeof published !== 'object' || published === null) return false;
  const seats = Object.keys(mine);
  return seats.length === Object.keys(published).length && seats.every((seat) => mine[seat] === (published as Record<string, unknown>)[seat]);
};

/**
 * My keys from this browser against the published file. The verifier checks the file against itself; only a player's
 * own device can check it against what the server announced before the keys were in. Every attempt of mine is found
 * in the file by the server commitment I was shown before I committed: there my key must be the one I sent, and the
 * set of commitments the one I revealed into. A file where the commitment or the set is another one, or where an
 * attempt I revealed my key into is left out, is a file of a server that could pick the deck.
 */
export function ownKeysCheck(file: unknown, ring: KeyRing): KeysCheck {
  const hands = new Map<number, Record<string, unknown>>();
  const list = typeof file === 'object' && file !== null ? (file as { hands?: unknown }).hands : undefined;
  if (Array.isArray(list)) {
    for (const hand of list) if (typeof hand === 'object' && hand !== null) hands.set(Number((hand as { handNo?: unknown }).handNo), hand as Record<string, unknown>);
  }
  const last = Math.max(0, ...[...hands.keys()].filter((handNo) => Number.isFinite(handNo)));
  // The attempts voided after the last hand, which files have since 17.12.2026: no hand came after them.
  const afterList = typeof file === 'object' && file !== null ? (file as { voided?: unknown }).voided : undefined;
  const after = Array.isArray(afterList) ? (afterList.filter((attempt) => typeof attempt === 'object' && attempt !== null) as Array<PublishedAttempt & { handNo?: unknown }>) : [];
  let matched = 0;
  let missing = 0;
  const mismatched = new Set<number>();
  const changed = new Set<number>();
  const hidden = new Set<number>();
  const terms = new Set<number>();
  for (const entry of Object.values(ring)) {
    const hand = hands.get(entry.handNo) as PublishedAttempt | undefined;
    const voided = Array.isArray((hand as { voided?: unknown } | undefined)?.voided) ? ((hand as { voided: PublishedAttempt[] }).voided ?? []) : [];
    // Attempts 1..n-1 were voided, in order; the last one was dealt.
    const attempts = hand === undefined ? [] : [...voided, hand];
    const byNumber = hand === undefined ? undefined : entry.attemptNo <= voided.length ? voided[entry.attemptNo - 1] : hand;
    const later = entry.handNo > last ? after.find((attempt) => attempt.handNo === entry.handNo && attempt.serverCommitment === entry.serverCommitment) : undefined;
    const found = entry.serverCommitment === '' ? byNumber : (attempts.find((attempt) => attempt?.serverCommitment === entry.serverCommitment) ?? later);
    const seat = String(entry.seat);
    if (found === undefined) {
      // My key is there under another server commitment: the commitment was changed after the keys were in.
      if (attempts.some((attempt) => attempt?.keys?.[seat] === entry.key)) changed.add(entry.handNo);
      // A hand I saw dealt or was shown cards of, or an attempt I revealed my key into before a hand the file has, must be in the file.
      else if (entry.dealt === true || (entry.seen !== undefined && hand === undefined) || (entry.revealed === true && entry.handNo <= last)) hidden.add(entry.handNo);
      else missing += 1;
      continue;
    }
    const published = found.keys?.[seat];
    if (published === undefined) missing += 1;
    else if (published === entry.key) matched += 1;
    else mismatched.add(entry.handNo);
    if (entry.set !== undefined && !sameSeats(entry.set, found.commitments)) changed.add(entry.handNo);
    // The hand dealt from this attempt was drawn at the chance announced with it: none announced, no draw.
    if (entry.bombChance !== undefined && found === hand && (hand.bomb?.chance ?? 0) !== entry.bombChance) terms.add(entry.handNo);
  }
  const sorted = (set: Set<number>): number[] => [...set].sort((a, b) => a - b);
  return { matched, mismatched: sorted(mismatched), missing, changed: sorted(changed), hidden: sorted(hidden), terms: sorted(terms) };
}

/** The check of my keys in words: what is wrong first; ok is false when the file is not what the server announced. */
export function keysVerdict(check: KeysCheck): { ok: boolean; lines: string[] } {
  const handsOf = (list: readonly number[]): string => `${list.length === 1 ? 'раздача' : 'раздачи'} ${list.join(', ')}`;
  const lines: string[] = [];
  if (check.changed.length > 0) {
    lines.push(`Обязательство сервера или набор обязательств в файле не те, что были объявлены до раскрытия вашего ключа: ${handsOf(check.changed)}. Колоду этих раздач сервер мог выбрать.`);
  }
  if (check.hidden.length > 0) {
    lines.push(`В файле нет попытки сдачи, в которой участвовал ваш ключ: ${handsOf(check.hidden)}. Так сервер мог выбирать между колодами.`);
  }
  if (check.terms.length > 0) {
    lines.push(`Процент случайного бомб-пота в файле не тот, что был объявлен до раскрытия вашего ключа: ${handsOf(check.terms)}. Бомб-пот этих раздач сервер мог выбрать.`);
  }
  if (check.mismatched.length > 0) lines.push(`Ваш ключ не совпал с опубликованным в раздачах: ${check.mismatched.join(', ')}`);
  if (lines.length > 0) return { ok: false, lines };
  // Attempts of mine that could not be in the file with my key: it never left this device.
  const unrevealed =
    check.missing === 0
      ? []
      : [
          `Ещё в ${check.missing} ${check.missing % 10 === 1 && check.missing % 100 !== 11 ? 'попытке' : 'попытках'} ваш ключ не раскрывался: обязательство опоздало, попытку отменили раньше или устройство было не на связи. Сверять ${check.missing === 1 ? 'её' : 'их'} не с чем.`,
        ];
  if (check.matched > 0) {
    return {
      ok: true,
      lines: [`Ваши ключи совпали с опубликованными: ${check.matched}. Обязательства сервера и наборы обязательств — те же, что были объявлены до раскрытия ключей.`, ...unrevealed],
    };
  }
  return { ok: true, lines: ['Ключей этого устройства в файле нет', ...unrevealed] };
}

/** A line of the check at the end of the game. */
export interface CheckLine {
  text: string;
  tone: 'ok' | 'bad' | 'note';
}

/**
 * The check at the end of the game, top to bottom; the first line is its headline. The verifier's verdict on the file
 * heads it while the device agrees with the file. When the keys or the cards seen do not agree, that is the news: a red
 * headline and the red lines first, and what the file is by itself is a plain line below — a file made up after the
 * game passes the verifier, and a green headline over red lines said the opposite of them.
 */
export function checkOutcome(
  file: { ok: boolean; headline: string; lines: readonly string[] },
  keys: { ok: boolean; lines: readonly string[] },
  seen: { ok: boolean; lines: readonly string[]; notes: readonly string[] },
): { ok: boolean; lines: CheckLine[] } {
  const as = (tone: CheckLine['tone'], lines: readonly string[]): CheckLine[] => lines.map((text) => ({ text, tone }));
  const device = keys.ok && seen.ok;
  const top: CheckLine[] = device
    ? [...as(file.ok ? 'ok' : 'bad', [file.headline]), ...as('note', file.lines)]
    : [
        ...as('bad', ['Файл расходится с тем, что было за столом', ...(keys.ok ? [] : keys.lines), ...(seen.ok ? [] : seen.lines)]),
        ...as(file.ok ? 'note' : 'bad', [`Файл сам по себе: ${file.headline.charAt(0).toLowerCase()}${file.headline.slice(1)}. ${file.lines.join(' ')}`]),
      ];
  return {
    ok: file.ok && device,
    lines: [...top, ...as('note', keys.ok ? keys.lines : []), ...as('ok', seen.ok ? seen.lines : []), ...as('note', seen.notes)],
  };
}

const STREETS: Record<string, string> = { preflop: 'Префлоп', flop: 'Флоп', turn: 'Тёрн', river: 'Ривер' };

const cardWord = (card: string): string => {
  const face = cardFace(card);
  return `${face.rank}${face.suit}`;
};
const cardWords = (cards: readonly string[]): string => cards.map(cardWord).join(' ');

function actionWord(type: string, amount: number, to: number): string {
  switch (type) {
    case 'small-blind':
      return `малый блайнд ${amount}`;
    case 'big-blind':
      return `большой блайнд ${amount}`;
    case 'ante':
      return `взнос ${amount}`;
    case 'straddle':
      return `straddle ${amount}`;
    case 'fold':
      return 'пас';
    case 'check':
      return 'чек';
    case 'call':
      return `колл ${amount}`;
    case 'bet':
      return `ставка ${to}`;
    case 'raise':
      return `рейз до ${to}`;
    case 'discard':
      return 'сбросил карту';
    case 'run-it-twice-yes':
      return 'раздать дважды — да';
    case 'run-it-twice-no':
      return 'раздать дважды — нет';
    default:
      return type;
  }
}

function noteWords(event: string, nick: string, detail: Record<string, unknown>): string {
  switch (event) {
    case 'seat-approved':
      return `${nick} сел за стол`;
    case 'seat-left':
      return `${nick} вышел из-за стола`;
    case 'seat-cleared':
      return `Хост убрал с места: ${nick}`;
    case 'seat-returned':
      return `${nick} вернулся за стол`;
    case 'away':
      return detail.away === true ? `${nick} отошёл` : `${nick} вернулся`;
    case 'rebought':
      return `${nick} докупил ${String(detail.amount)}`;
    case 'time-bought':
      return `${nick} купил время за ${String(detail.price)}`;
    case 'config-changed':
      return `${nick} изменил настройки стола`;
    case 'host-changed':
      return `Право хоста у ${nick}`;
    case 'pin-reset':
      return `Хост сбросил пин-код: ${nick}`;
    case 'cards-shown':
      return `${nick} показал карты`;
    case 'close-requested':
      return `${nick} закрыл стол: он закроется после раздачи`;
    case 'table-closed':
      return detail.reason === 'idle' ? 'Стол закрыт: долго ничего не происходило' : 'Стол закрыт';
    case 'attempt-voided': {
      // A deal cancelled before any card: the table sees that it happened and whose key was not in.
      const who = Array.isArray(detail.nicks) && detail.nicks.length > 0 ? ` — ${detail.nicks.map(String).join(', ')}` : '';
      const why =
        detail.reason === 'key-missing'
          ? `не раскрыт ключ${who}`
          : detail.reason === 'key-mismatch'
            ? `ключ не сошёлся с обязательством${who}`
            : detail.reason === 'restart'
              ? `сервер перезапускался${who === '' ? '' : `, ключ не был раскрыт${who}`}`
              : 'ни один ключ не пришёл вовремя';
      return `Сдача раздачи ${String(detail.handNo)} отменена до карт: ${why}. Сдаётся заново.`;
    }
    case 'restarted':
      return 'Сервер перезапускался: время на ход и ответы начато заново';
    default:
      return event;
  }
}

/** One log entry in words. */
/** A page of the log: one hand, the notes that came before it, and on the last page the notes after it. */
export interface LogPage {
  hand: LogEntryView | null;
  before: LogEntryView[];
  after: LogEntryView[];
}

/** The log by hands, oldest first, as PokerNow pages through its hand history. */
export function logPages(log: LogEntryView[]): LogPage[] {
  const pages: LogPage[] = [];
  let notes: LogEntryView[] = [];
  for (const entry of log) {
    if (entry.kind === 'hand') {
      pages.push({ hand: entry, before: notes, after: [] });
      notes = [];
    } else {
      notes.push(entry);
    }
  }
  const last = pages.at(-1);
  if (last !== undefined) last.after = notes;
  else if (notes.length > 0) pages.push({ hand: null, before: notes, after: [] });
  return pages;
}

/** Which page to show once the log has grown: who read the last hand moves on to the new one, others stay. */
export function logPageAfterUpdate(at: number | null, pagesBefore: number, pagesNow: number): number {
  const last = Math.max(0, pagesNow - 1);
  if (at === null || at >= pagesBefore - 1) return last;
  return Math.min(at, last);
}

export function logText(entry: LogEntryView): { title: string | null; lines: string[] } {
  if (entry.kind === 'note') return { title: null, lines: [noteWords(entry.event, entry.nick ?? '', entry.detail)] };
  const nick = (seat: number): string => entry.players.find((p) => p.seat === seat)?.nick ?? `место ${seat}`;
  const lines = [`Баттон: ${nick(entry.button)}. Стеки: ${entry.players.map((p) => `${p.nick} ${p.stack}`).join(', ')}`];
  for (const street of ['preflop', 'flop', 'turn', 'river']) {
    const actions = entry.actions.filter((action) => action.street === street);
    if (actions.length === 0) continue;
    const words = actions.map((a) => `${nick(a.seat)} ${actionWord(a.type, a.amount, a.to)}${a.allIn && a.type !== 'fold' ? ' (олл-ин)' : ''}`);
    lines.push(`${STREETS[street]}: ${words.join(', ')}`);
  }
  entry.boards.forEach((board, k) => {
    if (board.length > 0) lines.push(`${entry.boards.length > 1 ? `Борд ${k + 1}` : 'Борд'}: ${cardWords(board)}`);
  });
  if (entry.secondRun !== null) lines.push(`Второй прогон: ${cardWords(entry.secondRun)}`);
  for (const seat of entry.hands) {
    if (seat.cards === null) continue;
    const who = seat.shown === 'button' ? `${nick(seat.seat)} показал` : nick(seat.seat);
    lines.push(`${who}: ${cardWords(seat.cards)}${seat.discarded !== null ? `, сброшена ${cardWord(seat.discarded)}` : ''}`);
  }
  for (const pot of entry.pots) {
    lines.push(
      pot.results.length > 1
        ? `Банк ${pot.amount}: ${pot.results.map((winners, k) => `${k === 0 ? 'первый' : 'второй'} ${entry.secondRun !== null ? 'прогон' : 'борд'} — ${joinNames(winners.map(nick))}`).join(', ')}`
        : `Банк ${pot.amount}: ${joinNames(pot.winners.map(nick))}`,
    );
  }
  if (entry.dead > 0) lines.push(`За время в банк: ${entry.dead}`);
  if (entry.rabbit != null) lines.push(`Rabbit (${nick(entry.rabbit.seat)}): ${rabbitWords(entry.boards, entry.rabbit.boards)}`);
  lines.push(`Обязательство сервера: ${entry.serverCommitment}`);
  // A bomb pot, by the rule of the game or by the draw (stage D5): the antes tell.
  const bomb = entry.actions.some((action) => action.type === 'ante') ? ' · Bomb Pot' : '';
  return { title: `Раздача ${entry.handNo}: ${gameTitle(entry.variant)}${bomb}`, lines };
}

// ---------------------------------------------------------------------------
// The chat and the reactions
// ---------------------------------------------------------------------------

/** The players the host let in write in the chat: seated once, away or out of the seat now. */
export const canChat = (view: TableView): boolean => {
  const you = view.you;
  return you !== null && (you.owner || you.buyIns > 0 || you.seat !== null);
};

export const canReact = (view: TableView): boolean => view.you?.seat != null;

export function chatLines(view: TableView, time: (at: number) => string): Array<{ key: number; time: string; nick: string; text: string; mine: boolean }> {
  return view.chat.map((message) => ({
    key: message.seq,
    time: time(message.at),
    nick: message.nick,
    text: message.text,
    mine: message.playerId === view.you?.playerId,
  }));
}

/** Messages of others after the last one I saw. */
export const chatUnread = (view: TableView, lastSeen: number): number =>
  view.chat.filter((message) => message.seq > lastSeen && message.playerId !== view.you?.playerId).length;

export interface Reaction {
  seat: number;
  emoji: string;
  /** performance.now() when it came. */
  at: number;
}

/** How long a reaction stays on the plate of who sent it (stage D11, 5; it was 2.5 s over the seat). */
export const REACTION_MS = 6000;

/** The reactions still up: one per seat, the newest. */
export function liveReactions(list: readonly Reaction[], now: number): Reaction[] {
  const live = list.filter((reaction) => now - reaction.at < REACTION_MS);
  return live.filter((reaction, k) => !live.slice(k + 1).some((later) => later.seat === reaction.seat));
}

/** Whole seconds left to act, by the server's clock: `elapsedMs` since the view arrived. */
export function turnSecondsLeft(view: TableView, elapsedMs: number): number | null {
  const deadline = view.hand?.turnDeadline ?? null;
  if (deadline === null) return null;
  return Math.max(0, Math.ceil((deadline - view.serverTime - elapsedMs) / 1000));
}

const ERRORS: Record<string, string> = {
  'not-your-turn': 'Сейчас не ваш ход',
  'seat-taken': 'Это место уже занято',
  'bad-seat': 'Такого места нет',
  'bad-amount': 'Сумма — целое число фишек от 1 до 1\u00a0000\u00a0000',
  'already-seated': 'Вы уже сидите за столом',
  refused: 'Так сейчас нельзя',
  'not-host': 'Это может только хост',
  'wrong-pin': 'Неверный пин-код',
  locked: 'Вход под этим ником временно закрыт: слишком много неверных пин-кодов',
  'bad-pin': 'Пин-код — от 4 до 12 цифр',
  'bad-nick': 'Ник — от 1 до 20 символов',
  'nick-taken': 'Этот ник за столом занят',
  'table-full': 'За столом уже 30 ников: новых он не принимает. Войдите под своим прежним ником',
  'too-many': 'Слишком много попыток входа за минуту',
  'no-table': 'Такого стола нет',
  'creation-closed': 'Создание столов закрыто',
  'wrong-owner-code': 'Неверный код владельца',
  'bad-table': 'Проверьте блайнды и закуп',
  'bad-config': 'Такие настройки стол не примет: проверьте блайнды, время и список игр (суммы — до 1\u00a0000\u00a0000 фишек, время — до часа)',
  'already-bought': 'Время на этот ход уже куплено',
  'cannot-afford': 'Не хватает фишек на дополнительное время',
  'not-seated': 'Сначала сядьте за стол',
  'in-hand': 'Это можно, когда раздача закончится',
  'already-asked': 'Хост уже получил вашу просьбу',
  'not-owner': 'Это может только создатель стола',
  closed: 'Стол закрыт',
  'bad-card': 'Показать можно только свои карты, которыми вы играли',
  'bad-message': 'Сообщение — от 1 до 300 символов',
  'too-fast': 'Слишком часто. Подождите немного',
  'bad-reaction': 'Такой реакции нет',
};

export const errorText = (code: string): string => ERRORS[code] ?? 'Не получилось. Попробуйте ещё раз';

// ---------------------------------------------------------------------------
// The table as redesigned (stage D1a): header, plates, showdown, bottom zone
// ---------------------------------------------------------------------------

/** Chips with a space between thousands: 2 879, −98. */
export function chips(value: number): string {
  const digits = String(Math.abs(Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return value < 0 ? `−${digits}` : digits;
}

/** How the player sees sums on the table (stage D7): in chips or in big blinds. */
export type Units = 'chips' | 'bb';

/** The big blind the sums are counted in: the one of the hand on the table, between hands the table's. */
export function sumBlind(view: TableView): number {
  return view.hand?.bigBlind ?? view.config.bigBlind;
}

/**
 * A sum as the player sees sums: chips, or big blinds to a tenth, a half up, with a comma — 48 BB, 47,5 BB; less than a
 * tenth is "<0,1 BB", never 0 BB. The spaces do not break, as in chips.
 */
export function amount(value: number, bigBlind: number, units: Units): string {
  if (units === 'chips' || !(bigBlind > 0)) return chips(value);
  const tenths = Math.round((Math.abs(value) * 10) / bigBlind);
  if (tenths === 0 && value !== 0) return '<0,1\u00a0BB';
  const whole = chips(Math.floor(tenths / 10));
  const sign = value < 0 && tenths > 0 ? '−' : '';
  return `${sign}${whole}${tenths % 10 === 0 ? '' : `,${tenths % 10}`}\u00a0BB`;
}

/**
 * How long the words on a bet are, for the phone (stage D9): two bets face each other between two plates, and a long one
 * is set smaller, so that both stay whole.
 */
export function betSize(text: string): '' | 'bet-m' | 'bet-l' | 'bet-xl' {
  if (text.length <= 5) return '';
  return text.length === 6 ? 'bet-m' : text.length <= 8 ? 'bet-l' : 'bet-xl';
}

/** The hint over a sum in big blinds: the chips, "950 фишек", "1 фишка", "22 фишки". */
export function chipsTitle(value: number): string {
  const n = Math.abs(Math.round(value));
  const last = n % 10;
  const word = n % 100 >= 11 && n % 100 <= 14 ? 'фишек' : last === 1 ? 'фишка' : last >= 2 && last <= 4 ? 'фишки' : 'фишек';
  return `${chips(value)} ${word}`;
}

/** The game on the felt now and the one after it, for the header. */
export interface HeaderTitle {
  /** All of it in words, for screen readers and the old tests: "Texas · 1/2", "5-2 · Bomb Pot 30". */
  title: string;
  /** The game, the biggest words of the header; null while it is not known yet. */
  game: string | null;
  blinds: string;
  /** The bomb pot's ante, shown as a bomb icon; two boards as an icon of two bars. */
  bomb: number | null;
  double: boolean;
  next: string | null;
}

export function headerTitle(view: TableView): HeaderTitle {
  const hand = view.hand;
  const blinds = `${view.config.smallBlind}/${view.config.bigBlind}`;
  const variant = hand?.variant ?? view.attempt?.variant ?? (view.config.schedule.games.length === 1 ? view.config.schedule.games[0] : undefined);
  const title =
    hand?.bombPot != null ? tableGameName(hand) : variant === undefined ? `Блайнды ${blinds}` : `${gameTitle(variant)} · ${blinds}`;
  return {
    title,
    game: variant === undefined ? null : gameTitle(variant),
    blinds,
    bomb: hand?.bombPot ?? null,
    double: variant !== undefined && variant.endsWith('-double'),
    next: nextGame(view),
  };
}

function nextGame(view: TableView): string | null {
  const hand = view.hand;
  const dealing = hand !== null && hand.phase === 'complete' && view.attempt !== null;
  // What the host changed during a hand holds from the next one; the hand being dealt now has the table's settings.
  const { schedule, bombPot } = dealing ? view.config : { ...view.config, ...view.configNext };
  // A bomb pot is promised only when it is certain: 4-2 and 5-2 always, or a chance of 100 where it plays (stage D5).
  const certain = (variant: string): boolean =>
    (bombPot.enabled && variant.endsWith('-double')) || ((bombPot.chance ?? 0) >= 100 && bombChanceApplies(variant, bombPot.chanceIn));
  const name = (variant: string): string => `дальше ${gameTitle(variant)}${certain(variant) ? ' · Bomb Pot' : ''}`;
  if (view.closed !== null || view.choosing !== null) return null;
  if (dealing && view.attempt !== null) return name(view.attempt.variant);
  if (schedule.mode === 'dealers-choice') return 'дальше выбор баттона';
  if (schedule.games.length < 2 || schedule.change.every === 'hands' || hand === null) return null;
  // By the place of the hand in the list, not by its game: a game may be there more than once (stage D9). An older
  // server does not say the place.
  const at = view.gameIndex ?? schedule.games.indexOf(hand.variant);
  if (at < 0 && view.gameIndex === undefined) return null;
  // As the server plans it: the games of the list the deck can deal to everyone, in their order (5-2 is skipped with nine).
  const players = nextHandPlayers(view);
  const coming: string[] = [];
  for (let k = 1; k <= schedule.games.length; k += 1) {
    const game = schedule.games[(at + k) % schedule.games.length] as string;
    if (gameMaxPlayers(game) >= players) coming.push(game);
  }
  const next = coming[0];
  if (next === undefined) return null;
  // The game stays for the round: how many hands that is, the table does not say.
  if (schedule.change.every === 'round') return `до конца круга · ${name(next)}`;
  // How many hands the game still has (stage D10, 9): the steps of the row that follow with the same game, then the
  // first other one. A row of one game never ends: it says the game, as before.
  const own = schedule.games[((at % schedule.games.length) + schedule.games.length) % schedule.games.length];
  const more = coming.findIndex((game) => game !== own);
  if (more <= 0 || hand.variant !== own) return name(next);
  return `ещё ${more} ${handsWord(more)} · ${name(coming[more] as string)}`;
}

/** раздача, раздачи, раздач — by the number before it. */
function handsWord(count: number): string {
  const [tens, ones] = [count % 100, count % 10];
  if (tens >= 11 && tens <= 14) return 'раздач';
  return ones === 1 ? 'раздача' : ones >= 2 && ones <= 4 ? 'раздачи' : 'раздач';
}

/** The small line on a plate: the nick, and Fold or Away after it. */
export function plateLine(model: SeatModel): string {
  const nick = model.nick ?? '';
  if (model.away) return `${nick} · Away`;
  if (model.folded) return `${nick} · Fold`;
  return nick;
}

/**
 * A laptop (stage D11): the word that stands in the place of the fan when the seat has no cards — no connection, Away,
 * Fold, waiting for chips; the gravest of them. A seat with cards in the hand has the cards there.
 */
export function plateWord(model: SeatModel): string | null {
  if (model.empty || model.cards !== null || model.backs > 0) return null;
  if (!model.connected) return 'Нет связи';
  if (model.away) return 'Away';
  if (model.folded) return 'Fold';
  if (model.stack === 0 && !model.allIn) return 'Докуп';
  return null;
}

/** How many cards the fan in a plate has room for: as the game on the table deals; between games, as the first of the list. */
export function zoneCards(view: TableView): number {
  return HOLE_CARDS[view.hand?.variant ?? view.config.schedule.games[0] ?? 'texas'] ?? 2;
}

/** The last seconds of a turn the table adds by itself: they are part of the table's time to act (stage 6). */
const TURN_ADDED_MS = 5000;

/**
 * The bar of the turn in two colours (stage D11, 5), in shares of its whole length: the turn's own time runs out first,
 * at the right; what was added to it — the table's 5 s and the 20 s bought for chips — stands left of it and runs after.
 */
export function turnParts(view: TableView, elapsedMs: number): { added: number; turn: number } | null {
  const hand = view.hand;
  if (hand === null || hand.turnDeadline === null || hand.phase !== 'betting') return null;
  const added = Math.min(TURN_ADDED_MS, view.config.turnMs) + (hand.timeBought !== null ? view.config.timeBank.ms : 0);
  const left = Math.max(0, hand.turnDeadline - view.serverTime - elapsedMs);
  const whole = Math.max(view.config.turnMs - Math.min(TURN_ADDED_MS, view.config.turnMs) + added, left, 1);
  return { added: Math.min(left, added) / whole, turn: Math.max(0, left - added) / whole };
}

/** How much of the turn is left, 0 to 1, for the bar inside the plate. */
export function turnShare(view: TableView, elapsedMs: number): number | null {
  const hand = view.hand;
  if (hand === null || hand.turnDeadline === null || hand.phase !== 'betting') return null;
  const total = view.config.turnMs + (hand.timeBought !== null ? view.config.timeBank.ms : 0);
  const left = hand.turnDeadline - view.serverTime - elapsedMs;
  return Math.max(0, Math.min(1, left / Math.max(total, left, 1)));
}

export interface SeatShowdown {
  /** Chips the seat took from the pots. */
  gain: number;
  /** The seat's own cards that played in a hand that won: raised; the rest dimmed. */
  lit: string[];
}

/** How many players could win each pot: the engine cuts them by what those still in have put (Specification 3). */
export function contenders(hand: HandView): number[] {
  const returned = hand.result?.returned ?? null;
  const paid = hand.seats.filter((seat) => !seat.folded).map((seat) => seat.committed - (returned?.seat === seat.seat ? returned.amount : 0));
  return [...new Set(paid.filter((sum) => sum > 0))].sort((a, b) => a - b).map((level) => paid.filter((sum) => sum >= level).length);
}

/** After the hand: what each seat won and its winning cards. */
export function showdownMarks(view: TableView): Record<number, SeatShowdown> {
  const hand = view.hand;
  const result = hand?.result ?? null;
  if (hand === null || result === null) return {};
  const runs = Math.max(1, ...result.pots.map((pot) => pot.results.length));
  const out: Record<number, SeatShowdown> = {};
  const seatOf = (seat: number): SeatShowdown => (out[seat] ??= { gain: 0, lit: [] });
  const wonOn = new Map<number, Set<number>>();
  const players = contenders(hand);
  for (const [p, pot] of result.pots.entries()) {
    for (const share of pot.shares) seatOf(share.seat).gain += share.amount;
    // A pot he alone was left in was won by no hand.
    if (players[p] === 1) continue;
    pot.results.forEach((winners, k) => {
      for (const seat of winners) (wonOn.get(seat) ?? wonOn.set(seat, new Set()).get(seat))?.add(k);
    });
  }
  for (const entry of result.hands) {
    const mark = seatOf(entry.seat);
    const hole = hand.seats.find((seat) => seat.seat === entry.seat)?.cards ?? [];
    const won = wonOn.get(entry.seat) ?? new Set<number>();
    for (let k = 0; k < runs; k += 1) {
      const best = entry.results[k] ?? (k === 0 ? { category: entry.category, cards: entry.cards } : null);
      if (best === null) continue;
      if (won.has(k)) for (const card of best.cards) if (hole.includes(card) && !mark.lit.includes(card)) mark.lit.push(card);
    }
  }
  return out;
}

/**
 * The best five of a hand on each board row, as the table sees or will see it: of a hand turned up from the server, of my
 * own from my cards; null on a row with no five to choose from yet. Nothing for a fold, and before the pineapple throw.
 * `afterFold`: of the cards I folded too — what they would have made (stage D11, 5).
 */
export function fiveOn(view: TableView, seat: number, rows: ReadonlyArray<{ cards: readonly string[] }>, afterFold = false): Array<string[] | null> {
  const hand = view.hand;
  const entry = hand?.seats.find((one) => one.seat === seat) ?? null;
  if (hand === null || entry === null || entry.cards === null || (entry.folded && !afterFold)) return [];
  const playing = entry.cards.filter((card) => card !== entry.thrown);
  if (hand.variant === 'pineapple' && playing.length > 2) return [];
  return rows.map((row) => bestFive(hand.variant, playing, row.cards)?.five ?? null);
}

/**
 * The pause after this hand, as the table keeps it (engine pauseAfter, stage D3): with the pause by hand, half after a
 * pot won without a showdown, the whole after a showdown, a quarter more on two boards; otherwise the one pause.
 */
export function handPauseMs(view: TableView): number {
  const { pauseMs, foldPauseMs } = view.config;
  const hand = view.hand;
  if (view.config.pauseByHand !== true || hand === null) return pauseMs;
  // Since D7 new tables wait 3 s after a pot without a showdown, never longer than after one.
  if (hand.result === null || hand.result.wonByFold) return foldPauseMs == null ? Math.round(pauseMs / 2) : Math.min(foldPauseMs, pauseMs);
  return hand.boards.length > 1 ? Math.round(pauseMs * 1.25) : pauseMs;
}

/** After a rabbit the table waits at least this long; older servers did not send it (stage D5: 2.5 s). */
const RABBIT_MS = 2500;

/**
 * Seconds to the next hand, counted from when this screen saw the hand end, and from when it saw the rabbit's cards if
 * there were any: the table waits for whichever comes later (stage D7).
 */
export function nextHandSeconds(view: TableView, sinceEndMs: number, sinceRabbitMs: number | null = null): number | null {
  const pause = handPauseMs(view) - sinceEndMs;
  const rabbit = sinceRabbitMs === null ? 0 : (view.config.rabbitMs ?? RABBIT_MS) - sinceRabbitMs;
  const left = Math.ceil(Math.max(pause, rabbit) / 1000);
  return left > 0 ? left : null;
}

export type ZoneKind = 'closed' | 'turn' | 'discard' | 'rit' | 'choice' | 'away' | 'rebuy' | 'requests' | 'show' | 'result' | 'wait' | 'runout';

/** Which panel the bottom zone holds: one at a time, always in the same place. */
export function bottomZone(view: TableView): ZoneKind {
  if (view.closed !== null) return 'closed';
  if (actionPanel(view) !== null) return 'turn';
  if (discardPanel(view) !== null) return 'discard';
  if (ritPanel(view) !== null) return 'rit';
  if (choicePanel(view) !== null) return 'choice';
  if (view.you?.seat != null && view.you.away) return 'away';
  const rebuy = rebuyPanel(view, 0);
  if (rebuy !== null && view.you?.stack === 0 && rebuy.waiting === null) return 'rebuy';
  if (hostRequests(view).length > 0 || rebuyRequests(view).length > 0) return 'requests';
  const hand = view.hand;
  if (hand !== null && hand.phase === 'complete' && showPanel(view) !== null) return 'show';
  if (hand !== null && hand.phase === 'complete' && hand.result !== null) return 'result';
  return 'wait';
}

// ---------------------------------------------------------------------------
// Where the seats sit, phone and laptop
// ---------------------------------------------------------------------------

export type Side = 'me' | 'left' | 'right' | 'top' | 'bottom';

export interface Spot {
  /** Centre of the plate, in percent of the table box. */
  x: number;
  y: number;
  side: Side;
  /** The spot's name: short screens move some spots by it. */
  name?: string;
}

const PHONE: Record<string, Spot> = {
  me: { x: 50, y: 95.7, side: 'me' },
  LL: { x: 15.2, y: 82.5, side: 'left' },
  L2: { x: 15.2, y: 68, side: 'left' },
  LH: { x: 15.2, y: 26, side: 'left' },
  TL: { x: 25.9, y: 9.8, side: 'top' },
  TC: { x: 50, y: 9.8, side: 'top' },
  TR: { x: 74.1, y: 9.8, side: 'top' },
  RH: { x: 84.8, y: 26, side: 'right' },
  R2: { x: 84.8, y: 68, side: 'right' },
  RL: { x: 84.8, y: 82.5, side: 'right' },
};

const PHONE_ORDER: Record<number, string[]> = {
  2: ['TC'],
  3: ['LH', 'RH'],
  4: ['LH', 'TC', 'RH'],
  5: ['L2', 'TL', 'TR', 'R2'],
  6: ['LL', 'LH', 'TC', 'RH', 'R2'],
  7: ['LL', 'LH', 'TL', 'TR', 'RH', 'R2'],
  8: ['LL', 'L2', 'LH', 'TL', 'TR', 'RH', 'R2'],
  9: ['LL', 'L2', 'LH', 'TL', 'TR', 'RH', 'R2', 'RL'],
};

/**
 * The laptop (stage D11): the table is an ellipse — 770×438 with its rail, the felt 1.8 to 1 — and the plates stand
 * outside the felt, on the rail, so x and y go beyond the box. My seat is right of the middle of the lower side — 60 %
 * of the window, the table being 59.9 % of it — and the next player clockwise left of it; the others up the left side,
 * along the top, down the right side. The ellipse leaves the corners free: the outer seats of three at the top stand
 * lower there, and two seats of a side stand one over the other beside it. A fan hangs out of its plate at the left (at
 * a seat of the left side at the right, towards the table), so the plates keep that room between them. A seat of the
 * left side stands under the column of buttons in the corner of the window.
 */
const LAPTOP: Record<string, Spot> = {
  me: { x: 66.7, y: 104.8, side: 'me' },
  alone: { x: 63.4, y: 104.8, side: 'me' },
  BL: { x: 22.4, y: 104.8, side: 'bottom' },
  LL: { x: -13.25, y: 70, side: 'left' },
  L: { x: -13.25, y: 50, side: 'left' },
  LH: { x: -13.25, y: 42, side: 'left' },
  TL: { x: 5.2, y: 5, side: 'top' },
  T1: { x: 30, y: -4.8, side: 'top' },
  TC: { x: 50, y: -4.8, side: 'top' },
  T2: { x: 70, y: -4.8, side: 'top' },
  TR: { x: 94.8, y: 5, side: 'top' },
  RH: { x: 113.25, y: 42, side: 'right' },
  R: { x: 113.25, y: 50, side: 'right' },
  RL: { x: 113.25, y: 70, side: 'right' },
};

const LAPTOP_ORDER: Record<number, string[]> = {
  2: ['TC'],
  3: ['T1', 'T2'],
  4: ['BL', 'T1', 'T2'],
  5: ['BL', 'L', 'TC', 'R'],
  6: ['BL', 'L', 'T1', 'T2', 'R'],
  7: ['BL', 'L', 'TL', 'TC', 'TR', 'R'],
  8: ['BL', 'LL', 'LH', 'T1', 'T2', 'RH', 'RL'],
  9: ['BL', 'LL', 'LH', 'TL', 'TC', 'TR', 'RH', 'RL'],
};

/** A phone on its side: a low wide table, my cards in the right column, plates inside the box. */
const SIDE: Record<string, Spot> = {
  me: { x: 50, y: 91, side: 'me' },
  BL: { x: 22, y: 91, side: 'bottom' },
  LL: { x: 11.5, y: 65, side: 'left' },
  L: { x: 11.5, y: 50, side: 'left' },
  LH: { x: 11.5, y: 35, side: 'left' },
  TL: { x: 30, y: 14, side: 'top' },
  TC: { x: 50, y: 14, side: 'top' },
  TR: { x: 70, y: 14, side: 'top' },
  RH: { x: 88.5, y: 35, side: 'right' },
  R: { x: 88.5, y: 50, side: 'right' },
  RL: { x: 88.5, y: 65, side: 'right' },
  BR: { x: 78, y: 91, side: 'bottom' },
};

const SIDE_ORDER: Record<number, string[]> = {
  2: ['TC'],
  3: ['TL', 'TR'],
  4: ['L', 'TC', 'R'],
  5: ['L', 'TL', 'TR', 'R'],
  6: ['BL', 'L', 'TC', 'R', 'BR'],
  7: ['BL', 'L', 'TL', 'TR', 'R', 'BR'],
  // Not TL, TC, TR: three plates in a row lie on each other on a table 426 px wide (740×360, stage D9).
  8: ['BL', 'LL', 'LH', 'TL', 'TR', 'R', 'BR'],
  9: ['BL', 'LL', 'LH', 'TL', 'TR', 'RH', 'RL', 'BR'],
};

export type Layout = 'phone' | 'laptop' | 'side';

/** Spots in screen order, mine first: the phone and the laptop layouts of the mock-ups, and the phone on its side. */
export function tableSpots(count: number, layout: Layout | boolean): Spot[] {
  const mode: Layout = layout === true ? 'laptop' : layout === false ? 'phone' : layout;
  const points = mode === 'laptop' ? LAPTOP : mode === 'side' ? SIDE : PHONE;
  const orders = mode === 'laptop' ? LAPTOP_ORDER : mode === 'side' ? SIDE_ORDER : PHONE_ORDER;
  const chairs = Math.min(9, Math.max(2, count));
  const order = orders[chairs] ?? [];
  // With two or three chairs I have the lower side of the laptop's table to myself, a little nearer its middle.
  const mine = mode === 'laptop' && chairs < 4 ? points.alone : points.me;
  return [{ ...(mine as Spot), name: 'me' }, ...order.map((name) => ({ ...(points[name] as Spot), name }))];
}

/**
 * The seats on the screen, each with its place (stages D9 and D11, 6): the seats taken, laid out as a table of so many
 * chairs — so players on any seat numbers stand as the same players on seats 1…N would, mine in my place and the others
 * clockwise from it. Whoever has no seat gets every chair of the table.
 */
export function seatPlaces(view: TableView, layout: Layout): Array<{ model: SeatModel; spot: Spot }> {
  const seats = takenSeats(view);
  const spots = tableSpots(seats.length, layout);
  return seats.map((model, k) => ({ model, spot: spots[k] as Spot }));
}

/**
 * The order the seats are painted in: from the lowest on the table to the highest, as tall seats tie in the order they
 * have. A seat's cards peep up over its plate, into the plate of the seat above it where the side seats lie close (a low
 * phone, eight or nine players): painted later, that plate covers them. Clockwise, as before, the lower seat on the
 * right came last and its backs lay over its neighbour's plate. An open hand still goes over the plate above (CSS).
 */
export function paintOrder(spots: readonly Spot[], seats = spots.length): number[] {
  // A table has two places at least: a player alone at it takes the first.
  return spots.slice(0, seats).map((spot, k) => ({ y: spot.y, k })).sort((a, b) => b.y - a.y || a.k - b.k).map(({ k }) => k);
}

// ---------------------------------------------------------------------------
// The player's own settings, kept on the device
// ---------------------------------------------------------------------------

export type SoundMode = 'all' | 'quiet' | 'important' | 'off';
export type RitPref = 'ask' | 'always' | 'never';

export interface Prefs {
  /** Graphite, the green with gold and both roulette cloths (the betting layout, the wheel) have the print and the betting line in gold. */
  felt: 'emerald' | 'emerald-gold' | 'midnight' | 'graphite' | 'roulette' | 'roulette-wheel';
  deck: 'two' | 'four';
  face: 'classic' | 'jumbo';
  sound: SoundMode;
  rit: RitPref;
  /** Sums on the table in chips or in big blinds (stage D7). */
  units: Units;
}

export const DEFAULT_PREFS: Prefs = { felt: 'emerald', deck: 'two', face: 'classic', sound: 'all', rit: 'ask', units: 'chips' };
export const prefsKey = 'bph:prefs';

/**
 * Settings written since "Крупно по углам" became the default (stage D3) carry v: 2. Before that Jumbo was the
 * default and was stored with every other choice, so an old Jumbo is not taken for a choice: it becomes the new default.
 * "Крупно по углам" gave its place to "Классика" (stage D6), so a saved one reads as the new default too.
 */
const PREFS_VERSION = 2;

export function prefsText(prefs: Prefs): string {
  return JSON.stringify({ ...prefs, v: PREFS_VERSION });
}

export function parsePrefs(text: string | null): Prefs {
  try {
    const value = (text === null ? {} : JSON.parse(text)) as Partial<Prefs> & { v?: unknown };
    return {
      felt: (['midnight', 'graphite', 'emerald-gold', 'roulette', 'roulette-wheel'] as const).find((felt) => felt === value.felt) ?? 'emerald',
      deck: value.deck === 'four' ? 'four' : 'two',
      face: value.face === 'jumbo' && value.v === PREFS_VERSION ? 'jumbo' : 'classic',
      sound: value.sound === 'quiet' || value.sound === 'important' || value.sound === 'off' ? value.sound : 'all',
      rit: value.rit === 'always' || value.rit === 'never' ? value.rit : 'ask',

      units: value.units === 'bb' ? 'bb' : 'chips',
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

// ---------------------------------------------------------------------------
// The address and the stored session
// ---------------------------------------------------------------------------

export function tableIdFromPath(pathname: string): string | null {
  const match = /^\/t\/([A-Za-z0-9_-]{1,64})\/?$/.exec(pathname);
  return match?.[1] ?? null;
}

export interface Session {
  token: string;
  playerId: string;
  nick: string;
}

export const sessionKey = (tableId: string): string => `bph:session:${tableId}`;
export const keysKey = (tableId: string): string => `bph:keys:${tableId}`;
/** The hands shown under numbers this device has no key for (seen.ts): beside the keys, not among them. */
export const shownKey = (tableId: string): string => `bph:shown:${tableId}`;

export function parseSession(text: string | null): Session | null {
  if (text === null) return null;
  try {
    const value = JSON.parse(text) as Partial<Session>;
    if (typeof value.token !== 'string' || typeof value.playerId !== 'string' || typeof value.nick !== 'string') return null;
    return { token: value.token, playerId: value.playerId, nick: value.nick };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Stage D1b: the chat line, Run it twice by itself, the sounds
// ---------------------------------------------------------------------------

/** The two last messages for the chat line of the phone: the older one first and dimmer. */
export function chatPreview(view: TableView): Array<{ key: number; nick: string; text: string; old: boolean }> {
  const last = view.chat.slice(-2);
  return last.map((message, k) => ({
    key: message.seq,
    nick: message.playerId === view.you?.playerId ? 'Вы' : message.nick,
    text: message.text,
    old: last.length === 2 && k === 0,
  }));
}

/** The answer my setting gives to Run it twice by itself: true, false, or null to ask me. */
export function autoRunItTwice(view: TableView, pref: RitPref): boolean | null {
  if (pref === 'ask' || ritPanel(view) === null) return null;
  return pref === 'always';
}

export const RIT_WORDS: Record<RitPref, string> = { ask: 'спрашивать', always: 'всегда', never: 'никогда' };

export const SOUND_WORDS: Record<SoundMode, string> = { all: 'Все звуки', quiet: 'Тише', important: 'Только важное', off: 'Без звука' };

export type SoundName =
  | 'deal'
  | 'check'
  | 'chips'
  | 'fold'
  | 'turn'
  | 'street'
  | 'win'
  | 'chat'
  | 'warn'
  | 'rit'
  | 'discard'
  | 'choice'
  | 'rebuy'
  | 'away'
  | 'request';

/** What plays in "Только важное": the ten seconds, the questions to me, the table putting me in Away, the host's requests. */
export const IMPORTANT_SOUNDS: readonly SoundName[] = ['warn', 'rit', 'discard', 'choice', 'rebuy', 'away', 'request'];

export interface SoundContext {
  /** The chat panel is open (or always shown, on a laptop): new messages make no sound. */
  chatOpen: boolean;
  /** The table, not I, has just put me in Away. */
  awayByTable: boolean;
}

/** The sounds of what changed between two views of the table, before the mode is applied. */
export function tableSounds(before: TableView | null, after: TableView, context: SoundContext): SoundName[] {
  if (before === null) return [];
  const out: SoundName[] = [];
  const add = (name: SoundName) => {
    if (!out.includes(name)) out.push(name);
  };
  const was = before.hand;
  const now = after.hand;
  if (now !== null && now.handNo !== was?.handNo) add('deal');
  if (now !== null && was !== null && now.handNo === was.handNo) {
    for (const entry of now.history.slice(was.history.length)) {
      if (entry.type === 'check') add('check');
      else if (entry.type === 'fold') add('fold');
      else if (entry.type === 'call' || entry.type === 'bet' || entry.type === 'raise') add('chips');
    }
    const cards = (hand: HandView): number => hand.boards.reduce((sum, board) => sum + board.length, 0) + (hand.secondRun?.length ?? 0);
    if (cards(now) > cards(was)) add('street');
    // After an all-in run-out the pot is won at the end of the show: the screen plays it then.
    if (now.phase === 'complete' && was.phase !== 'complete' && now.result !== null && now.result.pots.length > 0 && runoutPlan(now) === null) add('win');
  }
  const mine = (v: TableView) => actionPanel(v) !== null;
  if (mine(after) && !mine(before)) add('turn');
  if (ritPanel(after) !== null && ritPanel(before) === null) add('rit');
  if (discardPanel(after) !== null && discardPanel(before) === null) add('discard');
  if (choicePanel(after) !== null && choicePanel(before) === null) add('choice');
  const window = (v: TableView) => v.you?.rebuyUntil != null && v.you.rebuyUntil > v.serverTime;
  if (window(after) && !window(before)) add('rebuy');
  if (context.awayByTable && after.you?.away === true && before.you?.away !== true) add('away');
  const asks = (v: TableView) => hostRequests(v).length + rebuyRequests(v).length;
  if (asks(after) > asks(before)) add('request');
  if (!context.chatOpen) {
    const seen = before.chat.at(-1)?.seq ?? 0;
    if (after.chat.some((message) => message.seq > seen && message.playerId !== after.you?.playerId)) add('chat');
  }
  return out;
}

/** My clock crossed ten seconds left: the warning, once a turn. */
export const crossedWarning = (before: number | null, after: number | null): boolean =>
  after !== null && after <= 10 && after > 0 && (before === null || before > 10);

/** The sounds the mode lets through, with their loudness: "Тише" at a third, "Только важное" at full. */
export function soundsFor(names: readonly SoundName[], mode: SoundMode): Array<{ name: SoundName; volume: number }> {
  if (mode === 'off') return [];
  const kept = mode === 'important' ? names.filter((name) => IMPORTANT_SOUNDS.includes(name)) : names;
  return kept.map((name) => ({ name, volume: mode === 'quiet' ? 0.33 : 1 }));
}

// ---------------------------------------------------------------------------
// Stage D2: the all-in run-out, shown street by street with the shares
// ---------------------------------------------------------------------------

export const RUNOUT_STEP_MS = 4000;

const STREET_ORDER = ['preflop', 'flop', 'turn', 'river'] as const;
const SHOWN_AT: Record<(typeof STREET_ORDER)[number], number> = { preflop: 0, flop: 3, turn: 4, river: 5 };
const STREET_WORDS: Record<number, string> = { 3: 'флоп', 4: 'тёрн', 5: 'ривер' };

export interface RunoutStep {
  /** The board rows as they stand at this step. */
  rows: Array<{ label: string | null; cards: string[] }>;
  /** Cards the next step adds on each row: their places are drawn dashed. */
  coming: number[];
  /** What comes next, in words: "флоп", "тёрн", "ривер"; null on the last step. */
  next: string | null;
}

/**
 * The steps of the show of an all-in hand, the same as the engine's
 * (runoutCounts): the board when the betting closed, then each street of the
 * first run, then each street of the second. Null when there is nothing to show.
 */
export function runoutPlan(hand: HandView | null): RunoutStep[] | null {
  if (hand === null || hand.phase !== 'complete' || hand.result === null || hand.result.wonByFold) return null;
  let last = hand.bombPot !== null ? 1 : 0;
  for (const entry of hand.history) {
    if (entry.type === 'ante' || entry.type === 'small-blind' || entry.type === 'big-blind') continue;
    last = Math.max(last, STREET_ORDER.indexOf(entry.street));
  }
  if (hand.variant === 'pineapple') last = Math.max(last, 1);
  if (last >= 3) return null;
  const from = STREET_ORDER[last] as 'preflop' | 'flop' | 'turn';
  const after = (street: 'preflop' | 'flop' | 'turn'): number[] => STREET_ORDER.slice(STREET_ORDER.indexOf(street) + 1).map((s) => SHOWN_AT[s]);
  const first = [SHOWN_AT[from], ...after(from)];
  const second = hand.secondRun === null ? [] : after(hand.runItTwice?.from ?? from);
  const shared = SHOWN_AT[hand.runItTwice?.from ?? from];
  const boards = hand.boards;
  const steps: RunoutStep[] = [];
  const counts = [...first.map((count) => ({ run: 1, count })), ...second.map((count) => ({ run: 2, count }))];
  counts.forEach(({ run, count }, k) => {
    const following = counts[k + 1];
    let rows: RunoutStep['rows'];
    let coming: number[];
    if (hand.secondRun !== null) {
      const one = run === 1 ? (boards[0] ?? []).slice(0, count) : (boards[0] ?? []);
      const two = run === 1 ? hand.secondRun.slice(0, shared) : hand.secondRun.slice(0, count);
      rows = [
        { label: '1', cards: one },
        { label: '2', cards: two },
      ];
      coming = following === undefined ? [0, 0] : following.run === 1 ? [following.count - count, 0] : [0, following.count - two.length];
    } else {
      rows = boards.map((board, b) => ({ label: boards.length > 1 ? String(b + 1) : null, cards: board.slice(0, count) }));
      coming = boards.map(() => (following === undefined ? 0 : following.count - count));
    }
    steps.push({ rows, coming, next: following === undefined ? null : (STREET_WORDS[following.count] ?? null) });
  });
  return steps;
}

export interface RunoutSeat {
  /** Whole percent of the pot at this step, when the server has sent it. */
  percent: number | null;
  /** Ahead of the others at this step. */
  leader: boolean;
  /** On two boards: the same on the first and on the second, shown instead of the one of the pot (stage D9). */
  boards?: Array<{ percent: number; leader: boolean }>;
  /** The stack before the pot was paid. */
  stack: number;
}

/** The shares of an all-in run-out as the server sends them: by step, seat to percent; on two boards by board too. */
export interface RunoutShares {
  handNo: number;
  steps: Array<Record<string, number>>;
  boards?: Array<Array<Record<string, number>>>;
}

/** A seat's share among those of everyone still in, and whether it is the biggest; all who share the lead lead. */
function shareOf(shares: Record<string, number>, seat: number): { percent: number; leader: boolean } | null {
  const percent = shares[String(seat)];
  return percent === undefined ? null : { percent, leader: percent > 0 && percent === Math.max(...Object.values(shares)) };
}

/** What each player still in shows at a step of the show. */
export function runoutSeats(view: TableView, step: number, equity: RunoutShares | null): Record<number, RunoutSeat> {
  const hand = view.hand;
  const plan = runoutPlan(hand);
  const at = plan?.[step];
  if (hand === null || at === undefined) return {};
  const mine = equity !== null && equity.handNo === hand.handNo;
  const shares = mine ? (equity.steps[step] ?? {}) : {};
  const byBoard = mine ? (equity.boards?.[step] ?? []) : [];
  const gains = showdownMarks(view);
  const out: Record<number, RunoutSeat> = {};
  for (const seat of hand.seats) {
    if (seat.folded || seat.cards === null) continue;
    const share = shareOf(shares, seat.seat);
    const boards = byBoard.flatMap((one) => shareOf(one, seat.seat) ?? []);
    const player = view.players.find((p) => p.seat === seat.seat);
    out[seat.seat] = {
      percent: share?.percent ?? null,
      leader: share?.leader ?? false,
      ...(boards.length < 2 ? {} : { boards }),
      stack: (player?.stack ?? seat.stack) - (gains[seat.seat]?.gain ?? 0),
    };
  }
  return out;
}

/** The status line of the show: "All-in · выходит ривер". */
export function runoutStatus(view: TableView, step: number): { text: string; right: string | null } {
  const hand = view.hand;
  const at = runoutPlan(hand)?.[step];
  const right = hand?.secondRun != null ? 'Run twice' : hand?.runItTwice != null ? 'Run once' : null;
  return { text: at?.next != null ? `All-in · выходит ${at.next}` : 'All-in · вскрытие', right };
}

// ---------------------------------------------------------------------------
// Stage D3: the pace of the table
// ---------------------------------------------------------------------------

/**
 * Every length of the table's rhythm in one place, in ms, as measured at PokerNow on 16.12.2026. The screen does not
 * draw a new state from the server at once: the difference is laid out into steps, each held at least this long.
 */
export const PACE = {
  /** The label and the amount at the seat, before the next turn shows. */
  action: 800,
  /** The plate of the next player lights up (CSS). */
  turn: 400,
  /** A folded hand slides to the middle and fades; my own cards dim. */
  fold: 500,
  foldMine: 300,
  /** The bets go into the pot. */
  collect: 350,
  /** A board card turns over; the next one starts this much later. */
  flip: 150,
  flipStep: 150,
  /** A new hand: the button moves; a card to each seat in turn, the whole deal no longer than dealMax. */
  button: 500,
  deal: 80,
  dealMax: 1200,
  /** A showdown: a pause, then the hands open one after another; the winning five go up. */
  showdownPause: 800,
  reveal: 300,
  rise: 500,
  /** The winner's plate glows. */
  glow: 2000,
  /** Before the hands and the percents of an all-in run-out. */
  runoutPause: 900,
  /** A bomb pot: the words on the felt, the antes one by one, then the words fade and the flop comes. */
  bombLabel: 2000,
  bombFade: 800,
  bombAnte: 300,
  /** The screen is never further than this behind the server: past it every pause shrinks to `squeezed`. */
  maxLag: 1500,
  squeezed: 200,
  /** My own buttons come no later than this after the server gave me the turn. */
  myTurn: 800,
  /** A new hand in another game: its name in brass. */
  gameFlash: 1500,
  /** The last card of an all-in is looked at this long before the screen says who won (stage D10). */
  lastCard: 1200,
  /** Somebody sat down or got up: on a phone the seats move to their new places (stage D9). */
  seats: 300,
} as const;

export type PaceKind = 'now' | 'action' | 'collect' | 'board' | 'reveal' | 'deal' | 'bomb';

export interface PaceStep {
  view: TableView;
  /** Held at least this long before the next step. */
  ms: number;
  kind: PaceKind;
}

const PLAYED = new Set(['fold', 'check', 'call', 'bet', 'raise']);

/** A view with nobody to act: no plate lit, no clock, no buttons, while a step is shown. */
function still(view: TableView, hand: HandView | null = view.hand): TableView {
  return { ...view, hand: hand === null ? null : { ...hand, toAct: null, legal: null, turnDeadline: null } };
}

/** The hand as it was, with the new actions put in: the bets and stacks they make, nothing else. */
function withEntries(hand: HandView, entries: HandView['history']): HandView {
  if (entries.length === 0) return hand;
  const seats = hand.seats.map((seat) => ({ ...seat }));
  let pot = hand.pot;
  for (const entry of entries) {
    const seat = seats.find((one) => one.seat === entry.seat);
    if (seat === undefined) continue;
    if (entry.type === 'fold') seat.folded = true;
    if (entry.amount > 0) {
      seat.stack -= entry.amount;
      seat.committed += entry.amount;
      seat.bet = entry.to;
      pot += entry.amount;
    }
    if (entry.allIn) seat.allIn = true;
  }
  return { ...hand, seats, pot, history: [...hand.history, ...entries] };
}

const cardsOut = (hand: HandView): number => hand.boards.reduce((sum, board) => sum + board.length, 0) + (hand.secondRun?.length ?? 0);

/** The new places on the board: both boards turn over together, card by card. */
function flipMs(before: HandView | null, after: HandView): number {
  const was = before === null ? 0 : Math.max(0, ...before.boards.map((board) => board.length));
  const now = Math.max(0, ...after.boards.map((board) => board.length));
  const fresh = Math.max(0, now - was);
  return fresh === 0 ? 0 : PACE.flip + PACE.flipStep * (fresh - 1);
}

/** How long the deal of a new hand is shown: a card at a time round the table, never longer than dealMax. */
export function dealMs(hand: HandView): number {
  const cards = hand.seats.reduce((sum, seat) => sum + (seat.cards?.length ?? holeCount(hand.variant)), 0);
  return Math.max(PACE.button, Math.min(PACE.dealMax, cards * PACE.deal));
}

const holeCount = (variant: string): number =>
  variant === 'pineapple' ? 3 : variant.startsWith('omaha-5') ? 5 : variant.startsWith('omaha-4') ? 4 : 2;

/** The delay of one card in the deal: rounds of one card to each seat, from the left of the button. */
export function dealDelay(hand: HandView, seat: number, card: number): number {
  // From the left of the button round to the button.
  const after = (seat: number) => (((seat - hand.button - 1) % 99) + 99) % 99;
  const order = [...hand.seats].map((one) => one.seat).sort((a, b) => after(a) - after(b));
  const at = order.indexOf(seat);
  if (at < 0) return 0;
  const total = hand.seats.reduce((sum, one) => sum + (one.cards?.length ?? holeCount(hand.variant)), 0);
  const step = total === 0 ? 0 : Math.min(PACE.deal, PACE.dealMax / total);
  return Math.round((card * order.length + at) * step);
}

/**
 * From what the screen shows to what the server sent: the steps between, each with its least length. Every view in a
 * step is made of the two views only, so a step never shows anything the server has not sent. The last step is the
 * server's view itself.
 */
export function paceSteps(shown: TableView | null, next: TableView): PaceStep[] {
  const final: PaceStep = { view: next, ms: 0, kind: 'now' };
  const after = next.hand;
  const before = shown?.hand ?? null;
  if (shown === null || after === null) return [final];
  if (before === null || before.handNo !== after.handNo) {
    if (after.phase === 'complete') return [final];
    // A new hand: the button moves and the cards go round; a bomb pot shows its words and antes first.
    if (after.bombPot !== null) {
      const empty = { ...after, boards: after.boards.map(() => []) };
      return [
        { view: still(next, empty), ms: PACE.bombLabel + PACE.bombFade, kind: 'bomb' },
        { view: still(next), ms: flipMs(empty, after), kind: 'board' },
        final,
      ];
    }
    return [{ view: still(next), ms: dealMs(after), kind: 'deal' }, final];
  }
  const added = after.history.slice(before.history.length);
  const grew = cardsOut(after) > cardsOut(before);
  const done = after.phase === 'complete' && before.phase !== 'complete';
  if (!done && !grew) {
    return added.some((entry) => PLAYED.has(entry.type)) ? [{ view: still(shown, withEntries(before, added)), ms: PACE.action, kind: 'action' }, final] : [final];
  }
  const steps: PaceStep[] = [];
  const acted = withEntries(before, added);
  if (added.some((entry) => PLAYED.has(entry.type))) steps.push({ view: still(shown, acted), ms: PACE.action, kind: 'action' });
  if (acted.seats.some((seat) => seat.bet > 0)) steps.push({ view: still(shown, acted), ms: PACE.collect, kind: 'collect' });
  const collected: HandView = { ...acted, seats: acted.seats.map((seat) => ({ ...seat, bet: 0 })) };
  if (!done) {
    steps.push({ view: still(next), ms: flipMs(before, after), kind: 'board' });
    steps.push(final);
    return steps;
  }
  if (runoutPlan(after) !== null) {
    // An all-in: a pause, then the show of stage D2 runs from the server's view, street by street.
    steps.push({ view: still(shown, collected), ms: PACE.runoutPause, kind: 'collect' });
    steps.push(final);
    return steps;
  }
  if (after.result !== null && !after.result.wonByFold) {
    // A showdown: a pause, then the hands open one by one; the winners go up with the server's view.
    const board = { ...collected, boards: after.boards, secondRun: after.secondRun };
    steps.push({ view: still(shown, board), ms: PACE.showdownPause, kind: 'collect' });
    const opened = after.seats.filter((seat) => seat.cards !== null && before.seats.find((one) => one.seat === seat.seat)?.cards == null);
    for (let k = 1; k < opened.length; k++) {
      const open = new Set(opened.slice(0, k).map((seat) => seat.seat));
      const seats = board.seats.map((seat) => (open.has(seat.seat) ? { ...seat, cards: after.seats.find((one) => one.seat === seat.seat)?.cards ?? seat.cards } : seat));
      steps.push({ view: still(shown, { ...board, seats }), ms: PACE.reveal, kind: 'reveal' });
    }
  }
  steps.push(final);
  return steps;
}

/**
 * The steps still to show, made shorter when the screen falls behind: when views pile up (a new one comes while the
 * steps of the last are still showing) and the steps add up past maxLag, every pause is cut to `squeezed`. One view's
 * own steps are not cut. When the newest view gives me a turn, everything before my buttons fits in myTurn.
 */
export function squeeze(lengths: readonly number[], myTurn: boolean, piled = true): number[] {
  let out = [...lengths];
  const total = (list: number[]) => list.reduce((sum, ms) => sum + ms, 0);
  if (piled && total(out) > PACE.maxLag) out = out.map((ms) => Math.min(ms, PACE.squeezed));
  if (myTurn && total(out) > PACE.myTurn) {
    const scale = PACE.myTurn / total(out);
    out = out.map((ms) => Math.floor(ms * scale));
  }
  return out;
}

/** My own move is on the screen: the steps before it must not keep my buttons waiting. */
export const isMyMove = (view: TableView): boolean => ['turn', 'discard', 'rit', 'choice'].includes(bottomZone(view));

// ---------------------------------------------------------------------------
// Stage D4: the replayer
// ---------------------------------------------------------------------------

export type LogHandView = Extract<LogEntryView, { kind: 'hand' }>;

export interface ReplayStep {
  /** A table to draw: the same Felt as the game, made only of what the log gives this player. */
  view: TableView;
  /** "Влад: Raise to 120", "Флоп", "Вскрытие". */
  label: string;
}

const REPLAY_STREET: Record<string, string> = { flop: 'Флоп', turn: 'Тёрн', river: 'Ривер' };
const STREET_CARDS: Record<string, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };
const FORCED = new Set(['small-blind', 'big-blind', 'ante', 'straddle']);

function replayWord(action: LogHandView['actions'][number]): string {
  if (action.allIn && action.type !== 'fold' && action.type !== 'check') return `All-in ${chips(action.to)}`;
  switch (action.type) {
    case 'fold':
      return 'Fold';
    case 'check':
      return 'Check';
    case 'call':
      return `Call ${chips(action.amount)}`;
    case 'bet':
      return `Bet ${chips(action.to)}`;
    case 'raise':
      return `Raise to ${chips(action.to)}`;
    case 'discard':
      return 'Discard';
    case 'run-it-twice-yes':
      return 'Run twice';
    case 'run-it-twice-no':
      return 'Run once';
    default:
      return action.type;
  }
}

/**
 * A hand from the log as a chain of tables, step by step: the deal with the blinds, every action, every street, the
 * second run and the end. Only the log is used, so the replayer shows exactly the cards the log shows this player: his
 * own, the ones shown at the showdown or by the button, and after the table closed all of them. Between the steps the
 * screen runs the same queue and PACE as the game (stage D3).
 */
export function replaySteps(entry: LogHandView, base: TableView): ReplayStep[] {
  const nick = (seat: number) => entry.players.find((p) => p.seat === seat)?.nick ?? `место ${seat}`;
  const known = new Map(entry.hands.map((one) => [one.seat, one]));
  const player = (seat: number) => base.players.find((p) => p.nick === nick(seat));
  const me = entry.players.find((p) => base.you !== null && p.nick === base.you.nick)?.seat ?? null;
  const forced = entry.actions.filter((a) => FORCED.has(a.type));
  const bomb = forced.find((a) => a.type === 'ante')?.amount ?? null;
  const small = forced.find((a) => a.type === 'small-blind')?.amount ?? base.config.smallBlind;
  const big = forced.find((a) => a.type === 'big-blind')?.amount ?? base.config.bigBlind;
  let hand: HandView = {
    handNo: entry.handNo,
    variant: entry.variant,
    button: entry.button,
    smallBlind: small,
    bigBlind: big,
    serverCommitment: entry.serverCommitment,
    commitments: {},
    seats: entry.players.map((p) => ({
      seat: p.seat,
      playerId: player(p.seat)?.playerId ?? `seat-${p.seat}`,
      nick: p.nick,
      stack: p.stack,
      bet: 0,
      committed: 0,
      folded: false,
      allIn: false,
      cards: known.get(p.seat)?.cards ?? null,
      thrown: null,
    })),
    boards: entry.boards.map(() => []),
    street: bomb !== null ? 'flop' : 'preflop',
    phase: 'betting',
    toAct: null,
    turnDeadline: null,
    pot: 0,
    legal: null,
    history: [],
    bombPot: bomb,
    pending: [],
    runItTwice: null,
    secondRun: null,
    dead: 0,
    timeBought: null,
    result: null,
  };
  // The table of the replay: only the players dealt in, each with his stack in this step; I sit where I sat then.
  const tableOf = (h: HandView): TableView => ({
    ...base,
    you: base.you === null ? null : { ...base.you, seat: me, request: null },
    players: h.seats.map((seat) => {
      const was = player(seat.seat);
      return {
        playerId: seat.playerId ?? `seat-${seat.seat}`,
        nick: seat.nick ?? '',
        seat: seat.seat,
        stack: seat.stack,
        away: false,
        host: was?.host ?? false,
        owner: was?.owner ?? false,
        connected: true,
        request: null,
        buyIns: was?.buyIns ?? 0,
        left: false,
        rebuyRequest: null,
        rebuyUntil: null,
        lastBuyIn: null,
      };
    }),
    hand: h,
    attempt: null,
    choosing: null,
    running: true,
    paused: false,
  });
  const out: ReplayStep[] = [];
  const reveal = (h: HandView, street: string): HandView => ({
    ...h,
    street: street as HandView['street'],
    boards: entry.boards.map((board) => board.slice(0, STREET_CARDS[street] ?? board.length)),
    seats: h.seats.map((seat) => ({ ...seat, bet: 0 })),
  });
  hand = withEntries(hand, forced as HandView['history']);
  if (bomb !== null) hand = reveal(hand, 'flop');
  out.push({ view: tableOf(hand), label: bomb !== null ? `Bomb Pot ${chips(bomb)}` : `Раздача ${entry.handNo} · ${gameTitle(entry.variant)}` });
  for (const action of entry.actions) {
    if (FORCED.has(action.type)) continue;
    if (action.street !== hand.street && STREET_CARDS[action.street] !== undefined) {
      hand = reveal(hand, action.street);
      out.push({ view: tableOf(hand), label: REPLAY_STREET[action.street] ?? action.street });
    }
    hand = withEntries(hand, [action as HandView['history'][number]]);
    if (action.type === 'discard') {
      // Pineapple: the thrown card is known only where the log gives it (mine, or all after the close).
      const thrown = known.get(action.seat)?.discarded ?? null;
      hand = { ...hand, seats: hand.seats.map((seat) => (seat.seat === action.seat ? { ...seat, thrown } : seat)) };
    }
    out.push({ view: tableOf(hand), label: `${nick(action.seat)}: ${replayWord(action)}` });
  }
  // The board out to its end without betting: an all-in, or the streets after the last action.
  const last = Math.max(...entry.boards.map((board) => board.length));
  for (const street of ['flop', 'turn', 'river']) {
    const count = STREET_CARDS[street] as number;
    if (count <= Math.max(...hand.boards.map((board) => board.length)) || count > last) continue;
    hand = reveal(hand, street);
    out.push({ view: tableOf(hand), label: REPLAY_STREET[street] as string });
  }
  if (entry.secondRun !== null) {
    hand = { ...hand, secondRun: entry.secondRun, seats: hand.seats.map((seat) => ({ ...seat, bet: 0 })) };
    out.push({ view: tableOf(hand), label: 'Второй прогон' });
  }
  // The end. A bet nobody called goes back; what each winner takes is what he put in and won.
  const put = [...hand.seats].sort((a, b) => b.committed - a.committed);
  const top = put[0];
  const back = top !== undefined && put.length > 1 ? top.committed - (put[1]?.committed ?? 0) : 0;
  const returned = top !== undefined && back > 0 ? { seat: top.seat, amount: back } : null;
  const shares = hand.seats
    .map((seat) => ({
      seat: seat.seat,
      amount: (entry.net.find((one) => one.seat === seat.seat)?.amount ?? 0) + seat.committed - (returned?.seat === seat.seat ? returned.amount : 0),
    }))
    .filter((one) => one.amount > 0);
  const alive = hand.seats.filter((seat) => !seat.folded);
  const wonByFold = alive.length === 1;
  const rows = entry.secondRun !== null ? [entry.boards[0] ?? [], entry.secondRun] : entry.boards;
  const playing = (seat: (typeof hand.seats)[number]) => (seat.cards ?? []).filter((card) => card !== known.get(seat.seat)?.discarded);
  const hands = wonByFold
    ? []
    : alive.flatMap((seat) => {
        if (seat.cards === null) return [];
        const results = rows.map((row) => ({ category: '', cards: bestFive(entry.variant, playing(seat), row)?.five ?? [] }));
        const first = results[0];
        return first === undefined || first.cards.length < 5 ? [] : [{ seat: seat.seat, category: '', cards: first.cards, results }];
      });
  const result: HandResultView = {
    wonByFold,
    returned,
    pots: entry.pots.map((pot, k) => ({ amount: pot.amount, winners: pot.winners, shares: k === 0 ? shares : [], results: pot.results })),
    shown: entry.hands.filter((one) => one.shown !== null).map((one) => one.seat),
    hands,
    net: entry.net,
  };
  const end: HandView = {
    ...hand,
    phase: 'complete',
    seats: hand.seats.map((seat) => {
      const net = entry.net.find((one) => one.seat === seat.seat)?.amount ?? 0;
      const start = entry.players.find((p) => p.seat === seat.seat)?.stack ?? seat.stack;
      return { ...seat, bet: 0, stack: start + net };
    }),
    result,
  };
  const winners = [...new Set(entry.pots.flatMap((pot) => pot.winners))].map(nick).join(', ');
  out.push({ view: tableOf(end), label: wonByFold ? `Банк забирает ${winners}` : `Вскрытие · ${winners}` });
  // Rabbit hunting after the hand (stage D5): its own last step.
  if (entry.rabbit != null) out.push({ view: tableOf({ ...end, rabbit: entry.rabbit }), label: `Rabbit (${nick(entry.rabbit.seat)})` });
  return out;
}

/** The last hand in the log the replayer can open, and the hands before and after one. */
export function replayHands(entries: readonly LogEntryView[]): LogHandView[] {
  return entries.filter((entry): entry is LogHandView => entry.kind === 'hand').sort((a, b) => a.handNo - b.handNo);
}

/** The replayer playing: a step stays the time the queue takes to show it (PACE), and then this long to be read. */
export const REPLAY_READ = 700;

export function replayHoldMs(before: TableView | null, step: TableView): number {
  if (before === null) return REPLAY_READ + PACE.button;
  return paceSteps(before, step).reduce((sum, one) => sum + one.ms, 0) + REPLAY_READ;
}

/**
 * The replayer's table seats only the players dealt in, numbered 1..n in their order round the table, so that they sit
 * evenly round the oval instead of in the gaps of a nine-seat table. Everything that names a seat follows.
 */
export function compactSeats(view: TableView): TableView {
  const hand = view.hand;
  if (hand === null) return view;
  const order = hand.seats.map((seat) => seat.seat).sort((a, b) => a - b);
  const to = (seat: number): number => order.indexOf(seat) + 1;
  const amounts = <T extends { seat: number }>(list: readonly T[]): T[] => list.map((one) => ({ ...one, seat: to(one.seat) }));
  const result = hand.result;
  return {
    ...view,
    config: { ...view.config, seats: Math.max(2, order.length) },
    you: view.you === null ? null : { ...view.you, seat: view.you.seat !== null && order.includes(view.you.seat) ? to(view.you.seat) : null },
    players: view.players.filter((p) => p.seat !== null && order.includes(p.seat)).map((p) => ({ ...p, seat: to(p.seat as number) })),
    hand: {
      ...hand,
      button: to(hand.button),
      toAct: hand.toAct === null ? null : to(hand.toAct),
      seats: amounts(hand.seats),
      history: amounts(hand.history),
      pending: hand.pending.map(to),
      result:
        result === null
          ? null
          : {
              ...result,
              returned: result.returned === null ? null : { ...result.returned, seat: to(result.returned.seat) },
              pots: result.pots.map((pot) => ({ ...pot, winners: pot.winners.map(to), shares: amounts(pot.shares), results: pot.results.map((one) => one.map(to)) })),
              shown: result.shown.map(to),
              hands: amounts(result.hands),
              net: amounts(result.net),
            },
    },
  };
}

// ---------------------------------------------------------------------------
// Stage D5: rabbit hunting
// ---------------------------------------------------------------------------

/** After a hand that ended before the river: may I have the cards that would have come shown? Once a hand, to all. */
export function canRabbit(view: TableView): boolean {
  const hand = view.hand;
  const seat = view.you?.seat ?? null;
  if (view.config.rabbit !== true || view.closed !== null || hand === null || hand.phase !== 'complete') return false;
  if (view.attempt !== null || view.choosing !== null || seat === null || (hand.rabbit ?? null) !== null || hand.secondRun !== null) return false;
  return hand.seats.some((entry) => entry.seat === seat) && hand.boards.some((board) => board.length < 5);
}

/** The rabbit cards to lay in the empty places of each board row, or none. */
export function rabbitRows(hand: HandView): string[][] {
  const rabbit = hand.rabbit ?? null;
  if (rabbit === null || hand.secondRun !== null) return hand.boards.map(() => []);
  return hand.boards.map((_, k) => rabbit.boards[k] ?? []);
}

const STREET_AT = ['флоп', 'флоп', 'флоп', 'тёрн', 'ривер'];

/** "тёрн 7♣, ривер K♦"; from no board, "флоп A♠ K♦ 2♣, тёрн 7♣, ривер K♦"; two boards one after the other. */
export function rabbitWords(boards: readonly (readonly string[])[], rabbit: readonly (readonly string[])[]): string {
  const one = (out: number, cards: readonly string[]): string => {
    const parts: string[] = [];
    cards.forEach((card, k) => {
      const street = STREET_AT[out + k] as string;
      const last = parts.at(-1);
      if (street === 'флоп' && last?.startsWith('флоп')) parts[parts.length - 1] = `${last} ${cardWord(card)}`;
      else parts.push(`${street} ${cardWord(card)}`);
    });
    return parts.join(', ');
  };
  if (rabbit.length === 1) return one(boards[0]?.length ?? 0, rabbit[0] ?? []);
  return rabbit.map((cards, k) => `борд ${k + 1} — ${one(boards[k]?.length ?? 0, cards)}`).join('; ');
}

// ---------------------------------------------------------------------------
// Stage D5: the straddle
// ---------------------------------------------------------------------------

/** My straddle switch in the menu: shown when the host allows it and I sit at the table. */
export function straddleSwitch(view: TableView): { on: boolean } | null {
  const you = view.you;
  if (view.config.straddle !== true || view.closed !== null || you === null || you.seat === null) return null;
  return { on: you.straddle === true };
}

// ---------------------------------------------------------------------------
// Stage D6: cards v2 — the hand as a row or a fan. All sizes in W, the width of one card.
// ---------------------------------------------------------------------------

/** A card is W wide and 1.22 W high; a raised card moves 0.1 W up along its own axis. */
export const CARD_RATIO = 1.22;
export const CARD_LIFT = 0.1;

/** Where one card of a hand lies: the left and top of its box, and its turn about its centre, in degrees. */
export interface CardPlace {
  x: number;
  y: number;
  rotate: number;
}

export interface HandLayout {
  /** The box the turned cards fill, from its left and top edges. */
  width: number;
  height: number;
  cards: CardPlace[];
}

/**
 * How a hand is laid out (stage D11). On a phone it is a fan sitting on the upper edge of the plate, about as wide as the
 * plate: "wide". On a laptop the fan stands in the left part of a wide plate, the nick and the stack beside it: "tight".
 */
export type HandForm = 'wide' | 'tight';

/**
 * A fan opens about a point under it: the middle card stands highest, each card further out is turned more and lies
 * lower. Five cards go from −16° to +16°; fewer cards are turned less. The right card lies on top, and every card keeps
 * its rank and small suit clear of the one over it (the test of the corner holds both forms).
 */
const HANDS: Record<HandForm, Record<number, { step: number; rotate: number[]; drop: number[] }>> = {
  wide: {
    1: { step: 0, rotate: [0], drop: [0] },
    2: { step: 0.66, rotate: [-6, 6], drop: [0, 0] },
    3: { step: 0.72, rotate: [-10, 0, 10], drop: [0.05, 0, 0.05] },
    4: { step: 0.6, rotate: [-15, -5, 5, 15], drop: [0.11, 0.01, 0.01, 0.11] },
    5: { step: 0.5, rotate: [-16, -8, 0, 8, 16], drop: [0.14, 0.04, 0, 0.04, 0.14] },
  },
  tight: {
    1: { step: 0, rotate: [0], drop: [0] },
    2: { step: 0.5, rotate: [-7, 7], drop: [0, 0] },
    3: { step: 0.44, rotate: [-12, 0, 12], drop: [0.05, 0, 0.05] },
    4: { step: 0.4, rotate: [-15, -5, 5, 15], drop: [0.08, 0.01, 0.01, 0.08] },
    5: { step: 0.36, rotate: [-16, -8, 0, 8, 16], drop: [0.1, 0.03, 0, 0.03, 0.1] },
  },
};

const round3 = (value: number): number => Math.round(value * 1000) / 1000 + 0;

/** The corners of a card at a place, turned about its centre. */
export function cardCorners(place: CardPlace): Array<[number, number]> {
  const turn = (place.rotate * Math.PI) / 180;
  const cx = place.x + 0.5;
  const cy = place.y + CARD_RATIO / 2;
  return (
    [
      [0, 0],
      [1, 0],
      [1, CARD_RATIO],
      [0, CARD_RATIO],
    ] as Array<[number, number]>
  ).map(([u, v]) => {
    const dx = u - 0.5;
    const dy = v - CARD_RATIO / 2;
    return [cx + dx * Math.cos(turn) - dy * Math.sin(turn), cy + dx * Math.sin(turn) + dy * Math.cos(turn)];
  });
}

/** A hand of n cards (1 to 5): each card's place and the box they fill, from 0. */
export function handLayout(count: number, form: HandForm = 'wide'): HandLayout {
  const rule = HANDS[form][Math.min(5, Math.max(1, count))] as (typeof HANDS)[HandForm][number];
  const raw = rule.rotate.map((rotate, k) => ({ x: rule.step * k, y: rule.drop[k] as number, rotate }));
  const corners = raw.flatMap(cardCorners);
  const left = Math.min(...corners.map(([x]) => x));
  const top = Math.min(...corners.map(([, y]) => y));
  return {
    width: round3(Math.max(...corners.map(([x]) => x)) - left),
    height: round3(Math.max(...corners.map(([, y]) => y)) - top),
    cards: raw.map((place) => ({ x: round3(place.x - left), y: round3(place.y - top), rotate: place.rotate })),
  };
}

/**
 * W of a hand against W of the board on a phone (60): my Texas cards 64, Pineapple 60, Omaha 52 — the fan of four or
 * five is then as wide as my plate; another player's open hand and backs 0.6 of the board (36), Texas 40. With a plate
 * on either side of my cards (six players and more) my fan of four or five is 46: it stands between them. A laptop sets
 * the two sizes itself (table.css).
 */
export function handScale(count: number, mine: boolean, beside = false): number {
  if (mine) return count <= 2 ? 1.067 : count === 3 ? 1 : beside ? 0.767 : 0.867;
  return count <= 2 ? 0.667 : 0.6;
}
