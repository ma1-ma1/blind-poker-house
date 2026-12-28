/**
 * The log as a feed (stage D10, 5): one list for all the hands, a line for everything that happened, each with its time.
 * Here is what the lines are, in the order things happened; the sheet shows them the newest first.
 */
import { describe, expect, it } from 'vitest';
import { feedText, logFeed, tookWords, type FeedRow } from '../src/table/logfeed.js';
import { logText } from '../src/table/state.js';
import type { LogEntryView } from '../src/table/types.js';

type Hand = Extract<LogEntryView, { kind: 'hand' }>;
const T = 1_000_000;
const act = (at: number, street: string, seat: number, type: string, amount = 0, to = 0, allIn = false) => ({ street, seat, type, amount, to, allIn, at: T + at * 1000 });

/** Texas, three players: Аня (1, the button) raises, Боб (4) calls, Кэт (6) folds; Аня bets the flop, Боб calls; checks to the end; Боб wins. */
const texas = (over: Partial<Hand> = {}): Hand => ({
  kind: 'hand',
  handNo: 26,
  variant: 'texas',
  button: 1,
  startedAt: T,
  at: T + 65_000,
  players: [{ seat: 1, nick: 'Аня', stack: 983 }, { seat: 4, nick: 'Боб', stack: 325 }, { seat: 6, nick: 'Кэт', stack: 500 }],
  actions: [
    act(0, 'preflop', 4, 'small-blind', 5, 5),
    act(0, 'preflop', 6, 'big-blind', 10, 10),
    act(5, 'preflop', 1, 'raise', 30, 30),
    act(9, 'preflop', 4, 'call', 25, 30),
    act(12, 'preflop', 6, 'fold'),
    act(20, 'flop', 4, 'check'),
    act(24, 'flop', 1, 'bet', 40, 40),
    act(30, 'flop', 4, 'call', 40, 40),
    act(40, 'turn', 4, 'check'),
    act(45, 'turn', 1, 'check'),
    act(60, 'river', 4, 'check'),
    act(65, 'river', 1, 'check'),
  ],
  streets: [{ street: 'flop', at: T + 12_000 }, { street: 'turn', at: T + 30_000 }, { street: 'river', at: T + 45_000 }],
  boards: [['Kd', 'Kh', '7c', '4s', '2d']],
  secondRun: null,
  pots: [{ amount: 150, winners: [4], results: [[4]], shares: [{ seat: 4, amount: 150 }] }],
  hands: [
    { seat: 1, cards: ['As', 'Td'], discarded: null, shown: 'showdown' },
    { seat: 4, cards: ['7d', '7h'], discarded: null, shown: 'showdown' },
    { seat: 6, cards: null, discarded: null, shown: null },
  ],
  net: [{ seat: 1, amount: -70 }, { seat: 4, amount: 80 }, { seat: 6, amount: -10 }],
  dead: 0,
  serverCommitment: `9f3a${'0'.repeat(56)}c21e`,
  returned: null,
  runItTwice: null,
  discards: [],
  shows: [],
  rabbit: null,
  ...over,
});
const note = (at: number, event: string, nick: string | null, detail: Record<string, unknown> = {}): LogEntryView => ({ kind: 'note', at: T + at * 1000, event, nick, detail });
const lines = (rows: FeedRow[]): string[] => rows.map(feedText);
const feedOf = (log: LogEntryView[], me: string | null = 'Аня') => logFeed(log, me);

