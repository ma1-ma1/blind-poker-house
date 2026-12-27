import { describe, expect, it } from 'vitest';
import { maxPlayers } from '../../engine/src/deal.js';
import { gameMaxPlayers, gamesTooBig, headerTitle, nextHandPlayers, settingsGameNote, statusLine } from '../src/table/state.js';
import type { TableView } from '../src/table/types.js';
import { done, hand, player, view } from './fixtures.js';

/** Nine at the table: Аня (host, seat 1) and eight more, all with chips. */
const NINE = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((seat) =>
  player({ playerId: `p${seat}`, nick: `P${seat}`, seat, stack: 200, host: seat === 1, owner: seat === 1 }),
);
const nine = (over: Partial<TableView> = {}): TableView => {
  const v = view({ players: NINE, hand: done(), ...over }, 'p1');
  v.config = { ...v.config, seats: 9, schedule: { mode: 'sequence', games: ['texas', 'omaha-5-double'], change: { every: 'hand' } } };
  return v;
};

describe('a game the deck cannot deal to everyone at the table', () => {
  it('the most players of each game is the engine’s: 52 cards, five a board', () => {
    for (const game of ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'] as const) {
      expect(gameMaxPlayers(game)).toBe(maxPlayers(game));
    }
    expect(gameMaxPlayers('omaha-5-double')).toBe(8);
    expect(gameMaxPlayers('omaha-5')).toBe(9);
  });

  it('the next hand is dealt to the seated, not away, with chips — and to whoever is still in the hand being played', () => {
    expect(nextHandPlayers(nine())).toBe(9);
    const away = NINE.map((p) => (p.seat === 9 ? { ...p, away: true } : p));
    expect(nextHandPlayers(nine({ players: away }))).toBe(8);
    const broke = NINE.map((p) => (p.seat === 9 ? { ...p, stack: 0 } : p));
    expect(nextHandPlayers(nine({ players: broke }))).toBe(8);
    // All in in the hand being played, 0 behind for now: he may win it.
    const allIn = hand({ seats: [{ seat: 9, playerId: 'p9', nick: 'P9', stack: 0, bet: 200, committed: 200, folded: false, allIn: true, cards: null, thrown: null }] });
    expect(nextHandPlayers(nine({ players: broke, hand: allIn }))).toBe(9);
  });

  it('the header does not promise 5-2 to nine: the table skips it and deals the next game that fits', () => {
    // Texas just played with nine: 5-2 is next in the list, but the deck cannot deal it — Texas again.
    expect(headerTitle(nine({ hand: done({ variant: 'texas' }) })).next).toBe('дальше Texas');
    // With eight it is dealt, and promised.
    const eight = NINE.map((p) => (p.seat === 9 ? { ...p, away: true } : p));
    expect(headerTitle(nine({ players: eight, hand: done({ variant: 'texas' }) })).next).toBe('дальше 5-2 · Bomb Pot');
    // A list where nothing fits nine: nothing to promise.
    const only = nine({ hand: done({ variant: 'texas' }) });
    only.config = { ...only.config, schedule: { mode: 'sequence', games: ['omaha-5-double', 'omaha-5-double'], change: { every: 'hand' } } };
    expect(headerTitle(only).next).toBeNull();
  });

  it('the games of a list the deck cannot deal to this many', () => {
    expect(gamesTooBig(['texas', 'omaha-5-double'], 9)).toEqual([{ game: 'omaha-5-double', max: 8 }]);
    expect(gamesTooBig(['texas', 'omaha-5-double'], 8)).toEqual([]);
    expect(gamesTooBig(['omaha-5-double', 'omaha-5-double'], 9)).toEqual([{ game: 'omaha-5-double', max: 8 }]);
  });

  it('no game fits: the table says why', () => {
    const none = nine({ hand: null, noGame: true });
    none.config = { ...none.config, schedule: { mode: 'sequence', games: ['omaha-5-double'], change: { every: 'hand' } } };
    expect(statusLine(none)).toBe('За столом 9, а 5-2 — до 8 игроков');
  });
});

