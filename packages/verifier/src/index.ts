/**
 * Independent deck verifier.
 *
 * This package must never import from @bph/engine. The deck algorithm is
 * written here a second time, from the specification alone, so that two
 * separate implementations agreeing on the same decks is part of the proof.
 *
 * This file has no imports at all and uses only the Web Crypto API, so the
 * same code runs in Node (the script) and in a browser (the page).
 */

/** Deck protocol this verifier understands. Kept as its own literal on purpose. */
export const SUPPORTED_DECK_PROTOCOL = 'bpt-deck-v1';

/** Format of the file a table publishes when it closes. */
export const REVEAL_FORMAT = 'bph-reveal-v1';

// ---------------------------------------------------------------------------
// The published file
// ---------------------------------------------------------------------------

/** Secrets, keys and dealt cards of every hand of one table. */
export interface RevealFile {
  format: typeof REVEAL_FORMAT;
  tableId: string;
  hands: RevealHand[];
  /**
   * Attempts voided after the last dealt hand: the table closed before the next deal. Their number is the hand they
   * were for. Files written before 17.12.2026 leave them out.
   */
  voided?: Array<VoidedAttempt & { handNo: number }>;
}

/** Maps a seat number, written in decimal, to a value. */
export type BySeat<T> = Record<string, T>;

export interface RevealHand {
  handNo: number;
  variant: string;
  /** Seat of the button. Seat numbers grow clockwise. */
  button: number;
  /** Seats that were dealt cards. */
  seats: number[];
  /** C_s: SHA-256 of the server secret, announced before any key was sent. */
  serverCommitment: string;
  /** S: the server secret, revealed when the table closed. */
  serverSecret: string;
  /** The fixed set of key commitments: seat -> SHA-256 of that player's key. Never empty. */
  commitments: BySeat<string>;
  /** The revealed keys of that set. */
  keys: BySeat<string>;
  /** Every card dealt to each seat, in the order received. */
  hole: BySeat<string[]>;
  /** The cards that came out on each board: none, 3, 4 or 5 per board. */
  boards: string[][];
  /** Run it twice: the new cards of the second run. */
  secondRun?: { from: AllInStreet; cards: string[] };
  /** Pineapple: the card each seat threw. Files written before stage 7b leave it out. */
  discarded?: BySeat<string>;
  /** Rabbit hunting (stage D5): the board cards that would have come after the hand, by board. */
  rabbit?: string[][];
  /** The random bomb pot (stage D5): the chance of the draw and whether the hand was a bomb pot. */
  bomb?: { chance: number; played: boolean };
  /** Attempts cancelled before the deal: a committed key was not revealed, or no commitment came. */
  voided?: VoidedAttempt[];
}

export interface VoidedAttempt {
  serverCommitment: string;
  serverSecret: string;
  commitments: BySeat<string>;
  /** Only the keys that were revealed and published. */
  keys: BySeat<string>;
}

export type AllInStreet = 'preflop' | 'flop' | 'turn';

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

export type ProblemCode =
  | 'bad-format'
  | 'duplicate-hand'
  | 'server-commitment-mismatch'
  | 'key-commitment-mismatch'
  | 'key-missing'
  | 'key-without-commitment'
  | 'no-player-keys'
  | 'commitment-outside-hand'
  | 'unknown-variant'
  | 'deck-capacity'
  | 'hole-mismatch'
  | 'board-mismatch'
  | 'second-run-mismatch'
  | 'discard-mismatch'
  | 'rabbit-mismatch'
  | 'bomb-mismatch'
  | 'voided-without-cause'
  | 'voided-out-of-place'
  | 'duplicate-attempt';

export interface Problem {
  code: ProblemCode;
  /** Explanation for a person, in Russian. */
  message: string;
}

export interface HandReport {
  handNo: number | null;
  variant: string | null;
  /** True when every check of this hand passed. */
  ok: boolean;
  problems: Problem[];
  /** The recomputed deck as text, first dealt card first. Null if it could not be recomputed. */
  deck: string[] | null;
  /** Seats in the order they were dealt. */
  dealOrder: number[];
  /** Seats whose keys shaped this deck. */
  keySeats: number[];
  /** Seats that got cards while their key was not in the set. */
  seatsWithoutKey: number[];
  voidedAttempts: number;
  /** Seats whose key was the cause of a voided attempt of this hand: a seat once for every such attempt; a repeat of an attempt does not count. */
  withheld: number[];
}

