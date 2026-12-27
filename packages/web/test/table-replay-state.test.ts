/** Stage D4: a hand from the log as a chain of tables (replaySteps). */
import { describe, expect, it } from 'vitest';
import { PACE, REPLAY_READ, compactSeats, replayHands, replayHoldMs, replaySteps, seatModels, showdownMarks, type LogHandView } from '../src/table/state.js';
import { handLines } from '../src/table/showdown.js';
import type { LogEntryView } from '../src/table/types.js';
import { view } from './fixtures.js';

const action = (street: string, seat: number, type: string, amount = 0, to = 0, allIn = false) => ({ street, seat, type, amount, to, allIn });

/** Аня (seat 1, me) raises, Боб (4) calls, Кэт (6) folds; flop, Аня bets, Боб folds: no showdown. */
const folded: LogHandView = {
  kind: 'hand',
  handNo: 7,
  variant: 'texas',
  button: 6,
  at: 1_000,
  players: [
    { seat: 1, nick: 'Аня', stack: 200 },
    { seat: 4, nick: 'Боб', stack: 150 },
    { seat: 6, nick: 'Кэт', stack: 100 },
  ],
  actions: [
    action('preflop', 1, 'small-blind', 1, 1),
    action('preflop', 4, 'big-blind', 2, 2),
    action('preflop', 6, 'fold'),
    action('preflop', 1, 'raise', 5, 6),
    action('preflop', 4, 'call', 4, 6),
    action('flop', 1, 'bet', 8, 8),
    action('flop', 4, 'fold'),
  ],
  boards: [['2h', '9s', 'Tc']],
  secondRun: null,
  pots: [{ amount: 12, winners: [1], results: [[1]] }],
  hands: [
    { seat: 1, cards: ['As', 'Kd'], discarded: null, shown: null },
    { seat: 4, cards: null, discarded: null, shown: null },
    { seat: 6, cards: null, discarded: null, shown: null },
  ],
  net: [
    { seat: 1, amount: 6 },
    { seat: 4, amount: -6 },
    { seat: 6, amount: 0 },
  ],
  dead: 0,
  serverCommitment: 'a'.repeat(64),
};

/** Аня all-in before the flop, Боб calls and shows at the showdown: the board runs out without betting. */
const allIn: LogHandView = {
  ...folded,
  handNo: 8,
  players: [
    { seat: 1, nick: 'Аня', stack: 50 },
    { seat: 4, nick: 'Боб', stack: 150 },
  ],
  actions: [
    action('preflop', 4, 'small-blind', 1, 1),
    action('preflop', 1, 'big-blind', 2, 2),
    action('preflop', 4, 'raise', 9, 10),
    action('preflop', 1, 'raise', 48, 50, true),
    action('preflop', 4, 'call', 40, 50),
  ],
  boards: [['2h', '9s', 'Tc', 'Jd', '3c']],
  pots: [{ amount: 100, winners: [4], results: [[4]] }],
  hands: [
    { seat: 1, cards: ['As', 'Kd'], discarded: null, shown: 'showdown' },
    { seat: 4, cards: ['Qs', 'Qd'], discarded: null, shown: 'showdown' },
  ],
  net: [
    { seat: 1, amount: -50 },
    { seat: 4, amount: 50 },
  ],
};

const labels = (entry: LogHandView, base = view()) => replaySteps(entry, base).map((step) => step.label);

