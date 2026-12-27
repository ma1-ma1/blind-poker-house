/**
 * Stage D11: on a laptop a seat is one block — the fan of cards in the left part of a wide plate, the nick and the stack
 * beside it — and the plates stand outside the felt, on the rail. My own seat is right of the middle of the lower side,
 * the next player clockwise left of it. Here are the places as numbers; that nothing lies on anything is held in Chrome.
 */
import { describe, expect, it } from 'vitest';
import { handLayout, plateWord, tableSpots, zoneCards, type SeatModel } from '../src/table/state.js';
import { hand, view } from './fixtures.js';

/**
 * The table and its plates in px, where one px of the sheet is one (table.css): the table is an ellipse 770 wide — 59.9 %
 * of a window of 1288 — and 438 high, its rail 12 px, so the felt is 746×414, 1.8 to 1; a plate is 232×70, mine up to
 * 356 wide.
 */
const TABLE = { width: 770, height: 438, rail: 12 };
const PLATE = { width: 232, height: 70 };
const MINE = handLayout(5, 'tight').width * 76 + 148;
/** A fan stands this much over the upper edge of its plate, and hangs out of it at the side: 60 px, mine 40. */
const FAN_UP = 30;
const FAN_OUT = 60;
const MY_FAN_OUT = 40;
/** A window of 1288×714: the table's left edge and its top edge in it. */
const WINDOW = { left: (1288 - 770) / 2, top: 90 };

type Place = { x: number; y: number; name?: string; side?: string };
type Box = { left: number; right: number; top: number; bottom: number };

const plate = (spot: Place): Box => {
  const width = spot.name === 'me' ? MINE : PLATE.width;
  const x = (spot.x / 100) * TABLE.width;
  const y = (spot.y / 100) * TABLE.height;
  return { left: x - width / 2, right: x + width / 2, top: y - PLATE.height / 2, bottom: y + PLATE.height / 2 };
};

/** The plate with its fan: over the upper edge, and out at the left — at a seat of the left side out at the right, towards the table. */
const box = (spot: Place): Box => {
  const at = plate(spot);
  const out = spot.name === 'me' ? MY_FAN_OUT : FAN_OUT;
  return { left: at.left - (spot.side === 'left' ? 0 : out), right: at.right + (spot.side === 'left' ? out : 0), top: at.top - FAN_UP, bottom: at.bottom };
};

/**
 * How deep a box goes into the table's ellipse drawn `inset` px inside its edge: the least of (x/a)² + (y/b)² over the
 * box, so 1 is the edge itself, less is inside.
 */
const depth = (at: Box, inset: number): number => {
  const [cx, cy] = [TABLE.width / 2, TABLE.height / 2];
  const x = Math.min(Math.max(cx, at.left), at.right) - cx;
  const y = Math.min(Math.max(cy, at.top), at.bottom) - cy;
  return (x / (cx - inset)) ** 2 + (y / (cy - inset)) ** 2;
};

describe('the seats of a laptop', () => {
  it('the felt is an ellipse of 1.8 to 1', () => {
    expect((TABLE.width - 2 * TABLE.rail) / (TABLE.height - 2 * TABLE.rail)).toBeCloseTo(1.8, 2);
  });

  it('mine is right of the middle of the lower side: about 60 % of the window at four chairs and more, 58 % at two and three', () => {
    // The table is 59.9 % of the window wide, in its middle.
    const ofWindow = (x: number) => 20.05 + (x / 100) * 59.9;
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

  it('the plates stand outside the felt, on the rail: a plate reaches the ellipse of the table and goes no more than 2 px onto the cloth', () => {
    for (let count = 2; count <= 9; count += 1) {
      for (const spot of tableSpots(count, 'laptop')) {
        expect(depth(plate(spot), 0), `${count} ${spot.name} reaches the rail`).toBeLessThanOrEqual(1);
        expect(depth(plate(spot), TABLE.rail), `${count} ${spot.name} keeps off the felt`).toBeGreaterThanOrEqual(0.98);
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

  it('a plate at the side with its fan stays inside the window, and may reach its edge: nothing stands beside the table', () => {
    for (let count = 2; count <= 9; count += 1) {
      for (const spot of tableSpots(count, 'laptop')) {
        expect(box(spot).left, `${count} ${spot.name}`).toBeGreaterThan(-WINDOW.left + 4);
        expect(box(spot).right, `${count} ${spot.name}`).toBeLessThan(TABLE.width + WINDOW.left - 4);
      }
    }
  });

  it('the column of buttons at the top left (96 px wide, 200 px down) has no seat under or beside it', () => {
    for (let count = 2; count <= 9; count += 1) {
      for (const spot of tableSpots(count, 'laptop')) {
        const at = box(spot);
        const beside = WINDOW.left + at.left >= 96 + 8;
        const under = WINDOW.top + at.top >= 200 + 6;
        expect(beside || under, `${count} ${spot.name}`).toBe(true);
      }
    }
  });

  it('the name of the game at the top right (from 934 px, 64 px down) has no plate under it', () => {
    for (let count = 2; count <= 9; count += 1) {
      for (const spot of tableSpots(count, 'laptop')) {
        const at = plate(spot);
        const beside = WINDOW.left + at.right <= 934 - 8;
        const under = WINDOW.top + at.top >= 64;
        expect(beside || under, `${count} ${spot.name}`).toBe(true);
      }
    }
  });

  it('the upper plates with their fans fit over the table and the lower plates under it: 86 px over, 56 px under (table.css)', () => {
    for (let count = 2; count <= 9; count += 1) {
      for (const spot of tableSpots(count, 'laptop')) {
        expect(box(spot).top, `${count} ${spot.name}`).toBeGreaterThanOrEqual(-86.5);
        expect(plate(spot).bottom, `${count} ${spot.name}`).toBeLessThanOrEqual(TABLE.height + 56.5);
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
