import { describe, expect, it } from 'vitest';
import {
  VARIANTS,
  VARIANT_IDS,
  act,
  dealOrder,
  legalActions,
  maxPlayers,
  payForTime,
  startHand,
  type HandAction,
  type HandSetup,
  type HandState,
  type VariantId,
} from '../src/index.js';
import { settleReference, sharePot, type RefHand } from './pots-reference.js';

/** A small generator of its own: the reference shares nothing with the other tests. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x9e3779b9) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 16), 0x21f0aaad);
    t = Math.imul(t ^ (t >>> 15), 0x735a2d97);
    return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
  };
}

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
  const bigBlind = rand() < 0.1 ? 1 : int(2, 25);
  const smallBlind = rand() < 0.1 ? bigBlind : int(1, bigBlind);
  const deck = Array.from({ length: 52 }, (_, card) => card);
  for (let i = 51; i > 0; i -= 1) {
    const j = int(0, i);
    [deck[i], deck[j]] = [deck[j] as number, deck[i] as number];
  }
  const button = seats[int(0, count - 1)] as number;
  const players = seats.map((seat) => {
    const kind = rand();
    const stack = kind < 0.15 ? int(1, bigBlind) : kind < 0.45 ? int(1, bigBlind * 5) : kind < 0.8 ? int(bigBlind, bigBlind * 30) : int(bigBlind * 30, bigBlind * 200);
    return { seat, stack };
  });
  // A random bomb pot may come in any game; the two-board games have it more often.
  const bomb = rand() < (VARIANTS[variant].boards === 2 ? 0.6 : 0.2);
  const order = dealOrder(seats, button);
  const utg = players.find((player) => player.seat === order[2]);
  const straddle = !bomb && utg !== undefined && utg.stack > 2 * bigBlind && rand() < 0.35;
  return {
    variant,
    button,
    smallBlind,
    bigBlind,
    players,
    deck,
    ...(bomb ? { bombPot: rand() < 0.5 ? bigBlind * int(1, 4) : int(1, bigBlind * 4) } : {}),
    ...(rand() < 0.6 ? { runItTwice: true } : {}),
    ...(straddle ? { straddle: true } : {}),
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
    return { seat, type: 'run-it-twice', agree: rand() < 0.8 };
  }
  const options = legalActions(state);
  if (options === null) throw new Error('nobody to act');
  const { seat } = options;
  const roll = rand();
  if (options.raise !== null && roll < 0.33) {
    const { min, max } = options.raise;
    const pick = rand();
    const to = pick < 0.3 ? min : pick < 0.7 ? max : min + Math.floor(rand() * (max - min + 1));
    return { seat, type: 'raise', to };
  }
  if (options.call > 0) return roll < 0.5 ? { seat, type: 'fold' } : { seat, type: 'call' };
  return roll < 0.02 ? { seat, type: 'fold' } : { seat, type: 'check' };
}

interface Played {
  state: HandState;
  /** Chips each seat paid for time. */
  time: Map<number, number>;
}

function play(setup: HandSetup, rand: () => number): Played {
  let state = startHand(setup);
  const time = new Map<number, number>();
  for (let step = 0; state.phase !== 'complete'; step += 1) {
    if (step > 2000) throw new Error('the hand does not end');
    // Now and then the player to act buys time first.
    if (state.phase === 'betting' && state.toAct !== null && rand() < 0.04) {
      const seat = state.toAct;
      const stack = state.seats.find((entry) => entry.seat === seat)?.stack ?? 0;
      if (stack > 1) {
        const price = 1 + Math.floor(rand() * Math.min(stack - 1, 15));
        const paid = payForTime(state, seat, price);
        if (!paid.ok) throw new Error(`time refused: ${paid.error.message}`);
        state = paid.state;
        time.set(seat, (time.get(seat) ?? 0) + price);
      }
    }
    const result = act(state, randomAction(state, rand));
    if (!result.ok) throw new Error(`action refused: ${result.error.message}`);
    state = result.state;
  }
  return { state, time };
}

function referenceOf(state: HandState): RefHand {
  const result = state.result;
  if (result === null) throw new Error('the hand is not over');
  const boards = result.wonByFold ? [] : state.secondRun !== null ? [state.boards[0] as number[], state.secondRun.board] : state.boards;
  return {
    game: state.setup.variant,
    order: [...state.order],
    seats: state.seats.map((seat) => ({
      seat: seat.seat,
      committed: seat.committed,
      folded: seat.folded,
      cards: seat.hole.filter((card) => card !== seat.discarded),
    })),
    boards: boards.map((board) => [...board]),
    dead: state.dead,
  };
}

