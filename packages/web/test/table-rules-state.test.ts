/** Stage D5 on the screen: rabbit hunting (later the random bomb pot and the straddle). */
import { describe, expect, it } from 'vitest';
import { bombChanceApplies, canRabbit, headerTitle, lastActions, logText, rabbitRows, rabbitWords, replaySteps, settingsChanges, settingsForm, straddleSwitch } from '../src/table/state.js';
import type { HandView, LogEntryView } from '../src/table/types.js';
import { done, hand, view } from './fixtures.js';

/** Аня (me, seat 1) bet the flop and everyone folded. */
const wonOnFlop = () =>
  view({
    config: { ...view().config, rabbit: true },
    hand: done({
      boards: [['Kd', 'Kh', '7c']],
      street: 'flop',
      result: { wonByFold: true, returned: null, pots: [{ amount: 6, winners: [1], shares: [{ seat: 1, amount: 6 }], results: [[1]] }], shown: [], hands: [], net: [] },
    }),
  });

describe('rabbit hunting on the screen', () => {
  it('the button: after a hand short of the river, for those dealt in, once, while the table allows it', () => {
    expect(canRabbit(wonOnFlop())).toBe(true);
    const base = wonOnFlop();
    expect(canRabbit({ ...base, config: { ...base.config, rabbit: false } })).toBe(false);
    expect(canRabbit({ ...base, config: { ...base.config, rabbit: undefined } })).toBe(false);
    expect(canRabbit({ ...base, hand: { ...(base.hand as HandView), phase: 'betting' } })).toBe(false);
    expect(canRabbit({ ...base, hand: { ...(base.hand as HandView), boards: [['Kd', 'Kh', '7c', '4s', '2d']] } })).toBe(false);
    expect(canRabbit({ ...base, hand: { ...(base.hand as HandView), rabbit: { seat: 4, boards: [['4s', '2d']] } } })).toBe(false);
    expect(canRabbit({ ...base, attempt: { handNo: 4 } as never })).toBe(false);
    expect(canRabbit({ ...base, closed: { at: 1, reason: 'host' } })).toBe(false);
    // Not dealt in: the plain watcher has no button.
    expect(canRabbit(view({ ...base, you: { ...(base.you as NonNullable<typeof base.you>), seat: 9 } }))).toBe(false);
    // Two boards, one short: the button is there.
    expect(canRabbit({ ...base, hand: { ...(base.hand as HandView), boards: [['Kd', 'Kh', '7c', '4s', '2d'], ['Qd', 'Qh', '3c', '5s']] } })).toBe(true);
    expect(canRabbit({ ...base, hand: hand() })).toBe(false);
  });

  it('the cards lie in the empty places of each board; none before the event or with a second run', () => {
    const base = wonOnFlop().hand as NonNullable<ReturnType<typeof wonOnFlop>['hand']>;
    expect(rabbitRows(base)).toEqual([[]]);
    expect(rabbitRows({ ...base, rabbit: { seat: 4, boards: [['4s', '2d']] } })).toEqual([['4s', '2d']]);
    expect(rabbitRows({ ...base, boards: [['Kd', 'Kh', '7c', '4s'], ['Qd', 'Qh', '3c', '5s']], rabbit: { seat: 4, boards: [['2d'], ['9c']] } })).toEqual([['2d'], ['9c']]);
    expect(rabbitRows({ ...base, secondRun: ['Kd', 'Kh', '7c', '8s', '9s'], rabbit: { seat: 4, boards: [['4s', '2d']] } })).toEqual([[]]);
  });

  it('in words: by street, from no board the flop at once, two boards one after the other; in the log', () => {
    expect(rabbitWords([['Kd', 'Kh', '7c']], [['7c', 'Kd']])).toBe('тёрн 7♣, ривер K♦');
    expect(rabbitWords([[]], [['As', 'Kd', '2c', '7c', 'Kh']])).toBe('флоп A♠ K♦ 2♣, тёрн 7♣, ривер K♥');
    expect(rabbitWords([['Kd', 'Kh', '7c', '4s'], ['Qd', 'Qh', '3c', '5s']], [['2d'], ['9c']])).toBe('борд 1 — ривер 2♦; борд 2 — ривер 9♣');
    const entry: LogEntryView = {
      kind: 'hand', handNo: 3, variant: 'texas', button: 1, at: 0,
      players: [{ seat: 1, nick: 'Аня', stack: 200 }, { seat: 4, nick: 'Боб', stack: 200 }],
      actions: [], boards: [['Kd', 'Kh', '7c']], secondRun: null,
      pots: [{ amount: 4, winners: [1], results: [[1]] }], hands: [], net: [], dead: 0, serverCommitment: 'f'.repeat(64),
      rabbit: { seat: 4, boards: [['4s', '2d']] },
    };
    expect(logText(entry).lines).toContain('Rabbit (Боб): тёрн 4♠, ривер 2♦');
    expect(logText({ ...entry, rabbit: null }).lines.some((line) => line.startsWith('Rabbit'))).toBe(false);
    // In the replayer: the last step of the hand.
    const steps = replaySteps(entry as never, view());
    expect(steps.at(-1)?.label).toBe('Rabbit (Боб)');
    expect(steps.at(-1)?.view.hand?.rabbit).toEqual({ seat: 4, boards: [['4s', '2d']] });
    expect(steps.at(-2)?.view.hand?.rabbit ?? null).toBeNull();
  });

  it('the host turns it on and off in the table settings', () => {
    const config = { ...view().config, rabbit: true };
    const form = settingsForm(config);
    expect(form.rabbit).toBe(true);
    expect(settingsChanges(form, config)).toEqual({});
    expect(settingsChanges({ ...form, rabbit: false }, config)).toEqual({ rabbit: false });
    // An older server sends nothing: off.
    expect(settingsForm({ ...config, rabbit: undefined }).rabbit).toBe(false);
  });
});

