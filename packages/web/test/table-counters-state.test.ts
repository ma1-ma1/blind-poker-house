import { describe, expect, it } from 'vitest';
import { handsDone, handsLine, platePills, tableChart } from '../src/table/state.js';
import { PLAYERS, done, hand, view } from './fixtures.js';

const counted = PLAYERS.map((p) => (p.playerId === 'ann' ? { ...p, wins: 4, rebuys: 2 } : p.playerId === 'bob' ? { ...p, wins: 1, rebuys: 0 } : p));

describe('the counters at the plates (stage D3)', () => {
  it('hands won always, rebuys only when there were any; nothing for an empty seat', () => {
    const v = view({ players: counted });
    expect(platePills(v, 1)).toEqual({ wins: 4, rebuys: 2 });
    expect(platePills(v, 4)).toEqual({ wins: 1, rebuys: null });
    // A server from before stage D3 sends no counters.
    expect(platePills(v, 6)).toEqual({ wins: 0, rebuys: null });
    expect(platePills(v, 9)).toBeNull();
  });

  it('the table in the menu has them as columns', () => {
    const rows = tableChart(view({ players: counted }));
    expect(rows.map((row) => [row.nick, row.wins, row.rebuys])).toEqual([
      ['Аня', 4, 2],
      ['Боб', 1, 0],
      ['Кэт', 0, 0],
    ]);
  });

  it('hands played: the last hand number, less the one being played', () => {
    expect(handsDone(view({ hand: hand(), handsPlayed: 7 }))).toBe(6);
    expect(handsDone(view({ hand: done(), handsPlayed: 7 }))).toBe(7);
    expect(handsDone(view({ hand: null, handsPlayed: 0 }))).toBe(0);
    expect(handsLine(view({ hand: done(), handsPlayed: 12 }))).toBe('Сыграно раздач: 12');
  });
});
