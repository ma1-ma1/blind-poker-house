import { describe, expect, it } from 'vitest';
import {
  EQUITY_RUNS,
  VARIANTS,
  VARIANT_IDS,
  equity,
  maxPlayers,
  type Card,
  type EquityInput,
  type VariantId,
} from '../src/index.js';
import { referenceEquity, referenceWork } from './equity-reference.js';
import { cardsOf, mulberry32 } from './helpers.js';

/** Cards each player plays with: in pineapple the two kept after the discard. */
const kept = (variant: VariantId): number => VARIANTS[variant].holeCards - VARIANTS[variant].discards;

/** Evaluations of five cards bestHandFor makes for one hand on a full board. */
const COMBOS: Record<VariantId, number> = {
  texas: 21,
  'super-texas': 46,
  pineapple: 21,
  'omaha-4': 60,
  'omaha-5': 100,
  'omaha-4-double': 60,
  'omaha-5-double': 100,
};

const sharesOf = (result: { shares: Array<{ seat: number; share: number }> }): Record<number, number> =>
  Object.fromEntries(result.shares.map(({ seat, share }) => [seat, share]));

const total = (result: { shares: Array<{ share: number }> }): number =>
  result.shares.reduce((sum, { share }) => sum + share, 0);

function input(
  variant: VariantId,
  holes: Record<number, string>,
  boards: string[],
  dead = '',
): EquityInput {
  return {
    variant,
    players: Object.entries(holes).map(([seat, hole]) => ({ seat: Number(seat), hole: cardsOf(hole) })),
    boards: boards.map(cardsOf),
    ...(dead === '' ? {} : { dead: cardsOf(dead) }),
  };
}

function expectMatchesReference(situation: EquityInput, tolerance = 1e-9): void {
  const result = equity(situation, { seed: 1, method: 'exact' });
  const reference = referenceEquity(situation.variant, situation.players, situation.boards, situation.dead);
  expect(result.method).toBe('exact');
  for (const { seat, share } of result.shares) {
    expect(Math.abs(share - (reference.get(seat) as number)), `seat ${seat}`).toBeLessThanOrEqual(tolerance);
  }
}

const STREET_CARDS = { preflop: 0, flop: 3, turn: 4, river: 5 } as const;
type Street = keyof typeof STREET_CARDS;

interface Situation extends EquityInput {
  unknown: number;
}

/** A random spot of a game: hands of the players in it, the boards so far, maybe a hand that plays for nothing. */
function randomSituation(rand: () => number, variant: VariantId, street: Street, players: number, withDead: boolean): Situation | null {
  const spec = VARIANTS[variant];
  const deck = Array.from({ length: 52 }, (_, card) => card);
  for (let i = 51; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [deck[i], deck[j]] = [deck[j] as Card, deck[i] as Card];
  }
  const size = kept(variant);
  const deadCards = withDead ? size : 0;
  const boardCards = STREET_CARDS[street];
  const needed = players * size + deadCards + spec.boards * 5;
  if (needed > 52) return null;
  let next = 0;
  const take = (n: number): Card[] => {
    const cards = deck.slice(next, next + n);
    next += n;
    return cards;
  };
  const hands = Array.from({ length: players }, (_, i) => ({ seat: i + 1, hole: take(size) }));
  const dead = take(deadCards);
  const boards = Array.from({ length: spec.boards }, () => take(boardCards));
  return { variant, players: hands, boards, ...(withDead ? { dead } : {}), unknown: 52 - next };
}

