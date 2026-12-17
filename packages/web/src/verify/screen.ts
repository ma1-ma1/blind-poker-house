/**
 * What the verification page shows, as plain data.
 *
 * `screenOf` turns a parsed reveal file and the report of @bph/verifier into
 * the lines of the page. It computes no hashes and no decks: every verdict is
 * the verifier's. This module only words the verdicts for a person and reads
 * the published values (cards, hashes, keys) to show in the details. It never
 * throws on a malformed file: whatever cannot be read is shown as a dash.
 */

import { REVEAL_FORMAT, verifyReveal, type HandReport, type RevealReport } from '@bph/verifier';

// ---------------------------------------------------------------------------
// What the page renders
// ---------------------------------------------------------------------------

export interface CardView {
  /** The card as the file writes it, for example `Th`. */
  text: string;
  /** Rank for a person: `10`, `J`, `A`. */
  rank: string;
  /** Suit symbol, empty when the text is not a card. */
  suit: string;
  red: boolean;
}

export interface CardsView {
  title: string;
  /** Shown instead of cards when there are none, or below them as a remark. */
  note: string | null;
  cards: CardView[];
}

export interface SeatView {
  seat: number;
  /** `Место 2` or `Место 2 · баттон`. */
  title: string;
  /** Whether this seat's key shaped the deck. */
  key: string;
  cards: CardView[];
}

export interface ValueRow {
  label: string;
  value: string;
}

export interface VoidedView {
  title: string;
  /** Why the attempt was cancelled, as far as the file shows it. */
  note: string;
  rows: ValueRow[];
}

export interface HandDetails {
  facts: string[];
  seats: SeatView[];
  /** A remark under the seats, for pineapple. */
  seatsNote: string | null;
  boards: CardsView[];
  secondRun: CardsView | null;
  /** Rabbit hunting (stage D5): the cards that would have come, by board; empty when nobody asked. */
  rabbit: CardsView[];
  hashes: ValueRow[];
  voided: VoidedView[];
  /** The deck as the verifier recomputed it, null when it could not. */
  deck: CardView[] | null;
}

export interface HandView {
  /** `Раздача 4`, or `Раздача —` when the file gives no number. */
  title: string;
  game: string;
  ok: boolean;
  status: string;
  /** Why the hand failed, in the verifier's words. Empty when it passed. */
  reasons: string[];
  /** `1 аннулированная попытка`, null when there were none. */
  voided: string | null;
  /** Null when the hand in the file is not even an object. */
  details: HandDetails | null;
}

export type Screen =
  | { kind: 'error'; title: string; reasons: string[] }
  | { kind: 'report'; ok: boolean; headline: string; lines: string[]; hands: HandView[] };

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

export const GAME_NAMES: Readonly<Record<string, string>> = {
  texas: 'Техас',
  'super-texas': 'Супертехас',
  pineapple: 'Пайнэппл',
  'omaha-4': 'Омаха 4',
  'omaha-5': 'Омаха 5',
  'omaha-4-double': '4-2',
  'omaha-5-double': '5-2',
};

const SECOND_RUN_NOTES: Readonly<Record<string, string>> = {
  preflop: 'олл-ин до флопа: новый борд из пяти карт',
  flop: 'олл-ин на флопе: новые тёрн и ривер',
  turn: 'олл-ин на тёрне: новый ривер',
};

/** Russian plural: 1 раздача, 2 раздачи, 5 раздач. */
export function plural(n: number, one: string, few: string, many: string): string {
  const tens = n % 100;
  const units = n % 10;
  if (units === 1 && tens !== 11) return one;
  if (units >= 2 && units <= 4 && (tens < 12 || tens > 14)) return few;
  return many;
}

/** «из 21 раздачи», «из 6 раздач». */
const ofHands = (n: number): string => `из ${n} ${plural(n, 'раздачи', 'раздач', 'раздач')}`;

const voidedWords = (n: number): string =>
  `${n} ${plural(n, 'аннулированная попытка', 'аннулированные попытки', 'аннулированных попыток')}`;

const seatList = (seats: readonly number[]): string =>
  seats.length === 1 ? `место ${seats[0]}` : `места ${seats.join(', ')}`;

