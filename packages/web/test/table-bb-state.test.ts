/** Stage D7: sums in big blinds, the player's own setting. */
import { describe, expect, it } from 'vitest';
import { amount, chipsTitle, parsePrefs, prefsText, raiseLabel, sumBlind } from '../src/table/state.js';
import { hand, view } from './fixtures.js';

describe('a sum in chips or in big blinds (stage D7)', () => {
  it('whole and half big blinds, one decimal at most, a comma', () => {
    expect(amount(960, 20, 'bb')).toBe('48\u00a0BB');
    expect(amount(950, 20, 'bb')).toBe('47,5\u00a0BB');
    expect(amount(20, 20, 'bb')).toBe('1\u00a0BB');
    expect(amount(960, 20, 'chips')).toBe('960');
  });

  it('rounds to the nearest tenth, a half up', () => {
    expect(amount(957, 20, 'bb')).toBe('47,9\u00a0BB');
    expect(amount(955, 20, 'bb')).toBe('47,8\u00a0BB');
    expect(amount(953, 20, 'bb')).toBe('47,7\u00a0BB');
    expect(amount(100, 30, 'bb')).toBe('3,3\u00a0BB');
    expect(amount(199, 2, 'bb')).toBe('99,5\u00a0BB');
    // A rounding up to a whole number drops the decimal.
    expect(amount(999, 20, 'bb')).toBe('50\u00a0BB');
  });

  it('thousands of big blinds with a space, as chips are written', () => {
    expect(amount(250_000, 10, 'bb')).toBe('25\u00a0000\u00a0BB');
    expect(amount(1_000_005, 10, 'bb')).toBe('100\u00a0000,5\u00a0BB');
  });

  it('less than a tenth of a big blind is written so, nothing is 0\u00a0BB', () => {
    expect(amount(1, 40, 'bb')).toBe('<0,1\u00a0BB');
    expect(amount(3, 100, 'bb')).toBe('<0,1\u00a0BB');
    // A half of a tenth rounds up to it.
    expect(amount(1, 20, 'bb')).toBe('0,1\u00a0BB');
    expect(amount(0, 20, 'bb')).toBe('0\u00a0BB');
  });

  it('no big blind to count by: chips', () => {
    expect(amount(950, 0, 'bb')).toBe('950');
  });

  it('the hand on the table counts in its own big blind, between hands the table\'s', () => {
    // The host doubled the blinds: the hand still on the table was dealt at 1/2.
    const config = { ...view().config, smallBlind: 2, bigBlind: 4 };
    expect(sumBlind(view({ config, hand: hand() }))).toBe(2);
    expect(sumBlind(view({ config, hand: null }))).toBe(4);
    expect(amount(200, sumBlind(view({ config, hand: hand() })), 'bb')).toBe('100\u00a0BB');
    expect(amount(200, sumBlind(view({ config, hand: null })), 'bb')).toBe('50\u00a0BB');
  });

  it('the hint over a sum in big blinds: the chips', () => {
    expect(chipsTitle(950)).toBe('950 фишек');
    expect(chipsTitle(1)).toBe('1 фишка');
    expect(chipsTitle(22)).toBe('22 фишки');
    expect(chipsTitle(11)).toBe('11 фишек');
    expect(chipsTitle(1_000_001)).toBe('1\u00a0000\u00a0001 фишка');
  });

  it('the buttons that make the bet say it in the player\'s units', () => {
    const raise = { min: 40, max: 960, allIn: 960, word: 'Raise' as const };
    const bb = (value: number) => amount(value, 20, 'bb');
    expect(raiseLabel(raise, 100, bb)).toBe('Raise to 5\u00a0BB');
    expect(raiseLabel(raise, 960, bb)).toBe('All-in 48\u00a0BB');
    expect(raiseLabel({ ...raise, word: 'Bet' }, 50, bb)).toBe('Bet 2,5\u00a0BB');
    expect(raiseLabel(raise, 100)).toBe('Raise to 100');
  });

  it('the setting is kept on the device, chips by default', () => {
    expect(parsePrefs(null).units).toBe('chips');
    expect(parsePrefs('{"units":"bb","v":2}').units).toBe('bb');
    expect(parsePrefs('{"units":"cm"}').units).toBe('chips');
    expect(parsePrefs(prefsText({ ...parsePrefs(null), units: 'bb' })).units).toBe('bb');
  });
});
