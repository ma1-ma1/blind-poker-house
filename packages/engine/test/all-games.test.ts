import { describe, expect, it } from 'vitest';
import {
  VARIANTS,
  VARIANT_IDS,
  act,
  legalActions,
  maxPlayers,
  replayHand,
  startHand,
  type HandAction,
  type HandSetup,
  type HandState,
  type VariantId,
} from '../src/index.js';
import { mulberry32 } from './helpers.js';

function randomSetup(rand: () => number): HandSetup {
  const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
  const variant = VARIANT_IDS[int(0, VARIANT_IDS.length - 1)] as VariantId;
  const count = int(2, Math.min(9, maxPlayers(variant)));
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
  const bomb = rand() < (VARIANTS[variant].boards === 2 ? 0.7 : 0.2);
  return {
    variant,
    button: seats[int(0, count - 1)] as number,
    smallBlind,
    bigBlind,
    players: seats.map((seat) => ({
      seat,
      stack: rand() < 0.35 ? int(1, bigBlind * 4) : int(bigBlind, bigBlind * 40),
    })),
    deck,
    ...(bomb ? { bombPot: bigBlind * int(1, 3) } : {}),
    ...(rand() < 0.6 ? { runItTwice: true } : {}),
  };
}

function randomAction(state: HandState, rand: () => number): HandAction {
  if (state.phase === 'discard') {
    const seat = state.pending[Math.floor(rand() * state.pending.length)] as number;
    const hole = state.seats.find((entry) => entry.seat === seat)?.hole ?? [];
    return { seat, type: 'discard', card: hole[Math.floor(rand() * hole.length)] as number };
  }
  if (state.phase === 'run-it-twice') {
    const seat = state.pending[Math.floor(rand() * state.pending.length)] as number;
    return { seat, type: 'run-it-twice', agree: rand() < 0.75 };
  }
  const options = legalActions(state);
  if (options === null) throw new Error('nobody to act');
  const { seat } = options;
  const roll = rand();
  if (options.raise !== null && roll < 0.3) {
    const { min, max } = options.raise;
    const pick = rand();
    const to = pick < 0.4 ? min : pick < 0.65 ? max : min + Math.floor(rand() * (max - min + 1));
    return { seat, type: 'raise', to };
  }
  if (options.call > 0) return roll < 0.45 ? { seat, type: 'fold' } : { seat, type: 'call' };
  return roll < 0.03 ? { seat, type: 'fold' } : { seat, type: 'check' };
}

