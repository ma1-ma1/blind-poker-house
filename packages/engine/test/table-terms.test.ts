/**
 * The terms of an attempt (the list "for a chat on Opus", point 4): the chance of the random bomb pot and who straddles
 * are fixed when the attempt starts, written in attempt-started and shown to the table, so that nothing done during the
 * exchange of keys — when the server may already know the deck — changes them. Old journals deal as they did.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { replayTable, revealFile, type TableEvent, type VariantId } from '../src/index.js';
import { CONFIG, finishHand, Harness } from './table-harness.js';

interface Fixture {
  events: TableEvent[];
  expected: {
    stacks: Record<string, number>;
    away: Record<string, boolean>;
    wins: Record<string, number>;
    rebuys: Record<string, number>;
    straddles: Record<string, boolean>;
    handNo: number;
    button: number;
    seq: number;
    reveal: unknown;
  };
}

const fixture = (name: string): Fixture => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as Fixture;

const table = (games: VariantId[] = ['texas'], bombPot = { enabled: false, bigBlinds: 3, chance: 40 }) => {
  const harness = new Harness({ ...CONFIG, straddle: true, schedule: { mode: 'sequence', games, change: { every: 'hand' } }, bombPot });
  harness.seat('host', 1);
  harness.seat('bob', 2);
  harness.seat('cat', 3);
  harness.seat('dan', 4);
  harness.run({ type: 'start', playerId: 'host' });
  return harness;
};
const started = (harness: Harness) => harness.events.filter((event) => event.type === 'attempt-started').at(-1) as Extract<TableEvent, { type: 'attempt-started' }>;

describe('an old journal of stage D5 (40 hands, random bomb pots, straddles, switches turned during the exchange)', () => {
  it('stage-d5-journal.json replays into the same table and the same file', () => {
    const { events, expected } = fixture('stage-d5-journal.json');
    expect(events.filter((event) => event.type === 'attempt-started').every((event) => !('terms' in event))).toBe(true);
    const state = replayTable(events);
    const by = <T>(pick: (p: (typeof state.players)[number]) => T) => Object.fromEntries(state.players.map((p) => [p.playerId, pick(p)]));
    expect(by((p) => p.stack)).toEqual(expected.stacks);
    expect(by((p) => p.away)).toEqual(expected.away);
    expect(by((p) => p.wins)).toEqual(expected.wins);
    expect(by((p) => p.rebuys)).toEqual(expected.rebuys);
    expect(by((p) => p.straddle)).toEqual(expected.straddles);
    expect([state.handNo, state.button, state.seq]).toEqual([expected.handNo, expected.button, expected.seq]);
    expect(revealFile(state)).toEqual(expected.reveal);
  });
});

describe('the terms of an attempt', () => {
  it('are in attempt-started: the chance the draw runs at, and the seat that straddles if the hand is no bomb pot', () => {
    const harness = table();
    harness.run({ type: 'set-straddle', playerId: 'dan', on: true });
    harness.startAttempt();
    // Button 1: small blind 2, big blind 3, UTG 4.
    expect(started(harness).terms).toEqual({ bombChance: 40, straddle: 4 });
    expect(harness.state.attempt?.terms).toEqual({ bombChance: 40, straddle: 4 });
  });

  it('no draw where the chance does not play, or where the hand is a bomb pot by the rule; no straddle when nobody would', () => {
    const omahaOnly = table(['texas'], { enabled: false, bigBlinds: 3, chance: 40, chanceIn: 'omaha' } as never);
    omahaOnly.startAttempt();
    expect(started(omahaOnly).terms).toEqual({ bombChance: 0, straddle: null });
    const always = table(['omaha-4-double'], { enabled: true, bigBlinds: 3, chance: 40 });
    always.run({ type: 'set-straddle', playerId: 'dan', on: true });
    always.deal();
    expect(started(always).terms).toEqual({ bombChance: 0, straddle: 4 });
    // A bomb pot by the rule: the straddle of the terms does not come.
    expect(always.state.hand?.state.setup.straddle).toBeUndefined();
  });

  it('a straddle switch turned during the exchange of keys waits for the next hand, either way', () => {
    const noBomb = { enabled: false, bigBlinds: 3, chance: 0 };
    const on = table(['texas'], noBomb);
    on.run({ type: 'set-straddle', playerId: 'dan', on: true });
    on.startAttempt();
    for (const id of on.inAttempt()) on.commit(id);
    on.run({ type: 'set-straddle', playerId: 'dan', on: false });
    for (const id of on.inAttempt()) on.reveal(id);
    expect(on.state.hand?.state.setup.straddle).toBe(true);
    const off = table(['texas'], noBomb);
    off.startAttempt();
    for (const id of off.inAttempt()) off.commit(id);
    off.run({ type: 'set-straddle', playerId: 'dan', on: true });
    for (const id of off.inAttempt()) off.reveal(id);
    expect(off.state.hand?.state.setup.straddle).toBeUndefined();
    expect(replayTable(off.events)).toEqual(off.state);
  });

  it('the draw runs at the chance of the terms; the file says that chance', () => {
    const harness = table(['omaha-4']);
    for (let k = 0; k < 12; k += 1) {
      harness.deal();
      expect(harness.state.hands.at(-1)?.bomb?.chance).toBe(started(harness).terms?.bombChance);
      finishHand(harness);
    }
    expect(revealFile(harness.state).hands.every((hand) => (hand.bomb as { chance: number }).chance === 40)).toBe(true);
  });

  it('are shown to the table with the attempt, to players and to those without a seat', () => {
    const harness = table();
    harness.run({ type: 'set-straddle', playerId: 'dan', on: true });
    harness.run({ type: 'join', playerId: 'eve', nick: 'eve' });
    harness.startAttempt();
    for (const id of ['host', 'dan', 'eve']) expect(harness.view(id).attempt).toMatchObject({ bombChance: 40, straddle: 4 });
  });

  it('a new journal without its terms deals the same, when no switch was turned during an exchange', () => {
    const harness = table(['texas', 'omaha-4', 'omaha-4-double']);
    harness.run({ type: 'set-straddle', playerId: 'dan', on: true });
    harness.run({ type: 'set-straddle', playerId: 'bob', on: true });
    for (let k = 0; k < 15; k += 1) {
      harness.deal();
      finishHand(harness);
    }
    const stripped = harness.events.map((event) => {
      if (event.type !== 'attempt-started') return event;
      const { terms: _terms, ...rest } = event;
      return rest as TableEvent;
    });
    const old = replayTable(stripped);
    expect(revealFile(old)).toEqual(revealFile(harness.state));
    expect(old.players.map((p) => p.stack)).toEqual(harness.state.players.map((p) => p.stack));
  });
});
