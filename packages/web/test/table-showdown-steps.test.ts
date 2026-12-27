/**
 * The end of a hand a board at a time (stage D10, 1). Aleksandr, 27.12.2026: on two boards it was not clear who won what.
 */
import { describe, expect, it } from 'vitest';
import { CONFIG, Harness } from '../../engine/test/table-harness.js';
import { VARIANTS, type VariantId } from '../../engine/src/index.js';
import { boardShows, boardStep, plaqueWords, resultRows, stepMarks, stepWord } from '../src/table/showdown.js';
import { boardRows, chips, handPauseMs, showdownMarks } from '../src/table/state.js';
import type { HandView, TableView } from '../src/table/types.js';
import { done, hand, view } from './fixtures.js';

type Played = { category: string; cards: string[] };
const five = (category: string, cards: string): Played => ({ category, cards: cards.split(' ') });

/** 5-2 on two boards: Боб (4), Аня (1), Кэт (6), all in for the sums given; what each has on each board. */
function two(over: { pots: NonNullable<HandView['result']>['pots']; hands: Record<number, [Played, Played]>; paid?: Record<number, number>; hole: Record<number, string> } & Partial<HandView>): HandView {
  const { pots, hands, hole, paid = {}, ...rest } = over;
  return done({
    variant: 'omaha-4-double',
    boards: [
      ['Kd', 'Kh', '7c', '4s', '2d'],
      ['Qs', 'Js', 'Tc', '3h', '2c'],
    ],
    seats: done().seats.map((seat) => ({ ...seat, committed: paid[seat.seat] ?? 200, folded: hole[seat.seat] === undefined, cards: hole[seat.seat]?.split(' ') ?? null })),
    result: {
      wonByFold: false,
      returned: null,
      pots,
      shown: Object.keys(hands).map(Number),
      hands: Object.entries(hands).map(([seat, results]) => ({ seat: Number(seat), category: results[0].category, cards: results[0].cards, results })),
      net: [],
    },
    ...rest,
  });
}
const BOB: [Played, Played] = [five('full-house', '7d 7h 7c Kd Kh'), five('high-card', '9c 8c Qs Js 3h')];
const ANN: [Played, Played] = [five('three-of-a-kind', 'Kc Kd Kh As 7c'), five('straight', 'As Kc Qs Js Tc')];
const CAT: [Played, Played] = [five('pair', 'Kd Kh Ad 9h 7c'), five('straight', 'Ad Ks Qs Js Tc')];
const HOLE = { 4: '7d 7h 9c 8c', 1: 'As Kc 5d 6h' };

const show = (h: HandView) => boardShows(view({ hand: h }));
const says = (h: HandView) => show(h).map((one) => { const { label, who, words, sum } = plaqueWords(one, chips); return [label, who, words, sum].filter((part) => part !== null).join(' · '); });

