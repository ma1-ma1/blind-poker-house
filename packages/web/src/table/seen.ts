/**
 * What this device was shown of a hand, held to the published file (stage D8).
 *
 * The verifier checks the file against itself, and the keys tie the file's deck to what the server announced. Neither
 * says that the cards on the screen were the cards of that deck: a changed server could show one hand and publish
 * another. So with the key of the attempt a hand was dealt from, the device keeps what the views showed of the hand:
 * my cards as dealt, any cards turned up, the boards, the second run and the rabbit by position, and whether the hand
 * was a bomb pot. At the end every card seen must be the card of the file at the same place.
 *
 * A hand shown under a number this device has no key for is kept too, by itself (ShownHand): a changed server could
 * otherwise show its hands under numbers of their own, and nothing would be held to the file. An honest one is there
 * when the device signed in in the middle of a hand; it is in the file like any other.
 *
 * Some things need no file and are wrong at once: a card that became another one between two views, a straddle that is
 * not the one announced with the attempt, before the keys, and a hand with blinds where the table's rule is a bomb pot.
 *
 * Everything here is a pure function of its arguments.
 */

import type { KeyEntry, KeyRing } from './protocol.js';
import type { HandView, TableView } from './types.js';

/** What of a hand was not as it should be; `seat-N`: the cards of seat N; `hand`: the file has no such hand at all. */
export type SeenPart = 'own' | 'board' | `seat-${number}` | 'second-run' | 'rabbit' | 'bomb' | 'straddle' | 'commitment' | 'hand';

/** What the views of one hand showed, as far as they went: a device that was away saw less. */
export interface HandSeen {
  /** The server commitment the hand was shown with. */
  from: string;
  /** Seat to the cards shown there. */
  cards: Record<string, string[]>;
  /** The cards of my seat were shown as mine: every card dealt to it, not a part. */
  own?: boolean;
  /** Every board, by position. */
  boards: string[][];
  /** The whole board of the second run, by position. */
  secondRun?: string[];
  /** The rabbit's cards by board: the places after the board. */
  rabbit?: string[][];
  /** The hand was played as a bomb pot. */
  bomb?: boolean;
  /** Wrong already on the screen, without the file. */
  wrong?: SeenPart[];
}

/** A hand shown with cards of mine under a number none of my keys has. */
export interface ShownHand {
  handNo: number;
  /** My seat in it. */
  seat: number;
  seen: HandSeen;
}

/** Those hands by number and server commitment, as they were shown. */
export type ShownHands = Record<string, ShownHand>;

/**
 * The cards of one seat in two views. A hand is turned up card by card, or all but the thrown card, or whole: one of
 * the two lists always holds the other. Null when neither does: a card became another one.
 */
function joinCards(known: readonly string[] | undefined, now: readonly string[]): string[] | null {
  if (known === undefined || known.every((card) => now.includes(card))) return [...now];
  return now.every((card) => known.includes(card)) ? [...known] : null;
}

/** The cards of a board in two views, place by place. Null when a place holds another card than before. */
function joinPlaces(known: readonly string[] | undefined, now: readonly string[]): string[] | null {
  if (known === undefined) return [...now];
  const places = Math.min(known.length, now.length);
  for (let k = 0; k < places; k += 1) if (known[k] !== now[k]) return null;
  return now.length > known.length ? [...now] : [...known];
}

/**
 * The entry that keeps what is seen of the hand on the table: the key of the attempt it was dealt from. A hand shown
 * with a commitment none of my attempts had goes to my last attempt at that hand: it may be a hand dealt while this
 * device was away, or a server that hides which attempt it deals; the file at the end tells them apart.
 */
function entryFor(hand: HandView, keys: Readonly<KeyRing>): [string, KeyEntry] | null {
  let last: [string, KeyEntry] | null = null;
  for (const [id, entry] of Object.entries(keys)) {
    if (entry.handNo !== hand.handNo) continue;
    if (entry.serverCommitment === hand.serverCommitment) return [id, entry];
    if (last === null || entry.attemptNo > last[1].attemptNo) last = [id, entry];
  }
  return last;
}

