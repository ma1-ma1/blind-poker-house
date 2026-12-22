import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cardToString,
  dealLayout,
  dealOrder,
  deriveDeck,
  fromHex,
  secondRunBoard,
  type VariantId,
} from '@bph/engine';
import {
  verifyHand,
  verifyReveal,
  type HandReport,
  type ProblemCode,
  type RevealFile,
  type RevealHand,
} from '../src/index.js';

const example = JSON.parse(
  readFileSync(new URL('../examples/reveal-example.json', import.meta.url), 'utf8'),
) as RevealFile;

/** A fresh copy of one hand of the example, by hand number. */
const handNo = (no: number): RevealHand => {
  const hand = example.hands.find((entry) => entry.handNo === no);
  if (hand === undefined) throw new Error(`no hand ${no} in the example`);
  return structuredClone(hand);
};

const check = (hand: unknown): Promise<HandReport> => verifyHand(example.tableId, hand);
const codes = (report: HandReport): ProblemCode[] => report.problems.map((problem) => problem.code);

/** Changes the first hex digit, keeping the string well-formed. */
const tweakHex = (hex: string): string => (hex.startsWith('0') ? '1' : '0') + hex.slice(1);

describe('the example file', () => {
  it('verifies', async () => {
    const report = await verifyReveal(example);
    expect(report.problems).toEqual([]);
    expect(report.hands.map((hand) => hand.problems)).toEqual([[], [], [], [], [], []]);
    expect(report.ok).toBe(true);
    expect(report.tableId).toBe('demo-table-1');
  });

  it('reports who was dealt in what order and whose keys counted', async () => {
    const report = await verifyReveal(example);
    const [first, , , fourth, fifth] = report.hands as [
      HandReport,
      HandReport,
      HandReport,
      HandReport,
      HandReport,
    ];
    expect(first.dealOrder).toEqual([5, 8, 9, 2]);
    expect(first.keySeats).toEqual([2, 5, 8, 9]);
    expect(fourth.voidedAttempts).toBe(1);
    expect(fourth.keySeats).toEqual([2, 8, 9]);
    expect(fifth.keySeats).toEqual([2, 5, 9]);
    expect(fifth.seatsWithoutKey).toEqual([8]);
  });

  it('gives back a full deck for every hand', async () => {
    const report = await verifyReveal(example);
    for (const hand of report.hands) {
      expect(new Set(hand.deck).size).toBe(52);
    }
  });

  it('is exactly what the engine deals from the same secrets', async () => {
    const report = await verifyReveal(example);
    example.hands.forEach((hand, index) => {
      const variant = hand.variant as VariantId;
      const deck = deriveDeck({
        serverSecret: fromHex(hand.serverSecret),
        tableId: example.tableId,
        handNo: hand.handNo,
        variant,
        keys: Object.entries(hand.keys).map(([seat, key]) => ({ seat: Number(seat), key: fromHex(key) })),
      }).map(cardToString);
      expect(report.hands[index]?.deck).toEqual(deck);

      const order = dealOrder(hand.seats, hand.button);
      expect(report.hands[index]?.dealOrder).toEqual(order);
      const layout = dealLayout(variant, order.length);
      order.forEach((seat, position) => {
        expect(hand.hole[String(seat)]).toEqual((layout.hole[position] ?? []).map((i) => deck[i]));
      });
      hand.boards.forEach((board, b) => {
        expect(board).toEqual((layout.boards[b] ?? []).slice(0, board.length).map((i) => deck[i]));
      });
      if (hand.secondRun !== undefined) {
        const fresh = secondRunBoard(variant, order.length, hand.secondRun.from).slice(-hand.secondRun.cards.length);
        expect(hand.secondRun.cards).toEqual(fresh.map((i) => deck[i]));
      }
    });
  });

  it('covers the cases the format has to carry', () => {
    const byNo = (no: number): RevealHand => handNo(no);
    expect(byNo(2).boards).toHaveLength(2);
    expect(byNo(3).boards[0]).toHaveLength(3);
    expect(byNo(4).voided).toHaveLength(1);
    expect(byNo(5).secondRun?.from).toBe('flop');
    expect(byNo(6).boards).toEqual([[]]);
  });
});

