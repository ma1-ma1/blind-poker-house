/**
 * What the table screen shows, as pure functions of the view the server sent.
 * The components only lay these out; every decision about what to show and
 * what to say is made here, where it is tested.
 */

import type { KeyMark } from './protocol.js';
import type { HandView, HistoryEntry, LegalActions, TableView } from './types.js';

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
      backs: live && inHand !== null && !folded && cards === null ? (HOLE_CARDS[hand?.variant ?? 'texas'] ?? 2) : 0,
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
  if (you === null) return 'Войдите, чтобы сесть за стол';
  if (view.paused) return 'Нет связи с игроками. Пауза, пока кто-нибудь не вернётся';
  if (you.request !== null) return `Ждём, когда хост подтвердит место ${you.request.seat} и закуп ${you.request.buyIn}`;
  if (you.seat === null) return 'Выберите свободное место';
  const hand = view.hand;
  const live = hand !== null && hand.phase !== 'complete';
  if (live && hand.toAct === you.seat) return 'Ваш ход';
  if (you.away) return 'Вы отошли. Раздачи идут без вас';
  if (!view.running) return you.host ? 'Начните игру, когда все сядут' : 'Ждём, когда хост начнёт игру';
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
