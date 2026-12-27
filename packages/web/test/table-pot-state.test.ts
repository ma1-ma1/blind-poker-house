/**
 * Stage D10, point 9: the capsule in the middle holds the pot of the streets already played — what the players of
 * PokerNow are used to — and a small "всего" over it the pot with the bets of this street; the header says how many
 * hands the game still has and what comes after it.
 */
import { describe, expect, it } from 'vitest';
import { headerTitle, potParts } from '../src/table/state.js';
import type { HandView, TableView } from '../src/table/types.js';
import { done, hand, view } from './fixtures.js';

const seatsOf = (base: HandView, bets: number[]): HandView['seats'] => base.seats.map((seat, k) => ({ ...seat, bet: bets[k] ?? 0 }));

describe('the pot and the whole of it', () => {
  it('before the flop the blinds are bets of the street: the capsule is empty, the whole is the blinds', () => {
    expect(potParts(hand())).toEqual({ pot: 0, total: 3 });
  });

  it('a bomb pot: the antes are in the capsule from the first card; nobody has bet — no whole', () => {
    const bomb = hand({ variant: 'omaha-5-double', bombPot: 30, street: 'flop', pot: 90, history: [] });
    expect(potParts({ ...bomb, seats: seatsOf(bomb, [0, 0, 0]) })).toEqual({ pot: 90, total: null });
  });

  it('a bet and a raise on the flop: the capsule keeps what the earlier streets gathered, the whole grows', () => {
    const flop = hand({ street: 'flop', pot: 12 + 10 });
    expect(potParts({ ...flop, seats: seatsOf(flop, [10, 0, 0]) })).toEqual({ pot: 12, total: 22 });
    const raised = hand({ street: 'flop', pot: 12 + 10 + 30 });
    expect(potParts({ ...raised, seats: seatsOf(raised, [10, 30, 0]) })).toEqual({ pot: 12, total: 52 });
  });

  it('chips paid for time are in the capsule at once: they are nobody’s bet', () => {
    const bought = hand({ street: 'flop', pot: 12 + 10 + 10, dead: 10 });
    expect(potParts({ ...bought, seats: seatsOf(bought, [10, 0, 0]) })).toEqual({ pot: 22, total: 32 });
    const quiet = hand({ street: 'flop', pot: 12 + 10, dead: 10 });
    expect(potParts({ ...quiet, seats: seatsOf(quiet, [0, 0, 0]) })).toEqual({ pot: 22, total: null });
  });

  it('the street is over: the bets are in the capsule, the whole is gone', () => {
    const turn = hand({ street: 'turn', pot: 72 });
    expect(potParts({ ...turn, seats: seatsOf(turn, [0, 0, 0]) })).toEqual({ pot: 72, total: null });
  });

  it('after the hand: what the pots paid, as before', () => {
    const over = done();
    const paid = over.result!.pots.reduce((sum, pot) => sum + pot.amount, 0);
    expect(potParts(over)).toEqual({ pot: paid, total: null });
  });

  it('the two never differ by anything but the bets on the felt', () => {
    for (const bets of [[0, 0, 0], [5, 10, 0], [40, 40, 40], [0, 0, 200]]) {
      const base = hand({ pot: 300 });
      const parts = potParts({ ...base, seats: seatsOf(base, bets) });
      const sum = bets.reduce((a, b) => a + b, 0);
      expect(parts.pot).toBe(300 - sum);
      expect(parts.total).toBe(sum > 0 ? 300 : null);
    }
  });
});

