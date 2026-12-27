/**
 * Who won the hand, a board at a time (stage D10, 1). On 27.12.2026 on two boards both results came at once and the
 * boards said nothing of them: nobody could tell who had won what. A showdown is shown in steps now, one for each board
 * (4-2, 5-2) or run (Run it twice), over the pause the table keeps after the hand. Pure functions of the server's view.
 */

import { handWords } from './hands.js';
import { boardRows, categoryName, contenders, handPauseMs, nickAt, showdownMarks, type SeatShowdown } from './state.js';
import type { TableView } from './types.js';

export interface BoardTaker {
  seat: number;
  nick: string;
  /** The chips this board brought him, of all the pots. */
  amount: number;
  /** The five cards he won it with, and their name; none for a pot he alone was left in. */
  five: string[];
  words: string | null;
}

export interface BoardShow {
  /** The board or the run of the step, from 0; null when there is only one, and in a hand won by folds. */
  board: number | null;
  /** Everyone who got chips from it, the biggest sum first, then by seat. */
  takers: BoardTaker[];
  /** The hand that won it, one player's or shared; null when its pots went to different players. */
  words: string | null;
  /** The cards of the board in the winning five; of different winners, in the five of whoever got the most. */
  lit: string[];
  /** Everybody else folded: no cards to show. */
  fold: boolean;
}

/**
 * The steps of the end of the hand, in order. The table says what each player got of a pot in all; what each board paid
 * is worked out from it: an equal part each, and a chip that does not divide goes to the first board the player won.
 */
export function boardShows(view: TableView): BoardShow[] {
  const hand = view.hand;
  const result = hand?.result ?? null;
  if (hand === null || hand.phase !== 'complete' || result === null || result.pots.length === 0) return [];
  const rows = boardRows(hand);
  const count = result.wonByFold ? 1 : Math.max(1, ...result.pots.map((pot) => pot.results.length));
  const players = contenders(hand);
  const steps = Array.from({ length: count }, () => ({ sums: new Map<number, number>(), winners: [] as number[][] }));
  result.pots.forEach((pot, p) => {
    // A pot only one player was left in was not won on a board: it is his from the first step.
    const contested = !result.wonByFold && players[p] !== 1;
    if (contested) pot.results.forEach((seats, k) => steps[k]?.winners.push([...seats].sort((a, b) => a - b)));
    for (const share of pot.shares) {
      const won = pot.results.flatMap((seats, k) => (seats.includes(share.seat) ? [{ k, part: Math.floor(pot.amount / (pot.results.length * seats.length)) }] : []));
      let odd = share.amount - won.reduce((sum, { part }) => sum + part, 0);
      for (const { k, part } of won) {
        const sums = steps[k]?.sums;
        sums?.set(share.seat, (sums.get(share.seat) ?? 0) + part + (odd > 0 ? 1 : 0));
        odd -= 1;
      }
    }
  });
  return steps.map(({ sums, winners }, k) => {
    const takers = [...sums]
      .filter(([, amount]) => amount > 0)
      .sort(([a, x], [b, y]) => y - x || a - b)
      .map(([seat, amount]): BoardTaker => {
        const entry = winners.some((seats) => seats.includes(seat)) ? result.hands.find((one) => one.seat === seat) : undefined;
        const best = entry === undefined ? null : (entry.results[k] ?? { category: entry.category, cards: entry.cards });
        const words = best === null ? null : best.cards.length === 5 ? handWords(best.cards) : categoryName(best.category);
        return { seat, nick: nickAt(view, seat), amount, five: best?.cards ?? [], words };
      });
    // The same winners in every pot, and nobody took one that he alone was left in: one hand won it.
    const same = new Set(winners.map((seats) => seats.join())).size === 1 && takers.every((taker) => taker.words !== null);
    const top = takers.find((taker) => taker.five.length > 0);
    return {
      board: count > 1 ? k : null,
      takers,
      words: same ? (takers[0]?.words ?? null) : null,
      lit: (rows[k]?.cards ?? []).filter((card) => top?.five.includes(card) === true),
      fold: result.wonByFold,
    };
  });
}

