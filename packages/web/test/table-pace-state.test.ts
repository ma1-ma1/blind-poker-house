import { describe, expect, it } from 'vitest';
import { PACE, dealDelay, dealMs, isMyMove, paceSteps, squeeze, type PaceStep } from '../src/table/state.js';
import type { HandView, TableView } from '../src/table/types.js';
import { done, hand, view } from './fixtures.js';

type Entry = HandView['history'][number];
const entry = (seat: number, type: Entry['type'], amount = 0, to = 0, street: Entry['street'] = 'preflop', allIn = false): Entry => ({ street, seat, type, amount, to, allIn });
const kinds = (steps: PaceStep[]) => steps.map((step) => [step.kind, step.ms]);
const seatOf = (v: TableView, seat: number) => v.hand?.seats.find((one) => one.seat === seat);

/** Nothing a step shows that the server did not send: cards only where the newest view has them, the same ones. */
function noLeak(steps: PaceStep[], next: TableView): void {
  for (const step of steps) {
    for (const seat of step.view.hand?.seats ?? []) {
      if (seat.cards === null) continue;
      expect(next.hand?.seats.find((one) => one.seat === seat.seat)?.cards).toEqual(seat.cards);
    }
    step.view.hand?.boards.forEach((board, r) => board.forEach((card, k) => expect(next.hand?.boards[r]?.[k]).toBe(card)));
  }
}