describe('the steps of a showdown', () => {
  it('two boards won by two players: a step each, its own cards, hand and half of the pot', () => {
    const h = two({ pots: [{ amount: 401, winners: [4, 1], shares: [{ seat: 4, amount: 201 }, { seat: 1, amount: 200 }], results: [[4], [1]] }], hands: { 4: BOB, 1: ANN }, hole: HOLE });
    expect(says(h)).toEqual(['1 · Боб · Full House (7, K) · +201', '2 · Аня · Straight (A) · +200']);
    expect(show(h).map((one) => one.lit)).toEqual([['Kd', 'Kh', '7c'], ['Qs', 'Js', 'Tc']]);
    const v = view({ hand: h });
    const first = stepMarks(v, 0);
    expect(first[4]).toEqual({ gain: 201, coming: 0, taking: true, lit: ['7d', '7h'], tags: [{ text: '1 · FULL HOUSE (7, K)', board: 0, won: true }, { text: '2 · HIGH CARD (Q)', board: 1, won: false }] });
    expect(first[1]).toEqual({ gain: 0, coming: 200, taking: false, lit: [], tags: [{ text: '1 · THREE OF A KIND (K)', board: 0, won: false }, { text: '2 · STRAIGHT (A)', board: 1, won: true }] });
    const second = stepMarks(v, 1);
    // What he won on the first stays; his cards and frame are no longer lit.
    expect(second[4]).toEqual({ ...first[4], taking: false, lit: [] });
    expect(second[1]).toEqual({ ...first[1], gain: 200, coming: 0, taking: true, lit: ['As', 'Kc'] });
    // The lines of the result come one by one and stay.
    expect(resultRows(v, 0)).toEqual([{ board: '1', nick: 'Боб', words: 'Full House (7, K)', amount: 201 }]);
    expect(resultRows(v, 1)).toEqual(resultRows(v));
    expect(resultRows(v)).toHaveLength(2);
    expect([stepWord(v, 0), stepWord(v, 1), stepWord(v, null)]).toEqual(['Борд 1 из 2 · ', 'Борд 2 из 2 · ', '']);
  });

  it('one player takes both: the second sum is added to the first', () => {
    const h = two({ pots: [{ amount: 401, winners: [1], shares: [{ seat: 1, amount: 401 }], results: [[1], [1]] }], hands: { 4: BOB, 1: ANN }, hole: HOLE });
    expect(says(h)).toEqual(['1 · Аня · Three of a Kind (K) · +201', '2 · Аня · Straight (A) · +200']);
    const v = view({ hand: h });
    expect(stepMarks(v, 0)[1]).toMatchObject({ gain: 201, coming: 200, taking: true, lit: ['Kc', 'As'] });
    expect(stepMarks(v, 1)[1]).toMatchObject({ gain: 401, coming: 0, taking: true, lit: ['Kc', 'As'] });
  });

  it('a board shared: every nick, one hand, "each" for the same sums, a sum by every nick for different ones; each has his own cards lit', () => {
    const hole = { ...HOLE, 6: 'Ad Ks 9h 9d' };
    const equal = two({ pots: [{ amount: 664, winners: [4, 6, 1], shares: [{ seat: 4, amount: 332 }, { seat: 6, amount: 166 }, { seat: 1, amount: 166 }], results: [[4], [6, 1]] }], hands: { 4: BOB, 1: ANN, 6: CAT }, hole });
    expect(says(equal)[1]).toBe('2 · Аня, Кэт · Straight (A) · +166 каждому');
    const marks = stepMarks(view({ hand: equal }), 1);
    expect([marks[1]?.lit, marks[6]?.lit, marks[4]?.lit]).toEqual([['As', 'Kc'], ['Ad', 'Ks'], []]);
    const odd = two({ pots: [{ amount: 666, winners: [4, 6, 1], shares: [{ seat: 4, amount: 333 }, { seat: 6, amount: 167 }, { seat: 1, amount: 166 }], results: [[4], [6, 1]] }], hands: { 4: BOB, 1: ANN, 6: CAT }, hole });
    expect(says(odd)[1]).toBe('2 · Кэт +167, Аня +166 · Straight (A)');
  });

  it('side pots won by different players: each who got chips, the biggest sum first, no name of a hand; the board by the biggest', () => {
    const hole = { ...HOLE, 6: 'Ad Ks 9h 9d' };
    const h = two({
      paid: { 4: 100, 1: 200, 6: 200 },
      pots: [
        { amount: 300, winners: [4, 1], shares: [{ seat: 4, amount: 150 }, { seat: 1, amount: 150 }], results: [[4], [1]] },
        { amount: 400, winners: [1], shares: [{ seat: 1, amount: 400 }], results: [[1], [1]] },
      ],
      hands: { 4: BOB, 1: ANN, 6: CAT },
      hole,
    });
    expect(says(h)).toEqual(['1 · Аня +200, Боб +150', '2 · Аня · Straight (A) · +350']);
    // The first board is lit by the hand of Аня, who got more; both have their own cards lit.
    expect(show(h)[0]?.lit).toEqual(['Kd', 'Kh', '7c']);
    const marks = stepMarks(view({ hand: h }), 0);
    expect([marks[1]?.lit, marks[4]?.lit, marks[6]?.taking]).toEqual([['Kc', 'As'], ['7d', '7h'], false]);
    expect(resultRows(view({ hand: h }), 0).map((row) => [row.nick, row.words, row.amount])).toEqual([['Аня', 'Three of a Kind (K)', 200], ['Боб', 'Full House (7, K)', 150]]);
    // The same sum: the smaller seat first.
    const even = two({
      paid: { 4: 100, 1: 200, 6: 200 },
      pots: [
        { amount: 300, winners: [4], shares: [{ seat: 4, amount: 300 }], results: [[4], [4]] },
        { amount: 300, winners: [1], shares: [{ seat: 1, amount: 300 }], results: [[1], [1]] },
      ],
      hands: { 4: BOB, 1: ANN, 6: CAT },
      hole,
    });
    expect(says(even)[0]).toBe('1 · Аня +150, Боб +150');
    expect(show(even)[0]?.lit).toEqual(['Kd', 'Kh', '7c']);
  });

  it('a side pot everyone else folded out of: his at the first step, with no hand of his lit for it', () => {
    const h = two({
      paid: { 4: 100, 1: 200, 6: 200 },
      pots: [
        { amount: 300, winners: [4], shares: [{ seat: 4, amount: 300 }], results: [[4], [4]] },
        { amount: 200, winners: [1], shares: [{ seat: 1, amount: 200 }], results: [[1]] },
      ],
      hands: { 4: BOB, 1: ANN },
      hole: HOLE,
    });
    expect(says(h)).toEqual(['1 · Аня +200, Боб +150', '2 · Боб · High Card (Q) · +150']);
    expect(show(h)[0]?.lit).toEqual(['Kd', 'Kh', '7c']);
    expect(show(h)[0]?.takers.map((taker) => taker.five.length)).toEqual([0, 5]);
    expect(stepMarks(view({ hand: h }), 0)[1]).toMatchObject({ gain: 200, taking: true, lit: [], tags: [{ won: false }, { won: false }] });
  });

  it('run it twice: a step for each run; the first ends on the first board', () => {
    const h = done({ boards: [['Kd', 'Kh', '7c', '4s', '2d']], secondRun: ['Kd', 'Kh', '7c', 'Ts', 'Tc'], runItTwice: { from: 'flop', agreed: [1, 4] } });
    const best = { 4: [five('full-house', '7d 7h 7c Kd Kh'), five('full-house', '7d 7h 7c Kd Kh')], 1: [five('pair', 'Kd Kh As Td 7c'), five('full-house', 'Td Ts Tc Kd Kh')] } as Record<number, Played[]>;
    const run = { ...h, result: { ...h.result!, pots: [{ amount: 402, winners: [4, 1], shares: [{ seat: 4, amount: 201 }, { seat: 1, amount: 201 }], results: [[4], [1]] }], hands: h.result!.hands.map((one) => ({ ...one, results: best[one.seat] as Played[] })) } };
    expect(says(run)).toEqual(['1 · Боб · Full House (7, K) · +201', '2 · Аня · Full House (10, K) · +201']);
    expect(show(run).map((one) => one.lit)).toEqual([['Kd', 'Kh', '7c'], ['Kd', 'Kh', 'Ts', 'Tc']]);
    expect(stepWord(view({ hand: run }), 1)).toBe('Прогон 2 из 2 · ');
  });

  it('one board: one step, no mark of a board; before the end of the hand none', () => {
    expect(says(done())).toEqual(['Боб · Full House (7, K) · +402']);
    expect(show(done())[0]).toMatchObject({ board: null, lit: ['Kd', 'Kh', '7c'], fold: false });
    expect(stepWord(view({ hand: done() }), 0)).toBe('');
    expect(boardShows(view())).toEqual([]);
    expect(boardShows(view({ hand: null }))).toEqual([]);
  });

  it('won by folds: the nick and the sum, no cards', () => {
    const fold = hand({
      phase: 'complete', toAct: null, legal: null,
      result: { wonByFold: true, returned: { seat: 6, amount: 1 }, pots: [{ amount: 120, winners: [6], shares: [{ seat: 6, amount: 120 }], results: [[6]] }], shown: [], hands: [], net: [] },
    });
    expect(says(fold)).toEqual(['Кэт · +120']);
    expect(show(fold)).toEqual([{ board: null, takers: [{ seat: 6, nick: 'Кэт', amount: 120, five: [], words: null }], words: null, lit: [], fold: true }]);
    expect(resultRows(view({ hand: fold }))).toEqual([{ board: null, nick: 'Кэт', words: 'остальные спасовали', amount: 120 }]);
  });
});

