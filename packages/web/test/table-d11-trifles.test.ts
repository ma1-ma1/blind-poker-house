/**
 * Stage D11, point 5: three small things from the same screenshots. My hand keeps its names after a fold — what it would
 * have made, on a dark ribbon in grey, to me alone; a reaction stays on the sender's plate for 6 s; the bar of the turn's
 * time has two colours — the time of the turn, and what was added to it.
 */
import { describe, expect, it } from 'vitest';
import { handLines, lineClass, lineText, runoutLines } from '../src/table/showdown.js';
import { REACTION_MS, liveReactions, turnParts } from '../src/table/state.js';
import type { HandView } from '../src/table/types.js';
import { done, hand, view } from './fixtures.js';

const texts = (lines: ReturnType<typeof handLines>) => lines.map(lineText);

describe('the names of my hand after I folded', () => {
  /** Texas on the turn: I (Аня, seat 1) folded A♠ 10♦ on the flop; Боб and Кэт play on. */
  const folded = (over: Partial<HandView> = {}): HandView =>
    hand({
      street: 'turn',
      toAct: 4,
      legal: null,
      boards: [['Ad', 'Th', '7c', '4s']],
      seats: hand().seats.map((seat) => (seat.seat === 1 ? { ...seat, folded: true } : seat)),
      ...over,
    });

  it('stay under my cards, in grey on a dark ribbon: what the hand would have made', () => {
    const lines = handLines(view({ hand: folded() }), 1, null);
    expect(texts(lines)).toEqual(['TWO PAIR (A)']);
    expect(lines.map((line) => line.state)).toEqual(['out']);
    expect(lines.map(lineClass)).toEqual(['tag-out']);
  });

  it('follow the board as it comes', () => {
    expect(texts(handLines(view({ hand: folded({ boards: [['Ad', 'Th', '7c', '4s', 'Ts']] }) }), 1, null))).toEqual(['FULL HOUSE (10, A)']);
    // Before the flop there is nothing to name.
    expect(handLines(view({ hand: folded({ street: 'preflop', boards: [[]] }) }), 1, null)).toEqual([]);
  });

  it('a line for each of two boards', () => {
    const two = folded({ variant: 'omaha-4-double', boards: [['Kd', 'Kh', '7c'], ['Qs', 'Js', 'Tc']], seats: hand().seats.map((seat) => (seat.seat === 1 ? { ...seat, folded: true, cards: ['As', 'Kc', '5d', '6h'] } : seat)) });
    const lines = handLines(view({ hand: two }), 1, null);
    expect(texts(lines)).toEqual(['1 · THREE OF A KIND (K)', '2 · STRAIGHT (A)']);
    expect(lines.map((line) => line.state)).toEqual(['out', 'out']);
  });

  it('to me alone: the cards another player threw away are seen by nobody, and named for nobody', () => {
    // Кэт sees the same hand: my seat has no cards in her view.
    const hers = view({ hand: folded({ seats: folded().seats.map((seat) => (seat.seat === 1 ? { ...seat, cards: null } : seat)) }) }, 'cat');
    expect(handLines(hers, 1, null)).toEqual([]);
    // And I see nothing at the seat of another who folded.
    const mine = view({ hand: folded({ seats: folded().seats.map((seat) => (seat.seat === 6 ? { ...seat, folded: true } : seat)) }) });
    expect(handLines(mine, 6, null)).toEqual([]);
  });

  it('at the end of the hand they stay grey: a fold neither won nor lost a board', () => {
    const over = done({ seats: done().seats.map((seat) => (seat.seat === 1 ? { ...seat, folded: true, allIn: false } : seat)), result: { ...done().result!, shown: [4], hands: done().result!.hands.filter((one) => one.seat !== 1) } });
    const lines = handLines(view({ hand: over }), 1, null);
    expect(texts(lines)).toEqual(['PAIR (K)']);
    expect(lines.map((line) => line.state)).toEqual(['out']);
    // A pot taken with no showdown: the same.
    const quiet = { ...over, result: { ...over.result!, wonByFold: true, hands: [] } };
    expect(handLines(view({ hand: quiet }), 1, null).map((line) => line.state)).toEqual(['out']);
  });

  it('in the show of an all-in: by the cards that are out at the step, with no percent', () => {
    // Боб and Кэт all in before the flop, I folded: the board comes a street at a time.
    const allIn = done({
      seats: done().seats.map((seat) => (seat.seat === 1 ? { ...seat, folded: true, allIn: false } : seat.seat === 6 ? { ...seat, folded: false, allIn: true, cards: ['9s', '9h'] } : seat)),
      history: [
        { street: 'preflop', seat: 4, type: 'raise', amount: 200, to: 200, allIn: true },
        { street: 'preflop', seat: 6, type: 'call', amount: 200, to: 200, allIn: true },
        { street: 'preflop', seat: 1, type: 'fold', amount: 0, to: 0, allIn: false },
      ],
    });
    const v = view({ hand: allIn });
    // Step 0: no board yet — nothing to name. Step 1: the flop K♦ K♥ 7♣.
    expect(runoutLines(v, 0, null)[1]).toBeUndefined();
    const flop = runoutLines(v, 1, null)[1]!;
    expect(texts(flop)).toEqual(['PAIR (K)']);
    expect(flop.map((line) => [line.percent, line.state])).toEqual([[null, 'out']]);
  });
});