/** Compares one finished hand with the reference; returns what differs, or null. */
function difference({ state, time }: Played): string | null {
  const reference = settleReference(referenceOf(state));
  const result = state.result;
  if (result === null) return 'no result';
  const start = new Map(state.setup.players.map((player) => [player.seat, player.stack]));
  for (const seat of state.seats) {
    const expected = (start.get(seat.seat) as number) - seat.committed - (time.get(seat.seat) ?? 0) + (reference.received.get(seat.seat) ?? 0);
    if (seat.stack !== expected) return `seat ${seat.seat}: the engine leaves ${seat.stack}, the reference ${expected}`;
    const net = result.net.find((entry) => entry.seat === seat.seat)?.amount;
    if (net !== seat.stack - (start.get(seat.seat) as number)) return `seat ${seat.seat}: net ${net} is not the change of the stack`;
  }
  const returned = (entry: { seat: number; amount: number } | null): string => (entry === null ? 'none' : `${entry.seat}:${entry.amount}`);
  if (returned(result.returned) !== returned(reference.returned)) {
    return `uncalled bet: the engine ${returned(result.returned)}, the reference ${returned(reference.returned)}`;
  }
  if (result.pots.length !== reference.pots.length) return `pots: the engine ${result.pots.length}, the reference ${reference.pots.length}`;
  for (const [k, pot] of result.pots.entries()) {
    const mine = reference.pots[k] as (typeof reference.pots)[number];
    if (pot.amount !== mine.amount) return `pot ${k}: the engine ${pot.amount}, the reference ${mine.amount}`;
    if (pot.contenders.join() !== mine.contenders.join()) return `pot ${k}: contenders ${pot.contenders.join()} against ${mine.contenders.join()}`;
    for (const seat of state.order) {
      const share = pot.shares.find((entry) => entry.seat === seat)?.amount ?? 0;
      if (share !== (mine.paid.get(seat) ?? 0)) return `pot ${k}, seat ${seat}: the engine pays ${share}, the reference ${mine.paid.get(seat) ?? 0}`;
    }
  }
  const chips = state.seats.reduce((sum, seat) => sum + seat.stack, 0);
  const before = state.setup.players.reduce((sum, player) => sum + player.stack, 0);
  if (chips !== before) return `chips: ${before} before the hand, ${chips} after`;
  return null;
}

describe('the pots against a second settlement written from the rules', () => {
  it('shares the examples of the plan: P6 to P9', () => {
    const order = [1, 2, 3];
    const paid = (amount: number, results: number[][]): string => [...sharePot(amount, results, order).entries()].map(([seat, chips]) => `${seat}:${chips}`).join(' ');
    expect(paid(101, [[1, 2]])).toBe('1:51 2:50');
    expect(paid(101, [[2], [3]])).toBe('2:51 3:50');
    expect(paid(100, [[1], [1, 2]])).toBe('1:75 2:25');
    expect(paid(101, [[1, 3], [2]])).toBe('1:26 2:50 3:25');
  });

  it(
    'random hands of all seven games end with the same chips at every seat, pot by pot',
    () => {
      // BPH_REF_HANDS and BPH_REF_SEED run it longer by hand: the stage 9 check ran it on hundreds of thousands.
      const hands = Number(process.env.BPH_REF_HANDS ?? 3000);
      const seed = Number(process.env.BPH_REF_SEED ?? 20261216);
      const rand = generator(seed);
      const seen = { sidePots: 0, twoBoards: 0, secondRuns: 0, bombs: 0, straddles: 0, time: 0, returned: 0, splitBoards: 0, oddChips: 0, folds: 0 };
      const games = new Map<VariantId, number>();
      for (let n = 0; n < hands; n += 1) {
        const setup = randomSetup(rand);
        const played = play(setup, rand);
        const diff = difference(played);
        if (diff !== null) throw new Error(`hand ${n} (seed ${seed}): ${diff}\n${JSON.stringify({ setup, history: played.state.history, time: [...played.time] })}`);
        const { state } = played;
        const result = state.result as NonNullable<HandState['result']>;
        games.set(setup.variant, (games.get(setup.variant) ?? 0) + 1);
        if (result.pots.length > 1) seen.sidePots += 1;
        if (!result.wonByFold && state.boards.length === 2) seen.twoBoards += 1;
        if (state.secondRun !== null) seen.secondRuns += 1;
        if (setup.bombPot !== undefined) seen.bombs += 1;
        if (setup.straddle === true) seen.straddles += 1;
        if (state.dead > 0) seen.time += 1;
        if (result.returned !== null) seen.returned += 1;
        if (result.wonByFold) seen.folds += 1;
        if (result.pots.some((pot) => pot.results.length === 2 && pot.results[0]?.join() !== pot.results[1]?.join())) seen.splitBoards += 1;
        if (result.pots.some((pot) => pot.shares.length > 1 && pot.amount % pot.shares.length !== 0)) seen.oddChips += 1;
      }
      if (process.env.BPH_REF_HANDS !== undefined) console.log(JSON.stringify({ hands, seed, seen, games: [...games] }));
      // The run is worth something only if it met everything it is there for.
      const floor = Math.floor(hands / 60);
      for (const variant of VARIANT_IDS) expect(games.get(variant) ?? 0).toBeGreaterThan(hands / 14);
      for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(floor);
    },
    600_000,
  );
});