export interface RevealReport {
  /** Every hand passed, no hand number is missing, and the attempts after the last hand passed. */
  ok: boolean;
  tableId: string | null;
  /** Problems that keep the file from being read. Problems of a hand are in its own report. */
  problems: Problem[];
  hands: HandReport[];
  /** Hand numbers from 1 to the last one that the file does not have: a table deals hand after hand. */
  missingHands: number[];
  /** The attempts voided after the last hand, and what was wrong with them; null when the file has none. */
  after: { handNo: number; attempts: number; problems: Problem[] } | null;
  /** Seats whose committed key was not revealed, or did not match, in voided attempts: how many times. */
  withheld: Array<{ seat: number; times: number }>;
}

// ---------------------------------------------------------------------------
// Cards and games
// ---------------------------------------------------------------------------

const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';
const CARDS = 52;

/** Card number 0..51 as text: rank = n % 13, suit = floor(n / 13). */
export function cardName(card: number): string {
  if (!Number.isInteger(card) || card < 0 || card >= CARDS) {
    throw new RangeError(`not a card: ${card}`);
  }
  return RANKS.charAt(card % 13) + SUITS.charAt(Math.floor(card / 13));
}

const CARD_NAMES: ReadonlySet<string> = new Set(
  Array.from({ length: CARDS }, (_, card) => cardName(card)),
);

/** Cards per player and number of boards for every game the table deals. */
const GAMES: ReadonlyMap<string, { perPlayer: number; boards: number }> = new Map([
  ['texas', { perPlayer: 2, boards: 1 }],
  ['super-texas', { perPlayer: 3, boards: 1 }],
  ['pineapple', { perPlayer: 3, boards: 1 }],
  ['omaha-4', { perPlayer: 4, boards: 1 }],
  ['omaha-5', { perPlayer: 5, boards: 1 }],
  ['omaha-4-double', { perPlayer: 4, boards: 2 }],
  ['omaha-5-double', { perPlayer: 5, boards: 2 }],
]);

/** Cards of the first board already out when the all-in was called. */
const CARDS_OUT_BEFORE: Readonly<Record<AllInStreet, number>> = { preflop: 0, flop: 3, turn: 4 };

// ---------------------------------------------------------------------------
// Bytes and hashes
// ---------------------------------------------------------------------------

const SECRET_HEX = /^[0-9a-f]{64}$/;
const TABLE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SEAT_NUMBER = /^(0|[1-9][0-9]*)$/;

function bytesOfHex(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.substring(2 * i, 2 * i + 2), 16);
  }
  return bytes;
}

function hexOfBytes(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** SHA-256 of the bytes written as `hex`, itself in lowercase hex. */
export async function sha256OfHex(hex: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytesOfHex(hex));
  return hexOfBytes(new Uint8Array(digest));
}

// ---------------------------------------------------------------------------
// The deck
// ---------------------------------------------------------------------------

/** The label of the random bomb pot's draw (stage D5). */
export const BOMB_PROTOCOL = 'bph-bomb-v1';

export interface DeckRecipe {
  /** S in hex. */
  serverSecret: string;
  tableId: string;
  handNo: number;
  variant: string;
  /** Keys of the fixed set, seat -> hex. */
  keys: BySeat<string>;
}

