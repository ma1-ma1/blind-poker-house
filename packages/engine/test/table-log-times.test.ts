/**
 * The log as a feed (stage D10, 5): the journal knows when everything happened, the log did not say — only when a hand
 * ended. Here: the time of every action, street, show and note, how long a hand took, the bet returned, the answers to
 * Run it twice, who chose the game. And what stays out of it, as before: other players' cards and thrown cards.
 */
import { describe, expect, it } from 'vitest';
import { cardToString, legalActions, tableLog, type LogHand, type LogNote, type VariantId } from '../src/index.js';
import { CONFIG, Harness } from './table-harness.js';

function seated(games: VariantId[] = ['texas'], config: Partial<typeof CONFIG> = {}): Harness {
  const table = new Harness({ ...CONFIG, schedule: { mode: 'sequence', games, change: { every: 'hand' } }, ...config });
  table.seat('host', 1, 200);
  table.seat('bob', 2, 200);
  table.seat('cat', 3, 200);
  table.run({ type: 'start', playerId: 'host' });
  return table;
}
const idAt = (table: Harness, seat: number): string => table.state.players.find((p) => p.seat === seat)?.playerId as string;
const seatOf = (table: Harness, id: string): number => table.state.players.find((p) => p.playerId === id)?.seat as number;

/** One step of the hand, a second after the one before: `how` says what the player to act does. */
function step(table: Harness, how: (id: string, canCheck: boolean) => 'fold' | 'check' | 'call' | 'all-in'): boolean {
  const hand = table.state.hand?.state;
  if (hand === undefined || hand.phase === 'complete') return false;
  table.now += 1000;
  if (hand.phase === 'discard') {
    const seat = hand.pending[0] as number;
    const card = hand.seats.find((s) => s.seat === seat)?.hole[0] as number;
    table.run({ type: 'act', playerId: idAt(table, seat), action: { type: 'discard', card: cardToString(card) } });
    return true;
  }
  if (hand.phase === 'run-it-twice') {
    const seat = hand.pending[0] as number;
    table.run({ type: 'act', playerId: idAt(table, seat), action: { type: 'run-it-twice', agree: idAt(table, seat) !== 'cat' } });
    return true;
  }
  const legal = legalActions(hand);
  if (legal === null) throw new Error('nobody to act');
  const id = idAt(table, legal.seat);
  const what = how(id, legal.canCheck);
  const action = what === 'all-in' ? (legal.raise !== null ? { type: 'raise' as const, to: legal.raise.max } : { type: 'call' as const }) : { type: what };
  table.run({ type: 'act', playerId: id, action });
  return true;
}
function play(table: Harness, how: Parameters<typeof step>[1] = (_, canCheck) => (canCheck ? 'check' : 'call')): void {
  for (let guard = 0; guard < 500; guard += 1) if (!step(table, how)) return;
  throw new Error('the hand does not end');
}
const hands = (table: Harness, viewer: string): LogHand[] => tableLog(table.events, viewer).filter((entry): entry is LogHand => entry.kind === 'hand');
const notes = (table: Harness, viewer: string): LogNote[] => tableLog(table.events, viewer).filter((entry): entry is LogNote => entry.kind === 'note');

describe('the log knows when', () => {
  it('a hand began and ended, and every action in it: the blinds at the deal, each move at its own second', () => {
    const table = seated();
    table.deal();
    const dealt = table.now;
    play(table);
    const hand = hands(table, 'bob')[0] as LogHand;
    expect(hand.startedAt).toBe(dealt);
    expect(hand.at).toBe(table.now);
    expect(hand.at - hand.startedAt).toBeGreaterThan(5000);
    const blinds = hand.actions.filter((action) => action.type === 'small-blind' || action.type === 'big-blind');
    expect(blinds.map((action) => action.at)).toEqual([dealt, dealt]);
    const moves = hand.actions.filter((action) => !blinds.includes(action));
    // A second apart, in order; the last one ended the hand.
    expect(moves.map((action) => action.at)).toEqual(moves.map((_, k) => dealt + (k + 1) * 1000));
    expect(moves.at(-1)?.at).toBe(hand.at);
  });

  it('each street came out: the flop, the turn and the river, with the move that ended the street before', () => {
    const table = seated();
    table.deal();
    play(table);
    const hand = hands(table, 'host')[0] as LogHand;
    expect(hand.streets.map((street) => street.street)).toEqual(['flop', 'turn', 'river']);
    for (const street of hand.streets) {
      // The last action of the street before it is the one the cards came with.
      const before = hand.actions.filter((action) => action.street === { flop: 'preflop', turn: 'flop', river: 'turn' }[street.street]).at(-1);
      expect(street.at, street.street).toBe(before?.at);
    }
  });

  it('a hand won before the flop has no streets', () => {
    const table = seated();
    table.deal();
    play(table, () => 'fold');
    const hand = hands(table, 'host')[0] as LogHand;
    expect(hand.streets).toEqual([]);
    expect(hand.boards[0]).toEqual([]);
  });

  it('an all-in before the flop: the three streets at once, with the call', () => {
    const table = seated();
    table.deal();
    play(table, (id) => (id === 'cat' ? 'fold' : 'all-in'));
    const hand = hands(table, 'cat')[0] as LogHand;
    expect(hand.streets.map((street) => [street.street, street.at])).toEqual([['flop', hand.at], ['turn', hand.at], ['river', hand.at]]);
  });
});

