import { describe, expect, it } from 'vitest';
import {
  errorText,
  hostRequests,
  rebuyPanel,
  rebuyRequests,
  settingsChanges,
  settingsForm,
  statusLine,
  tableChart,
  timeBankButton,
  voteOptions,
} from '../src/table/state.js';
import type { HandView, PlayerView, TableView } from '../src/table/types.js';

const player = (over: Partial<PlayerView>): PlayerView => ({
  playerId: 'p', nick: 'p', seat: null, stack: 200, away: false, host: false, owner: false, connected: true, request: null,
  buyIns: 200, left: false, rebuyRequest: null, rebuyUntil: null, lastBuyIn: 200, ...over,
});
const PLAYERS = [
  player({ playerId: 'ann', nick: 'Аня', seat: 1, host: true, owner: true, stack: 350 }),
  player({ playerId: 'bob', nick: 'Боб', seat: 4, stack: 0, buyIns: 300, lastBuyIn: 100 }),
  player({ playerId: 'cat', nick: 'Кэт', seat: null, stack: 150, left: true }),
  player({ playerId: 'dan', nick: 'Дэн', seat: 2, stack: 100, away: true, buyIns: 100, lastBuyIn: 100 }),
];

function hand(over: Partial<HandView> = {}): HandView {
  return {
    handNo: 7, variant: 'texas', button: 1, smallBlind: 1, bigBlind: 2, serverCommitment: 'c', commitments: {},
    seats: [
      { seat: 1, playerId: 'ann', nick: 'Аня', stack: 340, bet: 2, committed: 2, folded: false, allIn: false, cards: ['As', 'Kd'], thrown: null },
      { seat: 2, playerId: 'dan', nick: 'Дэн', stack: 99, bet: 1, committed: 1, folded: false, allIn: false, cards: null, thrown: null },
    ],
    boards: [[]], street: 'preflop', phase: 'betting', toAct: 1, turnDeadline: 26000, pot: 13, legal: { seat: 1, canCheck: true, call: 0, raise: { min: 4, max: 342 } },
    history: [], bombPot: null, pending: [], runItTwice: null, secondRun: null, result: null, dead: 10, timeBought: null,
    ...over,
  };
}

function view(over: Partial<TableView> = {}, you = 'ann'): TableView {
  const players = over.players ?? PLAYERS;
  return {
    tableId: 't', seq: 1, serverTime: 1000, you: players.find((p) => p.playerId === you) ?? null,
    config: {
      tableId: 't', smallBlind: 1, bigBlind: 2, buyIn: 200, seats: 6, keyWindowMs: 2000, turnMs: 25000, pauseMs: 6000,
      schedule: { mode: 'sequence', games: ['texas', 'omaha-4'], change: { every: 'hand' } }, bombPot: { enabled: true, bigBlinds: 3 },
      runItTwice: true, choiceMs: 10000, discardMs: 15000, runItTwiceMs: 15000, timeBank: { ms: 20000, price: 10 }, rebuyMs: 10000, idleMs: 0,
    },
    running: true, paused: false, players, attempt: null, hand: hand(), handsPlayed: 6, choosing: null, noGame: false,
    votes: {}, myVote: null, configNext: null, closed: null, closing: false, chat: [],
    ...over,
  };
}

describe('the table chart', () => {
  it('everyone who bought chips: buy-ins, stack, result; who left and with what', () => {
    expect(tableChart(view())).toEqual([
      { playerId: 'ann', nick: 'Аня', buyIns: 200, stack: 350, result: 150, note: null, me: true, wins: 0, rebuys: 0 },
      { playerId: 'dan', nick: 'Дэн', buyIns: 100, stack: 100, result: 0, note: 'отошёл', me: false, wins: 0, rebuys: 0 },
      { playerId: 'bob', nick: 'Боб', buyIns: 300, stack: 0, result: -300, note: null, me: false, wins: 0, rebuys: 0 },
      { playerId: 'cat', nick: 'Кэт', buyIns: 200, stack: 150, result: -50, note: 'вышел с 150', me: false, wins: 0, rebuys: 0 },
    ]);
    // Nobody who never bought in.
    expect(tableChart(view({ players: [...PLAYERS, player({ playerId: 'eve', nick: 'Ева', stack: 0, buyIns: 0 })] }))).toHaveLength(4);
  });
});

