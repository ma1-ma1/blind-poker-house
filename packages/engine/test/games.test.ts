import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BOMB_POT,
  NEW_ROTATION,
  bombPotAnte,
  chooseGame,
  planGame,
  type GamePlan,
  type GameRotation,
  type GameSchedule,
  type VariantId,
} from '../src/index.js';

/** Plays `buttons.length` hands in a row and returns the game of each. */
function run(schedule: GameSchedule, buttons: number[], players = 6, choices: Array<VariantId | null> = []): VariantId[] {
  let rotation: GameRotation = NEW_ROTATION;
  let choice = 0;
  return buttons.map((button) => {
    const plan = planGame(schedule, rotation, { button, players });
    if (plan.kind === 'none') throw new Error('no game');
    const played = plan.kind === 'choose' ? chooseGame(plan, choices[choice++] ?? null) : plan;
    rotation = played.rotation;
    return played.game;
  });
}

const choose = (plan: GamePlan) => {
  if (plan.kind !== 'choose') throw new Error(`expected a choice, got ${plan.kind}`);
  return plan;
};

describe("dealer's choice", () => {
  const schedule: GameSchedule = {
    mode: 'dealers-choice',
    games: ['pineapple', 'omaha-5-double', 'super-texas'],
    change: { every: 'hand' },
  };

  it('the button chooses from the allowed games that fit the table', () => {
    const plan = choose(planGame(schedule, NEW_ROTATION, { button: 4, players: 9 }));
    expect(plan.chooser).toBe(4);
    // 5-2 does not fit nine players.
    expect(plan.options).toEqual(['pineapple', 'super-texas']);
  });

  it('no choice in the first hand: the first allowed game', () => {
    const plan = choose(planGame(schedule, NEW_ROTATION, { button: 4, players: 6 }));
    expect(plan.fallback).toBe('pineapple');
    expect(chooseGame(plan, null).game).toBe('pineapple');
  });

  it('no choice later: the previous game again', () => {
    expect(run(schedule, [1, 2, 3, 4], 6, ['super-texas', null, 'omaha-5-double', null])).toEqual([
      'super-texas',
      'super-texas',
      'omaha-5-double',
      'omaha-5-double',
    ]);
  });

  it('a choice outside the options counts as no choice', () => {
    const plan = choose(planGame(schedule, NEW_ROTATION, { button: 4, players: 9 }));
    expect(chooseGame(plan, 'omaha-5-double').game).toBe('pineapple');
    expect(chooseGame(plan, 'texas').game).toBe('pineapple');
  });

  it('proposed: if the previous game no longer fits, the fallback is the first allowed game that does', () => {
    let rotation = chooseGame(choose(planGame(schedule, NEW_ROTATION, { button: 1, players: 6 })), 'omaha-5-double').rotation;
    const plan = choose(planGame(schedule, rotation, { button: 2, players: 9 }));
    expect(plan.fallback).toBe('pineapple');
    rotation = chooseGame(plan, null).rotation;
    expect(rotation.game).toBe('pineapple');
  });

  it('every round: the game stays until the button comes round to where it started', () => {
    const everyRound: GameSchedule = { ...schedule, change: { every: 'round' } };
    // Seats 1, 3, 5, 7: a round is four hands.
    expect(run(everyRound, [1, 3, 5, 7, 1, 3], 4, ['omaha-5-double', 'super-texas'])).toEqual([
      'omaha-5-double',
      'omaha-5-double',
      'omaha-5-double',
      'omaha-5-double',
      'super-texas',
      'super-texas',
    ]);
  });

  it('every round, with a seat emptied in between: passing the starting seat ends the round', () => {
    const everyRound: GameSchedule = { ...schedule, change: { every: 'round' } };
    // The round starts on 3; seat 3 leaves, so the button goes 5, 7, 1, then 5 again.
    expect(run(everyRound, [3, 5, 7, 1, 5], 4, ['super-texas', 'pineapple'])).toEqual([
      'super-texas',
      'super-texas',
      'super-texas',
      'super-texas',
      'pineapple',
    ]);
  });

  it('every N hands', () => {
    const everyThree: GameSchedule = { ...schedule, change: { every: 'hands', count: 3 } };
    expect(run(everyThree, [1, 2, 3, 4, 5, 6, 1], 6, ['super-texas', 'pineapple', 'omaha-5-double'])).toEqual([
      'super-texas',
      'super-texas',
      'super-texas',
      'pineapple',
      'pineapple',
      'pineapple',
      'omaha-5-double',
    ]);
  });
});

