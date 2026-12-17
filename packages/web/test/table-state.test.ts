import { describe, expect, it } from 'vitest';
import {
  actionPanel,
  betPresets,
  cardFace,
  categoryName,
  clampRaise,
  errorText,
  hostRequests,
  keyNotice,
  lastActions,
  parseSession,
  potAmount,
  resultLines,
  seatModels,
  seatSpots,
  statusLine,
  tableIdFromPath,
  turnSecondsLeft,
} from '../src/table/state.js';
import type { HandView, PlayerView, TableView } from '../src/table/types.js';

const player = (over: Partial<PlayerView>): PlayerView => ({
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

const PLAYERS = [
  player({ playerId: 'ann', nick: 'Аня', seat: 1, stack: 200, host: true }),
  player({ playerId: 'bob', nick: 'Боб', seat: 4, stack: 200 }),
  player({ playerId: 'cat', nick: 'Кэт', seat: 6, stack: 200 }),
];

function hand(over: Partial<HandView> = {}): HandView {
  return {
    handNo: 3,
    variant: 'texas',
    button: 1,
    smallBlind: 1,
    bigBlind: 2,
    serverCommitment: 'c'.repeat(64),
    commitments: { 1: 'a'.repeat(64), 4: 'b'.repeat(64), 6: 'd'.repeat(64) },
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

function view(over: Partial<TableView> = {}, you: string | null = 'ann'): TableView {
  const players = over.players ?? PLAYERS;
  return {
    tableId: 'abc',
    seq: 10,
    serverTime: 1000,
    you: players.find((p) => p.playerId === you) ?? null,
    config: { tableId: 'abc', smallBlind: 1, bigBlind: 2, buyIn: 200, seats: 6, keyWindowMs: 2000, turnMs: 25000, pauseMs: 6000, schedule: { mode: 'sequence', games: ['texas'], change: { every: 'hand' } }, bombPot: { enabled: true, bigBlinds: 3 }, runItTwice: false, choiceMs: 10000, discardMs: 15000, runItTwiceMs: 15000, timeBank: { ms: 20000, price: 10 }, rebuyMs: 10000, idleMs: 0 },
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

describe('cards', () => {
  it('rank and suit as printed, ten as 10, a colour per suit', () => {
    expect(cardFace('As')).toEqual({ rank: 'A', suit: '♠', suitName: 'spades', label: 'туз пик' });
    expect(cardFace('Td')).toEqual({ rank: '10', suit: '♦', suitName: 'diamonds', label: 'десятка бубен' });
    expect(cardFace('7h')).toEqual({ rank: '7', suit: '♥', suitName: 'hearts', label: 'семёрка червей' });
    expect(cardFace('2c').suitName).toBe('clubs');
    expect(() => cardFace('1x')).toThrow();
  });

  it('hand categories in English', () => {
    expect(categoryName('two-pair')).toBe('Two Pair');
    expect(categoryName('straight-flush')).toBe('Straight Flush');
    expect(categoryName('three-of-a-kind')).toBe('Three of a Kind');
    expect(categoryName('nothing')).toBe('nothing');
  });
});

describe('seats around the table', () => {
  it('my seat at the bottom, the others clockwise from it', () => {
    const seats = seatModels(view());
    expect(seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 5, 6]);
    const spots = seatSpots(6);
    expect(spots[0]).toEqual({ x: 50, y: 100 });
    // Clockwise on the screen: from the bottom to the left side.
    expect((spots[1]?.x ?? 100) < 50).toBe(true);
    expect(seatModels(view({}, 'bob')).map((s) => s.seat)).toEqual([4, 5, 6, 1, 2, 3]);
    // A spectator sees seat 1 at the bottom.
    expect(seatModels(view({}, null)).map((s) => s.seat)[0]).toBe(1);
  });

  it('who sits where, with the stack and bet of the hand, the button and the turn', () => {
    const seats = seatModels(view());
    const ann = seats.find((s) => s.seat === 1);
    const bob = seats.find((s) => s.seat === 4);
    expect(ann).toMatchObject({ nick: 'Аня', stack: 200, me: true, button: true, toAct: true, cards: ['As', 'Td'], inHand: true });
    expect(bob).toMatchObject({ nick: 'Боб', stack: 199, bet: 1, me: false, button: false, cards: null, inHand: true, backs: 2 });
    expect(seats.find((s) => s.seat === 2)).toMatchObject({ empty: true, nick: null });
  });

  it('a folded hand shows no backs; a seated player out of the hand shows none either', () => {
    const folded = hand();
    folded.seats[0] = { ...(folded.seats[0] as HandView['seats'][number]), folded: true };
    const seats = seatModels(view({ hand: folded }));
    expect(seats.find((s) => s.seat === 4)).toMatchObject({ folded: true, backs: 0 });
    const newcomer = view({ players: [...PLAYERS, player({ playerId: 'dan', nick: 'Дэн', seat: 2, stack: 50 })] });
    expect(seatModels(newcomer).find((s) => s.seat === 2)).toMatchObject({ nick: 'Дэн', stack: 50, inHand: false, backs: 0 });
  });

  it('spots on an ellipse for any number of seats', () => {
    for (const count of [2, 3, 6, 9]) {
      const spots = seatSpots(count);
      expect(spots).toHaveLength(count);
      for (const { x, y } of spots) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(100);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe('the actions', () => {
  it('fold, call and raise when there is a bet; check and bet when there is none', () => {
    expect(actionPanel(view())).toEqual({
      canCheck: false,
      call: 2,
      callAllIn: false,
      raise: { min: 4, max: 200, allIn: 200, word: 'Raise' },
    });
    const free = hand({ legal: { seat: 1, canCheck: true, call: 0, raise: { min: 2, max: 200 } }, street: 'flop' });
    free.seats = free.seats.map((seat) => ({ ...seat, bet: 0 }));
    expect(actionPanel(view({ hand: free }))).toMatchObject({ canCheck: true, call: 0, raise: { word: 'Bet' } });
    expect(actionPanel(view({ hand: hand({ legal: null, toAct: 4 }) }))).toBeNull();
    // A call that takes the whole stack is an all-in.
    const short = hand({ legal: { seat: 1, canCheck: false, call: 50, raise: null } });
    short.seats[2] = { ...(short.seats[2] as HandView['seats'][number]), stack: 50 };
    expect(actionPanel(view({ hand: short }))).toMatchObject({ callAllIn: true, raise: null });
  });

  it('presets: the minimum, half, three quarters of the pot, the pot and all in, within the limits, each once', () => {
    // Pot 3 + call 2 = 5; the bet to match is 2: half pot to 2 + 2.5 (the minimum), three quarters to 5, pot to 7.
    expect(betPresets(view())).toEqual([
      { label: 'Min', to: 4 },
      { label: '¾ Pot', to: 5 },
      { label: 'Pot', to: 7 },
      { label: 'All-in', to: 200 },
    ]);
    const big = hand({ pot: 100, legal: { seat: 1, canCheck: true, call: 0, raise: { min: 2, max: 300 } }, street: 'flop' });
    big.seats = big.seats.map((s) => ({ ...s, bet: 0, stack: s.seat === 1 ? 300 : s.stack }));
    expect(betPresets(view({ hand: big }))).toEqual([
      { label: 'Min', to: 2 },
      { label: '½ Pot', to: 50 },
      { label: '¾ Pot', to: 75 },
      { label: 'Pot', to: 100 },
      { label: 'All-in', to: 300 },
    ]);
    expect(betPresets(view({ hand: hand({ legal: null }) }))).toEqual([]);
    // A short stack: the pot is more than he has, so the pot button is his all-in.
    const short = hand({ legal: { seat: 1, canCheck: false, call: 2, raise: { min: 4, max: 6 } } });
    short.seats = short.seats.map((s) => (s.seat === 1 ? { ...s, stack: 6 } : s));
    expect(betPresets(view({ hand: short }))).toEqual([
      { label: 'Min', to: 4 },
      { label: '¾ Pot', to: 5 },
      { label: 'All-in', to: 6 },
    ]);
  });

  it('a typed raise is a whole number inside the limits', () => {
    const legal = { seat: 1, canCheck: false, call: 2, raise: { min: 4, max: 200 } };
    expect(clampRaise(3, legal)).toBe(4);
    expect(clampRaise(500, legal)).toBe(200);
    expect(clampRaise(17.6, legal)).toBe(18);
    expect(clampRaise(Number.NaN, legal)).toBe(4);
  });

  it('the last action of each seat on this street', () => {
    const h = hand({
      street: 'flop',
      history: [
        { street: 'preflop', seat: 4, type: 'call', amount: 2, to: 2, allIn: false },
        { street: 'flop', seat: 4, type: 'bet', amount: 10, to: 10, allIn: false },
        { street: 'flop', seat: 6, type: 'raise', amount: 30, to: 30, allIn: false },
        { street: 'flop', seat: 1, type: 'call', amount: 198, to: 198, allIn: true },
      ],
    });
    expect(lastActions(h)).toEqual({ 4: 'Bet', 6: 'Raise', 1: 'All-in' });
    // A seat that acted before the flop and not yet on it says nothing.
    const quiet = hand({
      street: 'flop',
      history: [
        { street: 'preflop', seat: 6, type: 'call', amount: 2, to: 2, allIn: false },
        { street: 'flop', seat: 4, type: 'check', amount: 0, to: 0, allIn: false },
      ],
    });
    expect(lastActions(quiet)).toEqual({ 4: 'Check' });
    // Blinds say nothing: the chips in front show them.
    expect(lastActions(hand())).toEqual({});
  });
});

describe('what the table says', () => {
  it('the line under the table', () => {
    expect(statusLine(view())).toBe('Ваш ход');
    expect(statusLine(view({ hand: hand({ toAct: 4, legal: null }) }))).toBe('Ходит Боб');
    expect(statusLine(view({ paused: true }))).toBe('Нет связи с игроками. Пауза, пока кто-нибудь не вернётся');
    expect(statusLine(view({ running: false, hand: null }))).toBe('Начните игру, когда все сядут');
    expect(statusLine(view({ running: false, hand: null }, 'bob'))).toBe('Ждём, когда хост начнёт игру');
    const asking = [...PLAYERS, player({ playerId: 'eve', nick: 'Ева', request: { seat: 2, buyIn: 300 } })];
    expect(statusLine(view({ players: asking }, 'eve'))).toBe('Ждём, когда хост подтвердит место 2 и закуп 300');
    expect(statusLine(view({ players: asking.map((p) => (p.playerId === 'eve' ? { ...p, request: null } : p)) }, 'eve'))).toBe(
      'Выберите свободное место',
    );
    const between = view({
      hand: hand({ phase: 'complete', toAct: null, legal: null }),
      attempt: { variant: 'texas', handNo: 4, attemptNo: 1, seats: [1, 4, 6], serverCommitment: 'c', phase: 'commit', deadline: 0, committed: [], commitments: null, revealed: [] },
    });
    expect(statusLine(between)).toBe('Сдаём следующую раздачу');
    const away = view({
      players: PLAYERS.map((p) => (p.playerId === 'ann' ? { ...p, away: true } : p)),
      hand: hand({ toAct: 4, legal: null }),
    });
    expect(statusLine(away)).toBe('Вы в Away');
    // Still in the hand that is being played: the turn comes first.
    expect(statusLine({ ...away, hand: hand() })).toBe('Ваш ход');
  });

  it('who won what, in words', () => {
    const won = hand({
      phase: 'complete',
      toAct: null,
      legal: null,
      result: {
        wonByFold: false,
        returned: null,
        pots: [
          { amount: 120, winners: [4], shares: [{ seat: 4, amount: 120 }], results: [[4]] },
          { amount: 41, winners: [4, 6], shares: [{ seat: 4, amount: 21 }, { seat: 6, amount: 20 }], results: [[4, 6]] },
        ],
        shown: [4, 6],
        hands: [
          { seat: 4, category: 'two-pair', cards: ['As', 'Ad', 'Kc', 'Kd', '2h'], results: [] },
          { seat: 6, category: 'two-pair', cards: ['As', 'Ad', 'Kc', 'Kd', '2h'], results: [] },
        ],
        net: [],
      },
    });
    expect(resultLines(view({ hand: won }))).toEqual(['Боб забирает 120: Two Pair', 'Боб и Кэт делят 41: Two Pair']);
    const fold = hand({
      phase: 'complete',
      toAct: null,
      legal: null,
      result: { wonByFold: true, returned: { seat: 6, amount: 8 }, pots: [{ amount: 4, winners: [6], shares: [{ seat: 6, amount: 4 }], results: [[6]] }], shown: [], hands: [], net: [] },
    });
    expect(resultLines(view({ hand: fold }))).toEqual(['Кэт забирает 4, остальные спасовали']);
    expect(resultLines(view())).toEqual([]);
  });

  it('the pot: every chip in during the hand, after it what the pots paid', () => {
    expect(potAmount(hand())).toBe(3);
    const done = hand({
      phase: 'complete',
      result: { wonByFold: true, returned: { seat: 1, amount: 2 }, pots: [{ amount: 5, winners: [1], shares: [{ seat: 1, amount: 5 }], results: [[1]] }], shown: [], hands: [], net: [] },
      pot: 7,
    });
    expect(potAmount(done)).toBe(5);
  });

  it('whether my key went into this deck', () => {
    expect(keyNotice('included')).toBe('Ваш ключ в колоде этой раздачи');
    expect(keyNotice('missing')).toBe('Ваш ключ не успел в колоду этой раздачи');
    expect(keyNotice('replaced')).toBe('В колоде не ваш ключ с вашего места');
    expect(keyNotice('changed')).toBe('Раздача сдана не из того набора ключей, в который ушёл ваш: колоду мог выбрать сервер');
    expect(keyNotice(null)).toBeNull();
  });

  it('requests waiting for the host, only for the host', () => {
    const asking = [...PLAYERS, player({ playerId: 'eve', nick: 'Ева', request: { seat: 2, buyIn: 300 } })];
    expect(hostRequests(view({ players: asking }))).toEqual([{ playerId: 'eve', nick: 'Ева', seat: 2, buyIn: 300 }]);
    expect(hostRequests(view({ players: asking }, 'bob'))).toEqual([]);
  });

  it('seconds left on the turn, by the server clock', () => {
    // The view was made at server time 1000; the deadline is 26 000: 25 s then.
    expect(turnSecondsLeft(view(), 0)).toBe(25);
    expect(turnSecondsLeft(view(), 10_400)).toBe(15);
    expect(turnSecondsLeft(view(), 40_000)).toBe(0);
    expect(turnSecondsLeft(view({ hand: hand({ turnDeadline: null }) }), 0)).toBeNull();
  });
});

describe('errors from the table, in words', () => {
  it('known codes have their own words, the rest a plain one', () => {
    expect(errorText('not-your-turn')).toBe('Сейчас не ваш ход');
    expect(errorText('seat-taken')).toBe('Это место уже занято');
    expect(errorText('wrong-pin')).toBe('Неверный пин-код');
    expect(errorText('something-new')).toBe('Не получилось. Попробуйте ещё раз');
  });
});

describe('the address and the stored session', () => {
  it('the table id from /t/<table>', () => {
    expect(tableIdFromPath('/t/a6ajq314sh')).toBe('a6ajq314sh');
    expect(tableIdFromPath('/t/a6ajq314sh/')).toBe('a6ajq314sh');
    expect(tableIdFromPath('/')).toBeNull();
    expect(tableIdFromPath('/t/bad id')).toBeNull();
  });

  it('a stored session is read back, anything else is dropped', () => {
    expect(parseSession(JSON.stringify({ token: 't', playerId: 'p', nick: 'Аня' }))).toEqual({ token: 't', playerId: 'p', nick: 'Аня' });
    expect(parseSession(null)).toBeNull();
    expect(parseSession('{')).toBeNull();
    expect(parseSession(JSON.stringify({ token: 1 }))).toBeNull();
    expect(parseSession(JSON.stringify({ token: 't', playerId: 'p' }))).toBeNull();
  });
});
