import { describe, expect, it } from 'vitest';
import { errorText, logText, ownKeysCheck, showPanel, statusLine, summaryText } from '../src/table/state.js';
import type { HandView, LogEntryView, PlayerView, TableView } from '../src/table/types.js';

const player = (over: Partial<PlayerView>): PlayerView => ({
  playerId: 'p', nick: 'p', seat: null, stack: 200, away: false, host: false, owner: false, connected: true, request: null,
  buyIns: 200, left: false, rebuyRequest: null, rebuyUntil: null, lastBuyIn: 200, ...over,
});
const PLAYERS = [
  player({ playerId: 'ann', nick: 'Аня', seat: 1, host: true, owner: true, stack: 350 }),
  player({ playerId: 'bob', nick: 'Боб', seat: 2, stack: 0, buyIns: 300 }),
  player({ playerId: 'cat', nick: 'Кэт', seat: null, stack: 150, left: true }),
];

function hand(over: Partial<HandView> = {}): HandView {
  return {
    handNo: 7, variant: 'texas', button: 1, smallBlind: 1, bigBlind: 2, serverCommitment: 'c', commitments: {},
    seats: [
      { seat: 1, playerId: 'ann', nick: 'Аня', stack: 350, bet: 0, committed: 2, folded: false, allIn: false, cards: ['As', 'Kd'], thrown: null },
      { seat: 2, playerId: 'bob', nick: 'Боб', stack: 0, bet: 0, committed: 2, folded: true, allIn: false, cards: null, thrown: null },
    ],
    boards: [['2h', '9s', 'Tc', 'Jd', 'Qd']], street: 'river', phase: 'complete', toAct: null, turnDeadline: null, pot: 4, legal: null,
    history: [], bombPot: null, pending: [], runItTwice: null, secondRun: null, dead: 0, timeBought: null,
    result: { wonByFold: true, returned: null, pots: [{ amount: 4, winners: [1], shares: [{ seat: 1, amount: 4 }], results: [[1]] }], shown: [], hands: [], net: [] },
    ...over,
  };
}

function view(over: Partial<TableView> = {}, you = 'ann'): TableView {
  const players = over.players ?? PLAYERS;
  return {
    tableId: 'abc123', seq: 1, serverTime: 1000, you: players.find((p) => p.playerId === you) ?? null,
    config: {
      tableId: 'abc123', smallBlind: 1, bigBlind: 2, buyIn: 200, seats: 6, keyWindowMs: 2000, turnMs: 25000, pauseMs: 6000,
      schedule: { mode: 'sequence', games: ['texas'], change: { every: 'hand' } }, bombPot: { enabled: true, bigBlinds: 3 },
      runItTwice: true, choiceMs: 10000, discardMs: 15000, runItTwiceMs: 15000, timeBank: { ms: 20000, price: 10 }, rebuyMs: 10000, idleMs: 1800000,
    },
    running: true, paused: false, players, attempt: null, hand: hand(), handsPlayed: 7, choosing: null, noGame: false,
    votes: {}, myVote: null, configNext: null, closed: null, closing: false, chat: [],
    ...over,
  };
}

describe('show the cards', () => {
  it('after the hand, before the next, my cards not yet seen by the table', () => {
    expect(showPanel(view())).toEqual({ cards: ['As', 'Kd'] });
    expect(showPanel(view({ hand: hand({ phase: 'betting' }) }))).toBeNull();
    expect(showPanel(view({ attempt: { variant: 'texas', handNo: 8, attemptNo: 1, seats: [1, 2], serverCommitment: 'c', phase: 'commit', deadline: 0, committed: [], commitments: null, revealed: [] } }))).toBeNull();
    expect(showPanel(view({}, 'cat'))).toBeNull();
    // Turned up at the showdown already: nothing to show.
    expect(showPanel(view({ hand: hand({ result: { ...(hand().result as NonNullable<HandView['result']>), shown: [1] } }) }))).toBeNull();
    // Pineapple: the thrown card stays out.
    const pine = hand({ variant: 'pineapple', seats: hand().seats.map((s) => (s.seat === 1 ? { ...s, cards: ['As', 'Kd', '7c'], thrown: '7c' } : s)) });
    expect(showPanel(view({ hand: pine }))).toEqual({ cards: ['As', 'Kd'] });
    expect(showPanel(view({ closed: { at: 1, reason: 'host' } }))).toBeNull();
  });
});