describe('the random bomb pot on the screen', () => {
  it('the host sets the percent; only a change is sent, with the rest of the bomb pot', () => {
    const config = view().config;
    const form = settingsForm(config);
    expect(form.bombChance).toBe(0);
    expect(settingsChanges(form, config)).toEqual({});
    expect(settingsChanges({ ...form, bombChance: 25 }, config)).toEqual({ bombPot: { enabled: true, bigBlinds: 3, chance: 25 } });
    const on = { ...config, bombPot: { enabled: false, bigBlinds: 3, chance: 25 } };
    expect(settingsForm(on).bombChance).toBe(25);
    expect(settingsChanges({ ...settingsForm(on), bombChance: 0 }, on)).toEqual({ bombPot: { enabled: false, bigBlinds: 3, chance: 0 } });
    // An older table: the bomb pot as it was, no chance field.
    expect(settingsChanges({ ...form, bombBigBlinds: 4 }, config)).toEqual({ bombPot: { enabled: true, bigBlinds: 4 } });
  });

  it('the host chooses where the chance plays: every game, Omaha, the two-board games; sent only when it is not every game', () => {
    const config = { ...view().config, bombPot: { enabled: false, bigBlinds: 3, chance: 20 } };
    const form = settingsForm(config);
    expect(form.bombChanceIn).toBe('all');
    expect(settingsChanges({ ...form, bombChanceIn: 'omaha' }, config)).toEqual({ bombPot: { enabled: false, bigBlinds: 3, chance: 20, chanceIn: 'omaha' } });
    const two = { ...config, bombPot: { ...config.bombPot, chanceIn: 'two-boards' as const } };
    expect(settingsForm(two).bombChanceIn).toBe('two-boards');
    expect(settingsChanges(settingsForm(two), two)).toEqual({});
    expect(settingsChanges({ ...settingsForm(two), bombChanceIn: 'all' }, two)).toEqual({ bombPot: { enabled: false, bigBlinds: 3, chance: 20, chanceIn: 'all' } });
    // Another change keeps the place where it plays.
    expect(settingsChanges({ ...settingsForm(two), bombChance: 30 }, two)).toEqual({ bombPot: { enabled: false, bigBlinds: 3, chance: 30, chanceIn: 'two-boards' } });
  });

  it('where it plays: Omaha is 4, 5, 4-2 and 5-2; the two boards are 4-2 and 5-2', () => {
    const games = ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'];
    expect(games.map((game) => bombChanceApplies(game, undefined))).toEqual([true, true, true, true, true, true, true]);
    expect(games.map((game) => bombChanceApplies(game, 'omaha'))).toEqual([false, false, false, true, true, true, true]);
    expect(games.map((game) => bombChanceApplies(game, 'two-boards'))).toEqual([false, false, false, false, false, true, true]);
  });

  it('"дальше …" promises a bomb pot only when it is certain', () => {
    const next = (bombPot: { enabled: boolean; bigBlinds: number; chance?: number }, games = ['texas', 'omaha-4']) =>
      headerTitle(view({ config: { ...view().config, bombPot, schedule: { mode: 'sequence', games, change: { every: 'hand' } } } })).next;
    expect(next({ enabled: true, bigBlinds: 3, chance: 30 })).toBe('дальше Omaha 4');
    expect(next({ enabled: true, bigBlinds: 3, chance: 100 })).toBe('дальше Omaha 4 · Bomb Pot');
    expect(next({ enabled: true, bigBlinds: 3, chance: 30 }, ['texas', 'omaha-4-double'])).toBe('дальше 4-2 · Bomb Pot');
    expect(next({ enabled: false, bigBlinds: 3, chance: 30 }, ['texas', 'omaha-4-double'])).toBe('дальше 4-2');
    // 100 % only where the chance plays.
    expect(next({ enabled: true, bigBlinds: 3, chance: 100, chanceIn: 'two-boards' } as never)).toBe('дальше Omaha 4');
    expect(next({ enabled: true, bigBlinds: 3, chance: 100, chanceIn: 'omaha' } as never)).toBe('дальше Omaha 4 · Bomb Pot');
  });

  it('a random bomb pot in a one-board game: the icon in the header, the antes in the replayer', () => {
    const bomb = view({ hand: hand({ bombPot: 6, boards: [['Kd', 'Kh', '7c']], street: 'flop' }) });
    expect(headerTitle(bomb)).toMatchObject({ game: 'Texas', bomb: 6, double: false });
    const entry: LogEntryView = {
      kind: 'hand', handNo: 5, variant: 'texas', button: 1, at: 0,
      players: [{ seat: 1, nick: 'Аня', stack: 200 }, { seat: 4, nick: 'Боб', stack: 200 }],
      actions: [
        { street: 'preflop', seat: 1, type: 'ante', amount: 6, to: 6, allIn: false },
        { street: 'preflop', seat: 4, type: 'ante', amount: 6, to: 6, allIn: false },
        { street: 'flop', seat: 1, type: 'bet', amount: 10, to: 10, allIn: false },
        { street: 'flop', seat: 4, type: 'fold', amount: 0, to: 0, allIn: false },
      ],
      boards: [['Kd', 'Kh', '7c']], secondRun: null,
      pots: [{ amount: 12, winners: [1], results: [[1]] }], hands: [], net: [], dead: 0, serverCommitment: 'f'.repeat(64),
    };
    expect(logText(entry).title).toBe('Раздача 5: Texas · Bomb Pot');
    expect(replaySteps(entry as never, view())[0]?.label).toBe('Bomb Pot 6');
  });
});

