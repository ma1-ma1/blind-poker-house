import { describe, expect, it } from 'vitest';
import { MAX_STEPS, SHOWDOWN_SECONDS, dropStep, pickShowdown, pressGame, scheduledGames, settingsChanges, settingsForm, settingsParts, settingsSaveable, shownShowdown, typeSetting, type SettingsForm } from '../src/table/state.js';
import { view } from './fixtures.js';

const FORM: SettingsForm = {
  smallBlind: 5, bigBlind: 10, buyIn: 500, turnSeconds: 25, pauseSeconds: 6, timeSeconds: 20, timePrice: 10,
  bombPot: false, bombBigBlinds: 3, bombChance: 0, bombChanceIn: 'all', games: ['texas'], mode: 'sequence',
  runItTwice: true, rabbit: true, straddle: false,
};

describe('the host’s settings, as the front door’s sheet', () => {
  it('a number field takes the digits typed into it, and nothing else', () => {
    expect(typeSetting(FORM, {}, 'bigBlind', '20')).toEqual({ form: { ...FORM, bigBlind: 20 }, texts: { bigBlind: '20' } });
    expect(typeSetting(FORM, {}, 'buyIn', '1 000')).toEqual({ form: { ...FORM, buyIn: 1000 }, texts: { buyIn: '1000' } });
    expect(typeSetting(FORM, {}, 'turnSeconds', '30 с')).toEqual({ form: { ...FORM, turnSeconds: 30 }, texts: { turnSeconds: '30' } });
  });

  it('an emptied field stays empty to type the new number into, and holds the save until it has one', () => {
    const emptied = typeSetting(FORM, {}, 'smallBlind', '');
    expect(emptied.texts).toEqual({ smallBlind: '' });
    expect(emptied.form.smallBlind).toBe(5);
    expect(settingsSaveable(emptied.form, emptied.texts)).toBe(false);
    const typed = typeSetting(emptied.form, emptied.texts, 'smallBlind', '10');
    expect(typed.form.smallBlind).toBe(10);
    expect(settingsSaveable(typed.form, typed.texts)).toBe(true);
  });

  it('no game, no save', () => {
    expect(settingsSaveable(FORM, {})).toBe(true);
    expect(settingsSaveable({ ...FORM, games: [] }, {})).toBe(false);
  });

  it('what the sheet shows only when it means something', () => {
    expect(settingsParts(FORM)).toEqual({ order: false, fee: false, chanceIn: false, timeButton: '+20 с за 10' });
    expect(settingsParts({ ...FORM, games: ['texas', 'omaha-4'] }).order).toBe(true);
    // The fee is the bomb pot's whether it always plays in 4-2 and 5-2 or comes by chance.
    expect(settingsParts({ ...FORM, bombPot: true })).toMatchObject({ fee: true, chanceIn: false });
    expect(settingsParts({ ...FORM, bombChance: 10 })).toMatchObject({ fee: true, chanceIn: true });
    expect(settingsParts({ ...FORM, timeSeconds: 30, timePrice: 25 }).timeButton).toBe('+30 с за 25');
  });

  it('the show of a showdown is one of four buttons, 6 s on a new table (stage D7)', () => {
    expect(SHOWDOWN_SECONDS).toEqual([3, 6, 9, 12]);
    const config = { ...view().config, pauseMs: 6000 };
    const form = settingsForm(config);
    expect(shownShowdown(form)).toBe(6);
    const nine = pickShowdown(form, config, 9);
    expect(nine.pauseSeconds).toBe(9);
    expect(settingsChanges(nine, config)).toEqual({ pauseMs: 9000 });
    expect(settingsChanges(pickShowdown(nine, config, 6), config)).toEqual({});
  });

  it('a number saved before shows as the nearest button and stays until the host presses another', () => {
    for (const [ms, shown] of [[0, 3], [4000, 3], [5000, 6], [7000, 6], [8000, 9], [11_000, 12], [30_000, 12]] as const) {
      const config = { ...view().config, pauseMs: ms };
      const form = settingsForm(config);
      expect(shownShowdown(form)).toBe(shown);
      // Pressing the button already shown changes nothing.
      expect(settingsChanges(pickShowdown(form, config, shown), config)).toEqual({});
    }
    const config = { ...view().config, pauseMs: 7000 };
    const twelve = pickShowdown(settingsForm(config), config, 12);
    expect(settingsChanges(twelve, config)).toEqual({ pauseMs: 12_000 });
    // And back: the number it had.
    expect(pickShowdown(twelve, config, 6).pauseSeconds).toBe(7);
  });
});