describe('a hand in the feed', () => {
  const [block] = feedOf([texas()]);
  const text = lines(block!.rows);

  it('begins with a strip — the number and the game — then the deck, the stacks with the button, my cards', () => {
    expect(block!.handNo).toBe(26);
    expect(block!.rows[0]).toMatchObject({ kind: 'start', at: T, handNo: 26, game: 'Texas', bomb: false, double: false });
    expect(text.slice(1, 4)).toEqual(['Обязательство колоды 9f3a…c21e', 'Аня D 983 · Боб 325 · Кэт 500', 'Ваши карты A♠ 10♦']);
    // The whole commitment is there for a tap.
    expect(block!.rows[1]).toMatchObject({ kind: 'line', full: texas().serverCommitment });
  });

  it('the blinds and every action in the table\'s English words, the nick and the sum in bold', () => {
    expect(text.slice(4, 9)).toEqual(['Боб small blind 5', 'Кэт big blind 10', 'Аня raises to 30', 'Боб calls 25', 'Кэт folds']);
    expect(block!.rows[6]).toMatchObject({ kind: 'line', icon: 'raise', at: T + 5000, parts: [{ b: 'Аня' }, ' raises to ', { b: '30' }] });
    // A fold is grey whole.
    expect(block!.rows[8]).toMatchObject({ icon: 'fold', grey: true });
    expect(block!.rows.filter((row) => row.kind === 'line' && row.icon === 'check')).toHaveLength(5);
  });

  it('a street is a strip: the whole board, the new card apart; it stands after the action that ended the street before', () => {
    const strips = block!.rows.filter((row) => row.kind === 'street');
    expect(strips.map((row) => (row.kind === 'street' ? [row.label, row.at - T, row.rows[0]?.cards.join(' '), row.rows[0]?.fresh] : null))).toEqual([
      ['FLOP', 12_000, 'Kd Kh 7c', 3],
      ['TURN', 30_000, 'Kd Kh 7c 4s', 1],
      ['RIVER', 45_000, 'Kd Kh 7c 4s 2d', 1],
    ]);
    expect(text.indexOf('FLOP K♦ K♥ 7♣')).toBe(text.indexOf('Кэт folds') + 1);
  });

  it('ends with the hands turned up, the card of the result, and the line of the end with how long it took', () => {
    expect(text.slice(-4)).toEqual(['Аня shows A♠ 10♦', 'Боб shows 7♦ 7♥', '1 выигрыш · банк 150 · Боб забрал 150 · Full House (7, K) 7♦ 7♥ 7♣ K♦ K♥', 'КОНЕЦ РАЗДАЧИ 26 · 1 МИН']);
    const result = block!.rows.at(-2);
    expect(result).toMatchObject({ kind: 'result', wins: [{ nick: 'Боб', label: null, amount: 150, words: 'Full House (7, K)', parts: [], fold: false }] });
  });

  it('how long: seconds under a minute, minutes rounded after', () => {
    expect([tookWords(42_000), tookWords(65_000), tookWords(150_000), tookWords(0)]).toEqual(['42 С', '1 МИН', '3 МИН', '']);
  });
});

