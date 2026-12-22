/**
 * The player's side of the fairness protocol.
 *
 * For every attempt to deal that he is in, the client makes a fresh 32-byte
 * key with the browser's cryptographic generator, sends its SHA-256 first and
 * the key itself only once the set of commitments is fixed, and only if its
 * own commitment is in that set. It keeps every key with what the server
 * announced before the key left — the server's commitment of that attempt and
 * the fixed set the key was revealed into — and whether it saw the attempt
 * dealt, so that at the end of the game it can hold the published file to
 * that: a server secret or another player's key picked after the keys were
 * in, or an attempt left out of the file, would otherwise pass every check.
 * With the key it keeps the terms the attempt was announced with — the chance
 * of the random bomb pot, the seat that straddles: a chance written into the
 * file afterwards is another draw — and what it was shown of the hand
 * (seen.ts): the cards on the screen are held to the file too.
 * For every hand it marks whether its key went into the deck: the guarantee
 * holds for the hands where it did.
 *
 * Everything here but the key generation is a pure function of its arguments.
 */

import type { HandSeen } from './seen.js';
import type { AttemptView, ClientMessage, TableView } from './types.js';

export interface KeyEntry {
  handNo: number;
  attemptNo: number;
  seat: number;
  /** k_i in lowercase hex. */
  key: string;
  /** c_i = SHA-256(k_i) in lowercase hex. */
  commitment: string;
  /** C_s of the attempt, as announced before the key was sent. */
  serverCommitment: string;
  /** The fixed set of commitments the key was revealed into: seat to c_i. Kept before the key leaves. */
  set?: Record<string, string>;
  /** The key was sent. */
  revealed?: boolean;
  /** The hand dealt from this attempt was seen on the table. */
  dealt?: boolean;
  /** The chance of the random bomb pot the attempt announced before the key left; not announced is 0. Older pages kept it only when announced. */
  bombChance?: number;
  /** The seat the attempt announced to straddle, null for nobody or not announced. Older pages did not keep it (stage D8). */
  straddle?: number | null;
  /** The attempt's game was a bomb pot by the table's own rule, with no draw. */
  bombRule?: boolean;
  /** What this device was shown of the hand dealt from this attempt. */
  seen?: HandSeen;
}

/** What an attempt deals under, as announced with it: kept before the key leaves. */
type AttemptTerms = Required<Pick<KeyEntry, 'bombChance' | 'straddle' | 'bombRule'>>;

/** Keys by attempt: `${handNo}:${attemptNo}`. */
export type KeyRing = Record<string, KeyEntry>;

export const attemptKey = (handNo: number, attemptNo: number): string => `${handNo}:${attemptNo}`;

export function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return bytes;
}

export async function sha256Hex(hex: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', fromHex(hex));
  return toHex(new Uint8Array(digest));
}

/** A fresh key and its commitment. */
export async function newKey(): Promise<{ key: string; commitment: string }> {
  const key = toHex(crypto.getRandomValues(new Uint8Array(32)));
  return { key, commitment: await sha256Hex(key) };
}

/**
 * D10: whether my key went into a hand's deck. `included` — the fixed set has
 * my commitment; `missing` — the set has nothing from my seat; `replaced` — it
 * has a commitment from my seat that is not mine; `changed` — my commitment is
 * there, but the hand was dealt from another set than the one my key went into;
 * `altered` — the hand on the screen is not the one announced, or not the one
 * the file has (seen.ts).
 */
export type KeyMark = 'included' | 'missing' | 'replaced' | 'changed' | 'altered';

export function keyMark(commitments: Readonly<Record<string, string>>, seat: number, mine: string | undefined): KeyMark {
  const inSet = commitments[String(seat)];
  if (inSet === undefined) return 'missing';
  return mine !== undefined && inSet === mine ? 'included' : 'replaced';
}

/** The seat I am dealt in with in this attempt, or null. */
function mySeatIn(view: TableView, attempt: AttemptView): number | null {
  const seat = view.you?.seat ?? null;
  return seat !== null && attempt.seats.includes(seat) ? seat : null;
}

/**
 * What the protocol needs from me now: a commitment for an attempt I am in
 * and have no key for yet, or my key once the set is fixed with my commitment.
 * `commit` asks the caller to make a key with newKey and store it first.
 */