describe('which step it is', () => {
  const at = (h: HandView, over: Partial<TableView> = {}): TableView => {
    const v = view({ hand: h, ...over });
    return { ...v, config: { ...v.config, pauseMs: 8000, pauseByHand: true, foldPauseMs: 3000 } };
  };
  const both = two({ pots: [{ amount: 400, winners: [4, 1], shares: [{ seat: 4, amount: 200 }, { seat: 1, amount: 200 }], results: [[4], [1]] }], hands: { 4: BOB, 1: ANN }, hole: HOLE });

  it('the pause of the hand is divided equally; after it the whole picture', () => {
    expect(handPauseMs(at(both))).toBe(10_000);
    expect([-1, 0, 4999, 5000, 9999, 10_000].map((ms) => boardStep(at(both), ms))).toEqual([null, 0, 0, 1, 1, null]);
    expect([0, 7999, 8000].map((ms) => boardStep(at(done()), ms))).toEqual([0, 0, null]);
  });

  it('a screen behind the table has less of the pause, and divides what is left', () => {
    expect([0, 3999, 4000, 7999, 8000].map((ms) => boardStep(at(both), ms, 2000))).toEqual([0, 0, 1, 1, null]);
    // Late by more than the pause: at once the whole picture.
    expect(boardStep(at(both), 1, 60_000)).toBeNull();
  });

  it('the keys of the next hand, the button’s choice, the table closed: the whole picture', () => {
    const attempt = { handNo: 4, attemptNo: 1, variant: 'texas', seats: [1, 4], serverCommitment: 'c', phase: 'commit' as const, deadline: 0, committed: [], commitments: null, revealed: [] };
    expect(boardStep(at(both, { attempt }), 100)).toBeNull();
    expect(boardStep(at(both, { choosing: { chooser: 1, options: ['texas'], fallback: 'texas', deadline: 9 } }), 100)).toBeNull();
    expect(boardStep(at(both, { closed: { at: 1, reason: 'host' } }), 100)).toBeNull();
    expect(boardStep(at(hand()), 100)).toBeNull();
  });
});

