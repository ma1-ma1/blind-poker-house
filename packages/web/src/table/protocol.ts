/**
 * The player's side of the fairness protocol.
 *
 * For every attempt to deal that he is in, the client makes a fresh 32-byte
 * key with the browser's cryptographic generator, sends its SHA-256 first and
 * the key itself only once the set of commitments is fixed, and only if its
 * own commitment is in that set. It keeps every key with the server's
 * commitment of that hand, so that at the end of the game it can check what
 * the table publishes. For every hand it marks whether its key went into the
 * deck: the guarantee holds for the hands where it did.
 *
 * Everything here but the key generation is a pure function of its arguments.
 */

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
}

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
 * has a commitment from my seat that is not mine.
 */
export type KeyMark = 'included' | 'missing' | 'replaced';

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
  | { kind: 'commit'; handNo: number; attemptNo: number; seat: number; serverCommitment: string }
  | { kind: 'reveal'; message: Extract<ClientMessage, { type: 'reveal' }> }
  | null;

export function protocolStep(view: TableView, keys: Readonly<KeyRing>): ProtocolStep {
  const attempt = view.attempt;
  if (attempt === null) return null;
  const seat = mySeatIn(view, attempt);
  if (seat === null) return null;
  const mine = keys[attemptKey(attempt.handNo, attempt.attemptNo)];
  if (attempt.phase === 'commit') {
    if (mine !== undefined || attempt.committed.includes(seat)) return null;
    return { kind: 'commit', handNo: attempt.handNo, attemptNo: attempt.attemptNo, seat, serverCommitment: attempt.serverCommitment };
  }
  if (mine === undefined || attempt.revealed.includes(seat) || attempt.commitments === null) return null;
  // Never reveal into a set that does not carry my own commitment.
  if (keyMark(attempt.commitments, seat, mine.commitment) !== 'included') return null;
  return { kind: 'reveal', message: { type: 'reveal', handNo: attempt.handNo, attemptNo: attempt.attemptNo, key: mine.key } };
}

/** Makes the key for a commit step and the message that sends its commitment. */
export async function commitFor(
  step: Extract<ProtocolStep, { kind: 'commit' }>,
): Promise<{ entry: KeyEntry; message: Extract<ClientMessage, { type: 'commit' }> }> {
  const { key, commitment } = await newKey();
  return {
    entry: { handNo: step.handNo, attemptNo: step.attemptNo, seat: step.seat, key, commitment, serverCommitment: step.serverCommitment },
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
  return keyMark(hand.commitments, seat, mine?.commitment);
}
