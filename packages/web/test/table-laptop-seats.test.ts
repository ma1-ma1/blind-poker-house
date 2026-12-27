/**
 * Stage D11: on a laptop a seat is one block — the fan of cards in the left part of a wide plate, the nick and the stack
 * beside it — and the plates stand outside the felt, on the rail. My own seat is right of the middle of the lower side,
 * the next player clockwise left of it. Here are the places as numbers; that nothing lies on anything is held in Chrome.
 */
import { describe, expect, it } from 'vitest';
import { handLayout, plateWord, tableSpots, zoneCards, type SeatModel } from '../src/table/state.js';
import { hand, view } from './fixtures.js';

/** The table at a window of 1280×800 and its plates, in px (table.css: 820 by 419, 232×70, mine up to 344 wide). */
const TABLE = { width: 820, height: 419 };
const PLATE = { width: 232, height: 70 };
const MINE = handLayout(5, 'tight').width * 76 + 136;
/** A fan stands this much over the upper edge of its plate. */
const FAN_UP = 30;

const box = (spot: { x: number; y: number; name?: string }) => {
  const width = spot.name === 'me' ? MINE : PLATE.width;
  const x = (spot.x / 100) * TABLE.width;
  const y = (spot.y / 100) * TABLE.height;
  return { left: x - width / 2, right: x + width / 2, top: y - PLATE.height / 2 - FAN_UP, bottom: y + PLATE.height / 2 };
};

describe('the seats of a laptop', () => {
  it('mine is right of the middle of the lower side: about 60 % of the window at four chairs and more, 58 % at two and three', () => {
    // The table is 64 % of the window wide, in its middle.
    const ofWindow = (x: number) => 18 + (x / 100) * 64;
    for (let count = 2; count <= 9; count += 1) {
      const me = tableSpots(count, 'laptop')[0]!;
      expect(me.y).toBeGreaterThan(100);
      expect(ofWindow(me.x), `${count}`).toBeCloseTo(count >= 4 ? 60 : 58, 0);
    }
  });

  it('from four chairs the next player clockwise sits left of me on the lower side; with two or three I have it alone', () => {
    for (let count = 2; count <= 9; count += 1) {
      const spots = tableSpots(count, 'laptop');
      const low = spots.filter((spot) => spot.y > 100);
      expect(low.length, `${count}`).toBe(count >= 4 ? 2 : 1);
      if (count >= 4) {
        expect(spots[1]).toMatchObject({ side: 'bottom' });
        expect(spots[1]!.x).toBeLessThan(50);
      }
    }
  });

  it('the others go round clockwise: up the left side, along the top from the left, down the right side', () => {
    const rank = (spot: { x: number; y: number; side: string }): number =>
      spot.side === 'bottom' ? 0 : spot.side === 'left' ? 1000 - spot.y : spot.side === 'top' ? 2000 + spot.x : 3000 + spot.y;
    for (let count = 2; count <= 9; count += 1) {
      const others = tableSpots(count, 'laptop').slice(1).map(rank);
      expect(others, `${count}`).toEqual([...others].sort((a, b) => a - b));
      const sides = tableSpots(count, 'laptop').map((spot) => spot.side);
      expect(sides.filter((side) => side === 'left').length, `${count}`).toBe(sides.filter((side) => side === 'right').length);
    }
  });

  it('the plates stand outside the felt and reach onto the rail alone: no more than 16 px of a plate over the table', () => {
    for (let count = 2; count <= 9; count += 1) {
      for (const spot of tableSpots(count, 'laptop')) {
        const at = box(spot);
        const inside =
          spot.side === 'left' ? at.right : spot.side === 'right' ? TABLE.width - at.left : spot.side === 'top' ? at.bottom : TABLE.height - (at.top + FAN_UP);
        expect(inside, `${count} ${spot.name}`).toBeGreaterThan(0);
        expect(inside, `${count} ${spot.name}`).toBeLessThanOrEqual(16);
      }
    }
  });

  it('no plate with its fan lies on another, at any number of chairs', () => {
    for (let count = 2; count <= 9; count += 1) {
      const spots = tableSpots(count, 'laptop');
      for (const [k, a] of spots.entries()) {
        for (const b of spots.slice(k + 1)) {
          const [one, two] = [box(a), box(b)];
          const apart = one.right + 6 <= two.left || two.right + 6 <= one.left || one.bottom + 6 <= two.top || two.bottom + 6 <= one.top;
          expect(apart, `${count}: ${a.name} and ${b.name}`).toBe(true);
        }
      }
    }
  });

  it('a seat at the side keeps clear of the columns of buttons in the corners of the window (to 260 px down at 1280×800)', () => {
    // The table's top edge is 122 px down the window.
    for (let count = 2; count <= 9; count += 1) {
      for (const spot of tableSpots(count, 'laptop')) {
        if (spot.side !== 'left' && spot.side !== 'right') continue;
        expect(122 + box(spot).top + FAN_UP, `${count} ${spot.name}`).toBeGreaterThanOrEqual(264);
      }
    }
  });
});

describe('the word in the place of the fan', () => {
  const seat = (over: Partial<SeatModel>): SeatModel => ({
    seat: 4, empty: false, playerId: 'bob', nick: 'Боб', stack: 200, bet: 0, me: false, host: false, away: false, connected: true,
    inHand: true, folded: false, allIn: false, button: false, toAct: false, cards: null, backs: 2, ...over,
  });

  it('a seat with cards has none', () => {
    expect(plateWord(seat({}))).toBeNull();
    expect(plateWord(seat({ cards: ['As', 'Kd'], backs: 0 }))).toBeNull();
    // All-in: the stack is 0 and the cards are on the table.
    expect(plateWord(seat({ stack: 0, allIn: true }))).toBeNull();
  });

  it('Fold, Away, no connection, waiting for chips — one word, the gravest first', () => {
    expect(plateWord(seat({ folded: true, backs: 0 }))).toBe('Fold');
    expect(plateWord(seat({ away: true, inHand: false, backs: 0 }))).toBe('Away');
    expect(plateWord(seat({ connected: false, inHand: false, backs: 0 }))).toBe('Нет связи');
    expect(plateWord(seat({ connected: false, away: true, folded: true, backs: 0 }))).toBe('Нет связи');
    expect(plateWord(seat({ away: true, folded: true, backs: 0 }))).toBe('Away');
    expect(plateWord(seat({ stack: 0, inHand: false, backs: 0 }))).toBe('Докуп');
    expect(plateWord(seat({ inHand: false, backs: 0 }))).toBeNull();
  });

  it('who lost the connection with cards in the hand keeps them on the plate: the word waits', () => {
    expect(plateWord(seat({ connected: false }))).toBeNull();
  });
});

describe('the room a plate keeps for the fan', () => {
  it('as many cards as the game on the table deals; between games, as the first game of the list', () => {
    expect(zoneCards(view())).toBe(2);
    expect(zoneCards(view({ hand: hand({ variant: 'omaha-5-double' }) }))).toBe(5);
    expect(zoneCards(view({ hand: hand({ variant: 'pineapple' }) }))).toBe(3);
    const base = view();
    expect(zoneCards({ ...base, hand: null, config: { ...base.config, schedule: { ...base.config.schedule, games: ['omaha-4', 'texas'] } } })).toBe(4);
  });
});