describe('the games: an order of the host’s own, with repeats (stage D9, 7)', () => {
  it('in turn: a game goes to the end of the row at every press, and out of it at a press on it there', () => {
    // Aleksandr's example, from a new table's one Texas.
    let row = ['texas'];
    for (const game of ['texas', 'omaha-4', 'omaha-4', 'omaha-5-double']) row = pressGame(row, 'sequence', game);
    expect(row).toEqual(['texas', 'texas', 'omaha-4', 'omaha-4', 'omaha-5-double']);
    expect(dropStep(row, 1)).toEqual(['texas', 'omaha-4', 'omaha-4', 'omaha-5-double']);
    expect(dropStep(dropStep(['texas', 'pineapple'], 0), 0)).toEqual([]);
    // The order is that of the presses, not of the buttons, and it is what is sent.
    expect(pressGame(['omaha-5'], 'sequence', 'texas')).toEqual(['omaha-5', 'texas']);
    expect(scheduledGames(row, 'sequence')).toEqual(row);
  });

  it('no more than thirty steps', () => {
    expect(MAX_STEPS).toBe(30);
    const full = Array.from({ length: 30 }, (_, k) => (k % 2 === 0 ? 'texas' : 'pineapple'));
    expect(pressGame(full.slice(1), 'sequence', 'omaha-4')).toHaveLength(30);
    expect(pressGame(full, 'sequence', 'omaha-4')).toEqual(full);
  });

  it('the button chooses: a press puts a game in or takes it out, and the list is in the order of the buttons, as before', () => {
    expect(pressGame(['texas'], 'dealers-choice', 'omaha-4')).toEqual(['texas', 'omaha-4']);
    expect(pressGame(['omaha-4', 'texas'], 'dealers-choice', 'omaha-4')).toEqual(['texas']);
    expect(scheduledGames(['omaha-5-double', 'texas', 'omaha-4', 'texas'], 'dealers-choice')).toEqual(['texas', 'omaha-4', 'omaha-5-double']);
    // Out of a row with repeats it goes whole.
    expect(pressGame(['texas', 'omaha-4', 'texas'], 'dealers-choice', 'texas')).toEqual(['omaha-4']);
  });

  it('saved as it stands; the same list is no change; switching to the button and back loses nothing', () => {
    const row = ['texas', 'texas', 'omaha-4', 'omaha-4', 'omaha-5-double'];
    const config = view().config;
    const form = { ...settingsForm(config), games: row };
    expect(settingsChanges(form, config).schedule).toEqual({ mode: 'sequence', games: row, change: { every: 'hand' } });
    const saved = { ...config, schedule: { mode: 'sequence' as const, games: row, change: { every: 'hand' as const } } };
    expect(settingsForm(saved).games).toEqual(row);
    expect(settingsChanges(settingsForm(saved), saved)).toEqual({});
    expect(settingsChanges({ ...settingsForm(saved), games: ['texas', 'omaha-4', 'texas', 'omaha-4', 'omaha-5-double'] }, saved).schedule?.games).toEqual(['texas', 'omaha-4', 'texas', 'omaha-4', 'omaha-5-double']);
    // The button's list has every game once; the row itself is kept in the form until it is changed.
    const choice = { ...settingsForm(saved), mode: 'dealers-choice' as const };
    expect(settingsChanges(choice, saved).schedule).toEqual({ mode: 'dealers-choice', games: ['texas', 'omaha-4', 'omaha-5-double'], change: { every: 'hand' } });
    expect(settingsChanges({ ...choice, mode: 'sequence' }, saved)).toEqual({});
    // A table whose button chooses, saved with games in any order: opening the sheet changes nothing.
    const any = { ...config, schedule: { mode: 'dealers-choice' as const, games: ['omaha-4', 'texas'], change: { every: 'hand' as const } } };
    expect(settingsChanges(settingsForm(any), any)).toEqual({});
  });

  it('which game comes next is asked with two steps, and whenever the button chooses: else its row could not be reached', () => {
    expect(settingsParts({ ...FORM, games: ['texas', 'texas'] }).order).toBe(true);
    expect(settingsParts({ ...FORM, mode: 'dealers-choice' }).order).toBe(true);
    expect(settingsParts(FORM).order).toBe(false);
  });
});