/** The verifier writes its messages in lower case; a sentence on screen starts with a capital. */
export function sentence(message: string): string {
  const first = message.charAt(0);
  return /[а-яё]/.test(first) ? first.toUpperCase() + message.slice(1) : message;
}

export function gameName(variant: string | null): string {
  if (variant === null) return 'игра не указана';
  return Object.hasOwn(GAME_NAMES, variant) ? (GAME_NAMES[variant] as string) : variant;
}

const RANKS: Readonly<Record<string, string>> = { T: '10' };
const SUITS: Readonly<Record<string, { symbol: string; red: boolean }>> = {
  c: { symbol: '♣', red: false },
  d: { symbol: '♦', red: true },
  h: { symbol: '♥', red: true },
  s: { symbol: '♠', red: false },
};

export function cardView(value: unknown): CardView {
  const text = typeof value === 'string' ? value : String(value);
  const match = /^([2-9TJQKA])([cdhs])$/.exec(text);
  if (match === null) return { text, rank: text, suit: '', red: false };
  const rank = match[1] as string;
  const suit = SUITS[match[2] as string] as { symbol: string; red: boolean };
  return { text, rank: RANKS[rank] ?? rank, suit: suit.symbol, red: suit.red };
}

// ---------------------------------------------------------------------------
// Reading the published values without trusting them
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === 'string' ? value : '—');

const seatsOf = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((seat): seat is number => Number.isSafeInteger(seat)) : [];

const entriesOf = (value: unknown): Map<number, unknown> => {
  const result = new Map<number, unknown>();
  if (!isObject(value)) return result;
  for (const [seat, entry] of Object.entries(value)) {
    if (/^(0|[1-9][0-9]*)$/.test(seat)) result.set(Number(seat), entry);
  }
  return result;
};

const cardsOf = (value: unknown): CardView[] => (Array.isArray(value) ? value.map(cardView) : []);

/** Pineapple: the card a seat threw, as words after its key. */
const thrownText = (card: unknown): string => {
  if (typeof card !== 'string') return '';
  const view = cardView(card);
  return `, сброшена ${view.rank}${view.suit}`;
};

const ascending = (a: number, b: number): number => a - b;

/** Commitment and key of every seat that has either, in seat order. */
function keyRows(commitments: Map<number, unknown>, keys: Map<number, unknown>): ValueRow[] {
  const seats = [...new Set([...commitments.keys(), ...keys.keys()])].sort(ascending);
  return seats.flatMap((seat) => [
    {
      label: `Место ${seat}: обязательство`,
      value: commitments.has(seat) ? text(commitments.get(seat)) : 'нет в наборе',
    },
    { label: `Место ${seat}: ключ`, value: keys.has(seat) ? text(keys.get(seat)) : 'не раскрыт' },
  ]);
}

function voidedOf(raw: unknown, report: HandReport): VoidedView[] {
  if (!Array.isArray(raw)) return [];
  // The verifier got as far as the voided attempts: the hand was read.
  const checked = report.dealOrder.length > 0;
  const withoutCause = report.problems.some((problem) => problem.code === 'voided-without-cause');
  return raw.map((attempt, index) => {
    const entry = isObject(attempt) ? attempt : {};
    const commitments = entriesOf(entry.commitments);
    const keys = entriesOf(entry.keys);
    const unrevealed = [...commitments.keys()].filter((seat) => !keys.has(seat)).sort(ascending);
    let note: string;
    if (commitments.size === 0) note = 'ни одно обязательство не пришло вовремя';
    else if (unrevealed.length > 0) note = `не раскрыт ключ: ${seatList(unrevealed)}`;
    else if (checked && !withoutCause) note = 'ключ не сошёлся с обязательством';
    else note = 'все ключи набора раскрыты';
    return {
      title: `Аннулированная попытка ${index + 1}`,
      note,
      rows: [
        { label: 'Обязательство сервера', value: text(entry.serverCommitment) },
        { label: 'Секрет сервера', value: text(entry.serverSecret) },
        ...keyRows(commitments, keys),
      ],
    };
  });
}