describe('on hands the engine played', () => {
  it('every game, all-ins of different stacks, run it twice, folds: the steps add up to what each won, the cards lit are of his five', () => {
    let seed = 11;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const seen = { two: 0, runs: 0, one: 0, fold: 0, split: 0, side: 0, alone: 0, thrown: 0 };
    const ids = ['host', 'bob', 'cat', 'dan', 'eve'];
    for (const game of Object.keys(VARIANTS) as VariantId[]) {
      for (let round = 0; round < 80; round += 1) {
        const one = new Harness({ ...CONFIG, tableId: `steps-${game}-${round}`, buyIn: 1000, seats: 9, runItTwice: true, schedule: { mode: 'sequence', games: [game], change: { every: 'hand' } }, timeBank: { ms: 20_000, price: 7 } });
        const players = 2 + Math.floor(rand() * 4);
        ids.slice(0, players).forEach((id, k) => one.seat(id, k + 1, 20 + Math.floor(rand() * 400)));
        one.run({ type: 'start', playerId: 'host' });
        one.deal();
        const id = (seat: number) => one.state.players.find((p) => p.seat === seat)?.playerId as string;
        for (let guard = 0; guard < 200 && one.state.hand?.state.phase !== 'complete'; guard += 1) {
          const hs = one.state.hand!.state;
          if (hs.phase === 'betting') {
            const playerId = id(hs.toAct as number);
            if (rand() < 0.1 && one.attempt({ type: 'buy-time', playerId }).ok) one.run({ type: 'buy-time', playerId });
            const legal = (one.view(playerId) as unknown as TableView).hand!.legal!;
            const roll = rand();
            one.run({ type: 'act', playerId, action: roll < 0.25 && legal.raise !== null ? { type: 'raise', to: legal.raise.max } : roll < 0.33 && !legal.canCheck ? { type: 'fold' } : { type: legal.canCheck ? 'check' : 'call' } });
          } else {
            const seat = hs.pending[0] as number;
            const cards = (one.view(id(seat)) as unknown as TableView).hand!.seats.find((s) => s.seat === seat)!.cards!;
            one.run({ type: 'act', playerId: id(seat), action: hs.phase === 'discard' ? { type: 'discard', card: cards[0] as string } : { type: 'run-it-twice', agree: true } } as never);
          }
        }
        const v = one.view(ids[Math.floor(rand() * players)] as string) as unknown as TableView;
        const h = v.hand as HandView;
        const shows = boardShows(v);
        const rows = boardRows(h);
        const total: Record<number, number> = {};
        for (const pot of h.result!.pots) for (const share of pot.shares) total[share.seat] = (total[share.seat] ?? 0) + share.amount;
        const steps: Record<number, number> = {};
        for (const step of shows) for (const taker of step.takers) steps[taker.seat] = (steps[taker.seat] ?? 0) + taker.amount;
        expect(steps).toEqual(total);
        expect(shows).toHaveLength(h.result!.wonByFold ? 1 : rows.length);
        if (h.result!.wonByFold) seen.fold += 1;
        else if (h.secondRun !== null) seen.runs += 1;
        else if (rows.length > 1) seen.two += 1;
        else seen.one += 1;
        const pots = h.result!.pots.reduce((sum, pot) => sum + pot.amount, 0);
        shows.forEach((step, k) => {
          const paid = step.takers.reduce((sum, taker) => sum + taker.amount, 0);
          // A board pays its half, to a chip a player and a pot; and what was won with no showdown is paid at the first.
          if (!step.fold && step.takers.some((taker) => taker.words === null)) seen.alone += 1;
          if (h.result!.pots.every((pot) => pot.results.length === shows.length)) expect(Math.abs(paid - pots / shows.length)).toBeLessThanOrEqual(5 * h.result!.pots.length);
          if (step.words !== null && step.takers.length > 1) seen.split += 1;
          if (step.words === null && step.takers.length > 1) seen.side += 1;
          const marks = stepMarks(v, k);
          expect(step.lit.length).toBe(step.fold ? 0 : 5 - (marks[step.takers.find((taker) => taker.five.length > 0)?.seat ?? 0]?.lit.length ?? 0));
          for (const taker of step.takers) {
            const hole = h.seats.find((seat) => seat.seat === taker.seat)!;
            const mark = marks[taker.seat]!;
            expect(mark.taking).toBe(true);
            expect([...mark.lit].sort()).toEqual((hole.cards ?? []).filter((card) => taker.five.includes(card)).sort());
            if (taker.five.length === 0) continue;
            for (const card of taker.five) expect([...(rows[k]?.cards ?? []), ...(hole.cards ?? [])]).toContain(card);
            if (game.startsWith('omaha')) expect(mark.lit).toHaveLength(2);
            if (hole.thrown !== null) {
              seen.thrown += 1;
              expect(mark.lit).not.toContain(hole.thrown);
            }
          }
          for (const [seat, mark] of Object.entries(marks)) if (!mark.taking) expect([seat, mark.lit]).toEqual([seat, []]);
        });
        const last = stepMarks(v, shows.length - 1);
        for (const [seat, mark] of Object.entries(showdownMarks(v))) expect(last[Number(seat)]).toMatchObject({ gain: mark.gain, coming: 0 });
      }
    }
    for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(0);
  });
});
