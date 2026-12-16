/** The front door: what a new table starts with, and the line under each game. */
import { describe, expect, it } from 'vitest';
import { DOOR_DEFAULTS, gameNote, inBigBlinds } from '../src/table/state.js';

describe('the front door', () => {
  it('a new table starts at 5/10 with a buy-in of 500, Texas, in turn, with Run it twice', () => {
    expect(DOOR_DEFAULTS).toEqual({ smallBlind: 5, bigBlind: 10, buyIn: 500, games: ['texas'], mode: 'sequence', runItTwice: true });
    expect(inBigBlinds(DOOR_DEFAULTS.buyIn, DOOR_DEFAULTS.bigBlind)).toBe('50 BB');
  });

  it('under each game: how many cards, and the second board', () => {
    expect(gameNote('texas')).toBe('2 карты');
    expect(gameNote('super-texas')).toBe('3 карты');
    expect(gameNote('pineapple')).toBe('3 карты, сброс');
    expect(gameNote('omaha-4')).toBe('4 карты');
    expect(gameNote('omaha-5')).toBe('5 карт');
    expect(gameNote('omaha-4-double')).toBe('4 карты, 2\u00a0борда');
    expect(gameNote('omaha-5-double')).toBe('5 карт, 2\u00a0борда');
    expect(gameNote('chess')).toBe('');
  });
});
