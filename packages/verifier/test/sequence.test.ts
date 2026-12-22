/**
 * The file as a whole (the list "for a chat on Opus", point 3): the hand numbers go on without a gap, the attempts voided
 * after the last hand are in the file and checked, and whose key was not revealed, how many times. An attempt is in the
 * file once (stage D8): written twice, it would count a key held back twice.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyReveal, type RevealFile } from '../src/index.js';

const example = (): RevealFile =>
  JSON.parse(readFileSync(new URL('../examples/reveal-example.json', import.meta.url), 'utf8')) as RevealFile;

/** The voided attempt of hand 4 of the example: seat 5 committed and did not reveal. */
const voidedOf4 = (file: RevealFile) => structuredClone(file.hands.find((hand) => hand.handNo === 4)?.voided?.[0]) as NonNullable<
  RevealFile['hands'][number]['voided']
>[number];

/** Another attempt like it: a server secret of its own, seat 5's key held back again. */
const anotherOf4 = (file: RevealFile, n = 1) => {
  const serverSecret = createHash('sha256').update(`another ${n}`).digest('hex');
  return { ...voidedOf4(file), serverSecret, serverCommitment: createHash('sha256').update(Buffer.from(serverSecret, 'hex')).digest('hex') };
};

describe('the hand numbers of a file', () => {
  it('the example: 1 to 6, nothing missing, nothing after the last hand; seat 5 held its key once', async () => {
    const report = await verifyReveal(example());
    expect(report.ok).toBe(true);
    expect(report.missingHands).toEqual([]);
    expect(report.after).toBeNull();
    expect(report.withheld).toEqual([{ seat: 5, times: 1 }]);
  });

  it('a hand taken out of the file: every hand still checks, the file does not', async () => {
    const file = example();
    file.hands = file.hands.filter((hand) => hand.handNo !== 3 && hand.handNo !== 5);
    const report = await verifyReveal(file);
    expect(report.hands.every((hand) => hand.ok)).toBe(true);
    expect(report.missingHands).toEqual([3, 5]);
    expect(report.ok).toBe(false);
  });

  it('the first hands taken out are missing too: a table deals from hand 1', async () => {
    const file = example();
    file.hands = file.hands.filter((hand) => hand.handNo > 2);
    expect((await verifyReveal(file)).missingHands).toEqual([1, 2]);
  });

  it('the order of the hands in the file does not matter', async () => {
    const file = example();
    file.hands.reverse();
    expect((await verifyReveal(file)).ok).toBe(true);
  });
});

describe('attempts voided after the last hand', () => {
  it('are checked as any voided attempt and counted for the seat that held its key', async () => {
    const file = example();
    file.voided = [{ handNo: 7, ...anotherOf4(file) }];
    const report = await verifyReveal(file);
    expect(report.after).toEqual({ handNo: 7, attempts: 1, problems: [] });
    expect(report.withheld).toEqual([{ seat: 5, times: 2 }]);
    expect(report.ok).toBe(true);
  });

  it('one voided with every key revealed is a deck the server threw away', async () => {
    const file = example();
    const attempt = anotherOf4(file);
    const hand4 = file.hands.find((hand) => hand.handNo === 4);
    // Only seat 2 in the set, and its key revealed: nothing was missing.
    attempt.commitments = { '2': attempt.commitments['2'] as string };
    attempt.keys = { '2': attempt.keys['2'] as string };
    file.voided = [{ handNo: 7, ...attempt }];
    const report = await verifyReveal(file);
    expect(report.after?.problems.map((problem) => problem.code)).toEqual(['voided-without-cause']);
    expect(report.ok).toBe(false);
    expect(hand4?.voided).toHaveLength(1);
  });

  it('must belong to the hand after the last one', async () => {
    const file = example();
    file.voided = [{ handNo: 3, ...anotherOf4(file) }];
    const report = await verifyReveal(file);
    expect(report.after?.problems.map((problem) => problem.code)).toEqual(['voided-out-of-place']);
    expect(report.ok).toBe(false);
  });

  it('a file of only voided attempts: hand 1 was never dealt', async () => {
    const file = example();
    file.voided = [{ handNo: 1, ...anotherOf4(file) }];
    file.hands = [];
    const report = await verifyReveal(file);
    expect(report.after).toMatchObject({ handNo: 1, attempts: 1, problems: [] });
  });

  it('a list that is not one is a file that cannot be read', async () => {
    const file = example() as unknown as Record<string, unknown>;
    file.voided = { handNo: 7 };
    const report = await verifyReveal(file);
    expect(report.problems.map((problem) => problem.code)).toEqual(['bad-format']);
  });
});