describe('P12 for every game: chips are conserved over 10 000 random hands', () => {
  it(
    'with bomb pots, discards, two boards and second runs, every pot is paid by the rules',
    () => {
      const rand = mulberry32(20261214);
      const seen = {
        bombPots: 0,
        discards: 0,
        twoBoardSplits: 0,
        secondRuns: 0,
        declinedRuns: 0,
        potLimitMaxRaises: 0,
        sidePots: 0,
        unequalShares: 0,
        wonByFold: 0,
      };
      const perGame = new Map<VariantId, number>();

      for (let n = 0; n < 10_000; n += 1) {
        const setup = randomSetup(rand);
        const spec = VARIANTS[setup.variant];
        if (setup.bombPot !== undefined) seen.bombPots += 1;
        let state = startHand(setup);
        const actions: HandAction[] = [];
        for (let guard = 0; state.result === null; guard += 1) {
          if (guard > 600) throw new Error(`hand ${n} does not end`);
          if (state.phase === 'betting') {
            const options = legalActions(state);
            if (options === null) throw new Error(`hand ${n}: betting with nobody to act`);
            if (options.raise !== null && options.raise.min > options.raise.max) throw new Error(`hand ${n}: empty raise range`);
          } else if (state.pending.length === 0) {
            throw new Error(`hand ${n}: ${state.phase} with nobody pending`);
          }
          const action = randomAction(state, rand);
          if (action.type === 'raise' && spec.limit === 'pot-limit' && action.to === legalActions(state)?.raise?.max) {
            seen.potLimitMaxRaises += 1;
          }
          const result = act(state, action);
          if (!result.ok) throw new Error(`hand ${n}: ${result.error.message}`);
          state = result.state;
          actions.push(action);
        }
        const result = state.result;
        perGame.set(setup.variant, (perGame.get(setup.variant) ?? 0) + 1);

        const before = setup.players.reduce((sum, player) => sum + player.stack, 0);
        expect(state.seats.reduce((sum, seat) => sum + seat.stack, 0), `hand ${n}`).toBe(before);
        const committed = state.seats.reduce((sum, seat) => sum + seat.committed, 0);
        const paid = result.pots.reduce((sum, pot) => sum + pot.amount, 0) + (result.returned?.amount ?? 0);
        expect(paid, `hand ${n}`).toBe(committed);

        const live = state.seats.filter((seat) => !seat.folded);
        const runs = spec.boards === 2 ? 2 : state.secondRun === null ? 1 : 2;
        if (state.secondRun !== null) seen.secondRuns += 1;
        if (state.runItTwice !== null && state.secondRun === null) seen.declinedRuns += 1;
        expect(spec.boards === 2 && state.secondRun !== null).toBe(false);

        if (result.wonByFold) {
          seen.wonByFold += 1;
          expect(live).toHaveLength(1);
          expect(result.shown).toEqual([]);
        } else {
          for (const board of state.boards) expect(board).toHaveLength(5);
          if (state.secondRun !== null) expect(state.secondRun.board).toHaveLength(5);
          expect(result.hands.map((hand) => hand.seat)).toEqual(live.map((seat) => seat.seat));
          for (const hand of result.hands) {
            const seat = state.seats.find((entry) => entry.seat === hand.seat);
            const kept = (seat?.hole ?? []).filter((card) => card !== seat?.discarded);
            if (spec.discards > 0) {
              expect(seat?.discarded, `hand ${n}: seat ${hand.seat} discarded`).not.toBeNull();
              seen.discards += 1;
            }
            expect(hand.results).toHaveLength(runs);
            for (const played of hand.results) {
              const fromHole = played.cards.filter((card) => kept.includes(card)).length;
              expect(fromHole).toBeGreaterThanOrEqual(spec.fromHole.min);
              expect(fromHole).toBeLessThanOrEqual(spec.fromHole.max);
              if (seat?.discarded != null) expect(played.cards).not.toContain(seat.discarded);
            }
          }
        }

        const score = (seat: number, r: number): number =>
          result.hands.find((hand) => hand.seat === seat)?.results[r]?.score ?? -1;
        for (const pot of result.pots) {
          expect(pot.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(pot.amount);
          expect(pot.winners).toEqual(state.order.filter((seat) => pot.results.some((winners) => winners.includes(seat))));
          expect(pot.shares.map((share) => share.seat)).toEqual(pot.winners);
          if (pot.showdown) {
            expect(pot.results).toHaveLength(runs);
            pot.results.forEach((winners, r) => {
              const top = Math.max(...pot.contenders.map((seat) => score(seat, r)));
              expect(winners).toEqual(pot.contenders.filter((seat) => score(seat, r) === top));
            });
            if (runs === 2 && pot.results[0]?.join() !== pot.results[1]?.join()) seen.twoBoardSplits += 1;
          } else {
            expect(pot.contenders).toHaveLength(1);
          }
          const amounts = pot.shares.map((share) => share.amount);
          if (pot.winners.length > 1 && Math.max(...amounts) !== Math.min(...amounts)) seen.unequalShares += 1;
        }
        if (result.pots.length > 1) seen.sidePots += 1;

        if (n % 10 === 0) expect(replayHand(setup, actions)).toEqual(state);
      }

      for (const variant of VARIANT_IDS) expect(perGame.get(variant) ?? 0, variant).toBeGreaterThan(1000);
      for (const [name, count] of Object.entries(seen)) expect(count, name).toBeGreaterThan(100);
    },
    300_000,
  );
});
