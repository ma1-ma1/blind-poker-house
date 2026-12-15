/**
 * What the table screen shows, as pure functions of the view the server sent.
 * The components only lay these out; every decision about what to show and
 * what to say is made here, where it is tested.
 */

import { GAME_NAMES } from '../verify/screen.js';
import type { KeyMark } from './protocol.js';
import type { KeyRing } from './protocol.js';
import type { HandView, HistoryEntry, LegalActions, LogEntryView, TableConfigView, TableSettingsView, TableView } from './types.js';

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

const CATEGORIES: Record<string, string> = {
  'high-card': 'старшая карта',
  pair: 'пара',
  'two-pair': 'две пары',
  'three-of-a-kind': 'тройка',
  straight: 'стрит',
  flush: 'флеш',
  'full-house': 'фулл-хаус',
  'four-of-a-kind': 'каре',
  'straight-flush': 'стрит-флеш',
};

export const categoryName = (category: string): string => CATEGORIES[category] ?? category;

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

export const gameTitle = (variant: string): string => GAME_NAMES[variant] ?? variant;

export function tableGameName(hand: HandView): string {
  return hand.bombPot !== null ? `${gameTitle(hand.variant)}, бомб-пот` : gameTitle(hand.variant);
}

/** The board rows to draw: one board; two boards; or a first and a second run. */
export function boardRows(hand: HandView): Array<{ label: string | null; cards: string[] }> {
  if (hand.secondRun !== null) {
    return [
      { label: 'Первый прогон', cards: hand.boards[0] ?? [] },
      { label: 'Второй прогон', cards: hand.secondRun },
    ];
  }
  if (hand.boards.length === 1) return [{ label: null, cards: hand.boards[0] ?? [] }];
  return hand.boards.map((cards, k) => ({ label: `Борд ${k + 1}`, cards }));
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
    if (entry.allIn && entry.type !== 'small-blind' && entry.type !== 'big-blind' && entry.type !== 'ante') return 'олл-ин';
    switch (entry.type) {
      case 'small-blind':
      case 'big-blind':
        // The chips in front show the blinds.
        return '';
      case 'ante':
        return 'взнос';
      case 'fold':
        return 'пас';
      case 'check':
        return 'чек';
      case 'call':
        return `колл ${entry.amount}`;
      case 'bet':
        return `ставка ${entry.to}`;
      case 'raise':
        return `рейз до ${entry.to}`;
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

// ---------------------------------------------------------------------------
// Acting
// ---------------------------------------------------------------------------

export interface ActionPanel {
  canCheck: boolean;
  /** Chips a call puts in; 0 when there is nothing to call. */
  call: number;
  /** The call takes the whole stack. */
  callAllIn: boolean;
  raise: { min: number; max: number; word: 'Ставка' | 'Рейз до' } | null;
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
    raise: legal.raise === null ? null : { ...legal.raise, word: level === 0 ? 'Ставка' : 'Рейз до' },
  };
}

/** Quick sizes: the minimum, half the pot, the pot and all in, each once, inside the limits. */
export function betPresets(view: TableView): Array<{ label: string; to: number }> {
  const hand = view.hand;
  const legal = hand?.legal ?? null;
  if (hand === null || legal === null || legal.raise === null) return [];
  const { min, max } = legal.raise;
  const level = Math.max(0, ...hand.seats.map((seat) => seat.bet));
  // A pot-sized raise: the bet to match plus the pot after calling it.
  const potAfterCall = hand.pot + legal.call;
  const candidates = [
    { label: 'Мин.', to: min },
    { label: '½ банка', to: Math.floor(level + potAfterCall / 2) },
    { label: 'Банк', to: level + potAfterCall },
    { label: 'Всё', to: max },
  ];
  const out: Array<{ label: string; to: number }> = [];
  for (const candidate of candidates) {
    const to = Math.min(max, Math.max(min, candidate.to));
    if (!out.some((entry) => entry.to === to)) out.push({ label: candidate.label, to });
  }
  return out;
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

const nickAt = (view: TableView, seat: number): string =>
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
  if (live && hand.phase === 'discard') return hand.pending.includes(you.seat) ? 'Сбросьте одну карту' : 'Ждём, пока все сбросят карту';
  if (live && hand.phase === 'run-it-twice') {
    return hand.pending.includes(you.seat) ? 'Раздать оставшиеся карты дважды?' : 'Ждём ответа: раздать дважды или нет';
  }
  if (view.choosing !== null) return view.choosing.chooser === you.seat ? 'Выберите игру' : `${nickAt(view, view.choosing.chooser)} выбирает игру`;
  if (view.noGame) return 'Ни одна игра из списка не подходит к столу';
  const playing = live && hand.seats.some((seat) => seat.seat === you.seat && !seat.folded);
  if (!playing && you.rebuyRequest !== null) return `Ждём, когда хост подтвердит докуп ${you.rebuyRequest}`;
  if (!playing && you.stack === 0) {
    return you.rebuyUntil !== null && you.rebuyUntil > view.serverTime
      ? `Докупить фишки? Не больше ${rebuyLimit(view)} — сразу, больше — через хоста`
      : 'Фишки кончились. Докуп — через хоста';
  }
  if (you.away) return 'Вы отошли. Раздачи идут без вас';
  if (!view.running) return you.host ? 'Начните игру, когда все сядут' : 'Ждём, когда хост начнёт игру';
  if (live && view.closing) return 'Стол закроется после этой раздачи';
  if (live && hand.toAct !== null) return `Ходит ${nickAt(view, hand.toAct)}`;
  if (live) return 'Открываем карты';
  if (view.attempt !== null) return 'Сдаём следующую раздачу';
  if (hand !== null) return resultLines(view)[0] ?? 'Раздача окончена';
  return 'Ждём второго игрока с фишками';
}

export function keyNotice(mark: KeyMark | null): string | null {
  switch (mark) {
    case 'included':
      return 'Ваш ключ в колоде этой раздачи';
    case 'missing':
      return 'Ваш ключ не успел в колоду этой раздачи';
    case 'replaced':
      return 'В колоде не ваш ключ с вашего места';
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
  }));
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
  games: string[];
  mode: 'sequence' | 'dealers-choice';
  runItTwice: boolean;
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
    games: [...config.schedule.games],
    mode: config.schedule.mode,
    runItTwice: config.runItTwice,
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
  if (form.bombPot !== config.bombPot.enabled || form.bombBigBlinds !== config.bombPot.bigBlinds) {
    changes.bombPot = { enabled: form.bombPot, bigBlinds: form.bombBigBlinds };
  }
  const sameGames = form.games.length === config.schedule.games.length && form.games.every((game, k) => game === config.schedule.games[k]);
  if (!sameGames || form.mode !== config.schedule.mode) {
    changes.schedule = { mode: form.mode, games: [...form.games], change: config.schedule.change };
  }
  if (form.runItTwice !== config.runItTwice) changes.runItTwice = form.runItTwice;
  return changes;
}

