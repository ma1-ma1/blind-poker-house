/**
 * Who won the hand, a board at a time (stage D10, 1). On 27.12.2026 on two boards both results came at once and the
 * boards said nothing of them: nobody could tell who had won what. A showdown is shown in steps now, one for each board
 * (4-2, 5-2) or run (Run it twice), over the pause the table keeps after the hand. Pure functions of the server's view.
 */

import { handTag, handWords } from './hands.js';
import { PACE, boardRows, categoryName, contenders, fiveOn, handPauseMs, nickAt, runoutPlan, runoutSeats, showdownMarks, type RunoutShares, type SeatShowdown } from './state.js';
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

/**
 * How long the screen shows an all-in before it says who won: every street its time, and of the last one, once all the
 * cards are out, only a look at the card. The rest of that street's time goes to the winners.
 */
export function runoutMs(steps: number, stepMs: number): number {
  return (steps - 1) * stepMs + Math.min(stepMs, PACE.lastCard);
}

/** A seat at a step: its winnings so far, its cards that won this board, whether it takes chips from it. */
export interface StepMark extends SeatShowdown {
  taking: boolean;
  /** What the boards still to come bring him: his stack does not have it yet. */
  coming: number;
}

/** What each seat shows at a step: the winnings of the boards already shown added up, the cards of this one lit. */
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

/** Whether the winnings fit in the plate beside the stack; a longer sum stands above it, on the line of the nick. */
export const gainBeside = (stack: string, gain: string): boolean => stack.length + gain.length <= 11;

// ---------------------------------------------------------------------------
// The names of the hands, on the cards (stage D10, 8)
// ---------------------------------------------------------------------------

export interface HandLine {
  /** The board or the run, from 0; null where there is one. */
  board: number | null;
  /** In the show of an all-in: the share on this board, in the place of its number. */
  percent: number | null;
  leader: boolean;
  /** "PAIR (K)"; null while there is no hand to name: before the flop of an all-in, beside a percent. */
  words: string | null;
  /** In play or nothing decided; won; lost; of a board the steps have not come to; of the cards I folded. */
  state: 'now' | 'won' | 'lost' | 'later' | 'out';
}

/** The line as it is read: "22% PAIR (A)", "1 · PAIR (A)", "PAIR (A)", "82%". */
export function lineText({ board, percent, words }: HandLine): string {
  if (percent !== null) return [`${percent}%`, words].filter((part) => part !== null).join(' ');
  return board === null ? (words ?? '') : `${board + 1} · ${words ?? ''}`;
}

/** Its colour: a board won in the board's own, the one board of a hand in gold. */
export function lineClass(line: HandLine): string {
  return { now: '', won: line.board === null ? 'tag-gold' : `tag-b${line.board}`, lost: 'tag-lost', later: 'tag-later', out: 'tag-out' }[line.state];
}

/** How wide each letter of the lines is, in ems of the table's font at its heaviest (measured in Chrome, 27.12.2026). */
const EMS: Record<string, number> = {
  '0': 0.66, '1': 0.44, '2': 0.59, '3': 0.58, '4': 0.59, '5': 0.58, '6': 0.61, '7': 0.53, '8': 0.61, '9': 0.61,
  A: 0.7, C: 0.74, D: 0.7, E: 0.58, F: 0.52, G: 0.73, H: 0.72, I: 0.29, J: 0.5, K: 0.66, L: 0.53, N: 0.72, O: 0.75, P: 0.64, Q: 0.75,
  R: 0.66, S: 0.68, T: 0.66, U: 0.72, W: 0.98, ' ': 0.19, '(': 0.45, ')': 0.45, '·': 0.27, '%': 0.89, ',': 0.31,
};

/** The width of a line in ems: its letters are set as big as its place on the cards takes, and no bigger than the rest. */
export function lineEm(line: HandLine): number {
  // Two hundredths over: a line a hair too wide would lose its last bracket.
  return Math.round([...lineText(line)].reduce((sum, letter) => sum + (EMS[letter] ?? 0.8), 0) * 102) / 100;
}

/**
 * A phone: the names of a hand are one block at its plate (stage D11, 12) — rows of one width, the longest name's; the
 * board is a small label at the left of its row, and in the show of an all-in its percent stands there. `em`: how wide
 * the longest words are, in ems; `label`: the room of the label in px (none on one board).
 */
