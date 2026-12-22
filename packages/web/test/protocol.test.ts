import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  attemptKey,
  commitFor,
  dealtEntry,
  handKeyMark,
  keyMark,
  newKey,
  protocolStep,
  revealedEntry,
  sha256Hex,
  type KeyRing,
} from '../src/table/protocol.js';
import type { AttemptView, HandView, TableView } from '../src/table/types.js';

const sha = (hex: string): string => createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');

function view(seat: number | null, attempt: Partial<AttemptView> | null, hand: Partial<HandView> | null = null): TableView {
  return {
    tableId: 't',
    seq: 1,
    serverTime: 0,
    you: seat === null ? null : { playerId: 'me', nick: 'me', seat, stack: 100, away: false, host: false, connected: true, request: null, owner: false, buyIns: 200, left: false, rebuyRequest: null, rebuyUntil: null, lastBuyIn: 200 },
    config: { tableId: 't', smallBlind: 1, bigBlind: 2, buyIn: 100, seats: 9, keyWindowMs: 2000, turnMs: 25000, pauseMs: 0, schedule: { mode: 'sequence', games: ['texas'], change: { every: 'hand' } }, bombPot: { enabled: true, bigBlinds: 3 }, runItTwice: false, choiceMs: 10000, discardMs: 15000, runItTwiceMs: 15000, timeBank: { ms: 20000, price: 10 }, rebuyMs: 10000, idleMs: 0 },
    running: true,
    paused: false,
    players: [],
    attempt:
      attempt === null
        ? null
        : {
            variant: 'texas',
            handNo: 4,
            attemptNo: 2,
            seats: [1, 3, 5],
            serverCommitment: 'c'.repeat(64),
            phase: 'commit',
            deadline: 0,
            committed: [],
            commitments: null,
            revealed: [],
            ...attempt,
          },
    hand:
      hand === null
        ? null
        : ({
            handNo: 4,
            serverCommitment: 'c'.repeat(64),
            commitments: {},
            seats: [{ seat: 3 }, { seat: 5 }],
            ...hand,
          } as HandView),
    handsPlayed: 3,
    choosing: null,
    noGame: false,
    votes: {},
    myVote: null,
    configNext: null,
    closed: null,
    closing: false,
    chat: [],
  };
}

describe('the player key', () => {
  it('is 32 random bytes; its commitment is its SHA-256', async () => {
    const a = await newKey();
    const b = await newKey();
    expect(a.key).toMatch(/^[0-9a-f]{64}$/);
    expect(a.commitment).toBe(sha(a.key));
    expect(await sha256Hex(a.key)).toBe(a.commitment);
    expect(a.key).not.toBe(b.key);
  });
});

describe('D10: the client marks a hand its key did not go into', () => {
  it('included, missing or replaced', () => {
    expect(keyMark({ 3: 'aa', 5: 'bb' }, 3, 'aa')).toBe('included');
    expect(keyMark({ 5: 'bb' }, 3, 'aa')).toBe('missing');
    expect(keyMark({ 3: 'zz', 5: 'bb' }, 3, 'aa')).toBe('replaced');
    expect(keyMark({ 3: 'zz' }, 3, undefined)).toBe('replaced');
  });

  it('for the hand on the table, by the key of the attempt that was dealt', () => {
    const mine = { handNo: 4, attemptNo: 2, seat: 3, key: 'k'.repeat(64), commitment: 'a'.repeat(64), serverCommitment: 'c'.repeat(64) };
    const older = { ...mine, attemptNo: 1, commitment: 'e'.repeat(64), serverCommitment: 'd'.repeat(64) };
    const keys: KeyRing = { [attemptKey(4, 1)]: older, [attemptKey(4, 2)]: mine };
    expect(handKeyMark(view(3, null, { commitments: { 3: 'a'.repeat(64) } }), keys)).toBe('included');
    expect(handKeyMark(view(3, null, { commitments: { 5: 'b'.repeat(64) } }), keys)).toBe('missing');
    expect(handKeyMark(view(3, null, { commitments: { 3: 'e'.repeat(64) } }), keys)).toBe('replaced');
    // Not dealt in, or no hand: nothing to mark.
    expect(handKeyMark(view(1, null, { commitments: {} }), keys)).toBeNull();
    expect(handKeyMark(view(3, null), keys)).toBeNull();
  });
});

