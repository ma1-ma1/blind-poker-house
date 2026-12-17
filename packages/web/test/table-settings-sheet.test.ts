import { describe, expect, it } from 'vitest';
import { SHOWDOWN_SECONDS, pickShowdown, settingsChanges, settingsForm, settingsParts, settingsSaveable, shownShowdown, typeSetting, type SettingsForm } from '../src/table/state.js';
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
