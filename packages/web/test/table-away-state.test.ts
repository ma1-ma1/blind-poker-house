import { describe, expect, it } from 'vitest';
import { awayNote, bottomZone, isUrgent, statusLine, waitingForPlayers } from '../src/table/state.js';
import { PLAYERS, done, hand, view } from './fixtures.js';

const awayOf = (id: string) => PLAYERS.map((p) => (p.playerId === id ? { ...p, away: true } : p));
const twoOf = PLAYERS.filter((p) => p.playerId !== 'cat');

describe('in Away', () => {
  it('the bottom zone says so and offers the way back; my own turn still comes first', () => {
    const between = view({ players: awayOf('ann'), hand: done() });
    expect(bottomZone(between)).toBe('away');
    expect(statusLine(between)).toBe('Вы в Away');
    // Still in the hand being played and it is my turn: the buttons of the turn first.
    expect(bottomZone(view({ players: awayOf('ann') }))).toBe('turn');
    // Not seated: no away zone.
    expect(bottomZone(view({ players: PLAYERS.map((p) => (p.playerId === 'ann' ? { ...p, seat: null, away: true } : p)), hand: null }))).not.toBe('away');
    // Closed table: closed wins.
    expect(bottomZone(view({ players: awayOf('ann'), closed: { at: 1, reason: 'host' } }))).toBe('closed');
  });

  it('why: two missed turns, or a key that did not come; nothing when I went myself', () => {
    expect(awayNote('turns')).toBe('Вы пропустили два хода подряд, стол перевёл вас в Away');
    expect(awayNote('key')).toBe('Ваш ключ не дошёл вовремя, стол перевёл вас в Away');
    expect(awayNote(null)).toBeNull();
  });
});

describe('a table that cannot deal', () => {
  it('names who is in Away instead of promising the next hand', () => {
    const v = view({ players: twoOf.map((p) => (p.playerId === 'bob' ? { ...p, away: true } : p)), hand: done(), attempt: null });
    expect(waitingForPlayers(v)).toBe('Ждём игроков: Боб в Away');
    expect(statusLine(v)).toBe('Ждём игроков: Боб в Away');
    expect(statusLine(view({ players: twoOf.map((p) => ({ ...p, away: true })), hand: done() }, 'bob'))).toBe('Вы в Away');
    const both = view({ players: [...twoOf.map((p) => (p.playerId === 'bob' ? { ...p, away: true } : p)), { ...PLAYERS[2]!, away: true }], hand: done() });
    expect(waitingForPlayers(both)).toBe('Ждём игроков: Боб и Кэт в Away');
  });

  it('out of chips: waits for the rebuy; nobody at all: for a second player', () => {
    const broke = view({ players: twoOf.map((p) => (p.playerId === 'bob' ? { ...p, stack: 0 } : p)), hand: done() });
    expect(waitingForPlayers(broke)).toBe('Ждём докупа: Боб');
    expect(waitingForPlayers(view({ players: [PLAYERS[0]!], hand: null }))).toBe('Ждём второго игрока с фишками');
  });

  it('says nothing while the table deals, plays, waits for the host or is paused', () => {
    const alone = { players: twoOf.map((p) => (p.playerId === 'bob' ? { ...p, away: true } : p)) };
    expect(waitingForPlayers(view({ ...alone }))).toBeNull(); // the hand is live
    expect(waitingForPlayers(view({ ...alone, hand: done(), running: false }))).toBeNull();
    expect(waitingForPlayers(view({ ...alone, hand: done(), paused: true }))).toBeNull();
    expect(waitingForPlayers(view({ ...alone, hand: done(), choosing: { chooser: 1, options: ['texas'], fallback: 'texas', deadline: 0 } }))).toBeNull();
    const attempt = { variant: 'texas', handNo: 4, attemptNo: 1, seats: [1, 4], serverCommitment: 'c', phase: 'commit' as const, deadline: 0, committed: [], commitments: null, revealed: [] };
    expect(waitingForPlayers(view({ ...alone, hand: done(), attempt }))).toBeNull();
    expect(waitingForPlayers(view({ hand: done() }))).toBeNull(); // three players in
    expect(waitingForPlayers(view({ players: twoOf, hand: done() }))).toBeNull(); // two are enough
    expect(waitingForPlayers(view({ ...alone, hand: done(), closed: { at: 1, reason: 'host' } }))).toBeNull();
    expect(hand().phase).toBe('betting');
  });
});

describe('the last ten seconds', () => {
  it('ten and fewer are urgent, eleven and no clock are not', () => {
    expect(isUrgent(10)).toBe(true);
    expect(isUrgent(0)).toBe(true);
    expect(isUrgent(11)).toBe(false);
    expect(isUrgent(null)).toBe(false);
  });
});

describe('Leave seat', () => {
  it('goes now between hands; during a hand I am dealt into (folded too) or a deal set up with me, it waits', async () => {
    const { canLeaveSeat } = await import('../src/table/state.js');
    const { hand, done, view } = await import('./fixtures.js');
    expect(canLeaveSeat(view({ hand: null }))).toBe(true);
    expect(canLeaveSeat(view({ hand: done() }))).toBe(true);
    expect(canLeaveSeat(view())).toBe(false);
    const folded = hand({ seats: hand().seats.map((s) => (s.seat === 1 ? { ...s, folded: true } : s)) });
    expect(canLeaveSeat(view({ hand: folded }))).toBe(false);
    // A hand I was not dealt into (I sat down during it, or I was away).
    const without = hand({ seats: hand().seats.filter((s) => s.seat !== 1) });
    expect(canLeaveSeat(view({ hand: without }))).toBe(true);
    const attempt = { handNo: 4, attemptNo: 1, variant: 'texas', seats: [1, 4], serverCommitment: 'c', phase: 'commit' as const, deadline: 0, committed: [], commitments: null, revealed: [] };
    expect(canLeaveSeat(view({ hand: done(), attempt }))).toBe(false);
    expect(canLeaveSeat(view({ hand: done(), attempt: { ...attempt, seats: [4, 6] } }))).toBe(true);
    // Not seated, or the table is closed: there is nothing to leave.
    expect(canLeaveSeat(view({ hand: null }, 'nobody'))).toBe(false);
    expect(canLeaveSeat(view({ hand: null, closed: { at: 1, reason: 'host' } }))).toBe(false);
  });
});