describe('what else a hand may hold', () => {
  it('an all-in is marked; a bet given back is a line; a pot taken with no showdown has no cards', () => {
    const hand = texas({
      at: T + 12_000,
      actions: [act(0, 'preflop', 4, 'small-blind', 5, 5), act(0, 'preflop', 6, 'big-blind', 10, 10), act(5, 'preflop', 1, 'raise', 983, 983, true), act(9, 'preflop', 4, 'fold'), act(12, 'preflop', 6, 'fold')],
      streets: [],
      boards: [[]],
      pots: [{ amount: 25, winners: [1], results: [[1]], shares: [{ seat: 1, amount: 25 }] }],
      returned: { seat: 1, amount: 973 },
      hands: [{ seat: 1, cards: ['As', 'Td'], discarded: null, shown: null }, { seat: 4, cards: null, discarded: null, shown: null }, { seat: 6, cards: null, discarded: null, shown: null }],
    });
    const rows = feedOf([hand])[0]!.rows;
    expect(rows.find((row) => row.kind === 'line' && row.icon === 'raise')).toMatchObject({ allIn: true });
    expect(lines(rows).slice(-3)).toEqual(['Возврат 973 — Аня', '1 выигрыш · банк 25 · Аня забрал 25 · остальные Fold', 'КОНЕЦ РАЗДАЧИ 26 · 12 С']);
  });

  it('a bomb pot: the antes are one line, and the strip of the hand says Bomb Pot; two boards are two rows of a strip', () => {
    const hand = texas({
      variant: 'omaha-4-double',
      actions: [act(0, 'flop', 1, 'ante', 15, 15), act(0, 'flop', 4, 'ante', 15, 15), act(0, 'flop', 6, 'ante', 15, 15), act(8, 'flop', 4, 'check'), act(9, 'flop', 6, 'check'), act(10, 'flop', 1, 'check')],
      streets: [{ street: 'flop', at: T }, { street: 'turn', at: T + 10_000 }, { street: 'river', at: T + 10_000 }],
      boards: [['Kd', 'Kh', '7c', '4s', '2d'], ['Qs', 'Js', 'Tc', '3h', '2c']],
      pots: [{ amount: 45, winners: [1, 4], results: [[4], [1]], shares: [{ seat: 4, amount: 23 }, { seat: 1, amount: 22 }] }],
      hands: [
        { seat: 1, cards: ['As', 'Kc', '5d', '6h'], discarded: null, shown: 'showdown' },
        { seat: 4, cards: ['7d', '7h', '9c', '8c'], discarded: null, shown: 'showdown' },
        { seat: 6, cards: ['2h', '3d', '4c', '5s'], discarded: null, shown: 'showdown' },
      ],
    });
    const rows = feedOf([hand])[0]!.rows;
    expect(rows[0]).toMatchObject({ kind: 'start', game: '4-2', bomb: true, double: true });
    expect(lines(rows)).toContain('Bomb Pot: ante 15 × 3 · банк 45');
    const flop = rows.find((row) => row.kind === 'street');
    expect(flop).toMatchObject({ label: 'FLOP', rows: [{ label: '1', cards: ['Kd', 'Kh', '7c'], fresh: 3 }, { label: '2', cards: ['Qs', 'Js', 'Tc'], fresh: 3 }] });
    // A win for each board, the first board first; the odd chip went to the first.
    const result = rows.find((row) => row.kind === 'result');
    expect(result).toMatchObject({ title: '2 выигрыша · банк 45', wins: [{ nick: 'Боб', label: 'Борд 1', amount: 23, words: 'Full House (7, K)' }, { nick: 'Аня', label: 'Борд 2', amount: 22, words: 'Straight (A)' }] });
  });

  it('Run it twice: what was answered, and the second run as its own strip', () => {
    const base = texas({ secondRun: ['Kd', 'Kh', '7c', '9s', '9d'], runItTwice: { answers: [{ seat: 1, agree: true }, { seat: 4, agree: true }], at: T + 31_000 }, pots: [{ amount: 150, winners: [1, 4], results: [[4], [1]], shares: [{ seat: 4, amount: 75 }, { seat: 1, amount: 75 }] }] });
    const text = lines(feedOf([base])[0]!.rows);
    expect(text).toContain('Run it twice: все согласны');
    expect(text).toContain('RUN 2 K♦ K♥ 7♣ 9♠ 9♦');
    const said = lines(feedOf([texas({ runItTwice: { answers: [{ seat: 1, agree: true }, { seat: 4, agree: false }], at: T + 31_000 } })])[0]!.rows);
    expect(said).toContain('Run it twice: Боб против — один прогон');
    const wins = feedOf([base])[0]!.rows.find((row) => row.kind === 'result');
    expect(wins).toMatchObject({ wins: [{ label: 'Прогон 1', nick: 'Боб' }, { label: 'Прогон 2', nick: 'Аня' }] });
  });

  it('Pineapple: who threw a card, at its time; my own thrown card stays among my cards, dimmed', () => {
    const hand = texas({ variant: 'pineapple', discards: [{ seat: 4, at: T + 14_000 }, { seat: 1, at: T + 16_000 }], hands: [{ seat: 1, cards: ['As', 'Td', '3c'], discarded: '3c', shown: 'showdown' }, { seat: 4, cards: ['7d', '7h'], discarded: null, shown: 'showdown' }, { seat: 6, cards: null, discarded: null, shown: null }] });
    const rows = feedOf([hand])[0]!.rows;
    expect(lines(rows)).toContain('Боб сбросил карту');
    expect(rows.find((row) => row.kind === 'line' && row.icon === 'cards')).toMatchObject({ cards: [{ card: 'As' }, { card: 'Td' }, { card: '3c', dim: true }] });
    // In order of time: after the flop came, before the flop's first action.
    const text = lines(rows);
    expect(text.indexOf('Боб сбросил карту')).toBeGreaterThan(text.indexOf('FLOP K♦ K♥ 7♣'));
    expect(text.indexOf('Аня сбросил карту')).toBeLessThan(text.indexOf('Боб checks'));
  });

  it('a sum from several pots: the parts under it', () => {
    const hand = texas({ pots: [{ amount: 41, winners: [4], results: [[4]], shares: [{ seat: 4, amount: 41 }] }, { amount: 1502, winners: [4], results: [[4]], shares: [{ seat: 4, amount: 1502 }] }] });
    expect(feedOf([hand])[0]!.rows.find((row) => row.kind === 'result')).toMatchObject({ title: '1 выигрыш · банк 1543', wins: [{ amount: 1543, parts: [41, 1502] }] });
  });

  it('rabbit hunting, and cards shown by the button after the hand, come after its end', () => {
    const hand = texas({ boards: [['Kd', 'Kh', '7c']], streets: [{ street: 'flop', at: T + 12_000 }], actions: texas().actions.slice(0, 8).concat(act(33, 'flop', 1, 'fold')), rabbit: { seat: 4, boards: [['4s', '2d']] }, shows: [{ seat: 4, at: T + 70_000 }], hands: [{ seat: 1, cards: ['As', 'Td'], discarded: null, shown: null }, { seat: 4, cards: ['7d', '7h'], discarded: null, shown: 'button' }, { seat: 6, cards: null, discarded: null, shown: null }] });
    const text = lines(feedOf([hand])[0]!.rows);
    expect(text.slice(-2)).toEqual(['Rabbit (Боб) 4♠ 2♦', 'Боб shows 7♦ 7♥']);
  });
});