/** What was seen of a hand with this view of it added, and what is wrong already between the two. */
function addView(view: TableView, hand: HandView, seat: number, before: HandSeen | undefined): { seen: HandSeen; wrong: Set<SeenPart> } {
  const wrong = new Set<SeenPart>(before?.wrong ?? []);
  const seen: HandSeen = { from: before?.from ?? hand.serverCommitment, cards: { ...before?.cards }, boards: [...(before?.boards ?? [])] };
  if (seen.from !== hand.serverCommitment) wrong.add('commitment');

  if (before?.own === true) seen.own = true;
  for (const one of hand.seats) {
    if (one.cards == null || one.cards.length === 0) continue;
    const mine = one.seat === seat;
    const joined = joinCards(seen.cards[String(one.seat)], one.cards);
    if (joined === null) wrong.add(mine ? 'own' : `seat-${one.seat}`);
    else seen.cards[String(one.seat)] = joined;
    if (mine && view.you !== null && one.playerId === view.you.playerId) seen.own = true;
  }

  (hand.boards ?? []).forEach((board, b) => {
    const joined = joinPlaces(seen.boards[b], board);
    if (joined === null) wrong.add('board');
    else seen.boards[b] = joined;
  });
  const run = hand.secondRun == null ? before?.secondRun : joinPlaces(before?.secondRun, hand.secondRun);
  if (run === null) wrong.add('second-run');
  const secondRun = run ?? before?.secondRun;
  if (secondRun !== undefined) seen.secondRun = secondRun;
  if (before?.rabbit !== undefined) seen.rabbit = before.rabbit;
  if (hand.rabbit != null) {
    const boards = hand.rabbit.boards.map((cards, b) => joinPlaces(before?.rabbit?.[b], cards));
    if (boards.some((cards) => cards === null)) wrong.add('rabbit');
    else seen.rabbit = boards as string[][];
  }

  // A hand not said to be a bomb pot is drawn as one with blinds: a server that leaves the word out says no.
  const bomb = hand.bombPot != null;
  if (before?.bomb !== undefined && before.bomb !== bomb) wrong.add('bomb');
  seen.bomb = before?.bomb ?? bomb;
  return { seen, wrong };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** My entry with what this view shows of the hand added to it; null when there is nothing new, or no key of mine for the hand. */
export function seenEntry(view: TableView, keys: Readonly<KeyRing>): { id: string; entry: KeyEntry } | null {
  const hand = view.hand;
  const found = hand === null ? null : entryFor(hand, keys);
  // An entry an older page made does not say what was announced: nothing is added to it.
  if (hand === null || found === null || found[1].straddle === undefined) return null;
  const [id, entry] = found;
  const { seen, wrong } = addView(view, hand, entry.seat, entry.seen);
  // What was announced holds for the attempt this hand was dealt from: the straddle, which a bomb pot has not, and the
  // table's rule, by which some games are always bomb pots.
  if (entry.serverCommitment === hand.serverCommitment) {
    if (hand.history !== undefined) {
      const straddle = hand.history.find((one) => one.type === 'straddle')?.seat ?? null;
      if (straddle !== (seen.bomb === true ? null : entry.straddle)) wrong.add('straddle');
    }
    if (entry.bombRule === true && seen.bomb === false) wrong.add('bomb');
  }
  if (wrong.size > 0) seen.wrong = inOrder(wrong);
  return same(seen, entry.seen) ? null : { id, entry: { ...entry, seen } };
}

/**
 * A hand with cards of mine and no key of mine under its number, with what this view shows of it added; null when it
 * is not one, or there is nothing new. Mine are the cards at my seat, as the screen draws them, or dealt to me.
 */
export function seenKeyless(view: TableView, keys: Readonly<KeyRing>, shown: Readonly<ShownHands>): { id: string; hand: ShownHand } | null {
  const { hand, you } = view;
  if (hand === null || you === null || entryFor(hand, keys) !== null) return null;
  const mine = hand.seats.find((one) => one.cards != null && one.cards.length > 0 && (one.seat === you.seat || one.playerId === you.playerId));
  const id = shownId(hand);
  const before = shown[id];
  if (mine === undefined && before === undefined) return null;
  const seat = before?.seat ?? (mine as { seat: number }).seat;
  const { seen, wrong } = addView(view, hand, seat, before?.seen);
  if (wrong.size > 0) seen.wrong = inOrder(wrong);
  return same(seen, before?.seen) ? null : { id, hand: { handNo: hand.handNo, seat, seen } };
}
const shownId = (hand: HandView): string => `${hand.handNo}:${hand.serverCommitment}`;

/** What is wrong already with the hand on the table, in words; null when nothing is. */
export function handWrong(view: TableView, keys: Readonly<KeyRing>, shown: Readonly<ShownHands> = {}): string | null {
  const hand = view.hand;
  if (hand === null) return null;
  const entry = entryFor(hand, keys)?.[1];
  const seen = entry === undefined ? shown[shownId(hand)]?.seen : entry.seen;
  return seenNow(hand.handNo, seen?.wrong ?? [], entry?.bombRule === true && seen?.bomb === false);
}

const ORDER = ['own', 'board', 'seat', 'second-run', 'rabbit', 'bomb', 'straddle', 'commitment', 'hand'];
const placeOf = (part: SeenPart): number => (part.startsWith('seat-') ? ORDER.indexOf('seat') + Number(part.slice(5)) / 1000 : ORDER.indexOf(part));
const inOrder = (parts: Iterable<SeenPart>): SeenPart[] => [...parts].sort((a, b) => placeOf(a) - placeOf(b));

/** What the check of the cards seen against the published file found. */
export interface SeenCheck {
  /** Hands seen on this device, every card of them the file's. */
  hands: number;
  /** Hands where something on the screen was not what the file has, in order. */
  wrong: Array<{ handNo: number; parts: SeenPart[] }>;
  /** Hands dealt with my key that this device was never shown: there is nothing to check. */
  unseen: number[];
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** Cards out before a second run from this street: the file has only its new cards. */
const SHARED: Record<string, number> = { preflop: 0, flop: 3, turn: 4 };

/** Every card seen of a hand against the same hand of the file: what is not the file's at the same place. */
function against(hand: Json, seen: HandSeen, mySeat: number): SeenPart[] {
  const wrong: SeenPart[] = [];
  for (const [seat, cards] of Object.entries(seen.cards)) {
    const dealt = list(isObject(hand.hole) ? hand.hole[seat] : undefined);
    const mine = Number(seat) === mySeat;
    if (!cards.every((card) => dealt.includes(card)) || (mine && seen.own === true && cards.length !== dealt.length)) wrong.push(mine ? 'own' : `seat-${Number(seat)}`);
  }
  const boards = list(hand.boards);
  if (seen.boards.some((board, b) => board.some((card, k) => list(boards[b])[k] !== card))) wrong.push('board');
  if (seen.secondRun !== undefined) {
    const run = isObject(hand.secondRun) ? hand.secondRun : {};
    const whole = [...list(boards[0]).slice(0, SHARED[String(run.from)] ?? 0), ...list(run.cards)];
    if (seen.secondRun.some((card, k) => whole[k] !== card)) wrong.push('second-run');
  }
  const rabbit = list(hand.rabbit);
  if (seen.rabbit?.some((cards, b) => cards.some((card, k) => list(rabbit[b])[k] !== card)) === true) wrong.push('rabbit');
  // A bomb pot by the draw was one on the screen.
  if (seen.bomb === false && drawn(hand)) wrong.push('bomb');
  return wrong;
}
const drawn = (hand: Json): boolean => isObject(hand.bomb) && hand.bomb.played === true;

/** Everything this device was shown against the published file: a card seen must be the file's card at the same place. */
export function seenCheck(file: unknown, ring: Readonly<KeyRing>, shown: Readonly<ShownHands> = {}): SeenCheck {
  const hands = new Map<number, Json>();
  for (const hand of list(isObject(file) ? file.hands : undefined)) if (isObject(hand)) hands.set(Number(hand.handNo), hand);
  const found = new Map<number, Set<SeenPart>>();
  const partsOf = (handNo: number): Set<SeenPart> => {
    const parts = found.get(handNo) ?? new Set<SeenPart>();
    found.set(handNo, parts);
    return parts;
  };
  const unseen = new Set<number>();
  for (const entry of Object.values(ring)) {
    const hand = hands.get(entry.handNo);
    // Kept by an older page, or a hand the file leaves out: the check of the keys tells the second.
    if (hand === undefined || entry.straddle === undefined) continue;
    const { seen } = entry;
    if (seen === undefined) {
      if (entry.revealed === true && hand.serverCommitment === entry.serverCommitment) unseen.add(entry.handNo);
      continue;
    }
    const wrong = partsOf(entry.handNo);
    for (const part of [...(seen.wrong ?? []), ...against(hand, seen, entry.seat)]) wrong.add(part);
    if (hand.serverCommitment !== seen.from) wrong.add('commitment');
    // One on the screen came from the draw, unless the table's rule makes it.
    if (seen.bomb === true && !drawn(hand) && entry.serverCommitment === seen.from && entry.bombRule !== true) wrong.add('bomb');
  }
  // The hands no key of mine has the number of: the file has each of them, under that number and commitment.
  for (const { handNo, seat, seen } of Object.values(shown)) {
    const hand = hands.get(Number(handNo));
    const wrong = partsOf(handNo);
    if (hand === undefined || hand.serverCommitment !== seen.from) wrong.add('hand');
    else for (const part of [...(seen.wrong ?? []), ...against(hand, seen, seat)]) wrong.add(part);
  }
  const wrong = [...found].filter(([, parts]) => parts.size > 0).map(([handNo, parts]) => ({ handNo, parts: inOrder(parts) }));
  return {
    hands: found.size - wrong.length,
    wrong: wrong.sort((a, b) => a.handNo - b.handNo),
    unseen: [...unseen].filter((handNo) => !found.has(handNo)).sort((a, b) => a - b),
  };
}

const PART_WORDS: Record<string, string> = {
  own: 'свои карты',
  board: 'борд',
  'second-run': 'второй прогон',
  rabbit: 'rabbit',
  bomb: 'бомб-пот',
  straddle: 'страддл',
  commitment: 'обязательство сервера',
};
const partWords = (parts: readonly SeenPart[]): string => parts.map((part) => PART_WORDS[part] ?? `карты места ${part.slice(5)}`).join(', ');

const handsWord = (n: number): string => {
  const tens = n % 100;
  const ones = n % 10;
  if (ones === 1 && tens !== 11) return 'раздача';
  return ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? 'раздачи' : 'раздач';
};

/** The line of a hand whose screen and file disagree. */
export function seenLine(handNo: number, parts: readonly SeenPart[]): string {
  if (parts.includes('hand')) return `Раздача ${handNo}: на экране была раздача, которой в файле нет`;
  return `Раздача ${handNo}: на экране были другие карты, чем в файле (${partWords(parts)})`;
}

/**
 * The same during the game, when there is no file yet; null when nothing is wrong. `ruled`: the bomb pot is wrong
 * because the table's rule makes this game one and the hand was dealt with blinds.
 */
export function seenNow(handNo: number, parts: readonly SeenPart[], ruled = false): string | null {
  if (parts.length === 0) return null;
  const said = parts.includes('straddle') ? ['страддл не тот, что был объявлен до раскрытия вашего ключа'] : [];
  const unplayed = ruled && parts.includes('bomb');
  if (unplayed) said.push('по правилу стола это бомб-пот, а сдана обычная раздача');
  const changed = parts.filter((part) => part !== 'straddle' && !(unplayed && part === 'bomb'));
  if (changed.length > 0) said.push(`по ходу раздачи на экране стало другим: ${partWords(changed)}`);
  return `Раздача ${handNo}: ${said.join('; ')}`;
}

/** Hands with a line of their own; the rest are listed by number. */
const LINES = 10;

/** The check of the cards in words. ok is false when the screen showed something the file does not have. */
export function seenVerdict(check: SeenCheck): { ok: boolean; lines: string[]; notes: string[] } {
  const notes =
    check.unseen.length === 0 ? [] : [`Карт этих раздач это устройство не видело, сверять не с чем: ${check.unseen.join(', ')}`];
  if (check.wrong.length > 0) {
    const lines = check.wrong.slice(0, LINES).map(({ handNo, parts }) => seenLine(handNo, parts));
    const rest = check.wrong.slice(LINES).map(({ handNo }) => handNo);
    if (rest.length > 0) lines.push(`Другие карты были на экране ещё в раздачах: ${rest.join(', ')}`);
    return { ok: false, lines, notes };
  }
  return { ok: true, lines: check.hands === 0 ? [] : [`Карты, которые вы видели, — те же, что в файле: ${check.hands} ${handsWord(check.hands)}.`], notes };
}