describe('an attempt written into the file twice', () => {
  const codes = (problems: ReadonlyArray<{ code: string }> | undefined) => problems?.map((problem) => problem.code);
  const handOf = (file: RevealFile, handNo: number) => file.hands.find((hand) => hand.handNo === handNo) as RevealFile['hands'][number];

  it('beside itself, in another hand, after the last hand: each is a problem, and the key held back counts once', async () => {
    const twice = example();
    handOf(twice, 4).voided = [voidedOf4(twice), voidedOf4(twice), voidedOf4(twice)];
    let report = await verifyReveal(twice);
    expect(codes(report.hands[3]?.problems)).toEqual(['duplicate-attempt', 'duplicate-attempt']);
    expect(report.hands[3]?.problems[0]?.message).toBe('аннулированная попытка 2: повтор — попытка с этим обязательством сервера в файле уже есть');
    expect(report.withheld).toEqual([{ seat: 5, times: 1 }]);
    expect(report.ok).toBe(false);

    const elsewhere = example();
    handOf(elsewhere, 6).voided = [voidedOf4(elsewhere)];
    report = await verifyReveal(elsewhere);
    expect(report.hands.map((hand) => codes(hand.problems))).toEqual([[], [], [], [], [], ['duplicate-attempt']]);
    expect(report.withheld).toEqual([{ seat: 5, times: 1 }]);
    expect(report.ok).toBe(false);

    const after = example();
    after.voided = [voidedOf4(after), anotherOf4(after), anotherOf4(after)].map((attempt) => ({ handNo: 7, ...attempt }));
    report = await verifyReveal(after);
    expect(codes(report.after?.problems)).toEqual(['duplicate-attempt', 'duplicate-attempt']);
    expect(report.after?.problems[0]?.message).toBe('попытка 1 после последней раздачи: повтор — попытка с этим обязательством сервера в файле уже есть');
    expect(report.withheld).toEqual([{ seat: 5, times: 2 }]);
    expect(report.hands.every((hand) => hand.ok)).toBe(true);
    expect(report.ok).toBe(false);
  });

  it('a dealt hand as a voided attempt, with a key taken out to give it a cause: before the hand, or after it', async () => {
    for (const into of [1, 4, 6, null]) {
      const file = example();
      const { serverCommitment, serverSecret, commitments, keys } = structuredClone(handOf(file, 5));
      const { '9': _held, ...rest } = keys;
      // Written in capitals, here or in the hand, it is the same commitment.
      const attempt = { serverCommitment: into === 6 ? serverCommitment : serverCommitment.toUpperCase(), serverSecret, commitments, keys: rest };
      if (into === 6) handOf(file, 5).serverCommitment = serverCommitment.toUpperCase();
      if (into === null) file.voided = [{ handNo: 7, ...attempt }];
      else handOf(file, into).voided = [...(handOf(file, into).voided ?? []), attempt];
      const report = await verifyReveal(file);
      expect(codes(into === null ? report.after?.problems : report.hands[into - 1]?.problems)).toEqual(['duplicate-attempt']);
      // Nobody held a key back in a hand that was dealt.
      expect(report.withheld).toEqual([{ seat: 5, times: 1 }]);
      expect(report.ok).toBe(false);
    }
  });

  it('attempts of their own, as many as there were, are no problem', async () => {
    const file = example();
    handOf(file, 4).voided = [voidedOf4(file), anotherOf4(file, 1), anotherOf4(file, 2)];
    file.voided = [{ handNo: 7, ...anotherOf4(file, 3) }];
    const report = await verifyReveal(file);
    expect(report.ok).toBe(true);
    expect(report.withheld).toEqual([{ seat: 5, times: 4 }]);
  });
});