describe('D7: a secret that does not match its commitment fails the hand', () => {
  it('server secret changed', async () => {
    const hand = handNo(1);
    hand.serverSecret = tweakHex(hand.serverSecret);
    const report = await check(hand);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain('server-commitment-mismatch');
  });

  it('server commitment changed', async () => {
    const hand = handNo(1);
    hand.serverCommitment = tweakHex(hand.serverCommitment);
    const report = await check(hand);
    expect(report.ok).toBe(false);
    expect(codes(report)).toEqual(['server-commitment-mismatch']);
  });

  it('player key changed', async () => {
    const hand = handNo(1);
    hand.keys['5'] = tweakHex(hand.keys['5'] as string);
    const report = await check(hand);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain('key-commitment-mismatch');
    // The deck depends on the key, so the published cards no longer match either.
    expect(codes(report)).toContain('hole-mismatch');
  });

  it('player commitment changed', async () => {
    const hand = handNo(1);
    hand.commitments['5'] = tweakHex(hand.commitments['5'] as string);
    expect(codes(await check(hand))).toEqual(['key-commitment-mismatch']);
  });

  it('uppercase hex is the same secret', async () => {
    const hand = handNo(1);
    hand.serverSecret = hand.serverSecret.toUpperCase();
    hand.keys['5'] = (hand.keys['5'] as string).toUpperCase();
    expect((await check(hand)).ok).toBe(true);
  });
});

describe('the set of keys', () => {
  it('a committed key that was never revealed', async () => {
    const hand = handNo(1);
    delete hand.keys['8'];
    const report = await check(hand);
    expect(codes(report)).toEqual(['key-missing']);
    expect(report.deck).toBeNull();
  });

  it('a key published without a commitment', async () => {
    const hand = handNo(5);
    hand.keys['8'] = hand.serverSecret;
    expect(codes(await check(hand))).toEqual(['key-without-commitment']);
  });

  it('a commitment from a seat that is not in the hand', async () => {
    const hand = handNo(1);
    hand.seats = hand.seats.filter((seat) => seat !== 9);
    delete hand.hole['9'];
    expect(codes(await check(hand))).toContain('commitment-outside-hand');
  });

  it('a hand dealt with no player key at all', async () => {
    const hand = handNo(1);
    hand.commitments = {};
    hand.keys = {};
    const report = await check(hand);
    expect(codes(report)).toEqual(['no-player-keys']);
    expect(report.deck).toBeNull();
    expect(report.seatsWithoutKey).toEqual([2, 5, 8, 9]);
  });

  it('one player key is enough', async () => {
    // Hand 5 is dealt to four seats with three keys; the rule asks for at least one.
    expect((await check(handNo(5))).keySeats.length).toBeGreaterThanOrEqual(1);
    expect((await check(handNo(5))).ok).toBe(true);
  });

  it('dropping a key from the set gives another deck', async () => {
    const hand = handNo(1);
    delete hand.keys['8'];
    delete hand.commitments['8'];
    const report = await check(hand);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain('hole-mismatch');
  });
});

describe('published cards against the deck', () => {
  it('two cards of one player swapped', async () => {
    const hand = handNo(1);
    hand.hole['5'] = [...(hand.hole['5'] as string[])].reverse();
    expect(codes(await check(hand))).toEqual(['hole-mismatch']);
  });

  it('two players swapped', async () => {
    const hand = handNo(1);
    [hand.hole['5'], hand.hole['8']] = [hand.hole['8'] as string[], hand.hole['5'] as string[]];
    expect(codes(await check(hand))).toEqual(['hole-mismatch', 'hole-mismatch']);
  });

  it('a player without cards in the file', async () => {
    const hand = handNo(1);
    delete hand.hole['9'];
    expect(codes(await check(hand))).toEqual(['hole-mismatch']);
  });

  it('cards for a seat that was not dealt in', async () => {
    const hand = handNo(1);
    hand.hole['4'] = ['2c', '3c'];
    expect(codes(await check(hand))).toEqual(['hole-mismatch']);
  });

  it('a different button means a different deal order', async () => {
    const hand = handNo(1);
    hand.button = 5;
    const report = await check(hand);
    expect(report.dealOrder).toEqual([8, 9, 2, 5]);
    expect(codes(report)).toContain('hole-mismatch');
  });

  it('the order of the seats list itself does not matter', async () => {
    const hand = handNo(1);
    hand.seats = [...hand.seats].reverse();
    expect((await check(hand)).ok).toBe(true);
  });

  it('another hand number means another deck', async () => {
    const hand = handNo(1);
    hand.handNo = 7;
    expect(codes(await check(hand))).toContain('hole-mismatch');
  });

  it('another table means another deck', async () => {
    const report = await verifyReveal({ ...structuredClone(example), tableId: 'demo-table-2' });
    expect(report.ok).toBe(false);
    expect(report.hands.every((hand) => !hand.ok)).toBe(true);
  });

  it('another game means another deck', async () => {
    const hand = handNo(1);
    hand.variant = 'super-texas';
    expect(codes(await check(hand))).toContain('hole-mismatch');
  });

  it('a board card replaced', async () => {
    const hand = handNo(1);
    const board = hand.boards[0] as string[];
    board[4] = board[4] === '2c' ? '3c' : '2c';
    expect(codes(await check(hand))).toEqual(['board-mismatch']);
  });

  it('a board cut in the middle of the flop', async () => {
    const hand = handNo(1);
    hand.boards = [(hand.boards[0] as string[]).slice(0, 2)];
    expect(codes(await check(hand))).toEqual(['board-mismatch']);
  });

  it('a shorter board is fine: the hand simply ended earlier', async () => {
    const hand = handNo(1);
    hand.boards = [(hand.boards[0] as string[]).slice(0, 4)];
    expect((await check(hand)).ok).toBe(true);
  });

  it('the wrong number of boards', async () => {
    const hand = handNo(2);
    hand.boards = [hand.boards[0] as string[]];
    expect(codes(await check(hand))).toEqual(['board-mismatch']);
  });

  it('the two boards swapped', async () => {
    const hand = handNo(2);
    hand.boards = [hand.boards[1] as string[], hand.boards[0] as string[]];
    expect(codes(await check(hand))).toEqual(['board-mismatch', 'board-mismatch']);
  });
});