describe('the replayer: a hand from the log, step by step', () => {
  it('the deal with the blinds, every action, every street, the end', () => {
    expect(labels(folded)).toEqual([
      "Раздача 7 · Texas",
      'Кэт: Fold',
      'Аня: Raise to 6',
      'Боб: Call 4',
      'Флоп',
      'Аня: Bet 8',
      'Боб: Fold',
      'Банк забирает Аня',
    ]);
  });

  it('chips move as in the game: bets in front, then into the pot with the street, the stacks at the end', () => {
    const steps = replaySteps(folded, view());
    const first = steps[0]?.view.hand;
    expect(first?.seats.map((seat) => [seat.seat, seat.stack, seat.bet])).toEqual([
      [1, 199, 1],
      [4, 148, 2],
      [6, 100, 0],
    ]);
    expect(first?.toAct).toBeNull();
    expect(first?.legal).toBeNull();
    const flop = steps[4]?.view.hand;
    expect(flop?.boards).toEqual([['2h', '9s', 'Tc']]);
    expect(flop?.seats.every((seat) => seat.bet === 0)).toBe(true);
    expect(flop?.pot).toBe(12);
    const end = steps.at(-1)?.view;
    expect(end?.hand?.phase).toBe('complete');
    expect(end?.players.map((p) => [p.seat, p.stack])).toEqual([
      [1, 206],
      [4, 144],
      [6, 100],
    ]);
    // Аня's flop bet nobody called goes back; she takes the pot of 12.
    expect(end?.hand?.result?.returned).toEqual({ seat: 1, amount: 8 });
    expect(end?.hand?.result?.wonByFold).toBe(true);
    expect(showdownMarks(end as never)[1]?.gain).toBe(12);
  });

  it('the table is the one of that hand: only those dealt in, me in my seat then, no buttons', () => {
    const base = view({}, 'bob');
    const step = replaySteps(folded, base)[0]?.view;
    expect(step?.you?.seat).toBe(4);
    expect(step?.players.map((p) => p.nick)).toEqual(['Аня', 'Боб', 'Кэт']);
    expect(seatModels(step as never).filter((seat) => seat.me).map((seat) => seat.seat)).toEqual([4]);
    // Not dealt in: watched from the side.
    const outsider = view({ players: [...base.players, { ...base.players[0], playerId: 'dan', nick: 'Дэн', seat: null } as never] }, 'dan');
    expect(replaySteps(folded, outsider)[0]?.view.you?.seat).toBeNull();
  });

  it('only the cards the log gives this player: nobody else’s closed cards at any step', () => {
    for (const entry of [folded, allIn]) {
      for (const step of replaySteps(entry, view())) {
        for (const seat of step.view.hand?.seats ?? []) {
          const log = entry.hands.find((one) => one.seat === seat.seat)?.cards ?? null;
          expect(seat.cards).toEqual(log);
        }
        const out = step.view.hand?.boards.flat() ?? [];
        expect(out.every((card) => entry.boards.flat().includes(card))).toBe(true);
      }
    }
  });

  it('an all-in: the streets come out one by one with no betting, then the showdown', () => {
    const steps = replaySteps(allIn, view());
    expect(steps.map((step) => step.label)).toEqual([
      "Раздача 8 · Texas",
      'Боб: Raise to 10',
      'Аня: All-in 50',
      'Боб: Call 40',
      'Флоп',
      'Тёрн',
      'Ривер',
      'Вскрытие · Боб',
    ]);
    expect(steps.map((step) => step.view.hand?.boards[0]?.length)).toEqual([0, 0, 0, 0, 3, 4, 5, 5]);
    const end = steps.at(-1)?.view;
    expect(end?.hand?.result?.returned).toBeNull();
    expect(end?.hand?.result?.hands.map((one) => one.seat)).toEqual([1, 4]);
    const marks = showdownMarks(end as never);
    expect(marks[4]?.gain).toBe(100);
    expect(handLines(end as never, 4, null)[0]?.state).toBe('won');
  });

  it('two boards turn over together; a second run is its own step', () => {
    const double: LogHandView = { ...allIn, variant: 'omaha-4-double', boards: [['2h', '9s', 'Tc', 'Jd', '3c'], ['4h', '5s', '6c', '7d', '8c']] };
    const steps = replaySteps(double, view());
    expect(steps.filter((step) => step.label === 'Флоп')[0]?.view.hand?.boards.map((board) => board.length)).toEqual([3, 3]);
    const twice: LogHandView = {
      ...allIn,
      actions: [...allIn.actions, action('preflop', 1, 'run-it-twice-yes'), action('preflop', 4, 'run-it-twice-yes')],
      secondRun: ['2h', '9s', 'Tc', '4d', '5d'],
      pots: [{ amount: 100, winners: [1, 4], results: [[4], [1]] }],
      net: [
        { seat: 1, amount: 0 },
        { seat: 4, amount: 0 },
      ],
    };
    const run = replaySteps(twice, view());
    expect(run.map((step) => step.label).slice(-3)).toEqual(['Ривер', 'Второй прогон', 'Вскрытие · Аня, Боб']);
    expect(run.at(-2)?.view.hand?.secondRun).toEqual(['2h', '9s', 'Tc', '4d', '5d']);
    expect(run.at(-1)?.view.hand?.result?.hands[0]?.results.length).toBe(2);
  });

  it('pineapple: the flop before the throws, my thrown card marked when I throw it', () => {
    const pine: LogHandView = {
      ...folded,
      variant: 'pineapple',
      actions: [
        action('preflop', 1, 'small-blind', 1, 1),
        action('preflop', 4, 'big-blind', 2, 2),
        action('preflop', 6, 'fold'),
        action('preflop', 1, 'call', 1, 2),
        action('preflop', 4, 'check'),
        action('flop', 1, 'discard'),
        action('flop', 4, 'discard'),
        action('flop', 1, 'bet', 2, 2),
        action('flop', 4, 'fold'),
      ],
      hands: [
        { seat: 1, cards: ['As', 'Kd', '7c'], discarded: '7c', shown: null },
        { seat: 4, cards: null, discarded: null, shown: null },
        { seat: 6, cards: null, discarded: null, shown: null },
      ],
      pots: [{ amount: 4, winners: [1], results: [[1]] }],
      net: [
        { seat: 1, amount: 2 },
        { seat: 4, amount: -2 },
        { seat: 6, amount: 0 },
      ],
    };
    const steps = replaySteps(pine, view());
    expect(steps.map((step) => step.label)).toEqual([
      'Раздача 7 · Pineapple',
      'Кэт: Fold',
      'Аня: Call 1',
      'Боб: Check',
      'Флоп',
      'Аня: Discard',
      'Боб: Discard',
      'Аня: Bet 2',
      'Боб: Fold',
      'Банк забирает Аня',
    ]);
    const mine = (k: number) => steps[k]?.view.hand?.seats.find((seat) => seat.seat === 1)?.thrown;
    expect([mine(4), mine(5), mine(9)]).toEqual([null, '7c', '7c']);
    expect(steps[6]?.view.hand?.seats.find((seat) => seat.seat === 4)?.thrown).toBeNull();
  });

  it('a bomb pot: the antes, the flop out at once', () => {
    const bomb: LogHandView = {
      ...folded,
      actions: [action('preflop', 1, 'ante', 6, 6), action('preflop', 4, 'ante', 6, 6), action('preflop', 6, 'ante', 6, 6), action('flop', 1, 'check'), action('flop', 4, 'bet', 10, 10), action('flop', 6, 'fold'), action('flop', 1, 'fold')],
      pots: [{ amount: 18, winners: [4], results: [[4]] }],
      net: [
        { seat: 1, amount: -6 },
        { seat: 4, amount: 12 },
        { seat: 6, amount: -6 },
      ],
    };
    const steps = replaySteps(bomb, view());
    expect(steps[0]?.label).toBe('Bomb Pot 6');
    expect(steps[0]?.view.hand?.bombPot).toBe(6);
    expect(steps[0]?.view.hand?.boards).toEqual([['2h', '9s', 'Tc']]);
    expect(steps[0]?.view.hand?.pot).toBe(18);
    expect(steps.map((step) => step.label)).not.toContain('Флоп');
    expect(steps.at(-1)?.view.players.find((p) => p.seat === 4)?.stack).toBe(162);
  });

  it('the hands of the log in order; notes are not hands', () => {
    const note: LogEntryView = { kind: 'note', at: 0, event: 'away', nick: 'Боб', detail: {} };
    expect(replayHands([allIn, note, folded]).map((entry) => entry.handNo)).toEqual([7, 8]);
  });

  it('playing, a step stays as long as the queue of the game shows it, then a moment to read', () => {
    const steps = replaySteps(folded, view()).map((step) => step.view);
    expect(replayHoldMs(null, steps[0] as never)).toBe(REPLAY_READ + PACE.button);
    // An action: 0.8 s with nobody lit.
    expect(replayHoldMs(steps[1] as never, steps[2] as never)).toBe(PACE.action + REPLAY_READ);
    // The flop: the bets into the pot, then three cards turning over.
    expect(replayHoldMs(steps[3] as never, steps[4] as never)).toBe(PACE.collect + PACE.flip + 2 * PACE.flipStep + REPLAY_READ);
  });

  it('the replay table seats only those dealt in, 1..n round the table: every seat number follows', () => {
    const end = replaySteps(folded, view({}, 'bob')).at(-1)?.view as never;
    const compact = compactSeats(end) as ReturnType<typeof compactSeats>;
    expect(compact.config.seats).toBe(3);
    expect(compact.you?.seat).toBe(2);
    expect(compact.players.map((p) => [p.nick, p.seat])).toEqual([
      ['Аня', 1],
      ['Боб', 2],
      ['Кэт', 3],
    ]);
    expect(compact.hand?.button).toBe(3);
    expect(compact.hand?.history.map((one) => one.seat)).toEqual([1, 2, 3, 1, 2, 1, 2]);
    expect(compact.hand?.result?.pots[0]?.winners).toEqual([1]);
    expect(compact.hand?.result?.returned).toEqual({ seat: 1, amount: 8 });
    expect(compact.hand?.result?.net.map((one) => one.seat)).toEqual([1, 2, 3]);
    // The same drawing: the winner and his gain stay his.
    expect(showdownMarks(compact as never)[1]?.gain).toBe(12);
    expect(seatModels(compact as never).find((seat) => seat.me)?.nick).toBe('Боб');
  });
});