describe('the pace of the table (stage D3)', () => {
  it('an action: the label and the amount at the seat for 0.8 s with nobody lit, then the next turn', () => {
    const a = view({ hand: hand({ toAct: 4, legal: null }) }, 'cat');
    const called = hand({
      toAct: 6,
      legal: null,
      pot: 4,
      seats: hand().seats.map((s) => (s.seat === 4 ? { ...s, stack: 198, bet: 2, committed: 2 } : s)),
      history: [...hand().history, entry(4, 'call', 1, 2)],
    });
    const b = view({ hand: called }, 'cat');
    const steps = paceSteps(a, b);
    expect(kinds(steps)).toEqual([
      ['action', PACE.action],
      ['now', 0],
    ]);
    const shown = steps[0]!.view;
    expect(shown.hand).toMatchObject({ toAct: null, legal: null, turnDeadline: null, pot: 4 });
    expect(seatOf(shown, 4)).toMatchObject({ bet: 2, stack: 198, committed: 2 });
    expect(steps[1]!.view).toBe(b);
    noLeak(steps, b);
  });

  it('nothing played (a clock, the chat, a discard nobody sees): the server view at once', () => {
    const a = view();
    expect(kinds(paceSteps(a, { ...a, seq: 11 }))).toEqual([['now', 0]]);
    expect(kinds(paceSteps(null, a))).toEqual([['now', 0]]);
    const thrown = hand({ variant: 'pineapple', phase: 'discard', history: [...hand().history, entry(4, 'discard', 0, 0, 'flop')] });
    expect(kinds(paceSteps(view({ hand: hand({ variant: 'pineapple', phase: 'discard' }) }), view({ hand: thrown })))).toEqual([['now', 0]]);
  });

  it('the end of a street: the action, the bets into the pot, the flop turned over card by card', () => {
    const before = hand({ toAct: 6, legal: null, pot: 4, seats: hand().seats.map((s) => (s.seat === 1 ? s : { ...s, bet: 2, committed: 2, stack: 198 })) });
    const flop = hand({
      street: 'flop',
      boards: [['Kd', 'Kh', '7c']],
      toAct: 4,
      pot: 6,
      seats: before.seats.map((s) => ({ ...s, bet: 0, committed: 2, stack: 198 })),
      history: [...before.history, entry(6, 'check', 0, 2)],
    });
    const steps = paceSteps(view({ hand: before }), view({ hand: flop }));
    expect(kinds(steps)).toEqual([
      ['action', PACE.action],
      ['collect', PACE.collect],
      ['board', PACE.flip + 2 * PACE.flipStep],
      ['now', 0],
    ]);
    expect(steps[1]!.view.hand?.boards).toEqual([[]]);
    expect(steps[2]!.view.hand).toMatchObject({ boards: [['Kd', 'Kh', '7c']], toAct: null });
    noLeak(steps, view({ hand: flop }));
  });

  it('a pot won by a fold: the fold, the bets in, the win', () => {
    const before = hand({ toAct: 1 });
    const won = done({
      result: { ...done().result!, wonByFold: true, shown: [] },
      seats: hand().seats.map((s) => ({ ...s, cards: s.seat === 1 ? ['As', 'Td'] : null, folded: s.seat === 1 })),
      history: [...hand().history, entry(1, 'fold')],
    });
    const steps = paceSteps(view({ hand: before }), view({ hand: won }));
    expect(kinds(steps)).toEqual([
      ['action', PACE.action],
      ['collect', PACE.collect],
      ['now', 0],
    ]);
    expect(seatOf(steps[0]!.view, 1)?.folded).toBe(true);
  });

  it('a showdown: a pause, the hands open one after another, then the winners', () => {
    // The river checked through: no bets left; two hands open.
    const river = hand({
      street: 'river',
      boards: [['Kd', 'Kh', '7c', '4s', '2d']],
      toAct: 4,
      legal: null,
      pot: 6,
      seats: hand().seats.map((s) => ({ ...s, bet: 0, committed: 2, cards: s.seat === 1 ? ['As', 'Td'] : null })),
    });
    const shown = {
      ...river,
      phase: 'complete' as const,
      toAct: null,
      seats: river.seats.map((s) => (s.seat === 4 ? { ...s, cards: ['7d', '7h'] } : s.seat === 6 ? { ...s, cards: ['Qc', 'Jc'] } : s)),
      history: [...river.history, entry(4, 'check', 0, 0, 'river')],
      result: done().result,
    };
    const steps = paceSteps(view({ hand: river }), view({ hand: shown }));
    expect(kinds(steps)).toEqual([
      ['action', PACE.action],
      ['collect', PACE.showdownPause],
      ['reveal', PACE.reveal],
      ['now', 0],
    ]);
    // One hand opened, the other one still closed, nobody's result yet.
    const half = steps[2]!.view;
    expect([seatOf(half, 4)?.cards, seatOf(half, 6)?.cards]).toEqual([['7d', '7h'], null]);
    expect(half.hand?.result).toBeNull();
    noLeak(steps, view({ hand: shown }));
  });

  it('an all-in: the call, the bets in, a pause of 0.9 s, then the show of stage D2 from the server view', () => {
    const before = hand({ toAct: 4, legal: null, seats: hand().seats.map((s) => (s.seat === 1 ? { ...s, bet: 200, committed: 200, stack: 0, allIn: true } : s)), pot: 203 });
    const allIn = done({ history: [...before.history, entry(4, 'call', 199, 200, 'preflop', true)] });
    const steps = paceSteps(view({ hand: before }), view({ hand: allIn }));
    expect(kinds(steps)).toEqual([
      ['action', PACE.action],
      ['collect', PACE.collect],
      ['collect', PACE.runoutPause],
      ['now', 0],
    ]);
    expect(steps[2]!.view.hand?.seats.every((s) => s.bet === 0)).toBe(true);
  });

  it('a new hand: the button moves and the cards go round; a bomb pot shows its words and antes, then the flop', () => {
    const last = view({ hand: done() });
    const next = hand({ handNo: 4, button: 4 });
    expect(kinds(paceSteps(last, view({ hand: next })))).toEqual([
      ['deal', dealMs(next)],
      ['now', 0],
    ]);
    expect(dealMs(next)).toBe(6 * PACE.deal < PACE.button ? PACE.button : 6 * PACE.deal);
    const bomb = hand({ handNo: 4, variant: 'omaha-4-double', bombPot: 6, street: 'flop', boards: [['Kd', 'Kh', '7c'], ['Qs', 'Js', 'Tc']] });
    const steps = paceSteps(last, view({ hand: bomb }));
    expect(kinds(steps)).toEqual([
      ['bomb', PACE.bombLabel + PACE.bombFade],
      ['board', PACE.flip + 2 * PACE.flipStep],
      ['now', 0],
    ]);
    expect(steps[0]!.view.hand?.boards).toEqual([[], []]);
    // A hand that is over when the screen first sees it (joined late) is not dealt again.
    expect(kinds(paceSteps(last, view({ hand: done({ handNo: 4 }) })))).toEqual([['now', 0]]);
  });

  it('the deal goes round from the left of the button, one card to each seat, then the second', () => {
    const h = hand({ button: 4 });
    // Seats 1, 4, 6, button 4: 6 first, then 1, then 4 (the button) — a card each, then the second round.
    const step = Math.min(PACE.deal, PACE.dealMax / 6);
    expect([dealDelay(h, 6, 0), dealDelay(h, 1, 0), dealDelay(h, 4, 0), dealDelay(h, 6, 1)]).toEqual([0, step, 2 * step, 3 * step]);
    expect(dealDelay(h, 9, 0)).toBe(0);
    // Nine players with five cards each still deal within dealMax.
    const many = hand({ variant: 'omaha-5', seats: Array.from({ length: 9 }, (_, k) => ({ ...hand().seats[0]!, seat: k + 1, cards: null })) });
    expect(dealMs(many)).toBe(PACE.dealMax);
    expect(dealDelay(many, 1, 4)).toBeLessThanOrEqual(PACE.dealMax);
  });

  it('never more than 1.5 s behind the server; my buttons within 0.8 s', () => {
    expect(squeeze([800, 350, 300], false)).toEqual([800, 350, 300]);
    // One view's own steps (a street ending: 0.8 + 0.35 + 0.45) are not cut; only piled-up ones are.
    expect(squeeze([800, 350, 450, 0], false, false)).toEqual([800, 350, 450, 0]);
    // My turn still comes within 0.8 s.
    expect(squeeze([800, 350, 450, 0], true, false).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(PACE.myTurn);
    expect(squeeze([800, 350, 450, 800], false)).toEqual([200, 200, 200, 200]);
    expect(squeeze([800, 0], true)).toEqual([800, 0]);
    expect(squeeze([800, 350, 450, 0], true)).toEqual([200, 200, 200, 0]);
    const fit = squeeze([800, 400], true);
    expect(fit.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(PACE.myTurn);
    expect(isMyMove(view())).toBe(true);
    expect(isMyMove(view({ hand: hand({ toAct: 4, legal: null }) }))).toBe(false);
  });
});

describe('the countdown to the next hand follows the pause of the table (stage D3)', () => {
  it('half after a pot without a showdown, the whole after one, a quarter more on two boards; one pause on older tables', async () => {
    const { handPauseMs, nextHandSeconds } = await import('../src/table/state.js');
    const { done, view } = await import('./fixtures.js');
    const config = { ...view().config, pauseMs: 6000, pauseByHand: true };
    const showdown = view({ config, hand: done() });
    const fold = view({ config, hand: done({ result: { ...(done().result as NonNullable<HandView['result']>), wonByFold: true } }) });
    const two = view({ config, hand: done({ boards: [['Kd', 'Kh', '7c', '4s', '2d'], ['Qd', 'Qh', '3c', '5s', '9d']] }) });
    expect([handPauseMs(fold), handPauseMs(showdown), handPauseMs(two)]).toEqual([3000, 6000, 7500]);
    expect(nextHandSeconds(fold, 1000)).toBe(2);
    expect(nextHandSeconds(two, 1000)).toBe(7);
    expect(handPauseMs(view({ config: { ...config, pauseByHand: undefined }, hand: done({ result: { ...(done().result as NonNullable<HandView['result']>), wonByFold: true } }) }))).toBe(6000);
  });
});

describe('the countdown to the next hand, stage D7', () => {
  it('3 s after a pot without a showdown on a new table, the host\'s pause after one', async () => {
    const { handPauseMs } = await import('../src/table/state.js');
    const { done, view } = await import('./fixtures.js');
    const config = { ...view().config, pauseMs: 12_000, pauseByHand: true, foldPauseMs: 3000 };
    const fold = view({ config, hand: done({ result: { ...(done().result as NonNullable<HandView['result']>), wonByFold: true } }) });
    const two = view({ config, hand: done({ boards: [['Kd', 'Kh', '7c', '4s', '2d'], ['Qd', 'Qh', '3c', '5s', '9d']] }) });
    expect([handPauseMs(fold), handPauseMs(view({ config, hand: done() })), handPauseMs(two)]).toEqual([3000, 12_000, 15_000]);
    expect(handPauseMs(view({ config: { ...config, pauseMs: 0 }, hand: fold.hand }))).toBe(0);
    // A table from before D7: half the pause.
    expect(handPauseMs(view({ config: { ...config, foldPauseMs: null }, hand: fold.hand }))).toBe(6000);
    expect(handPauseMs(view({ config: { ...config, foldPauseMs: undefined }, hand: fold.hand }))).toBe(6000);
  });

  it('counts the wait after a rabbit, as the table does (point 3 of stage D5)', async () => {
    const { nextHandSeconds } = await import('../src/table/state.js');
    const { done, view } = await import('./fixtures.js');
    const config = { ...view().config, pauseMs: 6000, pauseByHand: true, foldPauseMs: 3000, rabbitMs: 2500 };
    const fold = view({ config, hand: done({ result: { ...(done().result as NonNullable<HandView['result']>), wonByFold: true } }) });
    // The rabbit came 2 s after the end: the next hand at 4.5 s, not 3.
    expect(nextHandSeconds(fold, 2500, 500)).toBe(2);
    expect(nextHandSeconds(fold, 3500, 1500)).toBe(1);
    expect(nextHandSeconds(fold, 4500, 2500)).toBeNull();
    // A rabbit early in the pause adds nothing.
    expect(nextHandSeconds(fold, 1000, 1000)).toBe(2);
    // No rabbit: as before.
    expect(nextHandSeconds(fold, 2500, null)).toBe(1);
    expect(nextHandSeconds(fold, 2500)).toBe(1);
    // Older servers did not send the rabbit's wait: 2.5 s.
    expect(nextHandSeconds(view({ config: { ...config, rabbitMs: undefined }, hand: fold.hand }), 2500, 500)).toBe(2);
  });
});