describe('equity against the slow reference', () => {
  it('river, turn and flop by hand, every game, one board and two', () => {
    // Texas on the river: the board plays, a split.
    expectMatchesReference(input('texas', { 1: 'As Kd', 2: 'Qh Qc' }, ['2c 2d 2h 2s Ac']));
    // Texas on the turn and the flop.
    expectMatchesReference(input('texas', { 1: 'As Ad', 2: 'Kh Kd' }, ['Ks 7c 2d 9h']));
    expectMatchesReference(input('texas', { 1: 'Ah Kh', 2: 'Qs Qc', 3: '7d 8d' }, ['2h 9h Tc']));
    // Super texas: three cards, at most two of them play.
    expectMatchesReference(input('super-texas', { 1: 'Ah Kh Qh', 2: 'Js Jc 4d' }, ['2h 9h Tc']));
    // Pineapple after the discard: two cards each.
    expectMatchesReference(input('pineapple', { 1: 'Ah Kh', 2: 'Js Jc' }, ['2h 9h Tc 3c']));
    // Omaha: exactly two from the hand.
    expectMatchesReference(input('omaha-4', { 1: 'Ah Kh 2c 3d', 2: 'Js Jc Qs Qd' }, ['2h 9h Tc 4h']));
    expectMatchesReference(input('omaha-5', { 1: 'Ah Kh 2c 3d 4s', 2: 'Js Jc Qs Qd 5c', 3: '6h 7h 8c 8d 9s' }, ['2h 9h Tc 4h']));
    // Two boards on the turn and the river, filled together from the same deck.
    expectMatchesReference(input('omaha-4-double', { 1: 'Ah Kh 2c 3d', 2: 'Js Jc Qs Qd' }, ['2h 9h Tc 4h', '5s 6s 7c 8d']));
    expectMatchesReference(input('omaha-5-double', { 1: 'Ah Kh 2c 3d 4s', 2: 'Js Jc Qs Qd 5c' }, ['2h 9h Tc 4h Kc', '5s 6s 7c 8d 9d']));
  });

  it('two boards on the flop at a full table', () => {
    // 4-2 for ten and 5-2 for eight leave six unknown cards: 90 ways to finish both boards.
    const ten = input(
      'omaha-4-double',
      {
        1: 'As Ah Ad Ac', 2: 'Ks Kh Kd Kc', 3: 'Qs Qh Qd Qc', 4: 'Js Jh Jd Jc', 5: 'Ts Th Td Tc',
        6: '9s 9h 9d 9c', 7: '8s 8h 8d 8c', 8: '7s 7h 7d 7c', 9: '6s 6h 6d 6c', 10: '5s 5h 5d 5c',
      },
      ['4s 4h 4d', '3s 3h 3d'],
    );
    expectMatchesReference(ten);
    const eight = input(
      'omaha-5-double',
      {
        1: 'As Ah Ad Ac Ks', 2: 'Kh Kd Kc Qs Qh', 3: 'Qd Qc Js Jh Jd', 4: 'Jc Ts Th Td Tc',
        5: '9s 9h 9d 9c 8s', 6: '8h 8d 8c 7s 7h', 7: '7d 7c 6s 6h 6d', 8: '6c 5s 5h 5d 5c',
      },
      ['4s 4h 4d', '3s 3h 3d'],
    );
    expectMatchesReference(eight);
  });

  it('before the flop when the table is full enough to walk every board', () => {
    // Omaha 5 for nine leaves 7 cards: 21 boards. Omaha 4 for eleven leaves 8: 56.
    const nine = input(
      'omaha-5',
      {
        1: 'As Ah Ad Ac Ks', 2: 'Kh Kd Kc Qs Qh', 3: 'Qd Qc Js Jh Jd', 4: 'Jc Ts Th Td Tc',
        5: '9s 9h 9d 9c 8s', 6: '8h 8d 8c 7s 7h', 7: '7d 7c 6s 6h 6d', 8: '6c 5s 5h 5d 5c', 9: '4s 4h 4d 4c 3s',
      },
      [''],
    );
    expectMatchesReference(nine);
    const eleven = input(
      'omaha-4',
      {
        1: 'As Ah Ad Ac', 2: 'Ks Kh Kd Kc', 3: 'Qs Qh Qd Qc', 4: 'Js Jh Jd Jc', 5: 'Ts Th Td Tc', 6: '9s 9h 9d 9c',
        7: '8s 8h 8d 8c', 8: '7s 7h 7d 7c', 9: '6s 6h 6d 6c', 10: '5s 5h 5d 5c', 11: '4s 4h 4d 4c',
      },
      [''],
    );
    expectMatchesReference(eleven);
  });

  it('known cards of a hand that plays for nothing are out of the deck', () => {
    const withDead = input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc'], '3h 4h');
    expectMatchesReference(withDead);
    const without = equity(input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc']), { seed: 1 });
    // Two of the hearts are gone: the flush comes less often.
    expect(sharesOf(equity(withDead, { seed: 1 }))[1]).toBeLessThan(sharesOf(without)[1] as number);
  });

  it('random spots of all seven games on the river, the turn and the flop', () => {
    const rand = mulberry32(20261215);
    const streets: Street[] = ['river', 'turn', 'flop'];
    let checked = 0;
    const seen = new Set<string>();
    for (let attempt = 0; checked < 21 && attempt < 20000; attempt += 1) {
      const variant = VARIANT_IDS[checked % VARIANT_IDS.length] as VariantId;
      const street = streets[Math.floor(checked / VARIANT_IDS.length) % streets.length] as Street;
      const count = 2 + Math.floor(rand() * (maxPlayers(variant) - 1));
      const situation = randomSituation(rand, variant, street, count, rand() < 0.3);
      if (situation === null) continue;
      const work = referenceWork(situation.boards, situation.unknown) * count * VARIANTS[variant].boards * COMBOS[variant];
      if (work > 150_000) continue;
      expectMatchesReference(situation);
      seen.add(`${variant} ${street}`);
      checked += 1;
    }
    expect(checked).toBe(21);
    expect(seen.size).toBe(21);
  });
});

describe('equity: properties', () => {
  it('shares add up to 1 and stay within 0..1, every game and street, sampled or walked', () => {
    const rand = mulberry32(151226);
    const streets: Street[] = ['preflop', 'flop', 'turn', 'river'];
    let sampled = 0;
    let exact = 0;
    for (let k = 0; k < 84; k += 1) {
      const variant = VARIANT_IDS[k % VARIANT_IDS.length] as VariantId;
      const street = streets[Math.floor(k / VARIANT_IDS.length) % streets.length] as Street;
      const count = 2 + Math.floor(rand() * (Math.min(9, maxPlayers(variant)) - 1));
      const situation = randomSituation(rand, variant, street, count, rand() < 0.3);
      if (situation === null) continue;
      const result = equity(situation, { seed: k, runs: 20 });
      if (result.method === 'sample') sampled += 1;
      else exact += 1;
      expect(Math.abs(total(result) - 1)).toBeLessThan(1e-9);
      for (const { share } of result.shares) {
        expect(share).toBeGreaterThanOrEqual(0);
        expect(share).toBeLessThanOrEqual(1);
      }
      expect(result.shares.map(({ seat }) => seat)).toEqual(situation.players.map(({ seat }) => seat));
    }
    expect(sampled).toBeGreaterThan(40);
    expect(exact).toBeGreaterThan(15);
  });

  it('equal hands get equal shares: one hand in hearts, the other the same in diamonds', () => {
    const rand = mulberry32(777);
    const mirror = (card: Card): Card => (Math.floor(card / 13) === 2 ? card - 13 : card); // hearts to diamonds
    // Every game on the river and the turn; on the flop the games that are quick to walk.
    const spots: Array<[VariantId, Street]> = [
      ...VARIANT_IDS.flatMap((variant): Array<[VariantId, Street]> => [[variant, 'river'], [variant, 'turn']]),
      ['texas', 'flop'], ['super-texas', 'flop'], ['pineapple', 'flop'], ['omaha-4', 'flop'],
    ];
    for (const [variant, street] of spots) {
      const size = kept(variant);
      const hearts = Array.from({ length: 13 }, (_, rank) => 26 + rank).sort(() => rand() - 0.5);
      const blackCards = [...Array.from({ length: 13 }, (_, r) => r), ...Array.from({ length: 13 }, (_, r) => 39 + r)].sort(
        () => rand() - 0.5,
      );
      const first = hearts.slice(0, size);
      const second = first.map(mirror);
      const boards = Array.from({ length: VARIANTS[variant].boards }, (_, b) =>
        blackCards.slice(b * STREET_CARDS[street], (b + 1) * STREET_CARDS[street]),
      );
      const used = VARIANTS[variant].boards * STREET_CARDS[street];
      const third = blackCards.slice(used, used + size);
      const situation: EquityInput = {
        variant,
        players: [
          { seat: 1, hole: first },
          { seat: 2, hole: second },
          { seat: 3, hole: third },
        ],
        boards,
      };
      const result = equity(situation, { seed: 1, method: 'exact' });
      const shares = sharesOf(result);
      expect(shares[1], `${variant} ${street}`).toBe(shares[2]);
    }
  });

  it('a tie is shared: the board plays for everyone', () => {
    const result = equity(input('texas', { 1: '2c 3d', 2: '4h 5s', 3: '6c 7d' }, ['As Ks Qs Js Ts']), { seed: 0 });
    expect(sharesOf(result)).toEqual({ 1: 1 / 3, 2: 1 / 3, 3: 1 / 3 });
    // On two boards the halves are shared separately: trip aces take the first board,
    // and both hands make the same six-high straight on the second.
    const two = equity(
      input('omaha-4-double', { 1: 'As Ah 2c 3c', 2: 'Kd Kh 2d 3d' }, ['Ad 7h 8c 9s Jd', '4c 5d 6h Ts Qh']),
      { seed: 0 },
    );
    expect(sharesOf(two)).toEqual({ 1: 0.75, 2: 0.25 });
    expect(Math.abs(total(two) - 1)).toBeLessThan(1e-12);
  });

  it('sampling lands on the exact answer within five standard errors', () => {
    const cases = [
      input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc']),
      input('texas', { 1: 'Ah Kh', 2: 'Qs Qc', 3: '8d 7d' }, ['2h 9h Tc']),
      input('omaha-4-double', { 1: 'Ah Kh 2c 3d', 2: 'Js Jc Qs Qd' }, ['2h 9h Tc', '5s 6s 7c']),
    ];
    for (const situation of cases) {
      const exact = sharesOf(equity(situation, { seed: 1, method: 'exact' }));
      const sample = equity(situation, { seed: 2026, method: 'sample' });
      expect(sample.method).toBe('sample');
      expect(sample.runs).toBe(EQUITY_RUNS);
      const tolerance = 5 * (0.5 / Math.sqrt(EQUITY_RUNS * situation.boards.length));
      for (const { seat, share } of sample.shares) {
        expect(Math.abs(share - (exact[seat] as number)), `${situation.variant} seat ${seat}`).toBeLessThan(tolerance);
      }
    }
  });

  it('every unknown card can come: a hand only the last card of the deck saves', () => {
    // The aces need the ace of spades, the highest card there is: the ace of clubs is gone.
    const situation = input('texas', { 1: 'Ah Ad', 2: 'Kh Kd' }, ['Kc 7c 2d 9h'], 'Ac 3h');
    expect(sharesOf(equity(situation, { seed: 1 }))[1]).toBe(1 / 42);
    const sampled = sharesOf(equity(situation, { seed: 1, method: 'sample' }))[1] as number;
    expect(sampled).toBeGreaterThan(0);
    expect(Math.abs(sampled - 1 / 42)).toBeLessThan(5 * Math.sqrt((1 / 42) * (41 / 42) / EQUITY_RUNS));
  });

  it('the sample depends on the seed and on nothing else', () => {
    const situation = input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['']);
    const a = equity(situation, { seed: 5, runs: 300 });
    const b = equity(situation, { seed: 5, runs: 300 });
    const c = equity(situation, { seed: 6, runs: 300 });
    expect(a).toEqual(b);
    expect(a.shares).not.toEqual(c.shares);
    // Walking every board needs no seed.
    const flop = input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc']);
    expect(equity(flop, { seed: 1 })).toEqual(equity(flop, { seed: 99 }));
  });
});

