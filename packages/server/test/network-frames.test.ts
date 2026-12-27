/**
 * Everything the server sends (stage 9): not the view alone but every frame of every kind — views, the log, the
 * shares of an all-in, notices, errors, reactions — to every player and to somebody who only watches, over a game of
 * all seven kinds with all-ins, second runs, rabbits, shown cards and rebuys. Checked against what the server alone
 * knows, taken from its journal after the game:
 *
 *  - no frame holds a server secret or a player's key;
 *  - while a hand is in play no frame holds a card of another player or a board card that has not come;
 *  - after it, only the cards the showdown turned up and the cards shown with the button, to the last card;
 *  - the server sends no kind of frame but the six this test knows.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { apply, cardToString, initialState, type TableEvent } from '@bph/engine';
import type { ServerMessage, TableView } from '../../web/src/table/types.js';
import { ProgramClient } from './client.js';
import { CARD, cardsIn, keysIn, openTable, startServer, type Running } from './helpers.js';

let running: Running | undefined;
afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

const GAMES = ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'];
const STREET_CARDS: Record<string, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };

interface Truth {
  /** Seat to the nick of the player who was dealt its cards. */
  owner: Map<number, string>;
  /** Seat to every card it was dealt. */
  hole: Map<number, string[]>;
  /** Seat to the cards anybody may see once the hand is over: turned up at the showdown or shown with the button. */
  open: Map<number, Set<string>>;
  /** Cards on the table once the hand is over: the boards, the second run and the rabbit. */
  table: Set<string>;
}

/** What the server alone knows of every hand, from its journal. */
function truthOf(journal: readonly TableEvent[]): { hands: Map<number, Truth>; secrets: string[] } {
  const hands = new Map<number, Truth>();
  const secrets: string[] = [];
  let state = initialState(journal[0] as TableEvent);
  for (const event of journal.slice(1)) {
    state = apply(state, event);
    if (event.type === 'attempt-started') secrets.push(event.serverSecret);
    if (event.type === 'key-revealed') secrets.push(event.key);
    const hand = state.hand;
    if (hand === null) continue;
    const hs = hand.state;
    const truth: Truth = hands.get(hand.handNo) ?? { owner: new Map(), hole: new Map(), open: new Map(), table: new Set() };
    hands.set(hand.handNo, truth);
    for (const seat of hs.seats) {
      truth.owner.set(seat.seat, state.players.find((player) => player.playerId === hand.owners[String(seat.seat)])?.nick ?? '');
      truth.hole.set(seat.seat, seat.hole.map(cardToString));
      const open = truth.open.get(seat.seat) ?? new Set<string>();
      if (hs.phase === 'complete' && (hs.result?.shown ?? []).includes(seat.seat)) {
        for (const card of seat.hole) if (card !== seat.discarded) open.add(cardToString(card));
      }
      for (const card of hand.shown[String(seat.seat)] ?? []) open.add(cardToString(card));
      truth.open.set(seat.seat, open);
    }
    if (hs.phase === 'complete') {
      for (const board of hs.boards) for (const card of board) truth.table.add(cardToString(card));
      for (const card of hs.secondRun?.board ?? []) truth.table.add(cardToString(card));
      for (const board of hand.rabbit?.boards ?? []) for (const card of board) truth.table.add(cardToString(card));
    }
  }
  return { hands, secrets };
}