describe('the protocol steps', () => {
  it('commits once for an attempt I am in', async () => {
    const step = protocolStep(view(3, {}), {});
    expect(step).toEqual({ kind: 'commit', handNo: 4, attemptNo: 2, seat: 3, serverCommitment: 'c'.repeat(64), bombChance: 0, straddle: null, bombRule: false });
    if (step?.kind !== 'commit') return;
    const { entry, message } = await commitFor(step);
    expect(message).toEqual({ type: 'commit', handNo: 4, attemptNo: 2, commitment: entry.commitment });
    expect(entry.commitment).toBe(sha(entry.key));
    // The terms the attempt was announced with are kept with the key (stage D8).
    expect(entry).toMatchObject({ bombChance: 0, straddle: null, bombRule: false });
    expect(protocolStep(view(3, { variant: 'omaha-4-double', bombChance: 25, straddle: 5 }), {})).toMatchObject({ bombChance: 25, straddle: 5, bombRule: true });
    expect(protocolStep(view(3, {}), { [attemptKey(4, 2)]: entry })).toBeNull();
    expect(protocolStep(view(3, { committed: [3] }), {})).toBeNull();
    expect(protocolStep(view(2, {}), {})).toBeNull();
    expect(protocolStep(view(null, {}), {})).toBeNull();
  });

  it('reveals only into a fixed set that carries my own commitment, and only once', () => {
    const entry = { handNo: 4, attemptNo: 2, seat: 3, key: '1'.repeat(64), commitment: 'a'.repeat(64), serverCommitment: 'c'.repeat(64) };
    const keys: KeyRing = { [attemptKey(4, 2)]: entry };
    const fixed = { phase: 'reveal' as const, committed: [3, 5], commitments: { 3: 'a'.repeat(64), 5: 'b'.repeat(64) } };
    expect(protocolStep(view(3, fixed), keys)).toEqual({
      kind: 'reveal',
      message: { type: 'reveal', handNo: 4, attemptNo: 2, key: '1'.repeat(64) },
      set: fixed.commitments,
    });
    expect(protocolStep(view(3, { ...fixed, revealed: [3] }), keys)).toBeNull();
    expect(protocolStep(view(3, { ...fixed, commitments: { 5: 'b'.repeat(64) } }), keys)).toBeNull();
    expect(protocolStep(view(3, { ...fixed, commitments: { 3: 'f'.repeat(64) } }), keys)).toBeNull();
    expect(protocolStep(view(3, fixed), {})).toBeNull();
    expect(protocolStep(view(3, null), keys)).toBeNull();
  });
});

describe('what the client keeps to hold the server to its word', () => {
  const entry = { handNo: 4, attemptNo: 2, seat: 3, key: '1'.repeat(64), commitment: 'a'.repeat(64), serverCommitment: 'c'.repeat(64) };
  const set = { 3: 'a'.repeat(64), 5: 'b'.repeat(64) };

  it('the set it revealed its key into, before the key leaves', () => {
    const kept = revealedEntry(entry, set);
    expect(kept).toEqual({ ...entry, set, revealed: true });
    // A copy: what the server sends later cannot change what was kept.
    expect(kept.set).not.toBe(set);
  });

  it('that the attempt was dealt, once the hand with its server commitment is on the table', () => {
    const keys: KeyRing = { [attemptKey(4, 1)]: { ...entry, attemptNo: 1, serverCommitment: 'd'.repeat(64) }, [attemptKey(4, 2)]: revealedEntry(entry, set) };
    expect(dealtEntry(view(3, null, { commitments: set }), keys)).toEqual({ id: attemptKey(4, 2), entry: { ...entry, set, revealed: true, dealt: true } });
    // Marked already, another hand, or no hand: nothing to keep.
    expect(dealtEntry(view(3, null, { commitments: set }), { [attemptKey(4, 2)]: { ...entry, dealt: true } })).toBeNull();
    expect(dealtEntry(view(3, null, { commitments: set, handNo: 5 }), keys)).toBeNull();
    expect(dealtEntry(view(3, null), keys)).toBeNull();
  });

  it('D10 goes red when the hand was dealt from another set than the one the key was revealed into', () => {
    const keys: KeyRing = { [attemptKey(4, 2)]: revealedEntry(entry, set) };
    expect(handKeyMark(view(3, null, { commitments: set }), keys)).toBe('included');
    // Another player's commitment was changed after the keys were in: my own is still there, the set is another one.
    expect(handKeyMark(view(3, null, { commitments: { ...set, 5: 'e'.repeat(64) } }), keys)).toBe('changed');
    expect(handKeyMark(view(3, null, { commitments: { ...set, 7: 'e'.repeat(64) } }), keys)).toBe('changed');
    expect(handKeyMark(view(3, null, { commitments: { 3: 'a'.repeat(64) } }), keys)).toBe('changed');
    // The server commitment of the hand is not the one announced before the keys: the key of this attempt is not found.
    expect(handKeyMark(view(3, null, { commitments: set, serverCommitment: 'f'.repeat(64) }), keys)).toBe('replaced');
  });
});