describe('buying chips again', () => {
  it('in the window: one tap for the last rebuy, seconds left; the line under the table says so', () => {
    const players = PLAYERS.map((p) => (p.playerId === 'bob' ? { ...p, rebuyUntil: 9000 } : p));
    const v = view({ players, hand: hand({ phase: 'complete', toAct: null, legal: null }) }, 'bob');
    expect(rebuyPanel(v, 0)).toEqual({ quick: 100, limit: 200, secondsLeft: 8, waiting: null });
    expect(rebuyPanel(v, 3500)).toMatchObject({ secondsLeft: 5 });
    expect(statusLine(v)).toBe('Докупить фишки? Не больше 200 — сразу, больше — через хоста');
  });

  it('out of the window: through the host; waiting for him; nothing while I have chips', () => {
    const v = view({ hand: null }, 'bob');
    expect(rebuyPanel(v, 0)).toEqual({ quick: 100, limit: null, secondsLeft: null, waiting: null });
    expect(statusLine(v)).toBe('Фишки кончились. Докуп — через хоста');
    const asked = PLAYERS.map((p) => (p.playerId === 'bob' ? { ...p, rebuyRequest: 500 } : p));
    expect(rebuyPanel(view({ players: asked, hand: null }, 'bob'), 0)).toEqual({ quick: 100, limit: null, secondsLeft: null, waiting: 500 });
    expect(statusLine(view({ players: asked, hand: null }, 'bob'))).toBe('Ждём, когда хост подтвердит докуп 500');
    // A player with chips may ask for more between hands.
    expect(rebuyPanel(view({ hand: null }, 'ann'), 0)).toEqual({ quick: 200, limit: null, secondsLeft: null, waiting: null });
    expect(rebuyPanel(view({}, 'ann'), 0)).toBeNull();
  });

  it('the host sees the requests for chips', () => {
    const asked = PLAYERS.map((p) => (p.playerId === 'bob' ? { ...p, rebuyRequest: 500 } : p));
    expect(rebuyRequests(view({ players: asked }))).toEqual([{ playerId: 'bob', nick: 'Боб', amount: 500 }]);
    expect(rebuyRequests(view({ players: asked }, 'bob'))).toEqual([]);
    expect(hostRequests(view({ players: asked }))).toEqual([]);
  });
});

describe('the time bank', () => {
  it('on my turn, once, if I keep chips to play', () => {
    expect(timeBankButton(view())).toEqual({ label: '+20 с за 10' });
    expect(timeBankButton(view({ hand: hand({ timeBought: 1 }) }))).toBeNull();
    expect(timeBankButton(view({ hand: hand({ toAct: 2, legal: null }) }))).toBeNull();
    expect(timeBankButton(view({ hand: hand({ seats: hand().seats.map((s) => (s.seat === 1 ? { ...s, stack: 10 } : s)) }) }))).toBeNull();
  });
});

describe('the host', () => {
  it('the right goes by vote: the seated players but the host, with the votes they have', () => {
    expect(voteOptions(view({ votes: { dan: 2 }, myVote: 'dan' }, 'bob'))).toEqual([
      { playerId: 'dan', nick: 'Дэн', votes: 2, mine: true },
      { playerId: 'bob', nick: 'Боб', votes: 0, mine: false },
    ]);
  });

  it('the settings as a form, and back as only what changed', () => {
    const form = settingsForm(view().config);
    expect(form).toEqual({
      smallBlind: 1, bigBlind: 2, buyIn: 200, turnSeconds: 25, pauseSeconds: 6, timeSeconds: 20, timePrice: 10,
      bombPot: true, bombBigBlinds: 3, games: ['texas', 'omaha-4'], mode: 'sequence', runItTwice: true, rabbit: false, bombChance: 0, bombChanceIn: 'all', straddle: false,
    });
    expect(settingsChanges(form, view().config)).toEqual({});
    expect(settingsChanges({ ...form, smallBlind: 2, bigBlind: 4, turnSeconds: 30, timePrice: 20, games: ['omaha-4'] }, view().config)).toEqual({
      smallBlind: 2, bigBlind: 4, turnMs: 30000, timeBank: { ms: 20000, price: 20 },
      schedule: { mode: 'sequence', games: ['omaha-4'], change: { every: 'hand' } },
    });
    expect(settingsChanges({ ...form, bombPot: false }, view().config)).toEqual({ bombPot: { enabled: false, bigBlinds: 3 } });
  });

  it('what a change waits for, and the errors in words', () => {
    expect(statusLine(view({ hand: hand({ toAct: 2, legal: null }), configNext: { bigBlind: 10 } }))).toBe('Ходит Дэн');
    for (const code of ['bad-config', 'already-bought', 'cannot-afford', 'not-seated', 'in-hand', 'already-asked', 'not-owner', 'table-full', 'too-many']) {
      expect(errorText(code)).not.toBe(errorText('no-such-code'));
    }
     // The limits are one number each: no line breaks inside a million.
    for (const code of ['bad-amount', 'bad-config']) expect(errorText(code)).toContain('1\u00a0000\u00a0000');
  });
});

describe('after leaving the seat', () => {
  it('the way back', () => {
    expect(statusLine(view({ hand: null }, 'cat'))).toBe('Вы вышли из-за стола со стеком 150. Выберите место, чтобы вернуться');
  });
});