export type ProtocolStep =
  | ({ kind: 'commit'; handNo: number; attemptNo: number; seat: number; serverCommitment: string } & AttemptTerms)
  | { kind: 'reveal'; message: Extract<ClientMessage, { type: 'reveal' }>; set: Record<string, string> }
  | null;

export function protocolStep(view: TableView, keys: Readonly<KeyRing>): ProtocolStep {
  const attempt = view.attempt;
  if (attempt === null) return null;
  const seat = mySeatIn(view, attempt);
  if (seat === null) return null;
  const mine = keys[attemptKey(attempt.handNo, attempt.attemptNo)];
  if (attempt.phase === 'commit') {
    if (mine !== undefined || attempt.committed.includes(seat)) return null;
    return {
      kind: 'commit',
      handNo: attempt.handNo,
      attemptNo: attempt.attemptNo,
      seat,
      serverCommitment: attempt.serverCommitment,
      // Not announced is nothing: a server that keeps its terms to itself is held to no draw and no straddle.
      bombChance: attempt.bombChance ?? 0,
      straddle: attempt.straddle ?? null,
      // The settings do not change between the start of an attempt and the end of its hand.
      bombRule: view.config.bombPot?.enabled === true && attempt.variant.endsWith('-double'),
    };
  }
  if (mine === undefined || attempt.revealed.includes(seat) || attempt.commitments === null) return null;
  // Never reveal into a set that does not carry my own commitment.
  if (keyMark(attempt.commitments, seat, mine.commitment) !== 'included') return null;
  return { kind: 'reveal', message: { type: 'reveal', handNo: attempt.handNo, attemptNo: attempt.attemptNo, key: mine.key }, set: attempt.commitments };
}

/** Whether two sets of commitments are the same, seat by seat. */
export function sameSet(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const seats = Object.keys(a);
  return seats.length === Object.keys(b).length && seats.every((seat) => a[seat] === b[seat]);
}

/** The entry to keep before a key leaves: with the set it is revealed into. */
export function revealedEntry(entry: KeyEntry, set: Readonly<Record<string, string>>): KeyEntry {
  return { ...entry, set: { ...set }, revealed: true };
}

/** My key of the attempt the hand on the table was dealt from, to be kept as dealt; null when there is nothing new to keep. */
export function dealtEntry(view: TableView, keys: Readonly<KeyRing>): { id: string; entry: KeyEntry } | null {
  const hand = view.hand;
  if (hand === null) return null;
  for (const [id, entry] of Object.entries(keys)) {
    if (entry.handNo === hand.handNo && entry.serverCommitment === hand.serverCommitment && entry.dealt !== true) return { id, entry: { ...entry, dealt: true } };
  }
  return null;
}

/** Makes the key for a commit step and the message that sends its commitment. */
export async function commitFor(
  step: Extract<ProtocolStep, { kind: 'commit' }>,
): Promise<{ entry: KeyEntry; message: Extract<ClientMessage, { type: 'commit' }> }> {
  const { key, commitment } = await newKey();
  return {
    entry: {
      handNo: step.handNo,
      attemptNo: step.attemptNo,
      seat: step.seat,
      key,
      commitment,
      serverCommitment: step.serverCommitment,
      bombChance: step.bombChance,
      straddle: step.straddle,
      bombRule: step.bombRule,
    },
    message: { type: 'commit', handNo: step.handNo, attemptNo: step.attemptNo, commitment },
  };
}

/** D10 for the hand on the table: whether my key is in its deck, or null if I am not dealt in. */
export function handKeyMark(view: TableView, keys: Readonly<KeyRing>): KeyMark | null {
  const hand = view.hand;
  const seat = view.you?.seat ?? null;
  if (hand === null || seat === null || !hand.seats.some((entry) => entry.seat === seat)) return null;
  // The key of the attempt that was dealt: the one whose server commitment the hand carries.
  const mine = Object.values(keys).find((entry) => entry.handNo === hand.handNo && entry.serverCommitment === hand.serverCommitment);
  const mark = keyMark(hand.commitments, seat, mine?.commitment);
  // The hand is dealt from the set the key was revealed into, to the last commitment: a set changed afterwards is another deck.
  if (mark === 'included' && mine?.set !== undefined && !sameSet(mine.set, hand.commitments)) return 'changed';
  // Something on the screen is wrong already, without the file.
  if (mark !== 'replaced' && (mine?.seen?.wrong ?? []).length > 0) return 'altered';
  return mark;
}