describe('the end of the game', () => {
  it('the line under the table', () => {
    expect(statusLine(view({ closed: { at: 1, reason: 'host' } }))).toBe('Стол закрыт');
    expect(statusLine(view({ closed: { at: 1, reason: 'idle' } }))).toBe('Стол закрыт: долго ничего не происходило');
    expect(statusLine(view({ closing: true, hand: hand({ phase: 'betting', toAct: 2 }) }))).toBe('Стол закроется после этой раздачи');
    expect(errorText('closed')).not.toBe(errorText('no-such-code'));
    expect(errorText('bad-card')).not.toBe(errorText('no-such-code'));
  });

  it('the result as text for the bot: everyone who bought in, the sum is zero', () => {
    expect(summaryText(view({ closed: { at: 1, reason: 'host' } }), '15.12.2026')).toBe(
      ['Blind Poker House, стол abc123, 15.12.2026', 'Сыграно раздач: 7', 'Аня: закуп 200, стек 350, +150', 'Боб: закуп 300, стек 0, −300', 'Кэт: закуп 200, стек 150, −50', 'Сумма итогов: −200'].join('\n'),
    );
  });

  it('my own keys against the published ones: the dealt attempt and the voided ones', () => {
    const k = (n: string) => n.repeat(64);
    const file = {
      hands: [
        { handNo: 1, keys: { '1': k('a') }, voided: [] },
        { handNo: 2, keys: { '1': k('c') }, voided: [{ keys: { '1': k('b') } }] },
        { handNo: 3, keys: { '2': k('d') } },
      ],
    };
    const ring = {
      '1:1': { handNo: 1, attemptNo: 1, seat: 1, key: k('a'), commitment: '', serverCommitment: '' },
      '2:1': { handNo: 2, attemptNo: 1, seat: 1, key: k('b'), commitment: '', serverCommitment: '' },
      '2:2': { handNo: 2, attemptNo: 2, seat: 1, key: k('e'), commitment: '', serverCommitment: '' },
      '3:1': { handNo: 3, attemptNo: 1, seat: 1, key: k('f'), commitment: '', serverCommitment: '' },
    };
    expect(ownKeysCheck(file, ring)).toEqual({ matched: 2, mismatched: [2], missing: 1 });
    expect(ownKeysCheck({ nonsense: true }, ring)).toEqual({ matched: 0, mismatched: [], missing: 4 });
  });
});

describe('the log in words', () => {
  it('a hand: game, button, stacks, the actions by street, the board, the cards seen, who won', () => {
    const entry: LogEntryView = {
      kind: 'hand', handNo: 3, variant: 'pineapple', button: 1, at: 0,
      players: [{ seat: 1, nick: 'Аня', stack: 200 }, { seat: 2, nick: 'Боб', stack: 180 }],
      actions: [
        { street: 'preflop', seat: 1, type: 'small-blind', amount: 1, to: 1, allIn: false },
        { street: 'preflop', seat: 2, type: 'big-blind', amount: 2, to: 2, allIn: false },
        { street: 'preflop', seat: 1, type: 'raise', amount: 5, to: 6, allIn: false },
        { street: 'preflop', seat: 2, type: 'call', amount: 4, to: 6, allIn: false },
        { street: 'flop', seat: 2, type: 'discard', amount: 0, to: 0, allIn: false },
        { street: 'flop', seat: 2, type: 'bet', amount: 174, to: 174, allIn: true },
        { street: 'flop', seat: 1, type: 'fold', amount: 0, to: 0, allIn: false },
      ],
      boards: [['2h', '9s', 'Tc']], secondRun: null,
      pots: [{ amount: 12, winners: [2], results: [[2]] }],
      hands: [
        { seat: 1, cards: ['As', 'Kd', '7c'], discarded: '7c', shown: null },
        { seat: 2, cards: ['Qs', 'Qd'], discarded: null, shown: 'button' },
      ],
      net: [{ seat: 1, amount: -6 }, { seat: 2, amount: 6 }], dead: 0, serverCommitment: 'f'.repeat(64),
    };
    expect(logText(entry)).toEqual({
      title: 'Раздача 3: Pineapple',
      lines: [
        'Баттон: Аня. Стеки: Аня 200, Боб 180',
        'Префлоп: Аня малый блайнд 1, Боб большой блайнд 2, Аня рейз до 6, Боб колл 4',
        'Флоп: Боб сбросил карту, Боб ставка 174 (олл-ин), Аня пас',
        'Борд: 2♥ 9♠ 10♣',
        'Аня: A♠ K♦ 7♣, сброшена 7♣',
        'Боб показал: Q♠ Q♦',
        'Банк 12: Боб',
        `Обязательство сервера: ${'f'.repeat(64)}`,
      ],
    });
  });

  it('a note', () => {
    expect(logText({ kind: 'note', at: 0, event: 'rebought', nick: 'Боб', detail: { amount: 100 } })).toEqual({ title: null, lines: ['Боб докупил 100'] });
    expect(logText({ kind: 'note', at: 0, event: 'time-bought', nick: 'Боб', detail: { price: 10 } }).lines).toEqual(['Боб купил время за 10']);
    expect(logText({ kind: 'note', at: 0, event: 'table-closed', nick: null, detail: { reason: 'idle' } }).lines).toEqual(['Стол закрыт: долго ничего не происходило']);
  });
});