describe('equity: exact or sampled', () => {
  it(`walks every board when there are at most ${EQUITY_RUNS} ways to finish it, otherwise samples`, () => {
    const flop = input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc']);
    // 45 unknown cards, two to come: 990 ways.
    expect(equity(flop, { seed: 1 })).toMatchObject({ method: 'exact', runs: 990 });
    expect(equity(flop, { seed: 1, runs: 989 })).toMatchObject({ method: 'sample', runs: 989 });
    expect(equity(flop, { seed: 1, runs: 990 })).toMatchObject({ method: 'exact', runs: 990 });
    const turn = input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc 3d']);
    expect(equity(turn, { seed: 1 })).toMatchObject({ method: 'exact', runs: 44 });
    const river = input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc 3d 4d']);
    expect(equity(river, { seed: 1 })).toMatchObject({ method: 'exact', runs: 1, shares: [{ seat: 1, share: 0 }, { seat: 2, share: 1 }] });
    const preflop = input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['']);
    expect(equity(preflop, { seed: 1 })).toMatchObject({ method: 'sample', runs: EQUITY_RUNS });
  });

  it('the heaviest spot walked exactly: omaha 5 on two boards, all in on the flop, four players', () => {
    const situation = input(
      'omaha-5-double',
      { 1: 'As Ah Kd Qc 2s', 2: 'Ks Kh 9d 8c 7s', 3: 'Qs Qh Jd Tc 3s', 4: 'Js Jh Td 9c 4s' },
      ['2h 5d 6c', '3h 7d 8h'],
    );
    const result = equity(situation, { seed: 1 });
    // 52 - 20 - 6 = 26 unknown cards, two to come on each board.
    expect(result).toMatchObject({ method: 'exact', runs: 325 });
    expect(Math.abs(total(result) - 1)).toBeLessThan(1e-9);
  });
});

