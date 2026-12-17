/**
 * The order the seats are painted in (point 4 of this chat's work: "Известно" of stages D1b and D6): on a low phone with
 * eight or nine players the side seats lie close, and the cards of a lower seat peep up into the plate above it. Before,
 * the seats were painted clockwise, so on the right the lower seat came last and its backs lay over its neighbour's
 * plate. Now a seat higher on the table is painted after a lower one: its plate covers the backs that peep up into it.
 */
import { describe, expect, it } from 'vitest';
import { paintOrder, tableSpots, type Layout } from '../src/table/state.js';

describe('the order of painting the seats', () => {
  it('nine on a phone: me, then from the lowest to the highest, left before right where they are as high', () => {
    const spots = tableSpots(9, 'phone');
    expect(spots.map((spot) => spot.name)).toEqual(['me', 'LL', 'L2', 'LH', 'TL', 'TR', 'RH', 'R2', 'RL']);
    expect(paintOrder(spots).map((k) => spots[k]?.name)).toEqual(['me', 'LL', 'RL', 'L2', 'R2', 'LH', 'RH', 'TL', 'TR']);
  });

  it('every layout and every count: a seat is painted after every seat lower than it, each seat once', () => {
    for (const layout of ['phone', 'laptop', 'side'] as Layout[]) {
      for (let count = 2; count <= 9; count += 1) {
        const spots = tableSpots(count, layout);
        const order = paintOrder(spots);
        expect([...order].sort((a, b) => a - b)).toEqual(spots.map((_, k) => k));
        order.forEach((k, at) => {
          for (const later of order.slice(at + 1)) expect((spots[later]?.y ?? 0) <= (spots[k]?.y ?? 0)).toBe(true);
        });
      }
    }
  });
});