export function tagBlock(lines: readonly HandLine[]): { em: number; label: number } | null {
  if (lines.length === 0) return null;
  const em = Math.max(...lines.map((line) => (line.words === null ? 0 : lineEm({ ...line, board: null, percent: null }))));
  const label = lines.some((line) => line.percent !== null) ? 30 : lines.some((line) => line.board !== null) ? 14 : 0;
  return { em, label };
}

/**
 * The names of a seat's hand, a line for each board: my own in play; at the end every hand turned up, and mine though the
 * table has not seen it. `step`: the board whose winner is shown now, null for the whole picture. The cards I folded
 * keep their names, to me alone: what they would have made (stage D11, 5).
 */
export function handLines(view: TableView, seat: number, step: number | null): HandLine[] {
  const hand = view.hand;
  if (hand === null) return [];
  const rows = boardRows(hand);
  const entry = hand.result?.hands.find((one) => one.seat === seat);
  const out = view.you?.seat === seat && hand.seats.find((one) => one.seat === seat)?.folded === true;
  const names: Array<string | null> =
    entry !== undefined
      ? rows.map((_, k) => {
          const best = entry.results[k] ?? (k === 0 ? entry : null);
          return best === null ? null : best.cards.length === 5 ? handTag(best.cards) : categoryName(best.category).toUpperCase();
        })
      : view.you?.seat === seat
        ? fiveOn(view, seat, rows, true).map((five) => (five === null ? null : handTag(five)))
        : [];
  const decided = hand.phase === 'complete' && hand.result !== null && !hand.result.wonByFold;
  const shows = decided ? boardShows(view) : [];
  return names.flatMap((words, k): HandLine[] => {
    if (words === null) return [];
    const won = shows[k]?.takers.some((taker) => taker.seat === seat && taker.five.length > 0) === true;
    return [{ board: rows.length > 1 ? k : null, percent: null, leader: false, words, state: out ? 'out' : !decided ? 'now' : step !== null && k > step ? 'later' : won ? 'won' : 'lost' }];
  });
}

/**
 * The same during the show of an all-in: the names on the cards that are out, and in each line the share on its board
 * while more of its cards are to come. Run it twice: in the line of the run that is being dealt.
 */
export function runoutLines(view: TableView, step: number, equity: RunoutShares | null): Record<number, HandLine[]> {
  const hand = view.hand;
  const plan = runoutPlan(hand);
  const at = plan?.[step];
  if (hand === null || at === undefined) return {};
  const { rows } = at;
  const open = (k: number): boolean => (rows[k]?.cards.length ?? 5) < 5;
  // The run being dealt; between the two, with the first just out and nothing of the second dealt, none.
  const run = open(0) ? 0 : hand.secondRun !== null && (plan?.[step - 1]?.rows[0]?.cards.length ?? 5) < 5 ? null : 1;
  const out: Record<number, HandLine[]> = {};
  for (const [seat, share] of Object.entries(runoutSeats(view, step, equity))) {
    const fives = fiveOn(view, Number(seat), rows);
    out[Number(seat)] = rows.flatMap((_, k): HandLine[] => {
      const five = fives[k] ?? null;
      const own = share.boards?.[k] ?? ((hand.secondRun === null ? k === 0 : k === run) ? share : null);
      const percent = own !== null && open(k) ? own.percent : null;
      if (five === null && percent === null) return [];
      return [{ board: rows.length > 1 ? k : null, percent, leader: percent !== null && own?.leader === true, words: five === null ? null : handTag(five), state: 'now' }];
    });
  }
  // The cards I folded: what they would have made on the cards that are out, with no share — they are not in the pot.
  const me = view.you?.seat ?? null;
  if (me !== null && out[me] === undefined && hand.seats.find((one) => one.seat === me)?.folded === true) {
    const mine = fiveOn(view, me, rows, true).flatMap((five, k): HandLine[] =>
      five === null ? [] : [{ board: rows.length > 1 ? k : null, percent: null, leader: false, words: handTag(five), state: 'out' }],
    );
    if (mine.length > 0) out[me] = mine;
  }
  return out;
}