describe('the notes of the table', () => {
  it('stand where they happened: between the hands in a block of their own, during a hand inside it by their time', () => {
    const feed = feedOf([note(-60, 'seat-approved', 'Кэт'), note(-30, 'game-chosen', 'Аня', { game: 'omaha-5-double', auto: false }), note(7, 'time-bought', 'Боб', { price: 10 }), texas(), note(80, 'rebought', 'Кэт', { amount: 400 })]);
    expect(feed.map((block) => block.handNo)).toEqual([null, 26, null]);
    expect(lines(feed[0]!.rows)).toEqual(['Кэт сел за стол', 'Игра: 5-2 — выбрал Аня']);
    const inside = lines(feed[1]!.rows);
    expect(inside.indexOf('Боб купил время · 10')).toBe(inside.indexOf('Аня raises to 30') + 1);
    expect(lines(feed[2]!.rows)).toEqual(['Кэт докупил 400']);
    expect(feed[0]!.rows[1]).toMatchObject({ kind: 'line', at: T - 30_000, parts: ['Игра: ', { b: '5-2' }, ' — выбрал ', { b: 'Аня' }] });
  });

  it('a game chosen by the clock, and a rebuy asked for', () => {
    expect(lines(feedOf([note(1, 'game-chosen', 'Аня', { game: 'texas', auto: true }), note(2, 'rebuy-requested', 'Боб', { amount: 400 })])[0]!.rows)).toEqual(['Игра: Texas — Аня не выбрал, время вышло', 'Боб просит докуп 400']);
  });

  it('a nick of twenty letters is one piece of the line: it is never cut inside', () => {
    const long = 'Очень_длинный_ник_20';
    const row = feedOf([texas({ players: texas().players.map((p) => (p.seat === 4 ? { ...p, nick: long } : p)) })])[0]!.rows.find((one) => one.kind === 'line' && one.icon === 'call');
    expect(row).toMatchObject({ parts: [{ b: long }, ' calls ', { b: '25' }] });
  });
});

describe('a log from a server that sent no times', () => {
  it('still reads: every line has the time of the hand\'s end, the streets are worked out from the actions', () => {
    const { startedAt: _s, streets: _st, returned: _r, runItTwice: _rit, discards: _d, shows: _sh, ...old } = texas();
    const hand: Hand = { ...old, actions: old.actions.map(({ at: _at, ...action }) => action), pots: old.pots.map(({ shares: _shares, ...pot }) => pot) };
    const rows = feedOf([hand])[0]!.rows;
    expect(new Set(rows.map((row) => row.at))).toEqual(new Set([hand.at]));
    expect(rows.filter((row) => row.kind === 'street').map((row) => (row.kind === 'street' ? row.label : ''))).toEqual(['FLOP', 'TURN', 'RIVER']);
    expect(lines(rows).at(-1)).toBe('КОНЕЦ РАЗДАЧИ 26');
    expect(rows.find((row) => row.kind === 'result')).toMatchObject({ wins: [{ nick: 'Боб', amount: 150 }] });
  });
});

describe('the text to download', () => {
  it('is in the old order and form, with the time at each line when a clock is given', () => {
    const plain = logText(texas());
    const timed = logText(texas(), (at) => `t+${(at - T) / 1000}`);
    expect(timed.title).toBe(plain.title);
    expect(timed.lines).toHaveLength(plain.lines.length);
    // The same words after the time.
    timed.lines.forEach((line, k) => expect(line.replace(/^t\+\d+ /, '')).toBe(plain.lines[k]));
    expect(timed.lines[0]).toMatch(/^t\+0 Баттон: Аня/);
    expect(timed.lines.find((line) => line.includes('Флоп:'))).toMatch(/^t\+20 Флоп:/);
    expect(timed.lines.find((line) => line.includes('Банк 150'))).toMatch(/^t\+65 /);
    // Without a clock: as it was.
    expect(plain.lines[0]).toMatch(/^Баттон: Аня/);
  });
});
