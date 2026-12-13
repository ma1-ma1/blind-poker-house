import { describe, expect, it } from 'vitest';
import { act, legalActions, startHand, type HandAction, type HandState, type LegalActions } from '../src/index.js';
import { attempt, bySeat, checks, play, step, table } from './helpers.js';

// Four seats, button on 4: small blind 1, big blind 2, first to act 3.
const fourHanded = (stacks: [number, number, number, number] = [1000, 1000, 1000, 1000]) =>
  table({
    players: [
      [1, stacks[0]],
      [2, stacks[1]],
      [3, stacks[2]],
      [4, stacks[3]],
    ],
    button: 4,
  });

const legal = (state: HandState): LegalActions => {
  const options = legalActions(state);
  if (options === null) throw new Error('nobody is to act');
  return options;
};

const refusal = (state: HandState, text: string): string | null => {
  const result = attempt(state, text);
  return result.ok ? null : result.error.code;
};

const preflopLimped = ['3 call', '4 call', '1 call', '2 check'];

describe('B1: no-limit minimum raise', () => {
  it('preflop the smallest raise is to twice the big blind', () => {
    const state = startHand(fourHanded());
    expect(state.toAct).toBe(3);
    expect(legal(state)).toEqual({ seat: 3, canCheck: false, call: 10, raise: { min: 20, max: 1000 } });
    expect(refusal(state, '3 raise 19')).toBe('bad-amount');
    expect(refusal(state, '3 raise 20')).toBeNull();
  });

  it('a raise adds at least as much as the last raise of the round', () => {
    let state = play(fourHanded(), ['3 raise 20']);
    expect(legal(state).raise).toEqual({ min: 30, max: 1000 });
    state = step(state, '4 raise 50');
    expect(legal(state)).toEqual({ seat: 1, canCheck: false, call: 45, raise: { min: 80, max: 1000 } });
    state = step(state, '1 raise 80');
    expect(legal(state).raise?.min).toBe(110);
  });

  it('after the flop the smallest bet is the big blind and a raise adds at least the bet', () => {
    let state = play(fourHanded(), preflopLimped);
    expect(state.street).toBe('flop');
    expect(legal(state)).toEqual({ seat: 1, canCheck: true, call: 0, raise: { min: 10, max: 990 } });
    expect(refusal(state, '1 raise 9')).toBe('bad-amount');
    state = step(state, '1 raise 25');
    expect(state.history.at(-1)).toMatchObject({ type: 'bet', amount: 25 });
    expect(legal(state).raise).toEqual({ min: 50, max: 990 });
    state = step(state, '2 raise 50');
    expect(legal(state).raise?.min).toBe(75);
  });

  it('the most is the whole stack', () => {
    const state = startHand(fourHanded());
    expect(refusal(state, '3 raise 1001')).toBe('bad-amount');
    const allIn = step(state, '3 raise 1000');
    expect(allIn.seats.find((seat) => seat.seat === 3)).toMatchObject({ stack: 0, allIn: true });
  });

  it('only whole chips', () => {
    expect(refusal(startHand(fourHanded()), '3 raise 20.5')).toBe('bad-amount');
  });

  it('a stack between a call and a full raise can only go all-in', () => {
    const state = play(fourHanded([1000, 1000, 1000, 35]), ['3 raise 30']);
    expect(legal(state)).toEqual({ seat: 4, canCheck: false, call: 30, raise: { min: 35, max: 35 } });
    const shoved = step(state, '4 raise 35');
    expect(shoved.level).toBe(35);
    expect(shoved.minRaise).toBe(20);
    expect(legal(shoved)).toEqual({ seat: 1, canCheck: false, call: 30, raise: { min: 55, max: 1000 } });
  });
});

