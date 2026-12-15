/**
 * A slow, simple reference for the equity tests, written apart from
 * src/equity.ts: every way the missing cards can fall on every board at once,
 * the boards filled one after another from the same unknown cards, each
 * player's hand found with bestHandFor, ties shared, two boards half the pot
 * each. Only for small cases: it walks every joint completion.
 */

import { bestHandFor, type Card, type VariantId } from '../src/index.js';

export interface ReferencePlayer {
  seat: number;
  hole: readonly Card[];
}

function subsets<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  const out: T[][] = [];
  for (let i = 0; i <= items.length - k; i += 1) {
    for (const rest of subsets(items.slice(i + 1), k - 1)) out.push([items[i] as T, ...rest]);
  }
  return out;
}

/** Joint completions the reference would walk: keeps the tests from asking it for too much. */
export function referenceWork(boards: ReadonlyArray<readonly Card[]>, unknown: number): number {
  let work = 1;
  let left = unknown;
  for (const board of boards) {
    const missing = 5 - board.length;
    let ways = 1;
    for (let i = 0; i < missing; i += 1) ways = (ways * (left - i)) / (i + 1);
    work *= ways;
    left -= missing;
  }
  return work;
}

export function referenceEquity(
  variant: VariantId,
  players: readonly ReferencePlayer[],
  boards: ReadonlyArray<readonly Card[]>,
  dead: readonly Card[] = [],
): Map<number, number> {
  const known = new Set<Card>([...players.flatMap((player) => player.hole), ...boards.flat(), ...dead]);
  const unknown: Card[] = [];
  for (let card = 0; card < 52; card += 1) if (!known.has(card)) unknown.push(card);

  const totals = new Map<number, number>(players.map((player) => [player.seat, 0]));
  let completions = 0;

  const fill = (b: number, remaining: readonly Card[], full: Card[][]): void => {
    if (b === boards.length) {
      completions += 1;
      for (const board of full) {
        const scores = players.map((player) => bestHandFor(variant, player.hole, board).score);
        const top = Math.max(...scores);
        const winners = players.filter((_, i) => scores[i] === top);
        for (const winner of winners) {
          totals.set(winner.seat, (totals.get(winner.seat) as number) + 1 / winners.length / boards.length);
        }
      }
      return;
    }
    const board = boards[b] as readonly Card[];
    for (const fresh of subsets(remaining, 5 - board.length)) {
      const rest = remaining.filter((card) => !fresh.includes(card));
      fill(b + 1, rest, [...full, [...board, ...fresh]]);
    }
  };
  fill(0, unknown, []);

  return new Map([...totals].map(([seat, total]) => [seat, total / completions]));
}
