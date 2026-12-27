/**
 * The phone draws the seats taken and no others (stage D9): in the game of 27.12.2026 three friends sat side by side at
 * a table of nine, six empty circles took the felt, and the bet of one lay under the cards of another.
 */
import { describe, expect, it } from 'vitest';
import { paintOrder, seatModels, tableSpots, takenSeats, type Layout } from '../src/table/state.js';
import type { PlayerView, TableView } from '../src/table/types.js';
import { PLAYERS, done, hand, player, view } from './fixtures.js';

const at = (seats: Record<string, number | null>, over: Record<string, Partial<PlayerView>> = {}): PlayerView[] =>
  Object.entries(seats).map(([id, seat]) => player({ playerId: id, nick: id, seat, stack: 200, ...over[id] }));
const nine = (over: Partial<TableView>, you = 'ma'): TableView => {
  const table = view({ hand: null, ...over }, you);
  return { ...table, config: { ...table.config, seats: 9 } };
};
const numbers = (table: TableView): number[] => takenSeats(table).map((seat) => seat.seat);

describe('the seats a player at the table sees on a phone', () => {
  it('three at 9, 1 and 2: mine first, the others clockwise, under their own numbers', () => {
    const players = at({ ma: 9, naga: 1, nick: 2 });
    expect(numbers(nine({ players }))).toEqual([9, 1, 2]);
    expect(numbers(nine({ players }, 'naga'))).toEqual([1, 2, 9]);
    expect(numbers(nine({ players }, 'nick'))).toEqual([2, 9, 1]);
    // Each is the seat of the whole table, only the empty ones are gone.
    const table = nine({ players });
    expect(takenSeats(table)).toEqual(seatModels(table).filter((seat) => !seat.empty));
    // Three seats are laid out as a table of three: the two others above the board, away from my cards.
    for (const spot of tableSpots(3, 'phone').slice(1)) expect(spot.y).toBeLessThan(30);
  });

  it('everyone with a seat, in Away and without chips too; not who asks for one or left', () => {
    const players = at({ ma: 4, away: 6, broke: 8, asks: null, left: null }, {
      away: { away: true }, broke: { stack: 0 }, asks: { request: { seat: 5, buyIn: 200 } }, left: { left: true },
    });
    expect(numbers(nine({ players }))).toEqual([4, 6, 8]);
    // Alone: one plate, and the layout has a place for it.
    expect(numbers(nine({ players: at({ ma: 4 }) }))).toEqual([4]);
    expect(tableSpots(1, 'phone')).toHaveLength(2);
  });

  it('a hand still on the table keeps its seats: who got up after it stays till the next deal, with his nick and cards', () => {
    const gone = PLAYERS.map((one) => (one.playerId === 'bob' ? { ...one, seat: null, left: true, stack: 0 } : one));
    const over = view({ players: gone, hand: done() });
    expect(numbers(over)).toEqual([1, 4, 6]);
    expect(takenSeats(over).find((seat) => seat.seat === 4)).toMatchObject({ empty: false, nick: 'Боб', playerId: null, stack: 0, cards: ['7d', '7h'], me: false, connected: true });
    // On the whole table that place is free, as before.
    expect(seatModels(over).find((seat) => seat.seat === 4)).toMatchObject({ empty: true });
    // The next hand is dealt to the two others: he is gone from the screen.
    const next = hand({ handNo: 4, seats: hand().seats.filter((seat) => seat.seat !== 4) });
    expect(numbers(view({ players: gone, hand: next }))).toEqual([1, 6]);
    // Somebody else took his place already: he is drawn there, once.
    const taken = [...gone, player({ playerId: 'eve', nick: 'Ева', seat: 4, stack: 300 })];
    expect(takenSeats(view({ players: taken, hand: done() })).map((seat) => seat.nick)).toEqual(['Аня', 'Ева', 'Кэт']);
  });

  it('without a seat of my own — a guest, one who left, one waiting for the host — the whole table with its places', () => {
    const players = at({ ma: null, naga: 1, nick: 2 });
    expect(numbers(nine({ players }))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(takenSeats(nine({ players }))).toEqual(seatModels(nine({ players })));
    expect(numbers(nine({ players }, 'nobody'))).toHaveLength(9);
    expect(numbers(nine({ players: at({ ma: null, naga: 1 }, { ma: { request: { seat: 2, buyIn: 200 } } }) }))).toHaveLength(9);
  });

  it('the order of painting names every seat drawn, alone at the table too', () => {
    for (const layout of ['phone', 'side'] as Layout[]) {
      for (let count = 1; count <= 9; count += 1) {
        const order = paintOrder(tableSpots(count, layout), count);
        expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: count }, (_, k) => k));
      }
    }
  });
});