/** The 4-byte words of HMAC-SHA256(S, data + "#n"), n = 0, 1, ...: data is the hand's string under `label`. */
async function wordsOf(recipe: DeckRecipe, label: string): Promise<() => Promise<number>> {
  const secret = recipe.serverSecret.toLowerCase();
  if (!SECRET_HEX.test(secret)) throw new RangeError('server secret must be 32 bytes of hex');
  if (!TABLE_ID.test(recipe.tableId)) throw new RangeError('bad table id');
  if (!Number.isSafeInteger(recipe.handNo) || recipe.handNo < 1) {
    throw new RangeError('bad hand number');
  }
  if (!GAMES.has(recipe.variant)) throw new RangeError('unknown variant');

  const keyed: Array<[number, string]> = Object.entries(recipe.keys).map(([seat, key]) => {
    const hex = key.toLowerCase();
    if (!SEAT_NUMBER.test(seat)) throw new RangeError(`bad seat number: ${seat}`);
    if (!SECRET_HEX.test(hex)) throw new RangeError(`key of seat ${seat} must be 32 bytes of hex`);
    return [Number(seat), hex];
  });
  if (keyed.length === 0) throw new RangeError('no player keys: such a hand is not dealt');
  keyed.sort((a, b) => a[0] - b[0]);

  let data = `${label}|${recipe.tableId}|${recipe.handNo}|${recipe.variant}|`;
  for (const [seat, hex] of keyed) data += `${seat}:${hex}|`;

  const hmacKey = await crypto.subtle.importKey(
    'raw',
    bytesOfHex(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const ascii = new TextEncoder();
  const stream: number[] = [];
  let blocks = 0;
  let cursor = 0;
  return async () => {
    while (stream.length < cursor + 4) {
      const mac = await crypto.subtle.sign('HMAC', hmacKey, ascii.encode(`${data}#${blocks}`));
      blocks += 1;
      stream.push(...new Uint8Array(mac));
    }
    const x =
      (stream[cursor] as number) * 16777216 +
      (stream[cursor + 1] as number) * 65536 +
      (stream[cursor + 2] as number) * 256 +
      (stream[cursor + 3] as number);
    cursor += 4;
    return x;
  };
}

/** A uniform number in [0, n) from the words, discarding those at or above the largest multiple of n. */
async function below(n: number, next: () => Promise<number>): Promise<number> {
  const limit = Math.floor(4294967296 / n) * n;
  for (;;) {
    const x = await next();
    if (x < limit) return x % n;
  }
}

/**
 * Recomputes the deck of a hand from its published ingredients.
 * Returns 52 card numbers; index 0 is the first card dealt.
 */
export async function recomputeDeck(recipe: DeckRecipe): Promise<number[]> {
  const next = await wordsOf(recipe, SUPPORTED_DECK_PROTOCOL);
  const deck = Array.from({ length: CARDS }, (_, card) => card);
  for (let i = CARDS - 1; i >= 1; i -= 1) {
    const r = await below(i + 1, next);
    const swapped = deck[i] as number;
    deck[i] = deck[r] as number;
    deck[r] = swapped;
  }
  return deck;
}

/**
 * The random bomb pot's draw (stage D5): 0..99 from the same ingredients as the deck under the label bph-bomb-v1.
 * The hand is a bomb pot when the draw is under the chance.
 */
export async function recomputeBombDraw(recipe: DeckRecipe): Promise<number> {
  return below(100, await wordsOf(recipe, BOMB_PROTOCOL));
}

// ---------------------------------------------------------------------------
// Reading the file defensively
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSeat(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function secretHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const hex = value.toLowerCase();
  return SECRET_HEX.test(hex) ? hex : null;
}

function cardList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.every((card) => typeof card === 'string' && CARD_NAMES.has(card))
    ? (value as string[])
    : null;
}

/** Reads a seat -> value object into a map, or returns null if anything is off. */
function bySeat<T>(value: unknown, read: (entry: unknown) => T | null): Map<number, T> | null {
  if (!isObject(value)) return null;
  const result = new Map<number, T>();
  for (const [seat, entry] of Object.entries(value)) {
    const parsed = SEAT_NUMBER.test(seat) ? read(entry) : null;
    if (parsed === null) return null;
    result.set(Number(seat), parsed);
  }
  return result;
}

interface Attempt {
  serverCommitment: string;
  serverSecret: string;
  commitments: Map<number, string>;
  keys: Map<number, string>;
}

interface Hand extends Attempt {
  handNo: number;
  variant: string;
  button: number;
  seats: number[];
  hole: Map<number, string[]>;
  boards: string[][];
  secondRun: { from: AllInStreet; cards: string[] } | null;
  discarded: Map<number, string> | null;
  rabbit: string[][] | null;
  bomb: { chance: number; played: boolean } | null;
  voided: Attempt[];
}

/** Reads the four fields shared by a dealt hand and a voided attempt. */
function readAttempt(raw: Json, errors: string[], where: string): Attempt | null {
  const serverCommitment = secretHex(raw.serverCommitment);
  const serverSecret = secretHex(raw.serverSecret);
  const commitments = bySeat(raw.commitments, secretHex);
  const keys = bySeat(raw.keys, secretHex);
  if (serverCommitment === null) errors.push(`${where}serverCommitment: нужно 64 hex-символа`);
  if (serverSecret === null) errors.push(`${where}serverSecret: нужно 64 hex-символа`);
  if (commitments === null) errors.push(`${where}commitments: нужен объект «место → 64 hex-символа»`);
  if (keys === null) errors.push(`${where}keys: нужен объект «место → 64 hex-символа»`);
  if (serverCommitment === null || serverSecret === null || commitments === null || keys === null) {
    return null;
  }
  return { serverCommitment, serverSecret, commitments, keys };
}

function readHand(raw: Json, errors: string[]): Hand | null {
  const before = errors.length;
  const attempt = readAttempt(raw, errors, '');

  const { handNo, variant, button, seats } = raw;
  if (typeof handNo !== 'number' || !Number.isSafeInteger(handNo) || handNo < 1) {
    errors.push('handNo: нужно целое число от 1');
  }
  if (typeof variant !== 'string') errors.push('variant: нужна строка');
  if (!isSeat(button)) errors.push('button: нужен номер места');
  const seatList =
    Array.isArray(seats) && seats.every(isSeat) && new Set(seats).size === seats.length
      ? (seats as number[])
      : null;
  if (seatList === null) errors.push('seats: нужен список номеров мест без повторов');
  else if (seatList.length < 2) errors.push('seats: в раздаче должно быть хотя бы два места');

  const hole = bySeat(raw.hole, cardList);
  if (hole === null) errors.push('hole: нужен объект «место → список карт»');

  const boards =
    Array.isArray(raw.boards) && raw.boards.every((board) => cardList(board) !== null)
      ? (raw.boards as string[][])
      : null;
  if (boards === null) errors.push('boards: нужен список бордов, каждый — список карт');

  let secondRun: Hand['secondRun'] = null;
  if (raw.secondRun !== undefined) {
    const run = raw.secondRun;
    const from = isObject(run) ? run.from : undefined;
    const cards = isObject(run) ? cardList(run.cards) : null;
    if ((from === 'preflop' || from === 'flop' || from === 'turn') && cards !== null) {
      secondRun = { from, cards };
    } else {
      errors.push('secondRun: нужны from (preflop, flop или turn) и cards');
    }
  }

  let discarded: Hand['discarded'] = null;
  if (raw.discarded !== undefined) {
    discarded = bySeat(raw.discarded, (entry) => (typeof entry === 'string' && CARD_NAMES.has(entry) ? entry : null));
    if (discarded === null) errors.push('discarded: нужен объект «место → карта»');
  }

  let rabbit: Hand['rabbit'] = null;
  if (raw.rabbit !== undefined) {
    rabbit = Array.isArray(raw.rabbit) && raw.rabbit.every((board) => cardList(board) !== null) ? (raw.rabbit as string[][]) : null;
    if (rabbit === null) errors.push('rabbit: нужен список бордов, каждый — список карт');
  }

  let bomb: Hand['bomb'] = null;
  if (raw.bomb !== undefined) {
    const entry = raw.bomb;
    const chance = isObject(entry) ? entry.chance : undefined;
    const played = isObject(entry) ? entry.played : undefined;
    if (typeof chance === 'number' && Number.isInteger(chance) && chance >= 0 && chance <= 100 && typeof played === 'boolean') {
      bomb = { chance, played };
    } else {
      errors.push('bomb: нужны chance (целое от 0 до 100) и played (true или false)');
    }
  }

  const voided: Attempt[] = [];
  if (raw.voided !== undefined) {
    if (!Array.isArray(raw.voided) || !raw.voided.every(isObject)) {
      errors.push('voided: нужен список попыток');
    } else {
      (raw.voided as Json[]).forEach((entry, index) => {
        const parsed = readAttempt(entry, errors, `voided[${index}].`);
        if (parsed !== null) voided.push(parsed);
      });
    }
  }

  if (errors.length > before || attempt === null) return null;
  return {
    ...attempt,
    handNo: handNo as number,
    variant: variant as string,
    button: button as number,
    seats: seatList as number[],
    hole: hole as Map<number, string[]>,
    boards: boards as string[][],
    secondRun,
    discarded,
    rabbit,
    bomb,
    voided,
  };
}

// ---------------------------------------------------------------------------
// Checking one hand
// ---------------------------------------------------------------------------

const ascending = (a: number, b: number): number => a - b;
const show = (cards: readonly string[]): string => (cards.length > 0 ? cards.join(' ') : 'нет карт');

/**
 * The attempts of a file by their server commitments. A server draws a new secret for every attempt, so a commitment
 * is in the file once: of a dealt hand, or of one voided attempt.
 */
interface FileAttempts {
  /** The commitments of the dealt hands, all of them, wherever the check has got to. */
  dealt: ReadonlySet<string>;
  /** The commitments of the voided attempts checked so far. */
  voided: Set<string>;
}

function attemptsOf(rawHands: readonly unknown[]): FileAttempts {
  const dealt = rawHands.map((hand) => (isObject(hand) ? secretHex(hand.serverCommitment) : null)).filter((hex) => hex !== null);
  return { dealt: new Set(dealt), voided: new Set() };
}

/**
 * Checks an attempt voided before the deal: that it is not another one of the file written again, its server secret,
 * and that it had a cause — a committed key not revealed or not matching, or no commitment at all. Gives back the seats
 * whose key was the cause; a repeat has none: it happened once.
 */
async function checkVoided(attempt: Attempt, label: string, file: FileAttempts, fail: (code: ProblemCode, message: string) => void): Promise<number[]> {
  const repeated = file.dealt.has(attempt.serverCommitment) || file.voided.has(attempt.serverCommitment);
  file.voided.add(attempt.serverCommitment);
  if (repeated) fail('duplicate-attempt', `${label}: повтор — попытка с этим обязательством сервера в файле уже есть`);
  if ((await sha256OfHex(attempt.serverSecret)) !== attempt.serverCommitment) {
    fail('server-commitment-mismatch', `${label}: SHA-256 от секрета сервера не совпадает с обязательством`);
  }
  // No commitment at all is a reason by itself: such an attempt is never played.
  const withheld: number[] = [];
  for (const [seat, commitment] of [...attempt.commitments].sort(([a], [b]) => a - b)) {
    const key = attempt.keys.get(seat);
    if (key === undefined || (await sha256OfHex(key)) !== commitment) withheld.push(seat);
  }
  if (attempt.commitments.size > 0 && withheld.length === 0) {
    fail('voided-without-cause', `${label}: все ключи набора раскрыты и сходятся — причины аннулировать раздачу не было`);
  }
  for (const seat of attempt.keys.keys()) {
    if (!attempt.commitments.has(seat)) {
      fail('key-without-commitment', `${label}, место ${seat}: ключ без обязательства в наборе`);
    }
  }
  return repeated ? [] : withheld;
}

/**
 * Checks one hand of a reveal file: commitments, keys, the recomputed deck
 * and every published card against its fixed position in that deck.
 */
export async function verifyHand(tableId: string, rawHand: unknown): Promise<HandReport> {
  return handOf(tableId, rawHand, attemptsOf([rawHand]));
}

/** The same for a hand of a file: its voided attempts are held to every attempt of the file. */
async function handOf(tableId: string, rawHand: unknown, file: FileAttempts): Promise<HandReport> {
  const problems: Problem[] = [];
  const fail = (code: ProblemCode, message: string): void => {
    problems.push({ code, message });
  };
  const report: HandReport = {
    handNo: null,
    variant: null,
    ok: false,
    problems,
    deck: null,
    dealOrder: [],
    keySeats: [],
    seatsWithoutKey: [],
    voidedAttempts: 0,
    withheld: [],
  };
  const done = (): HandReport => {
    report.ok = problems.length === 0;
    return report;
  };

  if (!isObject(rawHand)) {
    fail('bad-format', 'раздача должна быть объектом');
    return done();
  }
  if (typeof rawHand.handNo === 'number') report.handNo = rawHand.handNo;
  if (typeof rawHand.variant === 'string') report.variant = rawHand.variant;

  const formatErrors: string[] = [];
  const hand = readHand(rawHand, formatErrors);
  if (hand === null) {
    for (const error of formatErrors) fail('bad-format', error);
    return done();
  }

  report.keySeats = [...hand.commitments.keys()].sort(ascending);
  report.seatsWithoutKey = hand.seats.filter((seat) => !hand.commitments.has(seat)).sort(ascending);
  report.voidedAttempts = hand.voided.length;

  // Seats are dealt clockwise, starting with the first seat after the button.
  const clockwise = [...hand.seats].sort(ascending);
  const dealOrder = [
    ...clockwise.filter((seat) => seat > hand.button),
    ...clockwise.filter((seat) => seat <= hand.button),
  ];
  report.dealOrder = dealOrder;

  // 1. The server secret is the one committed to before the keys were sent.
  if ((await sha256OfHex(hand.serverSecret)) !== hand.serverCommitment) {
    fail(
      'server-commitment-mismatch',
      'SHA-256 от секрета сервера не совпадает с обязательством, объявленным до раздачи',
    );
  }

  // 2. At least one player key shaped the deck; every commitment of the fixed
  //    set has its key, and the key matches.
  let deckIsComputable = true;
  if (report.keySeats.length === 0) {
    deckIsComputable = false;
    fail(
      'no-player-keys',
      'в наборе нет ни одного ключа игрока — такая раздача не должна была играться',
    );
  }
  for (const seat of report.keySeats) {
    const key = hand.keys.get(seat);
    if (!hand.seats.includes(seat)) {
      fail('commitment-outside-hand', `место ${seat}: обязательство в наборе, но места нет в раздаче`);
    }
    if (key === undefined) {
      deckIsComputable = false;
      fail(
        'key-missing',
        `место ${seat}: обязательство в наборе есть, а ключ не раскрыт — такая раздача должна была быть аннулирована`,
      );
    } else if ((await sha256OfHex(key)) !== hand.commitments.get(seat)) {
      fail('key-commitment-mismatch', `место ${seat}: SHA-256 от ключа не совпадает с обязательством`);
    }
  }
  for (const seat of [...hand.keys.keys()].sort(ascending)) {
    if (!hand.commitments.has(seat)) {
      fail('key-without-commitment', `место ${seat}: ключ опубликован, но обязательства этого места в наборе нет`);
    }
  }

  // 3. Attempts cancelled before the deal.
  for (const [index, attempt] of hand.voided.entries()) {
    report.withheld.push(...(await checkVoided(attempt, `аннулированная попытка ${index + 1}`, file, fail)));
  }

  // 4. The game is known and fits the deck.
  const game = GAMES.get(hand.variant);
  if (game === undefined) {
    fail('unknown-variant', `неизвестная игра: ${hand.variant}`);
    return done();
  }
  const players = dealOrder.length;
  const handCards = players * game.perPlayer;
  const needed = handCards + 5 * game.boards;
  if (needed > CARDS) {
    fail('deck-capacity', `игра не помещается в колоду: на ${players} игроков нужно ${needed} карт`);
    return done();
  }
  if (!TABLE_ID.test(tableId)) {
    fail('bad-format', 'tableId: допустимы латинские буквы, цифры, «_» и «-», до 64 символов');
    return done();
  }
  if (!deckIsComputable) return done();

  // 5. The deck, recomputed from the published secret and the keys of the set.
  const keysOfSet: BySeat<string> = {};
  for (const seat of report.keySeats) keysOfSet[String(seat)] = hand.keys.get(seat) as string;
  const deck = (
    await recomputeDeck({
      serverSecret: hand.serverSecret,
      tableId,
      handNo: hand.handNo,
      variant: hand.variant,
      keys: keysOfSet,
    })
  ).map(cardName);
  report.deck = deck;
  const at = (index: number): string => deck[index] as string;

  // 6. Hands: one card at a time around the table, so the c-th card of the
  //    p-th player in deal order is deck card c * players + p.
  dealOrder.forEach((seat, position) => {
    const expected = Array.from({ length: game.perPlayer }, (_, c) => at(c * players + position));
    const published = hand.hole.get(seat) ?? [];
    if (published.join(' ') !== expected.join(' ')) {
      fail('hole-mismatch', `место ${seat}: в файле ${show(published)}, по колоде ${show(expected)}`);
    }
  });
  for (const seat of [...hand.hole.keys()].sort(ascending)) {
    if (!hand.seats.includes(seat)) {
      fail('hole-mismatch', `место ${seat}: карты в файле есть, а места нет в раздаче`);
    }
  }

  // 7. Boards. After the hands: every flop (3 cards each), then every turn,
  //    then every river.
  const boardCard = (board: number, k: number): string => {
    if (k < 3) return at(handCards + 3 * board + k);
    if (k === 3) return at(handCards + 3 * game.boards + board);
    return at(handCards + 4 * game.boards + board);
  };
  if (hand.boards.length !== game.boards) {
    fail('board-mismatch', `бордов в файле ${hand.boards.length}, в этой игре их ${game.boards}`);
  }
  hand.boards.slice(0, game.boards).forEach((published, board) => {
    const label = game.boards > 1 ? `борд ${board + 1}` : 'борд';
    if (![0, 3, 4, 5].includes(published.length)) {
      fail('board-mismatch', `${label}: ${published.length} карт — на борде бывает 0, 3, 4 или 5`);
      return;
    }
    const expected = published.map((_, k) => boardCard(board, k));
    if (published.join(' ') !== expected.join(' ')) {
      fail('board-mismatch', `${label}: в файле ${show(published)}, по колоде ${show(expected)}`);
    }
  });

  // 8. Run it twice: the cards right after the last card of the first full board.
  if (hand.secondRun !== null) {
    const { from, cards } = hand.secondRun;
    const fresh = 5 - CARDS_OUT_BEFORE[from];
    const firstBoard = hand.boards[0] ?? [];
    if (game.boards !== 1) {
      fail('second-run-mismatch', 'второй прогон бывает только в играх с одним бордом');
    } else if (needed + fresh > CARDS) {
      fail('second-run-mismatch', 'на второй прогон в колоде не хватает карт');
    } else if (firstBoard.length !== 5) {
      fail('second-run-mismatch', 'второй прогон есть, а первый борд не выложен до конца');
    } else {
      const expected = Array.from({ length: fresh }, (_, k) => at(needed + k));
      if (cards.join(' ') !== expected.join(' ')) {
        fail('second-run-mismatch', `второй прогон: в файле ${show(cards)}, по колоде ${show(expected)}`);
      }
    }
  }

  // 9. Pineapple: the thrown card is one of the three the seat was dealt.
  if (hand.discarded !== null) {
    if (hand.variant !== 'pineapple') fail('discard-mismatch', 'сброс бывает только в пайнэппле');
    for (const [seat, card] of hand.discarded) {
      const dealt = hand.hole.get(seat);
      if (dealt === undefined) fail('discard-mismatch', `место ${seat}: сброс есть, а карт у места нет`);
      else if (!dealt.includes(card)) fail('discard-mismatch', `место ${seat}: сброшена ${show([card])}, а такой карты у места не было`);
    }
  }

  // 10. Rabbit hunting: on every board, the places after the cards that came out, to the river.
  if (hand.rabbit !== null) {
    if (hand.rabbit.length !== game.boards) {
      fail('rabbit-mismatch', `Rabbit: бордов ${hand.rabbit.length}, в этой игре их ${game.boards}`);
    } else if (hand.secondRun !== null) {
      fail('rabbit-mismatch', 'Rabbit после второго прогона не бывает: борд выложен до конца');
    } else {
      hand.rabbit.forEach((cards, board) => {
        const label = game.boards > 1 ? `борд ${board + 1}` : 'борд';
        const out = hand.boards[board]?.length ?? 0;
        const expected = Array.from({ length: 5 - out }, (_, k) => boardCard(board, out + k));
        if (cards.join(' ') !== expected.join(' ')) {
          fail('rabbit-mismatch', `Rabbit, ${label}: в файле ${show(cards)}, по колоде ${show(expected)}`);
        }
      });
      if (hand.rabbit.every((cards) => cards.length === 0)) fail('rabbit-mismatch', 'Rabbit без карт: борд был выложен до конца');
    }
  }

  // 11. The random bomb pot: the draw from the same ingredients, under its own label; a bomb pot when under the chance.
  if (hand.bomb !== null) {
    const draw = await recomputeBombDraw({ serverSecret: hand.serverSecret, tableId, handNo: hand.handNo, variant: hand.variant, keys: keysOfSet });
    const played = draw < hand.bomb.chance;
    if (played !== hand.bomb.played) {
      fail(
        'bomb-mismatch',
        `бомб-пот: жребий ${draw} при вероятности ${hand.bomb.chance} % — ${played ? 'должен быть бомб-пот' : 'бомб-пота быть не должно'}, а в файле ${hand.bomb.played ? 'он есть' : 'его нет'}`,
      );
    }
  }

  return done();
}

// ---------------------------------------------------------------------------
// Checking a whole file
// ---------------------------------------------------------------------------

/** Checks every hand of a reveal file. Never throws on bad input: problems go into the report. */
export async function verifyReveal(rawFile: unknown): Promise<RevealReport> {
  const problems: Problem[] = [];
  const report: RevealReport = { ok: false, tableId: null, problems, hands: [], missingHands: [], after: null, withheld: [] };

  if (!isObject(rawFile)) {
    problems.push({ code: 'bad-format', message: 'файл должен быть объектом JSON' });
    return report;
  }
  if (rawFile.format !== REVEAL_FORMAT) {
    problems.push({ code: 'bad-format', message: `format: ожидается ${REVEAL_FORMAT}` });
  }
  const tableId = typeof rawFile.tableId === 'string' && TABLE_ID.test(rawFile.tableId) ? rawFile.tableId : null;
  if (tableId === null) {
    problems.push({
      code: 'bad-format',
      message: 'tableId: допустимы латинские буквы, цифры, «_» и «-», до 64 символов',
    });
  }
  report.tableId = tableId;
  if (!Array.isArray(rawFile.hands)) {
    problems.push({ code: 'bad-format', message: 'hands: нужен список раздач' });
  }
  if (problems.length > 0 || tableId === null || !Array.isArray(rawFile.hands)) return report;

  // The attempts voided after the last hand are read before any check: a list that is not one is a file not read.
  const trailing: Array<{ handNo: number; attempt: Attempt }> = [];
  if (rawFile.voided !== undefined) {
    const errors: string[] = [];
    if (!Array.isArray(rawFile.voided) || !rawFile.voided.every(isObject)) {
      errors.push('voided: нужен список попыток после последней раздачи');
    } else {
      (rawFile.voided as Json[]).forEach((entry, index) => {
        const no = entry.handNo;
        if (typeof no !== 'number' || !Number.isSafeInteger(no) || no < 1) errors.push(`voided[${index}].handNo: нужно целое число от 1`);
        const attempt = readAttempt(entry, errors, `voided[${index}].`);
        if (attempt !== null && typeof no === 'number') trailing.push({ handNo: no, attempt });
      });
    }
    for (const message of errors) problems.push({ code: 'bad-format', message });
    if (errors.length > 0) return report;
  }

  const seen = new Set<number>();
  const attempts = attemptsOf(rawFile.hands as unknown[]);
  for (const rawHand of rawFile.hands as unknown[]) {
    const hand = await handOf(tableId, rawHand, attempts);
    if (hand.handNo !== null) {
      if (seen.has(hand.handNo)) {
        hand.problems.push({
          code: 'duplicate-hand',
          message: `раздача с номером ${hand.handNo} встречается в файле дважды`,
        });
        hand.ok = false;
      }
      seen.add(hand.handNo);
    }
    report.hands.push(hand);
  }

  // A table deals hand after hand from 1: a number missing up to the last hand is a hand taken out of the file.
  const last = Math.max(0, ...seen);
  for (let no = 1; no <= last; no += 1) if (!seen.has(no)) report.missingHands.push(no);

  const withheld = report.hands.flatMap((hand) => hand.withheld);
  if (trailing.length > 0) {
    const after: NonNullable<RevealReport['after']> = { handNo: last + 1, attempts: trailing.length, problems: [] };
    const fail = (code: ProblemCode, message: string): void => {
      after.problems.push({ code, message });
    };
    for (const [index, { handNo, attempt }] of trailing.entries()) {
      const label = `попытка ${index + 1} после последней раздачи`;
      if (handNo !== last + 1) fail('voided-out-of-place', `${label}: она для раздачи ${handNo}, а после последней раздачи идёт ${last + 1}`);
      withheld.push(...(await checkVoided(attempt, label, attempts, fail)));
    }
    report.after = after;
  }
  const times = new Map<number, number>();
  for (const seat of withheld) times.set(seat, (times.get(seat) ?? 0) + 1);
  report.withheld = [...times].sort(([a], [b]) => a - b).map(([seat, count]) => ({ seat, times: count }));

  report.ok = report.hands.every((hand) => hand.ok) && report.missingHands.length === 0 && (report.after?.problems.length ?? 0) === 0;
  return report;
}
