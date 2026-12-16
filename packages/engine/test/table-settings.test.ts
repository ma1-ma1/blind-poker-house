/**
 * The host's settings under attack (stage 9).
 *
 * A setting changed while the keys of the next hand are being exchanged waits for the end of that hand, as one
 * changed during a hand does: whoever knows the deck before the deal must not get to pick the blinds, the bomb pot
 * or the straddle that go with it. And no number is taken that the table cannot deal with: an amount beyond any
 * game made the deal throw after the journal had been written.
 */
import { describe, expect, it } from 'vitest';
import { MAX_CHIPS, MAX_WAIT_MS, apply, legalActions, nextDue, replayTable, type TableEvent, type TableSettings } from '../src/index.js';
import { CONFIG, Harness, finishHand, threeSeated } from './table-harness.js';

const BOMB: TableSettings = { bombPot: { enabled: true, bigBlinds: 3, chance: 100 }, smallBlind: 25, bigBlind: 50, straddle: true, runItTwice: true };

describe('a setting changed during the key exchange', () => {
  it('waits for the end of the hand being dealt, whichever step of the exchange it came in', () => {
    for (const step of ['commit', 'reveal'] as const) {
      const table = threeSeated();
      table.startAttempt();
      if (step === 'reveal') for (const id of table.inAttempt()) table.commit(id);
      expect(table.state.attempt?.phase).toBe(step);
      const [event] = table.run({ type: 'set-config', playerId: 'host', changes: BOMB });
      expect(event).toMatchObject({ type: 'config-changed', deferred: true });
      // The table tells everyone what is coming, and deals what it promised when the attempt started.
      expect(table.view('bob').configNext).toEqual(BOMB);
      expect(table.state.config).toMatchObject({ smallBlind: 1, bigBlind: 2, straddle: false });
      for (const id of table.inAttempt()) if (step === 'commit') table.commit(id);
      for (const id of table.inAttempt()) table.reveal(id);
      const setup = table.state.hand?.state.setup;
      expect(setup).toMatchObject({ smallBlind: 1, bigBlind: 2 });
      expect(setup?.bombPot).toBeUndefined();
      expect(setup?.runItTwice).toBeUndefined();
      expect(table.state.hands[0]?.bomb).toBeNull();
      finishHand(table);
      expect(table.state.config).toMatchObject({ smallBlind: 25, bigBlind: 50, straddle: true, runItTwice: true });
      expect(table.state.pendingConfig).toBeNull();
      expect(replayTable(table.events)).toEqual(table.state);
    }
  });

  it('applies when the attempt is voided: the next attempt deals with it', () => {
    const table = threeSeated();
    table.startAttempt();
    for (const id of table.inAttempt()) table.commit(id);
    table.run({ type: 'set-config', playerId: 'host', changes: { smallBlind: 5, bigBlind: 10 } });
    table.tick(CONFIG.keyWindowMs);
    expect(table.state.voided).toHaveLength(1);
    expect(table.state.config).toMatchObject({ smallBlind: 5, bigBlind: 10 });
    expect(table.state.pendingConfig).toBeNull();
    for (const id of ['host', 'bob', 'cat']) table.run({ type: 'back', playerId: id });
    table.deal();
    expect(table.state.hand?.state.setup).toMatchObject({ smallBlind: 5, bigBlind: 10 });
  });

  it('between hands it applies at once, as it did; a journal written before this replays as it did', () => {
    const table = threeSeated();
    table.run({ type: 'set-config', playerId: 'host', changes: { smallBlind: 5, bigBlind: 10 } });
    expect(table.state.config).toMatchObject({ smallBlind: 5, bigBlind: 10 });
    // An older journal has no mark on the event: what it changed during an attempt went into that hand.
    table.startAttempt();
    const old: TableEvent = { type: 'config-changed', at: table.now, by: 'host', changes: { smallBlind: 7, bigBlind: 14 } };
    expect(apply(table.state, old).config).toMatchObject({ smallBlind: 7, bigBlind: 14 });
    expect(apply(table.state, old).pendingConfig).toBeNull();
  });
});