describe('the host’s settings say which game the table skips', () => {
  it('one of the list: skipped while so many sit; all of it: no hands', () => {
    expect(settingsGameNote(['texas', 'omaha-5-double'], 9)).toBe('5-2 — до 8 игроков: пока за столом 9, её пропускают');
    expect(settingsGameNote(['omaha-5-double'], 9)).toBe('5-2 — до 8 игроков: пока за столом 9, раздач не будет');
    expect(settingsGameNote(['texas', 'omaha-5-double'], 8)).toBeNull();
    expect(settingsGameNote([], 9)).toBeNull();
  });
});

describe('what comes next in a list that repeats a game (stage D9, 7)', () => {
  const row = ['texas', 'texas', 'omaha-4', 'omaha-5-double'];
  const at = (gameIndex: number | undefined, variant: string, over: Partial<TableView> = {}): TableView => {
    const base = view({ hand: done({ variant }), ...over });
    return { ...base, ...(gameIndex === undefined ? {} : { gameIndex }), config: { ...base.config, seats: 9, schedule: { mode: 'sequence', games: row, change: { every: 'hand' } } } };
  };

  it('is told by the place of the hand in the list, not by its game: the same game again is counted (stage D10, 9)', () => {
    expect(headerTitle(at(0, 'texas')).next).toBe('ещё 1 раздача · дальше Omaha 4');
    expect(headerTitle(at(1, 'texas')).next).toBe('дальше Omaha 4');
    expect(headerTitle(at(2, 'omaha-4')).next).toBe('дальше 5-2 · Bomb Pot');
    expect(headerTitle(at(3, 'omaha-5-double')).next).toBe('дальше Texas');
    expect(headerTitle({ ...at(0, 'texas'), config: { ...at(0, 'texas').config, schedule: { mode: 'sequence', games: ['texas', 'texas'], change: { every: 'hand' } } } }).next).toBe('дальше Texas');
  });

  it('a list changed since, or a game the button had chosen: from the place, as the table plans it', () => {
    // Pineapple is no longer in the list: the second place follows the first.
    expect(headerTitle(at(0, 'pineapple')).next).toBe('дальше Texas');
    expect(headerTitle(at(-1, 'pineapple')).next).toBe('дальше Texas');
    // A longer list was cut: the fifth place goes round.
    expect(headerTitle(at(5, 'texas')).next).toBe('дальше Omaha 4');
  });

  it('what the host saved during a hand holds from the next one, and is said at once', () => {
    const playing = at(0, 'texas', { hand: hand({ variant: 'texas' }), configNext: { schedule: { mode: 'sequence', games: ['texas', 'pineapple'], change: { every: 'hand' } } } });
    expect(headerTitle(playing).next).toBe('дальше Pineapple');
    const bombs = at(2, 'omaha-4', { hand: hand({ variant: 'omaha-4' }), configNext: { bombPot: { enabled: false, bigBlinds: 3 } } });
    expect(headerTitle(bombs).next).toBe('дальше 5-2');
    // The hand being dealt now has the settings it began with: what is saved during its keys waits for the one after.
    const attempt = { handNo: 2, attemptNo: 1, variant: 'omaha-5-double', seats: [1, 2], serverCommitment: 'c', phase: 'commit' as const, deadline: 0, committed: [], commitments: null, revealed: [] };
    expect(headerTitle(at(2, 'omaha-4', { attempt, configNext: { bombPot: { enabled: false, bigBlinds: 3 } } })).next).toBe('дальше 5-2 · Bomb Pot');
  });

  it('an older server does not say the place: by the game, as before', () => {
    expect(headerTitle(at(undefined, 'omaha-4')).next).toBe('дальше 5-2 · Bomb Pot');
    expect(headerTitle(at(undefined, 'pineapple')).next).toBeNull();
  });
});
