/** The log as pages, one hand at a time with arrows, as PokerNow shows it; the notes go with the hand they came before. */
import { describe, expect, it } from 'vitest';
import { logPages, logPageAfterUpdate } from '../src/table/state.js';
import type { LogEntryView } from '../src/table/types.js';

const hand = (handNo: number): LogEntryView =>
  ({
    kind: 'hand', handNo, variant: 'texas', button: 1, at: handNo * 1000, players: [], actions: [], boards: [[]], secondRun: null,
    hands: [], pots: [], dead: 0, rabbit: null, serverCommitment: 'c',
  }) as unknown as LogEntryView;
const note = (event: string, at = 0): LogEntryView => ({ kind: 'note', at, event, nick: 'Боб', detail: {} }) as LogEntryView;

describe('the log by hands', () => {
  it('a page per hand; the notes before it on its page, the notes after the last hand on the last page', () => {
    const log = [note('seated'), note('seated'), hand(1), note('rebought'), hand(2), hand(3), note('table-closed')];
    const pages = logPages(log);
    expect(pages.map((page) => page.hand?.kind === 'hand' && page.hand.handNo)).toEqual([1, 2, 3]);
    expect(pages.map((page) => [page.before.length, page.after.length])).toEqual([[2, 0], [1, 0], [0, 1]]);
  });

  it('no hand yet: one page of notes; nothing at all: no page', () => {
    expect(logPages([note('seated')])).toEqual([{ hand: null, before: [note('seated')], after: [] }]);
    expect(logPages([])).toEqual([]);
  });

  it('a new hand comes in: who reads the last one moves on to it, who reads an older one stays', () => {
    expect(logPageAfterUpdate(2, 3, 4)).toBe(3);
    expect(logPageAfterUpdate(0, 3, 4)).toBe(0);
    // Opened for the first time: the last hand.
    expect(logPageAfterUpdate(null, 0, 4)).toBe(3);
    // Fewer pages than before (a new log): at most the last.
    expect(logPageAfterUpdate(5, 6, 2)).toBe(1);
    expect(logPageAfterUpdate(null, 0, 0)).toBe(0);
  });
});
