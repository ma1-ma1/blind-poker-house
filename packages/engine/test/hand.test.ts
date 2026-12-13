import { describe, expect, it } from 'vitest';
import {
  act,
  legalActions,
  replayHand,
  startHand,
  type HandAction,
  type HandSetup,
  type HandState,
} from '../src/index.js';
import { bySeat, checks, mulberry32, names, parseAction, play, stacks, table } from './helpers.js';

// A dry board: aces beat king-high, king-high beats seven-high.
const DRY = '9h 5c 3s Jd 8c';
// Broadway on the board: everyone still in plays it.
const BROADWAY = 'Ts Jh Qd Kc Ad';

const threeHanded = (holes: Record<number, string>, board: string, stack = 1000): HandSetup =>
  table({ players: [[1, stack], [2, stack], [3, stack]], button: 3, holes, board });

const potsOf = (state: HandState) =>
  (state.result?.pots ?? []).map(({ amount, contenders, winners, showdown }) => ({ amount, contenders, winners, showdown }));

describe('scenario hands', () => {
  it('P1: checked down, one pot, one winner, only his cards shown', () => {
    const state = play(threeHanded({ 1: 'Ah Ad', 2: 'Kc Qc', 3: '7s 2d' }, DRY), [
      '3 call',
      '1 call',
      '2 check',
      ...checks(3, 1, 2, 3),
    ]);
    expect(names(state.board)).toBe(DRY);
    expect(potsOf(state)).toEqual([{ amount: 30, contenders: [1, 2, 3], winners: [1], showdown: true }]);
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: 20, 2: -10, 3: -10 });
    expect(state.result?.shown).toEqual([1]);
    expect(state.result?.hands.map(({ seat, category }) => [seat, category])).toEqual([
      [1, 'pair'],
      [2, 'high-card'],
      [3, 'high-card'],
    ]);
  });

  it('P2: an all-in bigger than the caller gets the difference back', () => {
    const setup = table({
      players: [[1, 500], [2, 200]],
      button: 1,
      holes: { 2: 'Ah Ad', 1: 'Kc Qc' },
      board: DRY,
    });
    const state = play(setup, ['1 raise 500', '2 call']);
    expect(state.result?.returned).toEqual({ seat: 1, amount: 300 });
    expect(potsOf(state)).toEqual([{ amount: 400, contenders: [2, 1], winners: [2], showdown: true }]);
    expect(stacks(state)).toEqual({ 1: 300, 2: 400 });
  });

  it('P3: three all-ins with different stacks, each pot to its own winner', () => {
    const setup = table({
      players: [[1, 50], [2, 120], [3, 200], [4, 1000]],
      button: 4,
      holes: { 1: 'Ks Kh', 2: '8h 8c', 3: '5h 5d', 4: 'Qc Jd' },
      board: 'Kd 8s 5c 3h 2d',
    });
    const state = play(setup, ['3 raise 200', '4 call', '1 call', '2 call']);
    expect(state.board).toHaveLength(5);
    expect(state.result?.returned).toBeNull();
    expect(potsOf(state)).toEqual([
      { amount: 200, contenders: [1, 2, 3, 4], winners: [1], showdown: true },
      { amount: 210, contenders: [2, 3, 4], winners: [2], showdown: true },
      { amount: 160, contenders: [3, 4], winners: [3], showdown: true },
    ]);
    expect(stacks(state)).toEqual({ 1: 200, 2: 210, 3: 160, 4: 800 });
    expect(state.result?.shown).toEqual([1, 2, 3, 4]);
  });

  it('P4: a player who folds after betting leaves his chips and is not a contender', () => {
    const state = play(threeHanded({ 1: '7s 2d', 2: 'Kc Qc', 3: 'Ah Ad' }, DRY), [
      '3 raise 30',
      '1 call',
      '2 call',
      '1 check',
      '2 raise 100',
      '3 call',
      '1 fold',
      ...checks(2, 2, 3),
    ]);
    expect(potsOf(state)).toEqual([{ amount: 290, contenders: [2, 3], winners: [3], showdown: true }]);
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: -30, 2: -130, 3: 160 });
    expect(state.result?.shown).toEqual([3]);
  });

  it('P5, E5: both play the board and split the pot evenly', () => {
    const setup = table({
      players: [[1, 1000], [2, 1000]],
      button: 1,
      holes: { 2: '2c 3h', 1: '4s 5d' },
      board: BROADWAY,
    });
    const state = play(setup, ['1 call', '2 check', ...checks(3, 2, 1)]);
    expect(state.result?.pots[0]).toMatchObject({ amount: 20, winners: [2, 1] });
    expect(bySeat(state.result?.pots[0]?.shares ?? [])).toEqual({ 1: 10, 2: 10 });
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: 0, 2: 0 });
    expect(state.result?.shown).toEqual([2, 1]);
  });

  it('P6: an odd pot split by a tie gives the odd chip to the winner closer to the dealer', () => {
    const state = play(threeHanded({ 1: '8c 9c', 2: '2c 3h', 3: '4s 5d' }, BROADWAY), [
      '3 call',
      '1 fold',
      '2 check',
      ...checks(3, 2, 3),
    ]);
    expect(state.result?.pots[0]).toMatchObject({ amount: 25, winners: [2, 3] });
    expect(bySeat(state.result?.pots[0]?.shares ?? [])).toEqual({ 2: 13, 3: 12 });
    expect(bySeat(state.result?.net ?? [])).toEqual({ 1: -5, 2: 3, 3: 2 });
  });

  it('P16: a side pot with one contender goes to him without a showdown', () => {
    const setup = table({
      players: [[1, 50], [2, 1000], [3, 1000]],
      button: 3,
      holes: { 1: 'Ah Ad', 2: 'Kc Qc', 3: '7s 2d' },
      board: DRY,
    });
    const state = play(setup, ['3 raise 100', '1 call', '2 call', '2 raise 200', '3 fold']);
    expect(state.result?.returned).toEqual({ seat: 2, amount: 200 });
    expect(potsOf(state)).toEqual([
      { amount: 150, contenders: [1, 2], winners: [1], showdown: true },
      { amount: 100, contenders: [2], winners: [2], showdown: false },
    ]);
    expect(stacks(state)).toEqual({ 1: 150, 2: 1000, 3: 900 });
    // Seat 1 is all-in, so every hand still in is turned up.
    expect(state.result?.shown).toEqual([1, 2]);
  });
});