describe('run it twice', () => {
  it('second run cards replaced', async () => {
    const hand = handNo(5);
    hand.secondRun = { from: 'flop', cards: [...(hand.secondRun?.cards ?? [])].reverse() };
    expect(codes(await check(hand))).toEqual(['second-run-mismatch']);
  });

  it('the wrong number of new cards for the street', async () => {
    const hand = handNo(5);
    hand.secondRun = { from: 'turn', cards: hand.secondRun?.cards ?? [] };
    expect(codes(await check(hand))).toEqual(['second-run-mismatch']);
  });

  it('a second run without a complete first board', async () => {
    const hand = handNo(5);
    hand.boards = [(hand.boards[0] as string[]).slice(0, 4)];
    expect(codes(await check(hand))).toEqual(['second-run-mismatch']);
  });

  it('a second run on two boards', async () => {
    const hand = handNo(2);
    hand.secondRun = { from: 'turn', cards: ['2c'] };
    expect(codes(await check(hand))).toEqual(['second-run-mismatch']);
  });
});

describe('voided attempts', () => {
  it('an attempt voided although every key was revealed', async () => {
    const hand = handNo(4);
    const [attempt] = hand.voided ?? [];
    if (attempt === undefined) throw new Error('hand 4 should carry a voided attempt');
    // Seat 5 is the one that did not reveal. Without its commitment nothing was missing.
    delete attempt.commitments['5'];
    expect(codes(await check(hand))).toEqual(['voided-without-cause']);
  });

  it('one hand checked by itself: its own attempt twice, and itself as a voided attempt', async () => {
    const hand = handNo(4);
    const [attempt] = hand.voided ?? [];
    if (attempt === undefined) throw new Error('hand 4 should carry a voided attempt');
    hand.voided = [attempt, structuredClone(attempt)];
    const twice = await check(hand);
    expect(codes(twice)).toEqual(['duplicate-attempt']);
    expect(twice.withheld).toEqual([5]);
    hand.voided = [{ serverCommitment: hand.serverCommitment, serverSecret: hand.serverSecret, commitments: hand.commitments, keys: hand.keys }];
    expect(codes(await check(hand))).toEqual(['duplicate-attempt', 'voided-without-cause']);
  });

  it('a voided attempt with the wrong server secret', async () => {
    const hand = handNo(4);
    const [attempt] = hand.voided ?? [];
    if (attempt === undefined) throw new Error('hand 4 should carry a voided attempt');
    attempt.serverSecret = tweakHex(attempt.serverSecret);
    expect(codes(await check(hand))).toEqual(['server-commitment-mismatch']);
  });

  it('an attempt with no commitments at all is rightly not played', async () => {
    const hand = handNo(4);
    const [attempt] = hand.voided ?? [];
    if (attempt === undefined) throw new Error('hand 4 should carry a voided attempt');
    attempt.commitments = {};
    attempt.keys = {};
    expect((await check(hand)).ok).toBe(true);
  });

  it('a revealed key that does not match is a valid reason to void', async () => {
    const hand = handNo(4);
    const [attempt] = hand.voided ?? [];
    if (attempt === undefined) throw new Error('hand 4 should carry a voided attempt');
    attempt.keys['5'] = attempt.serverSecret;
    expect((await check(hand)).ok).toBe(true);
  });
});