describe('B2: a short all-in does not reopen the betting', () => {
  it('players who already acted may only call or fold', () => {
    let state = play(fourHanded([1000, 1000, 1000, 160]), [
      ...preflopLimped,
      '1 raise 100',
      '2 call',
      '3 call',
      '4 raise 150',
    ]);
    expect(state.level).toBe(150);
    expect(state.minRaise).toBe(100);
    expect(legal(state)).toEqual({ seat: 1, canCheck: false, call: 50, raise: null });
    expect(refusal(state, '1 raise 300')).toBe('cannot-raise');
    state = step(state, '1 call');
    expect(legal(state)).toEqual({ seat: 2, canCheck: false, call: 50, raise: null });
    state = step(step(state, '2 call'), '3 call');
    expect(state.street).toBe('turn');
  });

  it('a player who has not acted yet may raise, by a full raise over the all-in', () => {
    let state = play(fourHanded([1000, 160, 1000, 1000]), [...preflopLimped, '1 raise 100', '2 raise 150']);
    expect(legal(state)).toEqual({ seat: 3, canCheck: false, call: 150, raise: { min: 250, max: 990 } });
    state = step(state, '3 raise 250');
    state = step(state, '4 fold');
    // A full raise reopens the betting for the first bettor.
    expect(legal(state).raise?.min).toBe(350);
  });

  it('proposed: short all-ins that add up to a full raise reopen the betting', () => {
    const state = play(fourHanded([1000, 1000, 160, 220]), [
      ...preflopLimped,
      '1 raise 100',
      '2 call',
      '3 raise 150',
      '4 raise 210',
    ]);
    // Seat 1 bet 100 and now faces 210: 110 more, at least the full raise of 100.
    expect(legal(state)).toEqual({ seat: 1, canCheck: false, call: 110, raise: { min: 310, max: 990 } });
  });
});

describe('B5: heads-up', () => {
  it('the button posts the small blind, acts first before the flop and last after', () => {
    let state = startHand(table({ players: [[2, 1000], [7, 1000]], button: 7 }));
    expect(state.order).toEqual([2, 7]);
    expect(state.history).toEqual([
      { street: 'preflop', seat: 7, type: 'small-blind', amount: 5, to: 5, allIn: false },
      { street: 'preflop', seat: 2, type: 'big-blind', amount: 10, to: 10, allIn: false },
    ]);
    expect(state.toAct).toBe(7);
    state = step(state, '7 call');
    expect(state.toAct).toBe(2);
    expect(legal(state)).toMatchObject({ canCheck: true, raise: { min: 20 } });
    state = step(state, '2 check');
    expect(state.street).toBe('flop');
    expect(state.toAct).toBe(2);
    state = step(state, '2 check');
    expect(state.toAct).toBe(7);
    state = step(state, '7 check');
    expect(state.street).toBe('turn');
    expect(state.toAct).toBe(2);
  });

  it('the same with the button on the lower seat', () => {
    const state = startHand(table({ players: [[2, 1000], [7, 1000]], button: 2 }));
    expect(state.order).toEqual([7, 2]);
    expect(state.history.map(({ seat, type }) => `${seat} ${type}`)).toEqual(['2 small-blind', '7 big-blind']);
    expect(state.toAct).toBe(2);
  });

  it('the first card goes to the player who is not on the button', () => {
    const setup = table({ players: [[2, 1000], [7, 1000]], button: 7 });
    const state = startHand(setup);
    expect(state.seats.find((seat) => seat.seat === 2)?.hole).toEqual([setup.deck[0], setup.deck[2]]);
    expect(state.seats.find((seat) => seat.seat === 7)?.hole).toEqual([setup.deck[1], setup.deck[3]]);
  });
});

describe('B7: when nobody can bet any more, the streets come out by themselves', () => {
  it('all-in before the flop and a call', () => {
    const state = play(table({ players: [[1, 500], [2, 500]], button: 1 }), ['1 raise 500', '2 call']);
    expect(state.result).not.toBeNull();
    expect(state.toAct).toBeNull();
    expect(state.street).toBe('river');
    expect(state.boards[0]).toHaveLength(5);
    expect(state.history.map((entry) => entry.type)).toEqual(['small-blind', 'big-blind', 'raise', 'call']);
  });

  it('all-in on the flop: the player with chips behind is not asked again', () => {
    const state = play(table({ players: [[1, 1000], [2, 300], [3, 1000]], button: 3 }), [
      '3 call',
      '1 call',
      '2 check',
      '1 check',
      '2 raise 290',
      '3 call',
      '1 fold',
    ]);
    expect(state.result).not.toBeNull();
    expect(state.boards[0]).toHaveLength(5);
    expect(new Set(state.history.map((entry) => entry.street))).toEqual(new Set(['preflop', 'flop']));
    expect(state.seats.find((seat) => seat.seat === 3)?.allIn).toBe(false);
  });

  it('blinds that put both players all-in finish the hand at once', () => {
    const state = startHand(table({ players: [[1, 5], [2, 10]], button: 1 }));
    expect(state.toAct).toBeNull();
    expect(state.boards[0]).toHaveLength(5);
    expect(state.result?.returned).toEqual({ seat: 2, amount: 5 });
    expect(state.result?.pots.map(({ amount, contenders }) => ({ amount, contenders }))).toEqual([
      { amount: 10, contenders: [2, 1] },
    ]);
  });

  it('a big blind all-in for less than the small blind: nothing left to decide', () => {
    const state = startHand(table({ players: [[1, 1000], [2, 3]], button: 1 }));
    expect(state.toAct).toBeNull();
    expect(state.result?.returned).toEqual({ seat: 1, amount: 2 });
    expect(state.result?.pots[0]?.amount).toBe(6);
  });
});

