import { describe, expect, it } from 'vitest';
import { boardRows, choicePanel, discardPanel, resultLines, ritPanel, seatModels, statusLine, tableGameName } from '../src/table/state.js';
import type { HandView, PlayerView, TableView } from '../src/table/types.js';

const player = (over: Partial<PlayerView>): PlayerView => ({
  playerId: 'p', nick: 'p', seat: null, stack: 200, away: false, host: false, connected: true, request: null, owner: false, buyIns: 200, left: false, rebuyRequest: null, rebuyUntil: null, lastBuyIn: 200, ...over,
});
const PLAYERS = [
  player({ playerId: 'ann', nick: 'Аня', seat: 1, host: true }),
  player({ playerId: 'bob', nick: 'Боб', seat: 4 }),
];

function hand(over: Partial<HandView> = {}): HandView {
  return {
    handNo: 7, variant: 'pineapple', button: 1, smallBlind: 1, bigBlind: 2, serverCommitment: 'c', commitments: {},
    seats: [
      { seat: 4, playerId: 'bob', nick: 'Боб', stack: 198, bet: 0, committed: 2, folded: false, allIn: false, cards: null, thrown: null },
      { seat: 1, playerId: 'ann', nick: 'Аня', stack: 198, bet: 0, committed: 2, folded: false, allIn: false, cards: ['As', 'Kd', '7c'], thrown: null },
    ],
    boards: [['2h', '9s', 'Tc']], street: 'flop', phase: 'discard', toAct: null, turnDeadline: 16000, pot: 4, legal: null, history: [],
    bombPot: null, pending: [4, 1], runItTwice: null, secondRun: null, result: null, dead: 0, timeBought: null,
    ...over,
  };
}

function view(over: Partial<TableView> = {}, you = 'ann'): TableView {
  return {
    tableId: 't', seq: 1, serverTime: 1000, you: PLAYERS.find((p) => p.playerId === you) ?? null,
    config: {
      tableId: 't', smallBlind: 1, bigBlind: 2, buyIn: 200, seats: 6, keyWindowMs: 2000, turnMs: 25000, pauseMs: 6000,
      schedule: { mode: 'sequence', games: ['pineapple'], change: { every: 'hand' } }, bombPot: { enabled: true, bigBlinds: 3 },
      runItTwice: true, choiceMs: 10000, discardMs: 15000, runItTwiceMs: 15000, timeBank: { ms: 20000, price: 10 }, rebuyMs: 10000, idleMs: 0,
    },
    running: true, paused: false, players: PLAYERS, attempt: null, hand: hand(), handsPlayed: 6, choosing: null, noGame: false, votes: {}, myVote: null, configNext: null, closed: null, closing: false, chat: [],
    ...over,
  };
}

describe('the game on the table', () => {
  it('its name, and a bomb pot said as such', () => {
    expect(tableGameName(hand())).toBe('Пайнэппл');
    expect(tableGameName(hand({ variant: 'omaha-5-double', bombPot: 6 }))).toBe('5-2, бомб-пот');
  });

  it('one board, two boards, and the second run under the first', () => {
    expect(boardRows(hand())).toEqual([{ label: null, cards: ['2h', '9s', 'Tc'] }]);
    expect(boardRows(hand({ boards: [['2h'], ['3c']] }))).toEqual([
      { label: 'Борд 1', cards: ['2h'] },
      { label: 'Борд 2', cards: ['3c'] },
    ]);
    expect(boardRows(hand({ boards: [['2h', '9s', 'Tc', 'Jd', 'Qd']], secondRun: ['2h', '9s', 'Tc', '3s', '4s'] }))).toEqual([
      { label: 'Первый прогон', cards: ['2h', '9s', 'Tc', 'Jd', 'Qd'] },
      { label: 'Второй прогон', cards: ['2h', '9s', 'Tc', '3s', '4s'] },
    ]);
  });
});

describe('waiting for me', () => {
  it('the discard: my three cards while I still have to throw one', () => {
    expect(discardPanel(view())).toEqual({ cards: ['As', 'Kd', '7c'] });
    expect(discardPanel(view({ hand: hand({ pending: [4] }) }))).toBeNull();
    expect(discardPanel(view({ hand: hand({ phase: 'betting', pending: [] }) }))).toBeNull();
    expect(statusLine(view())).toBe('Сбросьте одну карту');
    expect(statusLine(view({ hand: hand({ pending: [4] }) }))).toBe('Ждём, пока все сбросят карту');
  });

  it('run it twice: a question to me while I have not answered', () => {
    const rit = hand({ variant: 'texas', phase: 'run-it-twice', pending: [1], runItTwice: { from: 'flop', agreed: [4] } });
    expect(ritPanel(view({ hand: rit }))).toEqual({ from: 'flop' });
    expect(statusLine(view({ hand: rit }))).toBe('Раздать оставшиеся карты дважды?');
    expect(ritPanel(view({ hand: { ...rit, pending: [4] } }))).toBeNull();
    expect(statusLine(view({ hand: { ...rit, pending: [4] } }))).toBe('Ждём ответа: раздать дважды или нет');
  });

  it("dealer's choice: the games to pick from, only for the button", () => {
    const choosing = { chooser: 1, options: ['texas', 'omaha-4'], fallback: 'texas', deadline: 9000 };
    expect(choicePanel(view({ choosing, hand: null }))).toEqual({
      options: [
        { game: 'texas', name: 'Техас' },
        { game: 'omaha-4', name: 'Омаха 4' },
      ],
      fallback: 'Техас',
    });
    expect(statusLine(view({ choosing, hand: null }))).toBe('Выберите игру');
    expect(choicePanel(view({ choosing, hand: null }, 'bob'))).toBeNull();
    expect(statusLine(view({ choosing, hand: null }, 'bob'))).toBe('Аня выбирает игру');
    expect(statusLine(view({ noGame: true, hand: null }))).toBe('Ни одна игра из списка не подходит к столу');
  });
});

describe('seats and results of every game', () => {
  it('backs: three before the discard, two after', () => {
    expect(seatModels(view()).find((s) => s.seat === 4)?.backs).toBe(3);
    expect(seatModels(view({ hand: hand({ pending: [1] }) })).find((s) => s.seat === 4)?.backs).toBe(2);
    expect(seatModels(view({ hand: hand({ variant: 'omaha-5-double', phase: 'betting', pending: [] }) })).find((s) => s.seat === 4)?.backs).toBe(5);
  });

  it('a pot split over two boards or two runs, board by board', () => {
    const done = (results: number[][], secondRun: string[] | null): HandView =>
      hand({
        variant: secondRun === null ? 'omaha-4-double' : 'texas',
        phase: 'complete',
        pending: [],
        secondRun,
        result: {
          wonByFold: false, returned: null, shown: [1, 4], hands: [], net: [],
          pots: [{ amount: 120, winners: [1, 4], shares: [{ seat: 1, amount: 60 }, { seat: 4, amount: 60 }], results }],
        },
      });
    expect(resultLines(view({ hand: done([[1], [4]], null) }))).toEqual(['Банк 120: первый борд — Аня, второй борд — Боб']);
    expect(resultLines(view({ hand: done([[1], [1, 4]], ['2h']) }))).toEqual(['Банк 120: первый прогон — Аня, второй прогон — Аня и Боб']);
  });
});
