/**
 * The cards of a hand belong to the player who was dealt them, whoever sits in that seat afterwards (stage 9).
 * Between two hands a seat can change hands: one player leaves it, another who had left comes back into it. The
 * newcomer used to be shown the last hand's cards of that seat as his own, and could show them to the table.
 */
import { describe, expect, it } from 'vitest';
import { cardToString, tableLog } from '../src/index.js';
import { CONFIG, Harness, finishHand } from './table-harness.js';

function seatChangesHands(): { table: Harness; bobCards: string[] } {
  const table = new Harness({ ...CONFIG, pauseMs: 5000, rabbit: true });
  table.seat('host', 1);
  table.seat('bob', 3);
  table.seat('cat', 5);
  table.seat('dan', 7);
  table.run({ type: 'leave-seat', playerId: 'dan' });
  table.run({ type: 'start', playerId: 'host' });
  table.deal();
  const bobCards = (table.state.hand?.state.seats.find((seat) => seat.seat === 3)?.hole ?? []).map(cardToString);
  finishHand(table);
  // Nobody's cards were turned up; Bob leaves his seat and Dan, back from a break, takes it before the next deal.
  expect(table.state.hand?.state.result?.shown).toEqual([]);
  table.run({ type: 'leave-seat', playerId: 'bob' });
  table.run({ type: 'request-seat', playerId: 'dan', seat: 3, buyIn: 200 });
  expect(table.state.players.find((player) => player.playerId === 'dan')?.seat).toBe(3);
  return { table, bobCards };
}

describe('the cards of a seat that changed hands after the deal', () => {
  it('the newcomer is not shown the cards that were dealt to the player before him', () => {
    const { table, bobCards } = seatChangesHands();
    const seat = table.view('dan').hand?.seats.find((entry) => entry.seat === 3);
    expect(seat?.cards).toBeNull();
    expect(seat?.thrown).toBeNull();
    expect(table.view('dan').hand?.seats.every((entry) => entry.cards === null)).toBe(true);
    // The hand is still Bob's: his name is on it and he sees his cards.
    expect(seat?.nick).toBe('bob');
    expect(table.view('bob').hand?.seats.find((entry) => entry.seat === 3)?.cards).toEqual(bobCards);
    // The log goes by who played, as it did.
    const logged = (viewer: string) => {
      const entry = tableLog(table.events, viewer).find((item) => item.kind === 'hand');
      return entry?.kind === 'hand' ? entry.hands.find((hand) => hand.seat === 3)?.cards : undefined;
    };
    expect(logged('dan')).toBeNull();
    expect(logged('bob')).toEqual(bobCards);
  });

  it('he cannot show those cards to the table, one guess at a time or all at once, nor ask for the rabbit', () => {
    const { table, bobCards } = seatChangesHands();
    expect(table.attempt({ type: 'show-cards', playerId: 'dan', cards: bobCards })).toMatchObject({ ok: false, error: { code: 'not-in-hand' } });
    for (let card = 0; card < 52; card += 1) {
      expect(table.attempt({ type: 'show-cards', playerId: 'dan', cards: [cardToString(card)] }).ok).toBe(false);
    }
    expect(table.attempt({ type: 'rabbit', playerId: 'dan' })).toMatchObject({ ok: false, error: { code: 'not-in-hand' } });
    // Bob, out of his seat, may still show the hand he played, and ask for the rabbit.
    expect(table.run({ type: 'show-cards', playerId: 'bob', cards: [bobCards[0] as string] })).toMatchObject([{ type: 'cards-shown', seat: 3 }]);
    expect(table.view('dan').hand?.seats.find((entry) => entry.seat === 3)?.cards).toEqual([bobCards[0]]);
    expect(table.run({ type: 'rabbit', playerId: 'bob' })).toMatchObject([{ type: 'rabbit-shown', seat: 3 }]);
  });
});