describe('B8: everyone folds to one player', () => {
  const threeHanded = () => table({ players: [[1, 1000], [2, 1000], [3, 1000]], button: 3 });

  it('he takes the pot without a showdown, no cards are shown', () => {
    const state = play(threeHanded(), ['3 raise 30', '1 fold', '2 fold']);
    expect(state.toAct).toBeNull();
    expect(state.boards).toEqual([[]]);
    expect(state.result).toMatchObject({ wonByFold: true, shown: [], hands: [], returned: { seat: 3, amount: 20 } });
    expect(state.result?.pots).toEqual([
      { amount: 25, contenders: [3], winners: [3], results: [[3]], shares: [{ seat: 3, amount: 25 }], showdown: false },
    ]);
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: -5, 2: -10, 3: 15 });
  });

  it('a walk: the big blind gets his uncalled 5 back and wins the small blind', () => {
    const state = play(threeHanded(), ['3 fold', '1 fold']);
    expect(state.result?.returned).toEqual({ seat: 2, amount: 5 });
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: -5, 2: 5, 3: 0 });
  });

  it('a fold on the river keeps the cards closed', () => {
    const state = play(threeHanded(), ['3 call', '1 call', '2 check', ...checks(2, 1, 2, 3), '1 raise 50', '2 fold', '3 fold']);
    expect(state.boards[0]).toHaveLength(5);
    expect(state.result).toMatchObject({ wonByFold: true, shown: [], hands: [] });
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: 20, 2: -10, 3: -10 });
  });
});

describe('proposed rules not written in the documents', () => {
  it('a fold is allowed even when a check is possible', () => {
    const state = play(fourHanded(), preflopLimped);
    expect(refusal(state, '1 fold')).toBeNull();
  });

  it('no raise when every other live player is all-in', () => {
    const state = play(table({ players: [[1, 500], [2, 1000]], button: 1 }), ['1 raise 500']);
    expect(legal(state)).toEqual({ seat: 2, canCheck: false, call: 490, raise: null });
  });

  it('a big blind all-in for less: the others still call the full big blind', () => {
    const state = startHand(table({ players: [[1, 1000], [2, 3], [3, 1000]], button: 3 }));
    expect(state.history.map(({ seat, amount, allIn }) => [seat, amount, allIn])).toEqual([
      [1, 5, false],
      [2, 3, true],
    ]);
    expect(legal(state)).toEqual({ seat: 3, canCheck: false, call: 10, raise: { min: 20, max: 1000 } });
  });
});

describe('refused actions', () => {
  const state = startHand(fourHanded());

  it('out of turn', () => {
    expect(refusal(state, '1 call')).toBe('not-your-turn');
  });

  it('a check facing a bet', () => {
    expect(refusal(state, '3 check')).toBe('cannot-check');
  });

  it('a call with nothing to call', () => {
    expect(refusal(play(fourHanded(), preflopLimped), '1 call')).toBe('nothing-to-call');
  });

  it('anything once the hand is over', () => {
    const over = play(fourHanded(), ['3 fold', '4 fold', '1 fold']);
    expect(over.result).not.toBeNull();
    expect(refusal(over, '2 check')).toBe('hand-over');
    expect(legalActions(over)).toBeNull();
  });

  it('things that are not actions', () => {
    const bad = (action: unknown) => {
      const result = act(state, action as HandAction);
      return result.ok ? null : result.error.code;
    };
    expect(bad({ seat: 3, type: 'shove' })).toBe('bad-action');
    expect(bad({ seat: 3, type: 'raise' })).toBe('bad-action');
    expect(bad({ seat: '3', type: 'call' })).toBe('bad-action');
    expect(bad(null)).toBe('bad-action');
    expect(bad({ seat: 3, type: 'raise', to: Number.NaN })).toBe('bad-amount');
  });

  it('act never changes the state it is given', () => {
    const before = JSON.stringify(state);
    attempt(state, '3 raise 19');
    attempt(state, '3 raise 40');
    expect(JSON.stringify(state)).toBe(before);
  });
});