describe('games and capacity', () => {
  it('an unknown game', async () => {
    const hand = handNo(1);
    hand.variant = 'constructor';
    expect(codes(await check(hand))).toEqual(['unknown-variant']);
  });

  it('5-2 does not fit nine players', async () => {
    const hand = handNo(2);
    hand.seats = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const report = await check(hand);
    expect(codes(report)).toEqual(['deck-capacity']);
    expect(report.deck).toBeNull();
  });
});

describe('malformed files never throw and never pass', () => {
  const broken: Array<[string, (hand: Record<string, unknown>) => void]> = [
    ['handNo is zero', (hand) => (hand.handNo = 0)],
    ['handNo is text', (hand) => (hand.handNo = '1')],
    ['variant is missing', (hand) => delete hand.variant],
    ['button is negative', (hand) => (hand.button = -1)],
    ['seats repeat', (hand) => (hand.seats = [2, 2, 5])],
    ['a single seat', (hand) => (hand.seats = [2])],
    ['secret is too short', (hand) => (hand.serverSecret = 'abcd')],
    ['secret is not hex', (hand) => (hand.serverSecret = 'z'.repeat(64))],
    ['commitment is missing', (hand) => delete hand.serverCommitment],
    ['keys is a list', (hand) => (hand.keys = [])],
    ['a seat written with a leading zero', (hand) => (hand.keys = { '02': 'a'.repeat(64) })],
    ['a key that is not hex', (hand) => (hand.keys = { '2': 'hello' })],
    ['a card that does not exist', (hand) => (hand.hole = { '2': ['1s', 'Ax'] })],
    ['hole is null', (hand) => (hand.hole = null)],
    ['boards is not a list of lists', (hand) => (hand.boards = ['As'])],
    ['secondRun without a street', (hand) => (hand.secondRun = { cards: ['As'] })],
    ['voided is not a list', (hand) => (hand.voided = {})],
    ['a voided attempt without keys', (hand) => (hand.voided = [{ serverSecret: 'a'.repeat(64) }])],
  ];

  it.each(broken)('%s', async (_, damage) => {
    const hand = handNo(1) as unknown as Record<string, unknown>;
    damage(hand);
    const report = await check(hand);
    expect(report.ok).toBe(false);
    expect(new Set(codes(report))).toEqual(new Set(['bad-format']));
    expect(report.deck).toBeNull();
  });

  it('a hand that is not an object', async () => {
    for (const hand of [null, 5, 'hand', []]) {
      expect(codes(await check(hand))).toEqual(['bad-format']);
    }
  });

  it('a seat named __proto__', async () => {
    const hand = JSON.parse(
      JSON.stringify(handNo(1)).replace('"commitments":{', '"commitments":{"__proto__":"00",'),
    ) as unknown;
    expect(codes(await check(hand))).toEqual(['bad-format']);
  });

  it('a file that is not a reveal file', async () => {
    for (const file of [null, [], 'text', {}, { format: 'bph-reveal-v2', tableId: 't', hands: [] }]) {
      const report = await verifyReveal(file);
      expect(report.ok).toBe(false);
      expect(report.problems.length).toBeGreaterThan(0);
    }
  });

  it('a table id that could not have been used', async () => {
    const report = await verifyReveal({ ...structuredClone(example), tableId: 'a|b' });
    expect(report.ok).toBe(false);
    expect(report.problems.map((problem) => problem.code)).toEqual(['bad-format']);
  });

  it('the same hand number twice', async () => {
    const file = structuredClone(example);
    file.hands.push(structuredClone(file.hands[0] as RevealHand));
    const report = await verifyReveal(file);
    expect(report.ok).toBe(false);
    expect(codes(report.hands.at(-1) as HandReport)).toEqual(['duplicate-hand']);
    expect(report.hands[0]?.ok).toBe(true);
  });

  it('one bad hand does not hide the good ones', async () => {
    const file = structuredClone(example);
    (file.hands[2] as RevealHand).serverCommitment = tweakHex((file.hands[2] as RevealHand).serverCommitment);
    const report = await verifyReveal(file);
    expect(report.ok).toBe(false);
    expect(report.hands.map((hand) => hand.ok)).toEqual([true, true, false, true, true, true]);
  });
});
