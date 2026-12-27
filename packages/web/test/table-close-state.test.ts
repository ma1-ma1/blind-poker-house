import { describe, expect, it } from 'vitest';
import { checkOutcome, errorText, keysVerdict, logText, ownKeysCheck, bottomZone, showBeside, showPanel, statusLine, summaryText } from '../src/table/state.js';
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
  const attempt: TableView['attempt'] = {
    variant: 'texas', handNo: 8, attemptNo: 1, seats: [1, 2], serverCommitment: 'c', phase: 'commit', deadline: 0, committed: [], commitments: null, revealed: [],
  };

  it('after the hand, until the next is dealt, my cards not yet seen by the table', () => {
    expect(showPanel(view())).toEqual({ cards: ['As', 'Kd'] });
    expect(showPanel(view({ hand: hand({ phase: 'betting' }) }))).toBeNull();
    // 27.12.2026: the last hand is on the table through the keys of the next one and the button's choice of the game.
    expect(showPanel(view({ attempt }))).toEqual({ cards: ['As', 'Kd'] });
    expect(bottomZone(view({ attempt }))).toBe('show');
    const choosing = { chooser: 2, options: ['texas', 'pineapple'], fallback: 'texas', deadline: 9000 };
    expect(bottomZone(view({ choosing }))).toBe('show');
    expect(showPanel(view({ attempt, hand: hand({ handNo: 8, phase: 'betting', toAct: 2, result: null }) }))).toBeNull();
    expect(showPanel(view({}, 'cat'))).toBeNull();
    // Turned up at the showdown already: nothing to show.
    expect(showPanel(view({ hand: hand({ result: { ...(hand().result as NonNullable<HandView['result']>), shown: [1] } }) }))).toBeNull();
    // Pineapple: the thrown card stays out.
    const pine = hand({ variant: 'pineapple', seats: hand().seats.map((s) => (s.seat === 1 ? { ...s, cards: ['As', 'Kd', '7c'], thrown: '7c' } : s)) });
    expect(showPanel(view({ hand: pine }))).toEqual({ cards: ['As', 'Kd'] });
    expect(showPanel(view({ closed: { at: 1, reason: 'host' } }))).toBeNull();
  });

  it('beside what I have to do in the zone: the choice of the game, chips, the requests to the host, Away', () => {
    const cards = { cards: ['As', 'Kd'] };
    const choosing = { chooser: 1, options: ['texas', 'pineapple'], fallback: 'texas', deadline: 9000 };
    const mine = (over: Partial<PlayerView>) => PLAYERS.map((p) => (p.playerId === 'ann' ? { ...p, ...over } : p));
    const cases: Array<[string, TableView]> = [
      ['choice', view({ choosing })],
      ['rebuy', view({ players: mine({ stack: 0, rebuyUntil: 5000 }) })],
      ['requests', view({ players: PLAYERS.map((p) => (p.playerId === 'bob' ? { ...p, rebuyRequest: 200 } : p)) })],
      ['requests', view({ attempt, players: [...PLAYERS, player({ playerId: 'eve', nick: 'Ева', request: { seat: 3, buyIn: 200 } })] })],
      ['away', view({ players: mine({ away: true }) })],
    ];
    for (const [zone, one] of cases) {
      expect(bottomZone(one)).toBe(zone);
      expect(showBeside(one), zone).toEqual(cards);
    }
    // The panel itself needs no second button, and there is none when there is nothing to show.
    expect(showBeside(view())).toBeNull();
    expect(showBeside(view({ choosing, hand: hand({ result: { ...(hand().result as NonNullable<HandView['result']>), shown: [1] } }) }))).toBeNull();
    expect(showBeside(view({ choosing, hand: null }))).toBeNull();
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
    expect(ownKeysCheck(file, ring)).toEqual({ matched: 2, mismatched: [2], missing: 1, changed: [], hidden: [], terms: [] });
    expect(ownKeysCheck({ nonsense: true }, ring)).toEqual({ matched: 0, mismatched: [], missing: 4, changed: [], hidden: [], terms: [] });
  });

  describe('what the server announced before the keys against what it published', () => {
    const k = (n: string) => n.repeat(64);
    const set = { '1': k('1'), '2': k('2') };
    // I am seat 1. Hand 1 was dealt at once; hand 2 after one voided attempt; hand 3 I committed to late.
    const mine = (handNo: number, attemptNo: number, key: string, server: string, more: object = { set, revealed: true }) => ({
      handNo,
      attemptNo,
      seat: 1,
      key: k(key),
      commitment: k('1'),
      serverCommitment: k(server),
      ...more,
    });
    const ring = {
      '1:1': mine(1, 1, 'a', '7', { set, revealed: true, dealt: true }),
      '2:1': mine(2, 1, 'b', '8'),
      '2:2': mine(2, 2, 'c', '9', { set, revealed: true, dealt: true }),
      '3:1': mine(3, 1, 'd', '6', {}),
    };
    const honest = () => ({
      hands: [
        { handNo: 1, serverCommitment: k('7'), commitments: set, keys: { '1': k('a'), '2': k('e') } },
        {
          handNo: 2,
          serverCommitment: k('9'),
          commitments: set,
          keys: { '1': k('c'), '2': k('e') },
          voided: [{ serverCommitment: k('8'), commitments: set, keys: { '1': k('b') } }],
        },
        { handNo: 3, serverCommitment: k('6'), commitments: { '2': k('2') }, keys: { '2': k('e') } },
      ],
    });

    it('an honest file: every key as it was sent, every attempt as it was announced', () => {
      const result = ownKeysCheck(honest(), ring);
      expect(result).toEqual({ matched: 3, mismatched: [], missing: 1, changed: [], hidden: [], terms: [] });
      expect(keysVerdict(result)).toEqual({
        ok: true,
        lines: [
          'Ваши ключи совпали с опубликованными: 3. Обязательства сервера и наборы обязательств — те же, что были объявлены до раскрытия ключей.',
          'Ещё в 1 попытке ваш ключ не раскрывался: обязательство опоздало, попытку отменили раньше или устройство было не на связи. Сверять её не с чем.',
        ],
      });
    });

    it('a server secret picked after the keys were in: its commitment is not the one announced', () => {
      const file = honest();
      (file.hands[0] as { serverCommitment: string }).serverCommitment = k('f');
      const result = ownKeysCheck(file, ring);
      expect(result.changed).toEqual([1]);
      expect(keysVerdict(result).ok).toBe(false);
      expect(keysVerdict(result).lines[0]).toBe('Обязательство сервера или набор обязательств в файле не те, что были объявлены до раскрытия вашего ключа: раздача 1. Колоду этих раздач сервер мог выбрать.');
    });

    it('a key of another seat picked after mine was in: the set is not the one I revealed into', () => {
      const file = honest();
      (file.hands[1] as { commitments: Record<string, string> }).commitments = { ...set, '2': k('f') };
      expect(ownKeysCheck(file, ring).changed).toEqual([2]);
      // The same in an attempt that was voided.
      const other = honest();
      ((other.hands[1] as { voided: Array<{ commitments: Record<string, string> }> }).voided[0] as { commitments: Record<string, string> }).commitments = { '1': k('1') };
      expect(ownKeysCheck(other, ring).changed).toEqual([2]);
    });

    it('an attempt the file leaves out: a voided one before a dealt hand, or a hand that was dealt', () => {
      const noVoided = honest();
      delete (noVoided.hands[1] as { voided?: unknown }).voided;
      const result = ownKeysCheck(noVoided, ring);
      expect(result.hidden).toEqual([2]);
      expect(keysVerdict(result).ok).toBe(false);
      expect(keysVerdict(result).lines[0]).toBe('В файле нет попытки сдачи, в которой участвовал ваш ключ: раздача 2. Так сервер мог выбирать между колодами.');
      // The last hands cut off: I saw hand 2 dealt, the file ends before it.
      const cut = honest();
      cut.hands.splice(1);
      expect(ownKeysCheck(cut, ring).hidden).toEqual([2]);
    });

    it('an attempt voided after the last dealt hand is in no file, and is not held against the server', () => {
      const later = { ...ring, '4:1': mine(4, 1, 'e', '5') };
      const result = ownKeysCheck(honest(), later);
      expect(result).toEqual({ matched: 3, mismatched: [], missing: 2, changed: [], hidden: [], terms: [] });
      // Had I seen hand 4 dealt, its absence would be.
      expect(ownKeysCheck(honest(), { ...ring, '4:1': mine(4, 1, 'e', '5', { set, revealed: true, dealt: true }) }).hidden).toEqual([4]);
    });

    it('an attempt voided after the last dealt hand, when the file has it (17.12.2026): held to what I sent', () => {
      const later = { ...ring, '4:1': mine(4, 1, 'e', '5') };
      const file = { ...honest(), voided: [{ handNo: 4, serverCommitment: k('5'), commitments: set, keys: { '1': k('e') } }] };
      expect(ownKeysCheck(file, later)).toMatchObject({ matched: 4, missing: 1, changed: [], mismatched: [] });
      const other = { ...honest(), voided: [{ handNo: 4, serverCommitment: k('5'), commitments: set, keys: { '1': k('d') } }] };
      expect(ownKeysCheck(other, later).mismatched).toEqual([4]);
      const set2 = { ...honest(), voided: [{ handNo: 4, serverCommitment: k('5'), commitments: { '1': k('1') }, keys: { '1': k('e') } }] };
      expect(ownKeysCheck(set2, later).changed).toEqual([4]);
    });

    it('the words for the attempts that could not be in the file: my key was never revealed into them', () => {
      expect(keysVerdict({ matched: 3, mismatched: [], missing: 2, changed: [], hidden: [], terms: [] }).lines).toEqual([
        'Ваши ключи совпали с опубликованными: 3. Обязательства сервера и наборы обязательств — те же, что были объявлены до раскрытия ключей.',
        'Ещё в 2 попытках ваш ключ не раскрывался: обязательство опоздало, попытку отменили раньше или устройство было не на связи. Сверять их не с чем.',
      ]);
      expect(keysVerdict({ matched: 0, mismatched: [], missing: 1, changed: [], hidden: [], terms: [] }).lines).toEqual([
        'Ключей этого устройства в файле нет',
        'Ещё в 1 попытке ваш ключ не раскрывался: обязательство опоздало, попытку отменили раньше или устройство было не на связи. Сверять её не с чем.',
      ]);
    });

    it('keys kept by an older version of the page, without the set: checked as far as they go', () => {
      const old = { '1:1': mine(1, 1, 'a', '7', {}), '2:2': mine(2, 2, 'c', '9', {}) };
      expect(ownKeysCheck(honest(), old)).toEqual({ matched: 2, mismatched: [], missing: 0, changed: [], hidden: [], terms: [] });
      const file = honest();
      (file.hands[0] as { serverCommitment: string }).serverCommitment = k('f');
      expect(ownKeysCheck(file, old).changed).toEqual([1]);
    });

    it('the words: several troubles at once, and nothing of mine in the file', () => {
      expect(keysVerdict({ matched: 1, mismatched: [3, 5], missing: 0, changed: [2], hidden: [4, 6], terms: [] })).toEqual({
        ok: false,
        lines: [
          'Обязательство сервера или набор обязательств в файле не те, что были объявлены до раскрытия вашего ключа: раздача 2. Колоду этих раздач сервер мог выбрать.',
          'В файле нет попытки сдачи, в которой участвовал ваш ключ: раздачи 4, 6. Так сервер мог выбирать между колодами.',
          'Ваш ключ не совпал с опубликованным в раздачах: 3, 5',
        ],
      });
      expect(keysVerdict({ matched: 0, mismatched: [], missing: 0, changed: [], hidden: [], terms: [] })).toEqual({ ok: true, lines: ['Ключей этого устройства в файле нет'] });
    });
  });
});

