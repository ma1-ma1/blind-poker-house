/**
 * The run-out of an all-in hand, shown step by step (stage D2).
 *
 * The engine plays a hand to its end at once. When the betting closed before
 * the river and the hand went to a showdown, the rest of the board came with
 * nobody able to bet: the table shows those cards one street at a time, every
 * player's share of the pot beside his hand. Step 0 is the board as it stood
 * when the betting closed; then each street of the first run, then each street
 * of the second run, if the players ran it twice.
 *
 * The client works out the same steps from the hand it is shown; the server
 * sends the shares for each step; the table waits for the show before the next
 * hand (RUNOUT_STEP_MS a step).
 */
import type { Card } from './cards.js';
import type { AllInStreet } from './deal.js';
import { equity } from './equity.js';
import type { HandState, Street } from './hand.js';

/** 4.0 s a street, as measured at PokerNow (stage D3; it was 1.2 s in stage D2). */
export const RUNOUT_STEP_MS = 4000;

const ORDER: readonly Street[] = ['preflop', 'flop', 'turn', 'river'];
const SHOWN: Readonly<Record<Street, number>> = { preflop: 0, flop: 3, turn: 4, river: 5 };

/**
 * The street on which the betting closed, or null when there is no run-out:
 * won by a fold, or every bet settled on the river. A bomb pot starts on the
 * flop; blinds count as the preflop. In pineapple the discards on the flop are
 * in the history: a hand all in before the flop shows from the flop it threw on.
 */
export function runoutFrom(state: HandState): AllInStreet | null {
  const result = state.result;
  if (state.phase !== 'complete' || result === null || result.wonByFold) return null;
  let last = state.setup.bombPot === undefined ? 0 : 1;
  for (const entry of state.history) last = Math.max(last, ORDER.indexOf(entry.street));
  return last >= 3 ? null : (ORDER[last] as AllInStreet);
}

/**
 * Cards shown on the board at each step: the first run from the closing
 * street to the river, then the second run's streets.
 */
export function runoutCounts(state: HandState): { from: AllInStreet; first: number[]; second: number[] } | null {
  const from = runoutFrom(state);
  if (from === null) return null;
  const after = (street: AllInStreet): number[] => ORDER.slice(ORDER.indexOf(street) + 1).map((s) => SHOWN[s]);
  const first = [SHOWN[from], ...after(from)];
  const second = state.secondRun === null ? [] : after(state.secondRun.from);
  return { from, first, second };
}

/** How many steps the show takes: 0 without a run-out. */
export function runoutSteps(state: HandState): number {
  const counts = runoutCounts(state);
  return counts === null ? 0 : counts.first.length + counts.second.length;
}

/** Whole percents that add up to 100: the largest remainders get the leftover points. */
export function wholePercents(shares: ReadonlyArray<{ seat: number; share: number }>): Array<{ seat: number; percent: number }> {
  const exact = shares.map(({ seat, share }) => ({ seat, raw: share * 100 }));
  const floors = exact.map(({ seat, raw }) => ({ seat, percent: Math.floor(raw + 1e-9), rest: raw - Math.floor(raw + 1e-9) }));
  let left = 100 - floors.reduce((sum, entry) => sum + entry.percent, 0);
  const byRest = [...floors].sort((a, b) => b.rest - a.rest || a.seat - b.seat);
  for (const entry of byRest) {
    if (left <= 0) break;
    entry.percent += 1;
    left -= 1;
  }
  return floors.map(({ seat, percent }) => ({ seat, percent }));
}

/** A player's share at one step of the show, in whole percents: of the pot and, on two boards, of what each board pays. */
export interface RunoutShare {
  seat: number;
  percent: number;
  /** Two boards alone (stage D9): his share on the first and on the second; on each the shares add up to 100. */
  boards?: number[];
}

/**
 * Each player's share of the pot at each step, in whole percents: the pot all
 * the players still in contend for. On two boards each share comes with the
 * shares on the first board and on the second; the second run counts the
 * first run's new cards as gone.
 */
export function runoutEquity(state: HandState, seed: number): RunoutShare[][] {
  const counts = runoutCounts(state);
  if (counts === null) return [];
  const live = state.seats.filter((seat) => !seat.folded);
  const players = live.map((seat) => ({ seat: seat.seat, hole: seat.hole.filter((card) => card !== seat.discarded) }));
  const step = (boards: Card[][], dead: Card[]): RunoutShare[] => {
    const result = equity({ variant: state.setup.variant, players, boards, dead }, { seed });
    const shares = wholePercents(result.shares);
    if (result.boards.length < 2) return shares;
    const byBoard = result.boards.map(wholePercents);
    return shares.map((entry, p) => ({ ...entry, boards: byBoard.map((board) => (board[p] as { percent: number }).percent) }));
  };
  const out = counts.first.map((shown) => step(state.boards.map((board) => board.slice(0, shown)), []));
  if (state.secondRun !== null) {
    const shared = SHOWN[state.secondRun.from];
    const gone = (state.boards[0] as Card[]).slice(shared);
    for (const shown of counts.second) out.push(step([state.secondRun.board.slice(0, shown)], gone));
  }
  return out;
}