describe('the second line of the header: how long the game stays and what comes after', () => {
  const row = ['texas', 'texas', 'omaha-4', 'omaha-4', 'omaha-5-double'];
  const at = (gameIndex: number, over: Partial<TableView> = {}, games: string[] = row): TableView => {
    const base = view({ hand: hand({ variant: games[gameIndex] as string }), ...over });
    return { ...base, gameIndex, config: { ...base.config, seats: 9, schedule: { mode: 'sequence', games, change: { every: 'hand' } } } };
  };

  it('Texas, Texas, Omaha 4, Omaha 4, 5-2 — step by step', () => {
    expect(headerTitle(at(0)).next).toBe('ещё 1 раздача · дальше Omaha 4');
    expect(headerTitle(at(1)).next).toBe('дальше Omaha 4');
    expect(headerTitle(at(2)).next).toBe('ещё 1 раздача · дальше 5-2 · Bomb Pot');
    expect(headerTitle(at(3)).next).toBe('дальше 5-2 · Bomb Pot');
    expect(headerTitle(at(4)).next).toBe('дальше Texas');
  });

  it('the hands are counted in Russian: 1 раздача, 2 раздачи, 5 раздач, 21 раздача', () => {
    const long = (count: number): string[] => [...Array.from({ length: count + 1 }, () => 'texas'), 'pineapple'];
    expect(headerTitle(at(0, {}, long(2))).next).toBe('ещё 2 раздачи · дальше Pineapple');
    expect(headerTitle(at(0, {}, long(4))).next).toBe('ещё 4 раздачи · дальше Pineapple');
    expect(headerTitle(at(0, {}, long(5))).next).toBe('ещё 5 раздач · дальше Pineapple');
    expect(headerTitle(at(0, {}, long(11))).next).toBe('ещё 11 раздач · дальше Pineapple');
    expect(headerTitle(at(0, {}, long(21))).next).toBe('ещё 21 раздача · дальше Pineapple');
    expect(headerTitle(at(3, {}, long(5))).next).toBe('ещё 2 раздачи · дальше Pineapple');
  });

  it('the row goes round: the last Texas of the row and the first two of the next one are one run', () => {
    const games = ['texas', 'omaha-4', 'texas'];
    expect(headerTitle(at(2, {}, games)).next).toBe('ещё 1 раздача · дальше Omaha 4');
    expect(headerTitle(at(0, {}, games)).next).toBe('дальше Omaha 4');
  });

  it('a row of one game says the game, as before: it never ends', () => {
    expect(headerTitle(at(0, {}, ['texas', 'texas'])).next).toBe('дальше Texas');
  });

  it('a game the deck cannot deal to so many is not counted and not promised', () => {
    const nine = Array.from({ length: 9 }, (_, k) => ({
      playerId: `p${k}`, nick: `P${k}`, seat: k + 1, stack: 100, away: false, host: k === 0, owner: k === 0, connected: true, request: null, buyIns: 100, left: false,
      rebuyRequest: null, rebuyUntil: null, lastBuyIn: 100,
    }));
    const games = ['texas', 'omaha-5-double', 'texas', 'omaha-4'];
    expect(headerTitle(at(0, { players: nine as TableView['players'] }, games)).next).toBe('ещё 1 раздача · дальше Omaha 4');
    expect(headerTitle(at(0, {}, games)).next).toBe('дальше 5-2 · Bomb Pot');
  });

  it('the game changes by the round: until the end of the round, then the next of the list', () => {
    const base = at(0, {}, ['texas', 'omaha-4']);
    const round = { ...base, config: { ...base.config, schedule: { ...base.config.schedule, change: { every: 'round' as const } } } };
    expect(headerTitle(round).next).toBe('до конца круга · дальше Omaha 4');
    const hands = { ...base, config: { ...base.config, schedule: { ...base.config.schedule, change: { every: 'hands' as const, count: 5 } } } };
    expect(headerTitle(hands).next).toBeNull();
  });

  it('the button chooses, or the next hand is being dealt: as before', () => {
    const base = at(0);
    expect(headerTitle({ ...base, config: { ...base.config, schedule: { ...base.config.schedule, mode: 'dealers-choice' } } }).next).toBe('дальше выбор баттона');
    const attempt = { handNo: 4, attemptNo: 1, variant: 'texas', seats: [1, 4, 6], serverCommitment: 'c', phase: 'commit' as const, deadline: 0, committed: [], commitments: null, revealed: [] };
    expect(headerTitle(at(0, { hand: done(), attempt })).next).toBe('дальше Texas');
  });
});