describe('sequence', () => {
  it('goes round the list hand by hand', () => {
    const schedule: GameSchedule = { mode: 'sequence', games: ['texas', 'omaha-4', 'pineapple'], change: { every: 'hand' } };
    expect(run(schedule, [1, 2, 3, 4, 5, 6, 1])).toEqual([
      'texas',
      'omaha-4',
      'pineapple',
      'texas',
      'omaha-4',
      'pineapple',
      'texas',
    ]);
  });

  it('skips a game that does not fit the table', () => {
    const schedule: GameSchedule = {
      mode: 'sequence',
      games: ['texas', 'omaha-5-double', 'omaha-4'],
      change: { every: 'hand' },
    };
    expect(run(schedule, [1, 2, 3, 4], 9)).toEqual(['texas', 'omaha-4', 'texas', 'omaha-4']);
  });

  it('a game may appear twice in the list', () => {
    const schedule: GameSchedule = { mode: 'sequence', games: ['texas', 'omaha-4', 'texas', 'pineapple'], change: { every: 'hand' } };
    expect(run(schedule, [1, 2, 3, 4, 5])).toEqual(['texas', 'omaha-4', 'texas', 'pineapple', 'texas']);
  });

  it('every N hands and every round work the same way', () => {
    const everyTwo: GameSchedule = { mode: 'sequence', games: ['texas', 'omaha-4'], change: { every: 'hands', count: 2 } };
    expect(run(everyTwo, [1, 2, 3, 4, 5])).toEqual(['texas', 'texas', 'omaha-4', 'omaha-4', 'texas']);
    const everyRound: GameSchedule = { mode: 'sequence', games: ['texas', 'omaha-4'], change: { every: 'round' } };
    expect(run(everyRound, [2, 7, 2, 7, 2], 2)).toEqual(['texas', 'texas', 'omaha-4', 'omaha-4', 'texas']);
  });

  it('one game is a sequence of one', () => {
    const schedule: GameSchedule = { mode: 'sequence', games: ['omaha-5'], change: { every: 'hand' } };
    expect(run(schedule, [1, 2, 3])).toEqual(['omaha-5', 'omaha-5', 'omaha-5']);
  });

  it('a game that stops fitting mid-round is changed at once', () => {
    const schedule: GameSchedule = { mode: 'sequence', games: ['omaha-5-double', 'texas'], change: { every: 'round' } };
    let rotation = NEW_ROTATION;
    const first = planGame(schedule, rotation, { button: 1, players: 8 });
    if (first.kind !== 'play') throw new Error('expected a game');
    expect(first.game).toBe('omaha-5-double');
    rotation = first.rotation;
    const second = planGame(schedule, rotation, { button: 2, players: 9 });
    expect(second).toMatchObject({ kind: 'play', game: 'texas' });
  });
});

describe('no game fits', () => {
  it('says so instead of picking one', () => {
    const onlyFiveTwo = { games: ['omaha-5-double'] as VariantId[], change: { every: 'hand' } as const };
    expect(planGame({ mode: 'sequence', ...onlyFiveTwo }, NEW_ROTATION, { button: 1, players: 9 })).toEqual({ kind: 'none' });
    expect(planGame({ mode: 'dealers-choice', ...onlyFiveTwo }, NEW_ROTATION, { button: 1, players: 9 })).toEqual({ kind: 'none' });
  });
});

describe('schedule checks', () => {
  it('refuses empty lists, unknown games and bad steps', () => {
    const next = { button: 1, players: 4 };
    expect(() => planGame({ mode: 'sequence', games: [], change: { every: 'hand' } }, NEW_ROTATION, next)).toThrow();
    expect(() => planGame({ mode: 'sequence', games: ['stud' as VariantId], change: { every: 'hand' } }, NEW_ROTATION, next)).toThrow();
    expect(() => planGame({ mode: 'sequence', games: ['texas'], change: { every: 'hands', count: 0 } }, NEW_ROTATION, next)).toThrow();
    expect(() => planGame({ mode: 'lottery' as 'sequence', games: ['texas'], change: { every: 'hand' } }, NEW_ROTATION, next)).toThrow();
    expect(() => planGame({ mode: 'sequence', games: ['texas'], change: { every: 'hand' } }, NEW_ROTATION, { button: 1, players: 1 })).toThrow();
  });
});

describe('bomb pots', () => {
  it('by default the two-board games are bomb pots of three big blinds', () => {
    expect(DEFAULT_BOMB_POT).toEqual({ enabled: true, bigBlinds: 3 });
    expect(bombPotAnte('omaha-4-double', 10)).toBe(30);
    expect(bombPotAnte('omaha-5-double', 20)).toBe(60);
    for (const variant of ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5'] as const) {
      expect(bombPotAnte(variant, 10), variant).toBeNull();
    }
  });

  it('the host can change the size or turn them off', () => {
    expect(bombPotAnte('omaha-4-double', 10, { enabled: true, bigBlinds: 5 })).toBe(50);
    expect(bombPotAnte('omaha-4-double', 10, { enabled: false, bigBlinds: 3 })).toBeNull();
  });

  it('refuses a size that is not a whole number of big blinds', () => {
    expect(() => bombPotAnte('omaha-4-double', 10, { enabled: true, bigBlinds: 0 })).toThrow();
    expect(() => bombPotAnte('omaha-4-double', 10, { enabled: true, bigBlinds: 2.5 })).toThrow();
  });
});
