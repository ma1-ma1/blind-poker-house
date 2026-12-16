/**
 * Deck derivation, protocol `bpt-deck-v1`.
 *
 * The deck of a hand is a pure function of the server secret, the keys of the
 * players whose commitments were fixed, the table, the hand number and the
 * variant. Nothing here draws randomness: secrets and keys arrive as arguments.
 * At least one player key is required: an attempt in which no commitment
 * arrived is not played, so no deck ever depends on the server secret alone.
 *
 *   data   = "bpt-deck-v1|<tableId>|<handNo>|<variant>|" + "<seat>:<hex(key)>|" per key,
 *            keys ordered by ascending seat number
 *   stream = HMAC-SHA256(S, data + "#0") || HMAC-SHA256(S, data + "#1") || ...
 *   deck   = Fisher-Yates over [0..51], i from 51 down to 1, each draw taking the
 *            next 4 stream bytes as a big-endian integer, with rejection sampling
 *
 * `packages/verifier` implements the same specification a second time without
 * importing this file. The two must agree on the frozen vectors in `test-vectors/`.
 */

import { createHash, createHmac } from 'node:crypto';
import { DECK_SIZE, type Card } from './cards.js';
import { isVariantId, type VariantId } from './variants.js';

/** Label mixed into every deck derivation. Changing the algorithm means changing this. */
export const DECK_PROTOCOL = 'bpt-deck-v1';

/** Length of the server secret and of every player key. */
export const SECRET_BYTES = 32;

/** Table ids are restricted so that no id can imitate a field separator. */
export const TABLE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const TWO_POW_32 = 0x1_0000_0000;

export interface SeatKey {
  readonly seat: number;
  /** The revealed key k_i, 32 bytes. */
  readonly key: Uint8Array;
}

export interface DeckInput {
  /** The server secret S, 32 bytes. */
  readonly serverSecret: Uint8Array;
  readonly tableId: string;
  /** Hand number at this table, from 1. */
  readonly handNo: number;
  readonly variant: VariantId;
  /** Revealed keys of the fixed commitment set, in any order. Never empty. */
  readonly keys: readonly SeatKey[];
}

export function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new RangeError('malformed hex string');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** Commitment to a secret or key: its SHA-256 in lowercase hex. */
export function commitmentOf(secret: Uint8Array): string {
  return createHash('sha256').update(secret).digest('hex');
}

/** Whether a revealed secret or key is the one that was committed to. */
export function matchesCommitment(secret: Uint8Array, commitment: string): boolean {
  return commitmentOf(secret) === commitment.toLowerCase();
}

function assertSecret(bytes: Uint8Array, what: string): void {
  if (!(bytes instanceof Uint8Array) || bytes.length !== SECRET_BYTES) {
    throw new RangeError(`${what} must be ${SECRET_BYTES} bytes`);
  }
}

/** The ASCII data string that every stream block is derived from. */
export function deckMessage(input: Omit<DeckInput, 'serverSecret'>): string {
  const { tableId, handNo, variant, keys } = input;
  if (!TABLE_ID_PATTERN.test(tableId)) {
    throw new RangeError(`bad table id: "${tableId}"`);
  }
  if (!Number.isSafeInteger(handNo) || handNo < 1) {
    throw new RangeError(`bad hand number: ${handNo}`);
  }
  if (!isVariantId(variant)) {
    throw new RangeError(`unknown variant: ${String(variant)}`);
  }

  if (keys.length === 0) {
    throw new RangeError('no player keys: such a hand is not dealt');
  }

  const seen = new Set<number>();
  for (const { seat, key } of keys) {
    if (!Number.isSafeInteger(seat) || seat < 0) {
      throw new RangeError(`bad seat number: ${seat}`);
    }
    if (seen.has(seat)) {
      throw new RangeError(`two keys for seat ${seat}`);
    }
    seen.add(seat);
    assertSecret(key, `key of seat ${seat}`);
  }

  // Ascending seat number, whatever order the keys arrived in.
  const bySeat = [...keys].sort((a, b) => a.seat - b.seat);
  let message = `${DECK_PROTOCOL}|${tableId}|${handNo}|${variant}|`;
  for (const { seat, key } of bySeat) {
    message += `${seat}:${toHex(key)}|`;
  }
  return message;
}

/**
 * A uniform integer in [0, n) from a source of 32-bit words.
 * Words at or above the largest multiple of n are discarded, so no outcome
 * is favoured by the remainder.
 */
export function uniformBelow(n: number, nextWord: () => number): number {
  if (!Number.isInteger(n) || n < 1 || n > TWO_POW_32) {
    throw new RangeError(`bad range: ${n}`);
  }
  const limit = Math.floor(TWO_POW_32 / n) * n;
  for (;;) {
    const x = nextWord();
    if (x < limit) return x % n;
  }
}

/** Fisher-Yates over [0..51], from the last index down to 1. */
export function shuffleDeck(nextWord: () => number): Card[] {
  const deck: Card[] = Array.from({ length: DECK_SIZE }, (_, card) => card);
  for (let i = DECK_SIZE - 1; i >= 1; i -= 1) {
    const r = uniformBelow(i + 1, nextWord);
    const top = deck[i] as Card;
    deck[i] = deck[r] as Card;
    deck[r] = top;
  }
  return deck;
}

/** The deck of a hand: 52 cards, index 0 is dealt first. */
export function deriveDeck(input: DeckInput): Card[] {
  assertSecret(input.serverSecret, 'server secret');
  const message = deckMessage(input);

  // Each HMAC block is 32 bytes, so 4-byte reads never straddle two blocks.
  let block: Buffer = Buffer.alloc(0);
  let offset = 0;
  let blockNo = 0;
  const nextWord = (): number => {
    if (offset === block.length) {
      block = createHmac('sha256', input.serverSecret)
        .update(`${message}#${blockNo}`, 'ascii')
        .digest();
      blockNo += 1;
      offset = 0;
    }
    const word = block.readUInt32BE(offset);
    offset += 4;
    return word;
  };

  return shuffleDeck(nextWord);
}

/**
 * The random bomb pot (stage D5), protocol `bph-bomb-v1`: a number 0..99 from the same joint randomness as the deck,
 * under its own label, so that it says nothing about the order of the cards and nobody can steer it.
 *
 *   data   = "bph-bomb-v1|<tableId>|<handNo>|<variant>|" + "<seat>:<hex(key)>|" per key, by ascending seat
 *   stream = HMAC-SHA256(S, data + "#0") || HMAC-SHA256(S, data + "#1") || ...
 *   draw   = uniformBelow(100) over the stream's 4-byte big-endian words
 *
 * The hand is a bomb pot when draw < chance. `packages/verifier` computes it a second time.
 */
export const BOMB_PROTOCOL = 'bph-bomb-v1';

export function bombDraw(input: DeckInput): number {
  assertSecret(input.serverSecret, 'server secret');
  // The deck's own checks of the table, hand, game and keys; only the label differs.
  const message = BOMB_PROTOCOL + deckMessage(input).slice(DECK_PROTOCOL.length);
  let block: Buffer = Buffer.alloc(0);
  let offset = 0;
  let blockNo = 0;
  const nextWord = (): number => {
    if (offset === block.length) {
      block = createHmac('sha256', input.serverSecret).update(`${message}#${blockNo}`, 'ascii').digest();
      blockNo += 1;
      offset = 0;
    }
    const word = block.readUInt32BE(offset);
    offset += 4;
    return word;
  };
  return uniformBelow(100, nextWord);
}