describe('every frame the server sends', () => {
  it(
    'of every kind, to players and to a watcher: no secret, no card that was not turned up, nothing ahead of the game',
    async () => {
      running = await startServer({ timing: { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 150, runoutStepMs: 0, rabbitMs: 0, rebuyMs: 300 } });
      const { tableId, clients } = await openTable(
        running.base,
        { nick: 'Alice', pin: '1111', seat: 1, buyIn: 300 },
        [
          { nick: 'Bob', pin: '2222', seat: 3, buyIn: 300 },
          { nick: 'Cat', pin: '3333', seat: 5, buyIn: 300 },
          { nick: 'Dan', pin: '4444', seat: 8, buyIn: 300 },
        ],
        { games: GAMES, buyIn: 300 },
      );
      const spy = new ProgramClient(running.base, tableId, 'Spy', '9999', 99);
      await spy.join();
      await spy.connect();
      const everyone = [...clients, spy];
      const host = clients[0] as ProgramClient;
      for (const client of clients) client.behaviour = { ...client.behaviour, allIn: 0.2, rabbit: 0.6, rebuy: 300, buyTime: 0.05 };
      host.behaviour.approve = true;

      // After every hand everybody asks for the log, and now and then somebody shows a card or reacts.
      const asked = new Map<ProgramClient, number>();
      for (let waited = 0; (host.view?.handsPlayed ?? 0) < 70; waited += 25) {
        if (waited > 150_000) throw new Error(`only ${host.view?.handsPlayed} hands`);
        for (const [k, client] of everyone.entries()) {
          const hand = client.view?.hand;
          if (hand == null || hand.phase !== 'complete' || asked.get(client) === hand.handNo) continue;
          asked.set(client, hand.handNo);
          client.send({ type: 'get-log' });
          const mine = hand.seats.find((seat) => seat.seat === client.view?.you?.seat);
          const kept = (mine?.cards ?? []).filter((card) => card !== mine?.thrown);
          if (kept.length > 0 && (hand.handNo + k) % 3 === 0) client.send({ type: 'show-cards', cards: [kept[0] as string] });
          if ((hand.handNo + k) % 5 === 0) client.send({ type: 'react', emoji: '🔥' });
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      for (const client of clients) client.behaviour.act = false;
      await new Promise((resolve) => setTimeout(resolve, 300));

      const journal = running.app.tables.journal(tableId);
      const { hands, secrets } = truthOf(journal);
      expect(secrets.length).toBeGreaterThan(200);
      const kinds = new Map<string, number>();
      let cards = 0;
      // What the logs held of the feed's new fields: the test means nothing if they never come.
      const feeds = { streets: 0, answers: 0, discards: 0, returned: 0 };

      for (const client of everyone) {
        /** Cards of a seat this client may be sent once the hand is over. */
        const mayHave = (handNo: number, seat: number): Set<string> => {
          const truth = hands.get(handNo);
          if (truth === undefined) throw new Error(`hand ${handNo} is not in the journal`);
          return truth.owner.get(seat) === client.nick ? new Set(truth.hole.get(seat)) : (truth.open.get(seat) ?? new Set());
        };
        for (const raw of client.frames) {
          for (const secret of secrets) if (raw.includes(secret)) throw new Error(`${client.nick}: a secret in a frame`);
          const message = JSON.parse(raw) as ServerMessage;
          kinds.set(message.type, (kinds.get(message.type) ?? 0) + 1);
          const words = keysIn(message);
          for (const word of ['serverSecret', 'deck', 'keys', 'setup', 'hole', 'owners', 'secret']) expect(words.has(word), `${message.type}: ${word}`).toBe(false);

          if (message.type === 'view') {
            const hand: TableView['hand'] = message.view.hand;
            if (hand === null) {
              expect(cardsIn(message)).toEqual([]);
              continue;
            }
            const truth = hands.get(hand.handNo);
            const over = hand.phase === 'complete';
            for (const seat of hand.seats) {
              const mine = truth?.owner.get(seat.seat) === client.nick;
              const allowed = over || mine ? mayHave(hand.handNo, seat.seat) : new Set<string>();
              for (const card of seat.cards ?? []) {
                cards += 1;
                if (!allowed.has(card)) throw new Error(`${client.nick}: ${card} of seat ${seat.seat} in a view of hand ${hand.handNo} (${hand.phase})`);
              }
              if (seat.thrown !== null && !mine) throw new Error(`${client.nick}: the thrown card of seat ${seat.seat}`);
            }
            if (!over) {
              for (const board of hand.boards) expect(board).toHaveLength(STREET_CARDS[hand.street] as number);
              expect(hand.result).toBeNull();
              expect(hand.secondRun).toBeNull();
              expect(hand.rabbit ?? null).toBeNull();
              if (hand.legal !== null) expect(truth?.owner.get(hand.legal.seat)).toBe(client.nick);
            }
            // Every card in the frame is accounted for: a seat's, or on the table.
            const seen = new Set([...hand.seats.flatMap((seat) => [...(seat.cards ?? []), ...(seat.thrown === null ? [] : [seat.thrown])]), ...hand.boards.flat(), ...(hand.secondRun ?? []), ...(hand.rabbit?.boards.flat() ?? [])]);
            for (const card of (hand.result?.hands ?? []).flatMap((entry) => [...entry.cards, ...entry.results.flatMap((one) => one.cards)])) {
              if (!seen.has(card)) throw new Error(`${client.nick}: ${card} in the result and nowhere on the table`);
            }
            const elsewhere = cardsIn({ ...message.view, hand: { ...hand, seats: [], boards: [], secondRun: null, rabbit: null, result: null } });
            expect(elsewhere).toEqual([]);
          } else if (message.type === 'log') {
            for (const entry of message.entries) {
              if (entry.kind !== 'hand') continue;
              const truth = hands.get(entry.handNo);
              for (const item of entry.hands) {
                const allowed = mayHave(entry.handNo, item.seat);
                for (const card of item.cards ?? []) {
                  cards += 1;
                  if (!allowed.has(card)) throw new Error(`${client.nick}: ${card} of seat ${item.seat} in the log of hand ${entry.handNo}`);
                }
                if (item.discarded !== null && truth?.owner.get(item.seat) !== client.nick) throw new Error(`${client.nick}: a thrown card in the log`);
              }
              for (const card of [...entry.boards.flat(), ...(entry.secondRun ?? []), ...(entry.rabbit?.boards.flat() ?? [])]) {
                if (truth?.table.has(card) !== true) throw new Error(`${client.nick}: ${card} on a board in the log of hand ${entry.handNo}`);
              }
              // The feed of the log (stage D10, 5): the times, the answers to Run it twice, who threw a card and who
              // took what hold no card at all; every time lies inside the hand, a show by the button after it.
              const { hands: _hands, boards: _boards, secondRun: _second, rabbit: _rabbit, ...rest } = entry;
              expect(cardsIn(rest)).toEqual([]);
              // This server sends every field of the feed.
              const { startedAt, streets, discards, runItTwice, shows, returned } = entry;
              if (startedAt === undefined || streets === undefined || discards === undefined || runItTwice === undefined || shows === undefined || returned === undefined) throw new Error('a hand of the log without the fields of the feed');
              expect(startedAt).toBeLessThanOrEqual(entry.at);
              for (const one of [...entry.actions, ...streets, ...discards, ...(runItTwice === null ? [] : [runItTwice])]) {
                if (one.at === undefined || one.at < startedAt || one.at > entry.at) throw new Error(`${client.nick}: a time outside hand ${entry.handNo}`);
              }
              for (const one of shows) expect(one.at).toBeGreaterThanOrEqual(entry.at);
              for (const pot of entry.pots) expect((pot.shares ?? []).reduce((sum, share) => sum + share.amount, 0)).toBe(pot.amount);
              feeds.streets += streets.length;
              feeds.answers += runItTwice?.answers.length ?? 0;
              feeds.discards += discards.length;
              feeds.returned += returned === null ? 0 : 1;
            }
          } else if (message.type === 'equity') {
            expect(cardsIn(message)).toEqual([]);
            for (const step of [...message.steps, ...(message.boards ?? []).flat()]) {
              expect(Object.values(step).reduce((sum, percent) => sum + percent, 0)).toBe(100);
              for (const percent of Object.values(step)) expect(Number.isInteger(percent) && percent >= 0 && percent <= 100).toBe(true);
            }
          } else {
            // A notice, an error, a reaction: words and no cards.
            expect(['notice', 'error', 'reaction']).toContain(message.type);
            expect(JSON.stringify(message)).not.toMatch(new RegExp(`"${CARD.source.slice(1, -1)}"`));
          }
        }
      }

      // The game the frames came from had everything in it.
      for (const kind of kinds.keys()) expect(['view', 'log', 'equity', 'reaction', 'error', 'notice']).toContain(kind);
      for (const kind of ['view', 'log', 'equity', 'reaction']) expect(kinds.get(kind) ?? 0, kind).toBeGreaterThan(0);
      // The errors are answers to this test's own late or misplaced messages, never the server's own failure.
      const errors = new Set(everyone.flatMap((client) => client.errors.map((error) => error.code)));
      expect(errors.has('server-error')).toBe(false);
      for (const code of errors) expect(['wrong-phase', 'not-in-hand', 'not-seated', 'too-fast', 'bad-card', 'already-sent', 'refused', 'not-your-turn', 'in-hand', 'no-request', 'cannot-afford', 'already-bought', 'already-asked']).toContain(code);
      expect(cards).toBeGreaterThan(5000);
      for (const [name, count] of Object.entries(feeds)) expect(count, name).toBeGreaterThan(0);
      const dealt = running.app.tables.stateOf(tableId)?.hands ?? [];
      for (const game of GAMES) expect(dealt.filter((hand) => hand.variant === game).length, game).toBeGreaterThan(4);
      expect(dealt.filter((hand) => hand.secondRun !== null).length).toBeGreaterThan(0);
      expect(dealt.filter((hand) => hand.rabbit !== null).length).toBeGreaterThan(0);
      expect(journal.filter((event) => event.type === 'cards-shown').length).toBeGreaterThan(5);
      expect(spy.frames.length).toBeGreaterThan(500);
    },
    240_000,
  );
});