describe('numbers no table can deal with', () => {
  it('the limits are the ones decided on 16.12.2026: a million chips at a time, an hour of waiting', () => {
    expect(MAX_CHIPS).toBe(1_000_000);
    expect(MAX_WAIT_MS).toBe(3_600_000);
  });

  it('a journal written under the wider limits replays as before: the limits are for new commands only', () => {
    const table = threeSeated();
    const old: TableEvent[] = [
      ...table.events,
      { type: 'config-changed', at: table.now, by: 'host', changes: { buyIn: 50_000_000, turnMs: 7_200_000, timeBank: { ms: 7_200_000, price: 5_000_000 } } },
    ];
    const state = replayTable(old);
    expect(state.config).toMatchObject({ buyIn: 50_000_000, turnMs: 7_200_000, timeBank: { ms: 7_200_000, price: 5_000_000 } });
    expect(state.players.map((p) => p.stack)).toEqual(table.state.players.map((p) => p.stack));
  });

  const refused = (table: Harness, changes: TableSettings): void => {
    expect(table.attempt({ type: 'set-config', playerId: 'host', changes }), JSON.stringify(changes)).toMatchObject({ ok: false, error: { code: 'bad-config' } });
  };

  it('are refused as settings: chips beyond any game, waits beyond a day', () => {
    const table = threeSeated();
    refused(table, { bigBlind: MAX_CHIPS + 1 });
    refused(table, { bigBlind: Number.MAX_SAFE_INTEGER });
    refused(table, { buyIn: MAX_CHIPS + 1 });
    refused(table, { bombPot: { enabled: true, bigBlinds: Number.MAX_SAFE_INTEGER, chance: 100 } });
    refused(table, { bombPot: { enabled: true, bigBlinds: 2 ** 40, chance: 0 } });
    // The bomb itself, in chips, is within the limit too.
    refused(table, { bigBlind: MAX_CHIPS, bombPot: { enabled: true, bigBlinds: 2, chance: 0 } });
    refused(table, { timeBank: { ms: 20_000, price: MAX_CHIPS + 1 } });
    refused(table, { timeBank: { ms: MAX_WAIT_MS + 1, price: 10 } });
    refused(table, { turnMs: MAX_WAIT_MS + 1 });
    refused(table, { pauseMs: Number.MAX_SAFE_INTEGER });
    // The limits themselves are taken, and the table deals.
    table.run({ type: 'set-config', playerId: 'host', changes: { buyIn: MAX_CHIPS, turnMs: MAX_WAIT_MS, timeBank: { ms: MAX_WAIT_MS, price: MAX_CHIPS } } });
    table.deal();
    expect(nextDue(table.state)).toEqual({ kind: 'tick', at: table.now + MAX_WAIT_MS });
    finishHand(table);
    table.run({ type: 'set-config', playerId: 'host', changes: { smallBlind: 1, bigBlind: 1000, bombPot: { enabled: true, bigBlinds: 1000, chance: 100 } } });
    table.deal();
    // Everyone is all in for less than the bomb: the hand runs out, and the chips are all there.
    expect(table.state.hand?.state.setup.bombPot).toBe(1_000_000);
    expect(table.state.hand?.state.phase).toBe('complete');
    expect(table.state.players.reduce((sum, p) => sum + p.stack, 0)).toBe(600);
  });

  it('are refused as chips: a buy-in or a rebuy beyond any game', () => {
    const table = threeSeated();
    table.run({ type: 'join', playerId: 'dan', nick: 'dan' });
    expect(table.attempt({ type: 'request-seat', playerId: 'dan', seat: 7, buyIn: MAX_CHIPS + 1 })).toMatchObject({ ok: false, error: { code: 'bad-amount' } });
    expect(table.attempt({ type: 'request-seat', playerId: 'dan', seat: 7, buyIn: Number.MAX_SAFE_INTEGER })).toMatchObject({ ok: false, error: { code: 'bad-amount' } });
    expect(table.attempt({ type: 'rebuy', playerId: 'host', amount: MAX_CHIPS + 1 })).toMatchObject({ ok: false, error: { code: 'bad-amount' } });
    expect(table.attempt({ type: 'rebuy', playerId: 'host', amount: Number.MAX_SAFE_INTEGER })).toMatchObject({ ok: false, error: { code: 'bad-amount' } });
    // The largest buy-in and the largest rebuy, many times over, still deal and settle to the chip.
    table.run({ type: 'request-seat', playerId: 'dan', seat: 7, buyIn: MAX_CHIPS });
    table.run({ type: 'approve', playerId: 'host', target: 'dan' });
    for (let k = 0; k < 20; k += 1) {
      table.run({ type: 'rebuy', playerId: 'host', amount: MAX_CHIPS });
      table.run({ type: 'approve-rebuy', playerId: 'host', target: 'host' });
    }
    table.deal();
    for (let guard = 0; table.state.hand?.state.phase !== 'complete'; guard += 1) {
      if (guard > 50) throw new Error('the hand does not end');
      const legal = legalActions(table.state.hand?.state as never);
      if (legal === null) throw new Error('nobody to act');
      const id = table.state.players.find((p) => p.seat === legal.seat)?.playerId as string;
      table.run({ type: 'act', playerId: id, action: legal.raise !== null ? { type: 'raise', to: legal.raise.max } : legal.call > 0 ? { type: 'call' } : { type: 'check' } });
    }
    const chips = table.state.players.reduce((sum, p) => sum + p.stack, 0);
    expect(chips).toBe(table.state.players.reduce((sum, p) => sum + p.buyIns, 0));
    expect(chips).toBe(21 * MAX_CHIPS + 600);
  });
});
