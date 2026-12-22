/**
 * The terms of an attempt on the player's device (the list "for a chat on Opus", point 4): the chance of the random bomb
 * pot announced with the attempt is kept with the key before the key leaves, and the published file is held to it.
 */
import { describe, expect, it } from 'vitest';
import { commitFor, protocolStep, type KeyRing } from '../src/table/protocol.js';
import { keysVerdict, ownKeysCheck } from '../src/table/state.js';
import { view } from './fixtures.js';

const k = (n: string) => n.repeat(64);
const set = { '1': k('1'), '2': k('2') };
const mine = (handNo: number, bombChance: number | undefined) => ({
  handNo,
  attemptNo: 1,
  seat: 1,
  key: k('a'),
  commitment: k('1'),
  serverCommitment: k(String(handNo)),
  set,
  revealed: true,
  dealt: true,
  ...(bombChance === undefined ? {} : { bombChance }),
});
const published = (handNo: number, bomb?: { chance: number; played: boolean }) => ({
  handNo,
  serverCommitment: k(String(handNo)),
  commitments: set,
  keys: { '1': k('a'), '2': k('b') },
  ...(bomb === undefined ? {} : { bomb }),
});

describe('the chance of the random bomb pot, as announced before my key left', () => {
  it('is kept with the key: the commit step carries it from the attempt', async () => {
    const attempt = { handNo: 4, attemptNo: 1, variant: 'texas', seats: [1, 2], serverCommitment: k('c'), phase: 'commit' as const, deadline: 0, committed: [], commitments: null, revealed: [], bombChance: 25, straddle: null };
    const base = view();
    const step = protocolStep({ ...base, you: { ...(base.you as NonNullable<typeof base.you>), seat: 1 }, attempt }, {});
    expect(step).toMatchObject({ kind: 'commit', bombChance: 25 });
    if (step?.kind !== 'commit') throw new Error('no commit step');
    expect((await commitFor(step)).entry.bombChance).toBe(25);
    // Nothing announced is no draw (stage D8): a changed server must not get past the check by keeping quiet.
    const older = protocolStep({ ...base, you: { ...(base.you as NonNullable<typeof base.you>), seat: 1 }, attempt: { ...attempt, bombChance: undefined } }, {});
    if (older?.kind !== 'commit') throw new Error('no commit step');
    const quiet = { ...(await commitFor(older)).entry, set, revealed: true, dealt: true };
    expect(quiet.bombChance).toBe(0);
    const file = (bomb?: { chance: number; played: boolean }) => ({ hands: [{ ...published(4, bomb), serverCommitment: k('c'), keys: { '1': quiet.key } }] });
    expect(ownKeysCheck(file({ chance: 100, played: true }), { '4:1': quiet }).terms).toEqual([4]);
    expect(ownKeysCheck(file(), { '4:1': quiet }).terms).toEqual([]);
  });

  it('the file says the same chance: nothing to say; another chance, or a draw where none was announced: the server could pick', () => {
    const ring: KeyRing = { '1:1': mine(1, 40), '2:1': mine(2, 0), '3:1': mine(3, 40), '4:1': mine(4, 0), '5:1': mine(5, undefined) };
    const honest = { hands: [published(1, { chance: 40, played: true }), published(2), published(3, { chance: 40, played: false }), published(4), published(5, { chance: 90, played: true })] };
    expect(ownKeysCheck(honest, ring)).toMatchObject({ matched: 5, terms: [] });
    expect(keysVerdict(ownKeysCheck(honest, ring)).ok).toBe(true);
    const made = { hands: [published(1, { chance: 90, played: true }), published(2, { chance: 30, played: true }), published(3), published(4), published(5)] };
    expect(ownKeysCheck(made, ring).terms).toEqual([1, 2, 3]);
    const verdict = keysVerdict(ownKeysCheck(made, ring));
    expect(verdict.ok).toBe(false);
    expect(verdict.lines[0]).toBe(
      'Процент случайного бомб-пота в файле не тот, что был объявлен до раскрытия вашего ключа: раздачи 1, 2, 3. Бомб-пот этих раздач сервер мог выбрать.',
    );
  });
});