describe('what else the log says of a hand', () => {
  it('the bet nobody could call goes back: who and how much', () => {
    const table = new Harness({ ...CONFIG });
    table.seat('host', 1, 200);
    table.seat('bob', 2, 80);
    table.run({ type: 'start', playerId: 'host' });
    table.deal();
    play(table, () => 'all-in');
    const hand = hands(table, 'bob')[0] as LogHand;
    expect(hand.returned).toEqual({ seat: 1, amount: 120 });
    // Nothing to give back where the stacks were equal.
    const even = seated();
    even.deal();
    play(even);
    expect((hands(even, 'bob')[0] as LogHand).returned).toBeNull();
  });

  it('the shares of a pot: who took how much of it', () => {
    const table = seated();
    table.deal();
    play(table);
    const hand = hands(table, 'bob')[0] as LogHand;
    for (const pot of hand.pots) {
      expect(pot.shares.map((share) => share.seat).sort()).toEqual([...pot.winners].sort());
      expect(pot.shares.reduce((sum, share) => sum + share.amount, 0)).toBe(pot.amount);
    }
  });

  it('Run it twice: who said what, and when the question was closed', () => {
    const table = seated(['texas'], { runItTwice: true });
    table.deal();
    // Host and Bob all in, Cat folds: the two are asked; nobody says no.
    play(table, (id) => (id === 'cat' ? 'fold' : 'all-in'));
    const hand = hands(table, 'cat')[0] as LogHand;
    expect(hand.runItTwice?.answers.map((answer) => [idAt(table, answer.seat), answer.agree]).sort()).toEqual([['bob', true], ['host', true]]);
    expect(hand.secondRun).not.toBeNull();
    expect(hand.runItTwice?.at).toBe(hand.at);
    // No question in a hand with no all-in.
    const plain = seated(['texas'], { runItTwice: true });
    plain.deal();
    play(plain);
    expect((hands(plain, 'bob')[0] as LogHand).runItTwice).toBeNull();
  });

  it('Pineapple: who threw a card and when — not which, but to its owner', () => {
    const table = seated(['pineapple']);
    table.deal();
    play(table);
    const mine = hands(table, 'bob')[0] as LogHand;
    expect(mine.discards.map((one) => one.seat).sort()).toEqual([1, 2, 3]);
    for (const one of mine.discards) expect(one.at).toBeGreaterThan(mine.startedAt);
    // The card itself: mine alone, as before.
    expect(mine.hands.filter((seat) => seat.discarded !== null).map((seat) => seat.seat)).toEqual([seatOf(table, 'bob')]);
    expect(JSON.stringify(mine.discards)).not.toMatch(/[2-9TJQKA][shdc]/);
  });

  it('cards shown by the button after the hand: when', () => {
    const table = seated();
    table.deal();
    play(table, (id, canCheck) => (id === 'cat' ? 'fold' : canCheck ? 'check' : 'call'));
    table.now += 1500;
    const cards = (table.state.hand?.state.seats.find((seat) => seat.seat === 3)?.hole ?? []).map(cardToString);
    table.run({ type: 'show-cards', playerId: 'cat', cards });
    const hand = hands(table, 'bob')[0] as LogHand;
    expect(hand.shows).toEqual([{ seat: 3, at: table.now }]);
    expect(hand.hands.find((seat) => seat.seat === 3)).toMatchObject({ cards, shown: 'button' });
  });
});

describe('the notes between the hands', () => {
  it('the game the button chose, and by whom; a game the row gives is not a note', () => {
    const table = new Harness({ ...CONFIG, schedule: { mode: 'dealers-choice', games: ['texas', 'omaha-4'], change: { every: 'hand' } } });
    table.seat('host', 1, 200);
    table.seat('bob', 2, 200);
    table.run({ type: 'start', playerId: 'host' });
    table.startAttempt();
    const chooser = table.state.choosing?.chooser as number;
    table.now += 2000;
    table.run({ type: 'choose-game', playerId: idAt(table, chooser), game: 'omaha-4' });
    const chosen = notes(table, 'bob').filter((note) => note.event === 'game-chosen');
    expect(chosen).toHaveLength(1);
    expect(chosen[0]).toMatchObject({ at: table.now, nick: table.state.players.find((p) => p.seat === chooser)?.nick, detail: { game: 'omaha-4' } });
    expect(notes(seatedAndPlayed(), 'bob').some((note) => note.event === 'game-chosen')).toBe(false);
  });

  it('a rebuy asked for', () => {
    const table = seated();
    table.deal();
    play(table);
    table.now += 1000;
    table.run({ type: 'rebuy', playerId: 'bob', amount: 500 });
    const asked = notes(table, 'host').find((note) => note.event === 'rebuy-requested');
    // Over the limit of one buy-in: it waits for the host, and the log says so.
    if (table.state.players.find((p) => p.playerId === 'bob')?.rebuyRequest != null) expect(asked).toMatchObject({ nick: 'bob', at: table.now, detail: { amount: 500 } });
    else expect(notes(table, 'host').some((note) => note.event === 'rebought')).toBe(true);
  });
});

function seatedAndPlayed(): Harness {
  const table = seated(['texas', 'omaha-4']);
  table.deal();
  play(table);
  return table;
}