describe('equity: what it refuses', () => {
  const ok = input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc']);
  const bad = (situation: unknown, options: unknown = { seed: 1 }): (() => unknown) => () =>
    equity(situation as EquityInput, options as { seed: number });

  it('bad games, hands and boards', () => {
    expect(bad({ ...ok, variant: 'stud' })).toThrow(RangeError);
    expect(bad({ ...ok, players: [ok.players[0]] })).toThrow(/two players/);
    expect(bad({ ...ok, players: [ok.players[0], { ...ok.players[1], seat: 1 }] })).toThrow(/twice/);
    expect(bad(input('pineapple', { 1: 'Ah Kh 2c', 2: 'Qs Qc 3c' }, ['2h 9h Tc']))).toThrow(/2 cards/);
    expect(bad(input('omaha-4', { 1: 'Ah Kh 2c', 2: 'Qs Qc 3c 3d' }, ['2h 9h Tc']))).toThrow(/4 cards/);
    expect(bad({ ...ok, boards: [] })).toThrow(/board/);
    expect(bad(input('omaha-4-double', { 1: 'Ah Kh 2c 3d', 2: 'Js Jc Qs Qd' }, ['2h 9h Tc']))).toThrow(/board/);
    expect(bad(input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h']))).toThrow(/0, 3, 4 or 5/);
    expect(bad(input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc 3c 4c 5c']))).toThrow(/0, 3, 4 or 5/);
    expect(bad(input('texas', { 1: 'Ah Kh', 2: 'Ah Qc' }, ['2h 9h Tc']))).toThrow(/twice/);
    expect(bad(input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Kh']))).toThrow(/twice/);
    expect(bad(input('texas', { 1: 'Ah Kh', 2: 'Qs Qc' }, ['2h 9h Tc'], 'Tc 3d'))).toThrow(/twice/);
    expect(bad({ ...ok, dead: [52] })).toThrow(/card/);
    expect(bad({ ...ok, dead: [-1] })).toThrow(/card/);
    // Both boards of a hand always have the same cards out.
    expect(bad(input('omaha-4-double', { 1: 'Ah Kh 2c 3d', 2: 'Js Jc Qs Qd' }, ['2h 9h Tc', '5s 6s 7c 8d']))).toThrow(/same/);
    expect(bad({ ...ok, players: [{ seat: 1, hole: [52, 3] }, ok.players[1]] })).toThrow(/card/);
    expect(bad({ ...ok, players: [{ seat: 1.5, hole: [1, 3] }, ok.players[1]] })).toThrow(/seat/);
    expect(bad({ ...ok, players: [{ seat: 1, hole: 'Ah Kh' }, ok.players[1]] })).toThrow(/list of cards/);
  });

  it('more cards to come than the deck has left', () => {
    // 23 texas hands leave 6 cards; with a dead hand 4, and a board needs 5.
    const holes: Record<number, string> = {};
    const cards: Card[] = Array.from({ length: 48 }, (_, card) => card);
    for (let p = 0; p < 23; p += 1) holes[p + 1] = `${cardName(cards[2 * p] as Card)} ${cardName(cards[2 * p + 1] as Card)}`;
    expect(bad(input('texas', holes, [''], `${cardName(46)} ${cardName(47)}`))).toThrow(/cards/);
  });

  it('bad options', () => {
    expect(bad(ok, {})).toThrow(/seed/);
    expect(bad(ok, { seed: -1 })).toThrow(/seed/);
    expect(bad(ok, { seed: 2 ** 32 })).toThrow(/seed/);
    expect(bad(ok, { seed: 1.5 })).toThrow(/seed/);
    expect(bad(ok, { seed: 1, runs: 0 })).toThrow(/runs/);
    expect(bad(ok, { seed: 1, runs: 2.5 })).toThrow(/runs/);
    expect(bad(ok, { seed: 1, method: 'guess' })).toThrow(/method/);
  });
});

function cardName(card: Card): string {
  return `${'23456789TJQKA'[card % 13]}${'cdhs'[Math.floor(card / 13)]}`;
}
