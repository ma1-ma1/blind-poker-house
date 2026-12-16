/** Stage D5 on the screen: rabbit hunting (later the random bomb pot and the straddle). */
import { describe, expect, it } from 'vitest';
import { canRabbit, logText, rabbitRows, rabbitWords, replaySteps, settingsChanges, settingsForm } from '../src/table/state.js';
import type { LogEntryView } from '../src/table/types.js';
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
    expect(canRabbit({ ...base, hand: { ...(base.hand as never), phase: 'betting' } })).toBe(false);
    expect(canRabbit({ ...base, hand: { ...(base.hand as never), boards: [['Kd', 'Kh', '7c', '4s', '2d']] } })).toBe(false);
    expect(canRabbit({ ...base, hand: { ...(base.hand as never), rabbit: { seat: 4, boards: [['4s', '2d']] } } })).toBe(false);
    expect(canRabbit({ ...base, attempt: { handNo: 4 } as never })).toBe(false);
    expect(canRabbit({ ...base, closed: { at: 1, reason: 'host' } })).toBe(false);
    // Not dealt in: the plain watcher has no button.
    expect(canRabbit(view({ ...base, you: { ...(base.you as never), seat: 9 } }))).toBe(false);
    // Two boards, one short: the button is there.
    expect(canRabbit({ ...base, hand: { ...(base.hand as never), boards: [['Kd', 'Kh', '7c', '4s', '2d'], ['Qd', 'Qh', '3c', '5s']] } })).toBe(true);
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