describe('the whole check at the end of the game, as the panel shows it', () => {
  const file = { ok: true, headline: 'Проверено 4 из 4 раздач', lines: ['Стол abc. Расхождений нет.'] };
  const keys = { ok: true, lines: ['Ваши ключи совпали с опубликованными: 4.'] };
  const seen = { ok: true, lines: ['Карты, которые вы видели, — те же, что в файле: 4 раздачи.'], notes: [] };
  const badSeen = { ok: false, lines: ['Раздача 1: на экране были другие карты, чем в файле (борд)', 'Раздача 2: на экране была раздача, которой в файле нет'], notes: ['Карт этих раздач это устройство не видело, сверять не с чем: 3'] };
  const badKeys = { ok: false, lines: ['Ваш ключ не совпал с опубликованным в раздачах: 3'] };
  const said = (outcome: ReturnType<typeof checkOutcome>) => outcome.lines.map(({ text, tone }) => `${tone}: ${text}`);

  it('everything agrees: the file first, in green, the cards seen in green', () => {
    const outcome = checkOutcome(file, keys, seen);
    expect(outcome.ok).toBe(true);
    expect(said(outcome)).toEqual([
      'ok: Проверено 4 из 4 раздач',
      'note: Стол abc. Расхождений нет.',
      'note: Ваши ключи совпали с опубликованными: 4.',
      'ok: Карты, которые вы видели, — те же, что в файле: 4 раздачи.',
    ]);
  });

  it('the device disagrees: a red headline and the red lines first, the verdict on the file below as a plain line', () => {
    const outcome = checkOutcome(file, keys, badSeen);
    expect(outcome.ok).toBe(false);
    expect(said(outcome)).toEqual([
      'bad: Файл расходится с тем, что было за столом',
      'bad: Раздача 1: на экране были другие карты, чем в файле (борд)',
      'bad: Раздача 2: на экране была раздача, которой в файле нет',
      'note: Файл сам по себе: проверено 4 из 4 раздач. Стол abc. Расхождений нет.',
      'note: Ваши ключи совпали с опубликованными: 4.',
      'note: Карт этих раздач это устройство не видело, сверять не с чем: 3',
    ]);
    expect(said(checkOutcome(file, badKeys, seen))).toEqual([
      'bad: Файл расходится с тем, что было за столом',
      'bad: Ваш ключ не совпал с опубликованным в раздачах: 3',
      'note: Файл сам по себе: проверено 4 из 4 раздач. Стол abc. Расхождений нет.',
      'ok: Карты, которые вы видели, — те же, что в файле: 4 раздачи.',
    ]);
    // Both: the keys first, then the cards.
    expect(said(checkOutcome(file, badKeys, badSeen)).slice(0, 3)).toEqual([
      'bad: Файл расходится с тем, что было за столом',
      'bad: Ваш ключ не совпал с опубликованным в раздачах: 3',
      'bad: Раздача 1: на экране были другие карты, чем в файле (борд)',
    ]);
  });

  it('the file does not pass by itself: red as it was, and red below the lines of the device', () => {
    const bad = { ok: false, headline: 'Расхождения в 1 из 4 раздач', lines: ['Проверено 3 из 4 раздач. Стол abc.'] };
    const alone = checkOutcome(bad, keys, seen);
    expect(alone.ok).toBe(false);
    expect(said(alone).slice(0, 2)).toEqual(['bad: Расхождения в 1 из 4 раздач', 'note: Проверено 3 из 4 раздач. Стол abc.']);
    expect(said(checkOutcome(bad, badKeys, seen))[2]).toBe('bad: Файл сам по себе: расхождения в 1 из 4 раздач. Проверено 3 из 4 раздач. Стол abc.');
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
    expect(logText({ kind: 'note', at: 0, event: 'seat-cleared', nick: 'Боб', detail: { playerId: 'bob', by: 'ann' } }).lines).toEqual(['Хост убрал с места: Боб']);
    expect(logText({ kind: 'note', at: 0, event: 'table-closed', nick: null, detail: { reason: 'idle' } }).lines).toEqual(['Стол закрыт: долго ничего не происходило']);
    // A deal cancelled before the cards (stage 9): everybody sees that it happened and whose key was not in.
    const voided = (detail: Record<string, unknown>) => logText({ kind: 'note', at: 0, event: 'attempt-voided', nick: null, detail }).lines;
    expect(voided({ reason: 'key-missing', away: [5], nicks: ['Боб'], handNo: 7 })).toEqual(['Сдача раздачи 7 отменена до карт: не раскрыт ключ — Боб. Сдаётся заново.']);
    expect(voided({ reason: 'key-mismatch', away: [5], nicks: ['Боб'], handNo: 7 })).toEqual(['Сдача раздачи 7 отменена до карт: ключ не сошёлся с обязательством — Боб. Сдаётся заново.']);
    expect(voided({ reason: 'no-keys', away: [], nicks: [], handNo: 7 })).toEqual(['Сдача раздачи 7 отменена до карт: ни один ключ не пришёл вовремя. Сдаётся заново.']);
    expect(voided({ reason: 'restart', away: [], nicks: ['Аня', 'Кэт'], handNo: 7 })).toEqual(['Сдача раздачи 7 отменена до карт: сервер перезапускался, ключ не был раскрыт — Аня, Кэт. Сдаётся заново.']);
    expect(voided({ reason: 'restart', away: [], nicks: [], handNo: 7 })).toEqual(['Сдача раздачи 7 отменена до карт: сервер перезапускался. Сдаётся заново.']);
    expect(logText({ kind: 'note', at: 0, event: 'restarted', nick: null, detail: {} }).lines).toEqual(['Сервер перезапускался: время на ход и ответы начато заново']);
  });
});