describe('P12: chips are conserved over 10 000 random hands', () => {
  function randomSetup(rand: () => number): HandSetup {
    const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
    const count = int(2, 9);
    const seats = [1, 2, 3, 4, 5, 6, 7, 8, 9]
      .map((seat) => ({ seat, key: rand() }))
      .sort((a, b) => a.key - b.key)
      .slice(0, count)
      .map(({ seat }) => seat)
      .sort((a, b) => a - b);
    const bigBlind = int(2, 20);
    const smallBlind = int(1, bigBlind);
    const deck = Array.from({ length: 52 }, (_, card) => card);
    for (let i = 51; i > 0; i -= 1) {
      const j = int(0, i);
      [deck[i], deck[j]] = [deck[j] as number, deck[i] as number];
    }
    return {
      variant: 'texas',
      button: seats[int(0, count - 1)] as number,
      smallBlind,
      bigBlind,
      players: seats.map((seat) => ({
        seat,
        stack: rand() < 0.35 ? int(1, bigBlind * 3) : int(bigBlind, bigBlind * 40),
      })),
      deck,
    };
  }

  function randomAction(state: HandState, rand: () => number): HandAction {
    const options = legalActions(state);
    if (options === null) throw new Error('nobody to act');
    const { seat } = options;
    const roll = rand();
    if (options.raise !== null && roll < 0.3) {
      const { min, max } = options.raise;
      const pick = rand();
      const to = pick < 0.4 ? min : pick < 0.6 ? max : min + Math.floor(rand() * (max - min + 1));
      return { seat, type: 'raise', to };
    }
    if (options.call > 0) return roll < 0.5 ? { seat, type: 'fold' } : { seat, type: 'call' };
    return roll < 0.03 ? { seat, type: 'fold' } : { seat, type: 'check' };
  }

  it(
    'every chip ends up in a stack, and every pot is paid out by the rules',
    () => {
      const rand = mulberry32(20261213);
      const seen = { sidePots: 0, returned: 0, oddChips: 0, wonByFold: 0, runOuts: 0, uncontested: 0 };

      for (let n = 0; n < 10_000; n += 1) {
        const setup = randomSetup(rand);
        let state = startHand(setup);
        const actions: HandAction[] = [];
        for (let guard = 0; state.result === null; guard += 1) {
          if (guard > 500) throw new Error(`hand ${n} does not end`);
          const options = legalActions(state);
          if (options === null) throw new Error(`hand ${n}: nobody to act and no result`);
          if (options.canCheck !== (options.call === 0)) throw new Error(`hand ${n}: check and call disagree`);
          const action = randomAction(state, rand);
          const result = act(state, action);
          if (!result.ok) throw new Error(`hand ${n}: ${result.error.message}`);
          state = result.state;
          actions.push(action);
          if (state.seats.some((seat) => seat.stack < 0)) throw new Error(`hand ${n}: negative stack`);
        }
        const result = state.result;

        const before = setup.players.reduce((sum, player) => sum + player.stack, 0);
        const after = state.seats.reduce((sum, seat) => sum + seat.stack, 0);
        expect(after, `hand ${n}`).toBe(before);

        const committed = state.seats.reduce((sum, seat) => sum + seat.committed, 0);
        const paid = result.pots.reduce((sum, pot) => sum + pot.amount, 0) + (result.returned?.amount ?? 0);
        expect(paid, `hand ${n}`).toBe(committed);
        expect(result.net.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);

        const live = state.seats.filter((seat) => !seat.folded).map((seat) => seat.seat);
        const score = new Map(result.hands.map((hand) => [hand.seat, hand.score]));
        for (const pot of result.pots) {
          expect(pot.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(pot.amount);
          expect(pot.contenders.every((seat) => live.includes(seat))).toBe(true);
          expect(pot.winners.every((seat) => pot.contenders.includes(seat))).toBe(true);
          // Shares differ by at most one chip and the extra chips go first in deal order.
          const amounts = pot.shares.map((share) => share.amount);
          expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
          expect([...amounts].sort((a, b) => b - a)).toEqual(amounts);
          expect(pot.shares.map((share) => share.seat)).toEqual(state.order.filter((seat) => pot.winners.includes(seat)));
          if (pot.showdown) {
            const top = Math.max(...pot.contenders.map((seat) => score.get(seat) as number));
            expect(pot.winners).toEqual(pot.contenders.filter((seat) => score.get(seat) === top));
          } else {
            expect(pot.contenders).toHaveLength(1);
          }
          if (pot.winners.length > 1 && pot.amount % pot.winners.length !== 0) seen.oddChips += 1;
          if (!pot.showdown && !result.wonByFold) seen.uncontested += 1;
        }

        if (result.wonByFold) {
          seen.wonByFold += 1;
          expect(live).toHaveLength(1);
          expect(result.shown).toEqual([]);
          expect(result.hands).toEqual([]);
        } else {
          expect(state.board).toHaveLength(5);
          expect(result.hands.map((hand) => hand.seat)).toEqual(live);
          if (!state.history.some((entry) => entry.street === 'river')) seen.runOuts += 1;
        }
        if (result.pots.length > 1) seen.sidePots += 1;
        if (result.returned !== null) seen.returned += 1;

        if (n % 10 === 0) expect(replayHand(setup, actions)).toEqual(state);
      }

      // The random hands really did reach the cases that matter.
      for (const [name, count] of Object.entries(seen)) {
        expect(count, name).toBeGreaterThan(100);
      }
    },
    300_000,
  );
});

describe('state and replay', () => {
  const setup = threeHanded({ 1: 'Ah Ad', 2: 'Kc Qc', 3: '7s 2d' }, DRY);
  const actions = ['3 raise 30', '1 call', '2 call', '1 check', '2 raise 100', '3 call', '1 fold'];

  it('replaying the actions gives the same state as playing them one by one', () => {
    let state = startHand(setup);
    for (const text of actions) {
      const result = act(state, parseAction(text));
      if (!result.ok) throw new Error(result.error.message);
      state = result.state;
    }
    expect(replayHand(setup, actions.map(parseAction))).toEqual(state);
  });

  it('a state survives JSON and play goes on from the copy', () => {
    const state = play(setup, actions);
    const copy = JSON.parse(JSON.stringify(state)) as HandState;
    expect(copy).toEqual(state);
    const next = act(copy, parseAction('2 check'));
    expect(next.ok).toBe(true);
  });

  it('the state does not share arrays with the setup it came from', () => {
    const deck = [...setup.deck];
    const players = setup.players.map((player) => ({ ...player }));
    const state = startHand({ ...setup, deck, players });
    deck.reverse();
    (players[0] as { stack: number }).stack = 1;
    expect(state.setup).toEqual(setup);
  });

  it('replay names the action that was refused', () => {
    expect(() => replayHand(setup, [parseAction('3 check')])).toThrow(/action 1/);
  });
});

describe('setup checks', () => {
  const good = threeHanded({}, '');
  const bad = (change: Partial<HandSetup>) => () => startHand({ ...good, ...change });

  it('accepts a good setup', () => {
    expect(() => startHand(good)).not.toThrow();
  });

  it('refuses games that are not dealt yet', () => {
    expect(bad({ variant: 'omaha-4' })).toThrow();
    expect(bad({ variant: 'stud' as HandSetup['variant'] })).toThrow();
  });

  it('refuses blinds that are not 1 <= small <= big whole chips', () => {
    expect(bad({ smallBlind: 0 })).toThrow();
    expect(bad({ smallBlind: 20, bigBlind: 10 })).toThrow();
    expect(bad({ bigBlind: 10.5 })).toThrow();
  });

  it('refuses a hand without two players with chips', () => {
    expect(bad({ players: [{ seat: 3, stack: 1000 }] })).toThrow();
    expect(bad({ players: [{ seat: 1, stack: 0 }, { seat: 3, stack: 100 }] })).toThrow();
    expect(bad({ players: [{ seat: 1, stack: 10 }, { seat: 1, stack: 100 }] })).toThrow();
  });

  it('refuses a button that is not dealt in', () => {
    expect(bad({ button: 5 })).toThrow();
  });

  it('refuses a deck that is not 52 different cards', () => {
    expect(bad({ deck: good.deck.slice(1) })).toThrow();
    expect(bad({ deck: [...good.deck.slice(1), good.deck[1] as number] })).toThrow();
  });
});