describe('a reaction on the plate', () => {
  it('stays 6 s', () => {
    expect(REACTION_MS).toBe(6000);
    const one = { seat: 4, emoji: '👍', at: 1000 };
    expect(liveReactions([one], 6999)).toEqual([one]);
    expect(liveReactions([one], 7000)).toEqual([]);
  });

  it('a new one takes the place of the old one of the same seat', () => {
    const list = [{ seat: 4, emoji: '👍', at: 1000 }, { seat: 6, emoji: '😂', at: 1500 }, { seat: 4, emoji: '🔥', at: 2000 }];
    expect(liveReactions(list, 2500).map((one) => `${one.seat}${one.emoji}`)).toEqual(['6😂', '4🔥']);
  });
});

describe('the bar of the turn in two colours', () => {
  // The fixture's table: 25 s to act, of which the last 5 are added by the table itself; 20 s more for chips.
  const at = (left: number, bought = false) => turnParts(view({ serverTime: 0, hand: hand({ turnDeadline: left, timeBought: bought ? 1 : null }) }), 0);

  it('the time of the turn is green and runs out first; what the table adds stands left of it', () => {
    // The whole bar is 25 s: 20 of the turn, 5 added.
    expect(at(25_000)).toEqual({ added: 0.2, turn: 0.8 });
    expect(at(15_000)).toEqual({ added: 0.2, turn: 0.4 });
    // The turn's own time is out: the added runs.
    expect(at(5_000)).toEqual({ added: 0.2, turn: 0 });
    expect(at(2_500)).toEqual({ added: 0.1, turn: 0 });
    expect(at(0)).toEqual({ added: 0, turn: 0 });
  });

  it('time bought for chips is added too: 20 s more at the left', () => {
    // The whole bar is 45 s: 20 of the turn, 25 added.
    const whole = at(45_000, true)!;
    expect(whole.added).toBeCloseTo(25 / 45, 5);
    expect(whole.turn).toBeCloseTo(20 / 45, 5);
    const late = at(10_000, true)!;
    expect(late.turn).toBe(0);
    expect(late.added).toBeCloseTo(10 / 45, 5);
  });

  it('nothing outside a turn', () => {
    expect(turnParts(view({ hand: hand({ turnDeadline: null }) }), 0)).toBeNull();
    expect(turnParts(view({ hand: null }), 0)).toBeNull();
  });
});

describe('a phone does not write whose turn it is (stage D11, 10): the white plate with the bar says it', () => {
  // Боб (seat 4) is to act; I am Аня.
  const his = view({ hand: hand({ toAct: 4, legal: null }) });

  it('another player to act: the line is empty on a phone, upright and on its side; a laptop has it as before', async () => {
    const { zoneStatus } = await import('../src/table/state.js');
    expect(zoneStatus(his, 'laptop')).toEqual({ text: 'Ходит Боб', clock: true });
    expect(zoneStatus(his, 'phone')).toEqual({ text: '', clock: false });
    expect(zoneStatus(his, 'side')).toEqual({ text: '', clock: false });
  });

  it('everything else stays on a phone: waiting for players, a pause with no keys, a discard, Run it twice, the choice of a game', async () => {
    const { zoneStatus, statusLine } = await import('../src/table/state.js');
    const others = [
      view({ hand: null, running: false }),
      view({ hand: null, paused: true }),
      view({ hand: hand({ phase: 'discard', toAct: null, legal: null, pending: [4] }) }),
      view({ hand: hand({ phase: 'run-it-twice', toAct: null, legal: null, pending: [4] }) }),
      view({ hand: null, choosing: { chooser: 4, options: ['texas', 'omaha-4'], fallback: 'texas', deadline: 30_000 } }),
    ];
    for (const one of others) {
      expect(statusLine(one)).not.toBe('');
      expect(zoneStatus(one, 'phone').text, statusLine(one)).toBe(statusLine(one));
    }
  });
});

describe('a phone: the names of a hand are one block (stage D11, 12)', () => {
  const line = (board: number | null, words: string | null, percent: number | null = null) => ({ board, percent, leader: false, words, state: 'now' as const });

  it('its rows are as wide as the longest name; the board is a label at the left, not "1 · " in the words', async () => {
    const { tagBlock, lineEm } = await import('../src/table/showdown.js');
    const two = tagBlock([line(0, 'THREE OF A KIND (6)'), line(1, 'STRAIGHT (A)')]);
    // The longest words alone, without the number of the board.
    expect(two?.em).toBeGreaterThan(8);
    expect(two?.em).toBeLessThan(lineEm(line(0, 'THREE OF A KIND (6)')));
    expect(two?.label).toBe(14);
    // One board: no label.
    expect(tagBlock([line(null, 'PAIR (K)')])).toMatchObject({ label: 0 });
    expect(tagBlock([])).toBeNull();
  });

  it('in the show of an all-in the percent of the board stands in the place of the label, and needs more room', async () => {
    const { tagBlock } = await import('../src/table/showdown.js');
    expect(tagBlock([line(0, 'PAIR (A)', 22), line(1, 'FLUSH (K)', 100)])).toMatchObject({ label: 30 });
    // Before the flop: the percent alone.
    expect(tagBlock([line(null, null, 48)])).toMatchObject({ label: 30, em: 0 });
  });

  it('the longest name there is fits my plate at 8 px: three quarters of 164 px', async () => {
    const { tagBlock } = await import('../src/table/showdown.js');
    for (const words of ['THREE OF A KIND (10)', 'STRAIGHT FLUSH (10)', 'FULL HOUSE (10, 10)', 'FOUR OF A KIND (10)']) {
      const block = tagBlock([line(0, words), line(1, 'PAIR (2)')])!;
      expect(block.label + 5 + block.em * 8, words).toBeLessThanOrEqual(164 * 0.75);
    }
  });
});
