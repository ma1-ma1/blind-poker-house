import { describe, expect, it } from 'vitest';
import { canChat, canReact, chatLines, chatUnread, liveReactions } from '../src/table/state.js';
import type { PlayerView, TableView } from '../src/table/types.js';

const player = (over: Partial<PlayerView>): PlayerView => ({
  playerId: 'p', nick: 'p', seat: null, stack: 200, away: false, host: false, owner: false, connected: true, request: null,
  buyIns: 200, left: false, rebuyRequest: null, rebuyUntil: null, lastBuyIn: 200, ...over,
});
const PLAYERS = [
  player({ playerId: 'ann', nick: 'Аня', seat: 1, host: true, owner: true }),
  player({ playerId: 'bob', nick: 'Боб', seat: null, left: true }),
  player({ playerId: 'eve', nick: 'Ева', seat: null, buyIns: 0 }),
];

function view(you = 'ann'): TableView {
  return {
    tableId: 't', seq: 9, serverTime: 1000, you: PLAYERS.find((p) => p.playerId === you) ?? null,
    config: {
      tableId: 't', smallBlind: 1, bigBlind: 2, buyIn: 200, seats: 6, keyWindowMs: 2000, turnMs: 25000, pauseMs: 6000,
      schedule: { mode: 'sequence', games: ['texas'], change: { every: 'hand' } }, bombPot: { enabled: true, bigBlinds: 3 },
      runItTwice: true, choiceMs: 10000, discardMs: 15000, runItTwiceMs: 15000, timeBank: { ms: 20000, price: 10 }, rebuyMs: 10000, idleMs: 0,
    },
    running: true, paused: false, players: PLAYERS, attempt: null, hand: null, handsPlayed: 0, choosing: null, noGame: false,
    votes: {}, myVote: null, configNext: null, closed: null, closing: false,
    chat: [
      { seq: 3, at: 0, playerId: 'ann', nick: 'Аня', text: 'привет' },
      { seq: 5, at: 60_000, playerId: 'bob', nick: 'Боб', text: 'вышел покурить' },
      { seq: 8, at: 120_000, playerId: 'bob', nick: 'Боб', text: 'я тут' },
    ],
  };
}

describe('the chat', () => {
  it('who writes: the players the host let in', () => {
    expect(canChat(view('ann'))).toBe(true);
    expect(canChat(view('bob'))).toBe(true);
    expect(canChat(view('eve'))).toBe(false);
  });

  it('the lines, mine marked, with the time', () => {
    expect(chatLines(view('bob'), (at) => `t${at / 60_000}`)).toEqual([
      { key: 3, time: 't0', nick: 'Аня', text: 'привет', mine: false },
      { key: 5, time: 't1', nick: 'Боб', text: 'вышел покурить', mine: true },
      { key: 8, time: 't2', nick: 'Боб', text: 'я тут', mine: true },
    ]);
  });

  it('unread: the messages of others after the last one seen', () => {
    expect(chatUnread(view('ann'), 0)).toBe(2);
    expect(chatUnread(view('ann'), 5)).toBe(1);
    expect(chatUnread(view('ann'), 8)).toBe(0);
    expect(chatUnread(view('bob'), 0)).toBe(1);
  });
});

describe('the reactions', () => {
  it('a seated player reacts; a reaction stays up six seconds (stage D11, 5; it was two and a half)', () => {
    expect(canReact(view('ann'))).toBe(true);
    expect(canReact(view('bob'))).toBe(false);
    const list = [
      { seat: 1, emoji: '👍', at: 1000 },
      { seat: 4, emoji: '😂', at: 3000 },
    ];
    expect(liveReactions(list, 6900)).toEqual([
      { seat: 1, emoji: '👍', at: 1000 },
      { seat: 4, emoji: '😂', at: 3000 },
    ]);
    expect(liveReactions(list, 7100)).toEqual([{ seat: 4, emoji: '😂', at: 3000 }]);
    // Two from one seat: the newer one.
    expect(liveReactions([...list, { seat: 1, emoji: '🔥', at: 3100 }], 3200)).toEqual([
      { seat: 4, emoji: '😂', at: 3000 },
      { seat: 1, emoji: '🔥', at: 3100 },
    ]);
  });
});