// ---------------------------------------------------------------------------
// Showing cards, the log and the end of the game
// ---------------------------------------------------------------------------

/** After the hand and before the next: my cards the table has not seen, the thrown one left out. */
export function showPanel(view: TableView): { cards: string[] } | null {
  const hand = view.hand;
  const seat = view.you?.seat ?? null;
  if (view.closed !== null || hand === null || hand.phase !== 'complete' || view.attempt !== null || view.choosing !== null) return null;
  if (seat === null || (hand.result?.shown ?? []).includes(seat)) return null;
  const mine = hand.seats.find((entry) => entry.seat === seat);
  if (mine?.cards == null) return null;
  return { cards: mine.cards.filter((card) => card !== mine.thrown) };
}

const minus = (value: number): string => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

/** The result for the bot, one message: everyone who bought in. */
export function summaryText(view: TableView, date: string): string {
  const rows = tableChart(view);
  const total = rows.reduce((sum, row) => sum + row.result, 0);
  return [
    `Blind Poker House, стол ${view.tableId}, ${date}`,
    ...rows.map((row) => `${row.nick}: закуп ${row.buyIns}, стек ${row.stack}, ${minus(row.result)}`),
    `Сумма итогов: ${minus(total)}`,
  ].join('\n');
}

/** My keys from this browser against the published ones: matched, the hands where one differs, and those not in the file. */
export function ownKeysCheck(file: unknown, ring: KeyRing): { matched: number; mismatched: number[]; missing: number } {
  const hands = new Map<number, Record<string, unknown>>();
  const list = typeof file === 'object' && file !== null ? (file as { hands?: unknown }).hands : undefined;
  if (Array.isArray(list)) {
    for (const hand of list) if (typeof hand === 'object' && hand !== null) hands.set(Number((hand as { handNo?: unknown }).handNo), hand as Record<string, unknown>);
  }
  let matched = 0;
  let missing = 0;
  const mismatched = new Set<number>();
  for (const entry of Object.values(ring)) {
    const hand = hands.get(entry.handNo);
    const voided = Array.isArray(hand?.voided) ? (hand.voided as Array<{ keys?: Record<string, string> }>) : [];
    // Attempts 1..n-1 were voided, in order; the last one was dealt.
    const keys = entry.attemptNo <= voided.length ? voided[entry.attemptNo - 1]?.keys : (hand?.keys as Record<string, string> | undefined);
    const published = keys?.[String(entry.seat)];
    if (published === undefined) missing += 1;
    else if (published === entry.key) matched += 1;
    else mismatched.add(entry.handNo);
  }
  return { matched, mismatched: [...mismatched].sort((a, b) => a - b), missing };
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
    default:
      return event;
  }
}