function detailsOf(raw: Json, report: HandReport): HandDetails {
  const button = Number.isSafeInteger(raw.button) ? (raw.button as number) : null;
  const commitments = entriesOf(raw.commitments);
  const keys = entriesOf(raw.keys);
  const hole = entriesOf(raw.hole);
  const discarded = entriesOf(raw.discarded);

  const facts: string[] = [];
  facts.push(button === null ? 'Баттон: не указан' : `Баттон: место ${button}`);
  if (report.dealOrder.length > 0) facts.push(`Порядок сдачи: ${seatList(report.dealOrder)}`);
  if (report.keySeats.length > 0) facts.push(`Ключи в колоде: ${seatList(report.keySeats)}`);
  if (report.seatsWithoutKey.length > 0) facts.push(`Без ключа: ${seatList(report.seatsWithoutKey)}`);

  // Deal order when the verifier worked it out, then any other seat the file names.
  const order = report.dealOrder.length > 0 ? [...report.dealOrder] : seatsOf(raw.seats).sort(ascending);
  for (const seat of [...hole.keys()].sort(ascending)) if (!order.includes(seat)) order.push(seat);
  const seats = order.map((seat) => ({
    seat,
    title: seat === button ? `Место ${seat} · баттон` : `Место ${seat}`,
    key: (commitments.has(seat) ? 'ключ в наборе' : 'ключа нет в наборе') + thrownText(discarded.get(seat)),
    cards: cardsOf(hole.get(seat)),
  }));

  const rawBoards = Array.isArray(raw.boards) ? raw.boards : [];
  const boards = rawBoards.map((board, index) => {
    const cards = cardsOf(board);
    return {
      title: rawBoards.length > 1 ? `Борд ${index + 1}` : 'Борд',
      note: cards.length === 0 ? 'карты не выходили' : null,
      cards,
    };
  });

  let secondRun: CardsView | null = null;
  if (raw.secondRun !== undefined) {
    const run = isObject(raw.secondRun) ? raw.secondRun : {};
    const from = typeof run.from === 'string' ? run.from : '';
    secondRun = {
      title: 'Второй прогон',
      note: Object.hasOwn(SECOND_RUN_NOTES, from) ? (SECOND_RUN_NOTES[from] as string) : null,
      cards: cardsOf(run.cards),
    };
  }

  const rawRabbit = Array.isArray(raw.rabbit) ? raw.rabbit : [];
  const rabbit = rawRabbit.map((board, index) => ({
    title: rawRabbit.length > 1 ? `Rabbit, борд ${index + 1}` : 'Rabbit',
    note: 'карты, которые вышли бы дальше; на раздачу не влияли',
    cards: cardsOf(board),
  }));

  return {
    facts,
    seats,
    seatsNote:
      raw.variant !== 'pineapple'
        ? null
        : discarded.size > 0
          ? 'У каждого все три сданные карты; сброшенная отмечена у места.'
          : 'У каждого все три сданные карты, включая сброшенную: какую карту игрок сбросил, файл не говорит.',
    boards,
    secondRun,
    rabbit,
    hashes: [
      { label: 'Обязательство сервера', value: text(raw.serverCommitment) },
      { label: 'Секрет сервера', value: text(raw.serverSecret) },
      ...keyRows(commitments, keys),
    ],
    voided: voidedOf(raw.voided, report),
    deck: report.deck === null ? null : report.deck.map(cardView),
  };
}

function handView(raw: unknown, report: HandReport): HandView {
  const voidedCount = isObject(raw) && Array.isArray(raw.voided) ? raw.voided.length : 0;
  return {
    title: `Раздача ${report.handNo ?? '—'}`,
    game: gameName(report.variant),
    ok: report.ok,
    status: report.ok ? 'проверено' : 'расхождение',
    reasons: report.problems.map((problem) => sentence(problem.message)),
    voided: voidedCount > 0 ? voidedWords(voidedCount) : null,
    details: isObject(raw) ? detailsOf(raw, report) : null,
  };
}

// ---------------------------------------------------------------------------
// The whole screen
// ---------------------------------------------------------------------------

/**
 * Lines of the page for a parsed reveal file and the verifier's report of
 * that same file. Pure: the same file and report always give the same screen.
 */
