import { describe, expect, it } from 'vitest';
import { actionPanel, betPresets, inBigBlinds, raiseLabel } from '../src/table/state.js';
import type { HandView } from '../src/table/types.js';
import { hand, view } from './fixtures.js';

type Seat = HandView['seats'][number];
const seat = (over: Partial<Seat>): Seat => ({ seat: 1, playerId: 'ann', nick: 'Аня', stack: 1000, bet: 0, committed: 0, folded: false, allIn: false, cards: ['As', 'Ad', 'Kh', 'Kd'], thrown: null, ...over });

/** Omaha 4, blinds 5/10, stacks 1000, Аня first to act before the flop: the pot limit is 35 (checked on the engine 16.12.2026). */
const omaha = hand({
  variant: 'omaha-4',
  smallBlind: 5,
  bigBlind: 10,
  pot: 15,
  seats: [
    seat({ seat: 4, playerId: 'bob', nick: 'Боб', stack: 995, bet: 5, committed: 5, cards: null }),
    seat({ seat: 6, playerId: 'cat', nick: 'Кэт', stack: 990, bet: 10, committed: 10, cards: null }),
    seat({}),
  ],
  legal: { seat: 1, canCheck: false, call: 10, raise: { min: 20, max: 35 } },
});

describe('all-in only for the whole stack (pot-limit games)', () => {
  it('the pot limit below the stack is the Pot, not All-in', () => {
    const raise = actionPanel(view({ hand: omaha }))?.raise;
    expect(raise).toEqual({ min: 20, max: 35, allIn: 1000, word: 'Raise' });
    expect(raiseLabel(raise!, 35)).toBe('Pot 35');
    expect(raiseLabel(raise!, 20)).toBe('Raise to 20');
    expect(betPresets(view({ hand: omaha }))).toEqual([
      { label: 'Min', to: 20 },
      { label: '½ Pot', to: 22 },
      { label: '¾ Pot', to: 28 },
      { label: 'Pot', to: 35 },
    ]);
  });

  it('a stack the pot limit covers: its top is All-in, and so is the preset', () => {
    const short = { ...omaha, seats: omaha.seats.map((s) => (s.seat === 1 ? { ...s, stack: 30 } : s)), legal: { seat: 1, canCheck: false, call: 10, raise: { min: 20, max: 30 } } };
    const raise = actionPanel(view({ hand: short }))?.raise;
    expect(raise?.allIn).toBe(30);
    expect(raiseLabel(raise!, 30)).toBe('All-in 30');
    expect(betPresets(view({ hand: short }))).toEqual([
      { label: 'Min', to: 20 },
      { label: '½ Pot', to: 22 },
      { label: '¾ Pot', to: 28 },
      { label: 'All-in', to: 30 },
    ]);
  });

  it('chips already in on this street count toward the all-in', () => {
    // A bomb pot of 3 × 30: Аня bet 90 on the flop, Боб raised; Аня's all-in is her 90 plus her stack.
    const later = hand({
      variant: 'omaha-4',
      street: 'flop',
      pot: 450,
      seats: [seat({ seat: 4, playerId: 'bob', nick: 'Боб', stack: 550, bet: 360, committed: 390, cards: null }), seat({ stack: 300, bet: 90, committed: 120 })],
      legal: { seat: 1, canCheck: false, call: 270, raise: { min: 390, max: 390 } },
    });
    const raise = actionPanel(view({ hand: later }))?.raise;
    expect(raise?.allIn).toBe(390);
    expect(raiseLabel(raise!, 390)).toBe('All-in 390');
  });

  it('no-limit: the top is always the whole stack; Bet when nobody has bet', () => {
    const raise = actionPanel(view())?.raise;
    expect(raiseLabel(raise!, 200)).toBe('All-in 200');
    expect(raiseLabel(raise!, 7)).toBe('Raise to 7');
    const free = hand({ street: 'flop', seats: hand().seats.map((s) => ({ ...s, bet: 0 })), legal: { seat: 1, canCheck: true, call: 0, raise: { min: 2, max: 200 } } });
    expect(raiseLabel(actionPanel(view({ hand: free }))!.raise!, 10)).toBe('Bet 10');
  });
});

describe('the bet panel as at PokerNow', () => {
  it('pot 140, a bet of 20 to call, blinds 10/20: Min 40, ½ Pot 100, ¾ Pot 140, Pot 180 (pressed there 16.12.2026)', () => {
    const facing = hand({
      street: 'flop',
      smallBlind: 10,
      bigBlind: 20,
      pot: 140,
      seats: [seat({ seat: 4, playerId: 'bob', nick: 'Боб', stack: 980, bet: 20, committed: 80, cards: null }), seat({ stack: 940, committed: 60, cards: ['As', 'Td'] })],
      legal: { seat: 1, canCheck: false, call: 20, raise: { min: 40, max: 940 } },
    });
    expect(betPresets(view({ hand: facing }))).toEqual([
      { label: 'Min', to: 40 },
      { label: '½ Pot', to: 100 },
      { label: '¾ Pot', to: 140 },
      { label: 'Pot', to: 180 },
      { label: 'All-in', to: 940 },
    ]);
  });

  it('the amount in big blinds: a comma for a half, none for a whole number', () => {
    expect(inBigBlinds(150, 20)).toBe('7,5 BB');
    expect(inBigBlinds(160, 20)).toBe('8 BB');
    expect(inBigBlinds(35, 10)).toBe('3,5 BB');
    expect(inBigBlinds(33, 10)).toBe('3,3 BB');
    expect(inBigBlinds(7, 3)).toBe('2,3 BB');
    expect(inBigBlinds(10, 0)).toBe('');
  });
});