/**
 * Which step the screen shows, from 0; null once they are over, and the whole picture is back. The pause of this hand is
 * divided equally between them. `since` runs from when the pause began on this screen, after the show of an all-in;
 * `late` is by how much the screen was behind the table then: the next hand does not wait for it.
 */
export function boardStep(view: TableView, since: number, late = 0): number | null {
  // The next hand has begun, or there will be none.
  if (view.attempt !== null || view.choosing !== null || view.closed !== null || since < 0) return null;
  const count = boardShows(view).length;
  if (count === 0) return null;
  const at = Math.floor(since / (Math.max(1, handPauseMs(view) - late) / count));
  return at < count ? at : null;
}

/** A seat at a step: its winnings so far, its cards that won this board, whether it takes chips from it. */
export interface StepMark extends SeatShowdown {
  taking: boolean;
  /** What the boards still to come bring him: his stack does not have it yet. */
  coming: number;
}

/**
 * What each seat shows at a step: the winnings of the boards already shown added up, the cards of this one lit. The names
 * of the hands stay as they are, a line for each board (stage D10, 8): `lineState` says which of them are known by now.
 */
export function stepMarks(view: TableView, step: number): Record<number, StepMark> {
  const shows = boardShows(view);
  const show = shows[step];
  if (show === undefined) return {};
  const out: Record<number, StepMark> = {};
  for (const [seat, mark] of Object.entries(showdownMarks(view))) {
    const taker = show.takers.find((one) => one.seat === Number(seat));
    const gain = shows.slice(0, step + 1).reduce((sum, { takers }) => sum + (takers.find((one) => one.seat === Number(seat))?.amount ?? 0), 0);
    out[Number(seat)] = {
      gain,
      coming: mark.gain - gain,
      tags: mark.tags,
      lit: mark.lit.filter((card) => taker?.five.includes(card) === true),
      taking: taker !== undefined,
    };
  }
  return out;
}

/** The plaque over the boards: who won this one, with what, how much. `sum` writes a sum as the player reads sums. */
export function plaqueWords(show: BoardShow, sum: (value: number) => string): { label: string | null; who: string; words: string | null; sum: string | null } {
  const { takers, words } = show;
  const label = show.board === null ? null : String(show.board + 1);
  const amounts = new Set(takers.map((taker) => taker.amount));
  if (takers.length === 1) return { label, who: takers[0]?.nick ?? '', words, sum: `+${sum(takers[0]?.amount ?? 0)}` };
  // A pot shared equally: the nicks, one hand, one sum. Any other: a sum after every nick.
  if (words !== null && amounts.size === 1) return { label, who: takers.map((taker) => taker.nick).join(', '), words, sum: `+${sum(takers[0]?.amount ?? 0)} каждому` };
  return { label, who: takers.map((taker) => `${taker.nick} +${sum(taker.amount)}`).join(', '), words, sum: null };
}

export interface ResultRow {
  /** The mark of the board: "1", "2"; null when there is one. */
  board: string | null;
  nick: string;
  words: string;
  amount: number;
}

/** The lines of the result in the bottom zone, a line for each who won on each board; up to a step while they are shown. */
export function resultRows(view: TableView, step: number | null = null): ResultRow[] {
  const shows = boardShows(view);
  return shows.slice(0, step === null ? shows.length : step + 1).flatMap((show) =>
    show.takers.map((taker) => ({
      board: show.board === null ? null : String(show.board + 1),
      nick: taker.nick,
      words: show.fold ? 'остальные спасовали' : (taker.words ?? ''),
      amount: taker.amount,
    })),
  );
}

/** Before the countdown while the boards are shown one by one: "Борд 1 из 2 · "; nothing with one step. */
export function stepWord(view: TableView, step: number | null): string {
  const count = step === null ? 0 : boardShows(view).length;
  if (step === null || count < 2) return '';
  return `${view.hand?.secondRun != null ? 'Прогон' : 'Борд'} ${step + 1} из ${count} · `;
}
