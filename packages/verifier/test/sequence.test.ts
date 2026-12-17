/**
 * The file as a whole (the list "for a chat on Opus", point 3): the hand numbers go on without a gap, the attempts voided
 * after the last hand are in the file and checked, and whose key was not revealed, how many times.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyReveal, type RevealFile } from '../src/index.js';

const example = (): RevealFile =>
  JSON.parse(readFileSync(new URL('../examples/reveal-example.json', import.meta.url), 'utf8')) as RevealFile;

/** The voided attempt of hand 4 of the example: seat 5 committed and did not reveal. */
const voidedOf4 = (file: RevealFile) => structuredClone(file.hands.find((hand) => hand.handNo === 4)?.voided?.[0]) as NonNullable<
  RevealFile['hands'][number]['voided']
>[number];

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
    file.voided = [{ handNo: 7, ...voidedOf4(file) }];
    const report = await verifyReveal(file);
    expect(report.after).toEqual({ handNo: 7, attempts: 1, problems: [] });
    expect(report.withheld).toEqual([{ seat: 5, times: 2 }]);
    expect(report.ok).toBe(true);
  });

  it('one voided with every key revealed is a deck the server threw away', async () => {
    const file = example();
    const attempt = voidedOf4(file);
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
    file.voided = [{ handNo: 3, ...voidedOf4(file) }];
    const report = await verifyReveal(file);
    expect(report.after?.problems.map((problem) => problem.code)).toEqual(['voided-out-of-place']);
    expect(report.ok).toBe(false);
  });

  it('a file of only voided attempts: hand 1 was never dealt', async () => {
    const file = example();
    file.voided = [{ handNo: 1, ...voidedOf4(file) }];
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