/** One log entry in words. */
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
  lines.push(`Обязательство сервера: ${entry.serverCommitment}`);
  return { title: `Раздача ${entry.handNo}: ${gameTitle(entry.variant)}`, lines };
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

export const REACTION_MS = 2500;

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
  'bad-amount': 'Сумма — целое число фишек больше нуля',
  'already-seated': 'Вы уже сидите за столом',
  refused: 'Так сейчас нельзя',
  'not-host': 'Это может только хост',
  'wrong-pin': 'Неверный пин-код',
  locked: 'Вход под этим ником временно закрыт: слишком много неверных пин-кодов',
  'bad-pin': 'Пин-код — от 4 до 12 цифр',
  'bad-nick': 'Ник — от 1 до 20 символов',
  'nick-taken': 'Этот ник за столом занят',
  'no-table': 'Такого стола нет',
  'creation-closed': 'Создание столов закрыто',
  'wrong-owner-code': 'Неверный код владельца',
  'bad-table': 'Проверьте блайнды и закуп',
  'bad-config': 'Такие настройки стол не примет: проверьте блайнды, время и список игр',
  'already-bought': 'Время на этот ход уже куплено',
  'cannot-afford': 'Не хватает фишек на дополнительное время',
  'not-seated': 'Сначала сядьте за стол',
  'in-hand': 'Это можно, когда раздача закончится',
  'already-asked': 'Хост уже получил вашу просьбу',
  'not-owner': 'Забрать право хоста может только создатель стола',
  closed: 'Стол закрыт',
  'bad-card': 'Показать можно только свои карты, которыми вы играли',
  'bad-message': 'Сообщение — от 1 до 300 символов',
  'too-fast': 'Слишком часто. Подождите немного',
  'bad-reaction': 'Такой реакции нет',
};

export const errorText = (code: string): string => ERRORS[code] ?? 'Не получилось. Попробуйте ещё раз';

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
