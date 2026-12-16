/** Stage D5: rabbit hunting, the random bomb pot and the straddle. Old journals first: they must replay as they did. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { replayTable, revealFile, type TableEvent } from '../src/index.js';

interface Fixture {
  events: TableEvent[];
  expected: {
    stacks: Record<string, number>;
    away: Record<string, boolean>;
    wins: Record<string, number>;
    rebuys: Record<string, number>;
    handNo: number;
    button: number;
    seq: number;
    config: Record<string, unknown>;
    reveal: unknown;
  };
}

const fixture = (name: string): Fixture => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as Fixture;

describe('old tables before stage D5', () => {
  it('stage-d4-journal.json (all games, bomb pots, run it twice, the pause by hand, rebuys, shown cards): the same table', () => {
    const { events, expected } = fixture('stage-d4-journal.json');
    const state = replayTable(events);
    const by = <T>(pick: (p: (typeof state.players)[number]) => T) => Object.fromEntries(state.players.map((p) => [p.playerId, pick(p)]));
    expect(by((p) => p.stack)).toEqual(expected.stacks);
    expect(by((p) => p.away)).toEqual(expected.away);
    expect(by((p) => p.wins)).toEqual(expected.wins);
    expect(by((p) => p.rebuys)).toEqual(expected.rebuys);
    expect([state.handNo, state.button, state.seq]).toEqual([expected.handNo, expected.button, expected.seq]);
    expect(revealFile(state)).toEqual(expected.reveal);
    expect(state.players.reduce((sum, p) => sum + p.stack, 0)).toBe(state.players.reduce((sum, p) => sum + p.buyIns, 0));
  });
});
