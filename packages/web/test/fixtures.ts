/** A small table for the screen tests: Аня (host, seat 1), Боб (4), Кэт (6); a Texas hand, Аня to act. */
import type { HandView, PlayerView, TableView } from '../src/table/types.js';

export const player = (over: Partial<PlayerView>): PlayerView => ({
  playerId: 'p',
  nick: 'p',
  seat: null,
  stack: 0,
  away: false,
  host: false,
  connected: true,
  request: null,
  owner: false,
  buyIns: 200,
  left: false,
  rebuyRequest: null,
  rebuyUntil: null,
  lastBuyIn: 200,
  ...over,
});

export const PLAYERS = [
  player({ playerId: 'ann', nick: 'Аня', seat: 1, stack: 200, host: true, owner: true }),
  player({ playerId: 'bob', nick: 'Боб', seat: 4, stack: 200 }),
  player({ playerId: 'cat', nick: 'Кэт', seat: 6, stack: 200 }),
];

export function hand(over: Partial<HandView> = {}): HandView {
  return {
    handNo: 3,
    variant: 'texas',
    button: 1,
    smallBlind: 1,
    bigBlind: 2,
    serverCommitment: 'c'.repeat(64),
    commitments: {},
    seats: [
      { seat: 4, playerId: 'bob', nick: 'Боб', stack: 199, bet: 1, committed: 1, folded: false, allIn: false, cards: null, thrown: null },
      { seat: 6, playerId: 'cat', nick: 'Кэт', stack: 198, bet: 2, committed: 2, folded: false, allIn: false, cards: null, thrown: null },
      { seat: 1, playerId: 'ann', nick: 'Аня', stack: 200, bet: 0, committed: 0, folded: false, allIn: false, cards: ['As', 'Td'], thrown: null },
    ],
    boards: [[]],
    street: 'preflop',
    phase: 'betting',
    toAct: 1,
    turnDeadline: 26_000,
    pot: 3,
    legal: { seat: 1, canCheck: false, call: 2, raise: { min: 4, max: 200 } },
    history: [
      { street: 'preflop', seat: 4, type: 'small-blind', amount: 1, to: 1, allIn: false },
      { street: 'preflop', seat: 6, type: 'big-blind', amount: 2, to: 2, allIn: false },
    ],
    result: null,
    bombPot: null,
    pending: [],
    runItTwice: null,
    secondRun: null,
    dead: 0,
    timeBought: null,
    ...over,
  };
}

export function view(over: Partial<TableView> = {}, you: string | null = 'ann'): TableView {
  const players = over.players ?? PLAYERS;
  return {
    tableId: 'abc',
    seq: 10,
    serverTime: 1000,
    you: players.find((p) => p.playerId === you) ?? null,
    config: {
      tableId: 'abc',
      smallBlind: 1,
      bigBlind: 2,
      buyIn: 200,
      seats: 6,
      keyWindowMs: 2000,
      turnMs: 25000,
      pauseMs: 6000,
      schedule: { mode: 'sequence', games: ['texas'], change: { every: 'hand' } },
      bombPot: { enabled: true, bigBlinds: 3 },
      runItTwice: true,
      choiceMs: 10000,
      discardMs: 15000,
      runItTwiceMs: 15000,
      timeBank: { ms: 20000, price: 10 },
      rebuyMs: 10000,
      idleMs: 0,
    },
    running: true,
    paused: false,
    players,
    attempt: null,
    hand: hand(),
    handsPlayed: 3,
    choosing: null,
    noGame: false,
    votes: {},
    myVote: null,
    configNext: null,
    closed: null,
    closing: false,
    chat: [],
    ...over,
  };
}

/** The hand over, Боб's two pair against Аня's pair, shown at showdown. */
export function done(over: Partial<HandView> = {}): HandView {
  return hand({
    phase: 'complete',
    street: 'river',
    toAct: null,
    legal: null,
    turnDeadline: null,
    boards: [['Kd', 'Kh', '7c', '4s', '2d']],
    seats: [
      { seat: 4, playerId: 'bob', nick: 'Боб', stack: 0, bet: 0, committed: 200, folded: false, allIn: true, cards: ['7d', '7h'], thrown: null },
      { seat: 6, playerId: 'cat', nick: 'Кэт', stack: 198, bet: 0, committed: 2, folded: true, allIn: false, cards: null, thrown: null },
      { seat: 1, playerId: 'ann', nick: 'Аня', stack: 0, bet: 0, committed: 200, folded: false, allIn: true, cards: ['As', 'Td'], thrown: null },
    ],
    history: [
      { street: 'preflop', seat: 4, type: 'small-blind', amount: 1, to: 1, allIn: false },
      { street: 'preflop', seat: 6, type: 'big-blind', amount: 2, to: 2, allIn: false },
      { street: 'preflop', seat: 1, type: 'raise', amount: 200, to: 200, allIn: true },
      { street: 'preflop', seat: 4, type: 'call', amount: 199, to: 200, allIn: true },
      { street: 'preflop', seat: 6, type: 'fold', amount: 0, to: 0, allIn: false },
    ],
    pot: 402,
    result: {
      wonByFold: false,
      returned: null,
      pots: [{ amount: 402, winners: [4], shares: [{ seat: 4, amount: 402 }], results: [[4]] }],
      shown: [1, 4],
      hands: [
        { seat: 4, category: 'full-house', cards: ['7d', '7h', '7c', 'Kd', 'Kh'], results: [{ category: 'full-house', cards: ['7d', '7h', '7c', 'Kd', 'Kh'] }] },
        { seat: 1, category: 'pair', cards: ['Kd', 'Kh', 'As', 'Td', '7c'], results: [{ category: 'pair', cards: ['Kd', 'Kh', 'As', 'Td', '7c'] }] },
      ],
      net: [],
    },
    ...over,
  });
}
