import { describe, expect, it } from 'vitest';
import { VARIANTS, VARIANT_IDS, legalActions, startHand, type HandState, type LegalActions } from '../src/index.js';
import { attempt, play, step, table } from './helpers.js';

const legal = (state: HandState): LegalActions => {
  const options = legalActions(state);
  if (options === null) throw new Error('nobody is to act');
  return options;
};

const omaha4 = (stacks: number[] = [1000, 1000, 1000, 1000]) =>
  table({ variant: 'omaha-4', players: stacks.map((stack, i) => [i + 1, stack] as [number, number]), button: stacks.length });

describe('which games are pot-limit', () => {
  it('every omaha is pot-limit, every texas no-limit', () => {
    expect(Object.fromEntries(VARIANT_IDS.map((id) => [id, VARIANTS[id].limit]))).toEqual({
      texas: 'no-limit',
      'super-texas': 'no-limit',
      pineapple: 'no-limit',
      'omaha-4': 'pot-limit',
      'omaha-5': 'pot-limit',
      'omaha-4-double': 'pot-limit',
      'omaha-5-double': 'pot-limit',
    });
  });
});

describe('B3: pot-limit before the flop', () => {
  it('the first raise is at most to 3.5 big blinds', () => {
    const state = startHand(omaha4());
    expect(legal(state)).toEqual({ seat: 3, canCheck: false, call: 10, raise: { min: 20, max: 35 } });
    expect(attempt(state, '3 raise 36')).toMatchObject({ ok: false, error: { code: 'bad-amount' } });
  });

  it('a re-raise is at most the pot after calling', () => {
    // Pot after seat 4 calls 35: 5 + 10 + 35 + 35 = 85, so the raise goes at most to 35 + 85.
    const state = play(omaha4(), ['3 raise 35']);
    expect(legal(state).raise).toEqual({ min: 60, max: 120 });
  });

  it('heads-up the button may raise to three big blinds', () => {
    const state = startHand(table({ variant: 'omaha-5', players: [[1, 1000], [2, 1000]], button: 1 }));
    expect(legal(state)).toEqual({ seat: 1, canCheck: false, call: 5, raise: { min: 20, max: 30 } });
  });

  it('the stack still caps the pot', () => {
    const state = startHand(omaha4([1000, 1000, 25, 1000]));
    expect(legal(state).raise).toEqual({ min: 20, max: 25 });
  });

  it('texas, super texas and pineapple stay no-limit', () => {
    for (const variant of ['texas', 'super-texas', 'pineapple'] as const) {
      const state = startHand(table({ variant, players: [[1, 1000], [2, 1000], [3, 1000]], button: 3 }));
      expect(legal(state).raise, variant).toEqual({ min: 20, max: 1000 });
    }
  });
});

describe('B4: pot-limit after the flop', () => {
  // Heads-up, both in for 10: the pot is 20 on the flop.
  const flop = () =>
    play(table({ variant: 'omaha-4', players: [[1, 1000], [2, 1000]], button: 1 }), ['1 call', '2 check']);

  it('a bet is at most the pot', () => {
    const state = flop();
    expect(state.street).toBe('flop');
    expect(legal(state)).toEqual({ seat: 2, canCheck: true, call: 0, raise: { min: 10, max: 20 } });
  });

  it('a raise is at most the pot after calling', () => {
    let state = step(flop(), '2 raise 20');
    // 20 in the pot, 20 bet, 20 to call: raise by 60, to 80.
    expect(legal(state).raise).toEqual({ min: 40, max: 80 });
    state = step(state, '1 raise 80');
    // 20 in the pot, 80 + 20 bet, 60 to call: raise by 180, to 260.
    expect(legal(state).raise).toEqual({ min: 140, max: 260 });
  });

  it('proposed: the smallest bet is the big blind even when the pot is smaller', () => {
    const state = startHand(table({ variant: 'omaha-4', players: [[1, 1000], [2, 1000]], button: 1, bombPot: 1 }));
    expect(state.street).toBe('flop');
    expect(legal(state).raise).toEqual({ min: 10, max: 10 });
  });
});