describe('the straddle on the screen', () => {
  const straddleHand = () =>
    hand({
      seats: [
        { seat: 4, playerId: 'bob', nick: 'Боб', stack: 199, bet: 1, committed: 1, folded: false, allIn: false, cards: null, thrown: null },
        { seat: 6, playerId: 'cat', nick: 'Кэт', stack: 198, bet: 2, committed: 2, folded: false, allIn: false, cards: null, thrown: null },
        { seat: 1, playerId: 'ann', nick: 'Аня', stack: 196, bet: 4, committed: 4, folded: false, allIn: false, cards: ['As', 'Td'], thrown: null },
      ],
      history: [
        { street: 'preflop', seat: 4, type: 'small-blind', amount: 1, to: 1, allIn: false },
        { street: 'preflop', seat: 6, type: 'big-blind', amount: 2, to: 2, allIn: false },
        { street: 'preflop', seat: 1, type: 'straddle', amount: 4, to: 4, allIn: false },
      ],
      pot: 7,
      toAct: 4,
      legal: null,
    });

  it('the word at the seat, the log, the replayer with the blinds', () => {
    expect(lastActions(straddleHand())).toEqual({ 1: 'Straddle' });
    const entry: LogEntryView = {
      kind: 'hand', handNo: 6, variant: 'texas', button: 6, at: 0,
      players: [{ seat: 1, nick: 'Аня', stack: 200 }, { seat: 4, nick: 'Боб', stack: 200 }, { seat: 6, nick: 'Кэт', stack: 200 }],
      actions: [...straddleHand().history, { street: 'preflop', seat: 4, type: 'fold', amount: 0, to: 0, allIn: false }, { street: 'preflop', seat: 6, type: 'fold', amount: 0, to: 0, allIn: false }],
      boards: [[]], secondRun: null,
      pots: [{ amount: 7, winners: [1], results: [[1]] }], hands: [], net: [], dead: 0, serverCommitment: 'f'.repeat(64),
    };
    expect(logText(entry).lines[1]).toBe('Префлоп: Боб малый блайнд 1, Кэт большой блайнд 2, Аня straddle 4, Боб пас, Кэт пас');
    const first = replaySteps(entry as never, view())[0]?.view.hand;
    expect(first?.seats.map((seat) => [seat.seat, seat.bet])).toEqual([
      [1, 4],
      [4, 1],
      [6, 2],
    ]);
    expect(replaySteps(entry as never, view()).map((step) => step.label).slice(1)).toEqual(['Боб: Fold', 'Кэт: Fold', 'Банк забирает Аня']);
  });

  it('my switch in the menu when the host allows it; the host setting', () => {
    expect(straddleSwitch(view())).toBeNull();
    const allowed = view({ config: { ...view().config, straddle: true } });
    expect(straddleSwitch(allowed)).toEqual({ on: false });
    const on = view({ config: allowed.config, players: allowed.players.map((p) => (p.playerId === 'ann' ? { ...p, straddle: true } : p)) });
    expect(straddleSwitch(on)).toEqual({ on: true });
    expect(straddleSwitch(view({ config: allowed.config }, 'nobody'))).toBeNull();
    const form = settingsForm(allowed.config);
    expect(form.straddle).toBe(true);
    expect(settingsChanges({ ...form, straddle: false }, allowed.config)).toEqual({ straddle: false });
  });
});