export function screenOf(file: unknown, report: RevealReport): Screen {
  if (!isObject(file)) {
    return { kind: 'error', title: 'Это не файл раскрытия', reasons: report.problems.map((p) => sentence(p.message)) };
  }
  if (file.format !== REVEAL_FORMAT) {
    const found = typeof file.format === 'string' ? `в этом файле — ${file.format}` : 'в этом файле формат не указан';
    return {
      kind: 'error',
      title: 'Файл не того формата',
      reasons: [`Страница проверяет файлы формата ${REVEAL_FORMAT}, а ${found}.`],
    };
  }
  if (report.problems.length > 0) {
    return { kind: 'error', title: 'Файл не разобран', reasons: report.problems.map((p) => sentence(p.message)) };
  }

  const total = report.hands.length;
  if (total === 0) {
    return { kind: 'error', title: 'В файле нет раздач', reasons: [`Стол ${report.tableId}: проверять нечего.`] };
  }

  const rawHands = Array.isArray(file.hands) ? (file.hands as unknown[]) : [];
  const hands = report.hands.map((hand, index) => handView(rawHands[index], hand));
  const passed = report.hands.filter((hand) => hand.ok).length;

  const lines: string[] = [];
  if (report.ok) {
    lines.push(`Стол ${report.tableId}. Расхождений нет.`);
  } else {
    lines.push(`Проверено ${passed} ${ofHands(total)}. Стол ${report.tableId}.`);
  }
  const voidedIn = report.hands
    .map((hand, index) => ({ hand, raw: rawHands[index] }))
    .filter(({ raw }) => isObject(raw) && Array.isArray(raw.voided) && raw.voided.length > 0);
  if (voidedIn.length > 0) {
    const count = voidedIn.reduce((sum, { raw }) => sum + ((raw as Json).voided as unknown[]).length, 0);
    const numbers = voidedIn.map(({ hand }) => hand.handNo ?? '—');
    const where = numbers.length === 1 ? `раздача ${numbers[0]}` : `раздачи ${numbers.join(', ')}`;
    lines.push(`${voidedWords(count)}: ${where}.`);
  }
  // The file as a whole (17.12.2026): the attempts after the last hand, the missing numbers, the keys held back.
  const { after } = report;
  if (after !== null) {
    lines.push(`После последней раздачи: ${voidedWords(after.attempts).toLowerCase()} раздачи ${after.handNo}.`);
    for (const problem of after.problems) lines.push(sentence(problem.message));
  }
  if (report.missingHands.length > 0) {
    const numbers = report.missingHands.join(', ');
    lines.push(`В файле нет ${report.missingHands.length === 1 ? 'раздачи' : 'раздач'} ${numbers}: номера раздач идут с пропуском.`);
  }
  if (report.withheld.length > 0) {
    const seats = report.withheld.map(({ seat, times }) => `место ${seat} — ${times} ${plural(times, 'раз', 'раза', 'раз')}`);
    lines.push(`Ключ не раскрыт: ${seats.join(', ')}.`);
  }

  return {
    kind: 'report',
    ok: report.ok,
    headline: report.ok
      ? `Проверено ${total} ${ofHands(total)}`
      : passed === total
        ? 'Расхождения в файле'
        : `Расхождения в ${total - passed} ${ofHands(total)}`,
    lines,
    hands,
  };
}

/** Reads the text of a chosen file. A file that is empty or is not JSON gets its own screen. */
export function readText(text: string): { file: unknown } | { screen: Screen } {
  const body = text.replace(/^\uFEFF/, '');
  if (body.trim() === '') {
    return {
      screen: {
        kind: 'error',
        title: 'Файл пустой',
        reasons: ['В нём нет данных. Нужен файл раскрытия, который стол публикует при закрытии.'],
      },
    };
  }
  try {
    return { file: JSON.parse(body) as unknown };
  } catch {
    return {
      screen: {
        kind: 'error',
        title: 'Это не JSON',
        reasons: [`Файл раскрытия — это JSON формата ${REVEAL_FORMAT}. Этот файл не читается как JSON: он другой или повреждён.`],
      },
    };
  }
}

/** The whole check of a file's text: read it, run the verifier, word the result. */
export async function checkText(text: string): Promise<Screen> {
  const read = readText(text);
  if ('screen' in read) return read.screen;
  return screenOf(read.file, await verifyReveal(read.file));
}
