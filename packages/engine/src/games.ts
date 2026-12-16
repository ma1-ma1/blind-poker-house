/**
 * Which game the next hand is, and whether it is a bomb pot.
 *
 * A table plays either dealer's choice (the button picks from the games the
 * host allowed) or a sequence (the host's order, round and round; one game is
 * a sequence of one). The game changes every hand, every round (once the
 * button comes back round to where the game started) or every N hands. A game
 * that does not fit the number of players is unavailable or skipped.
 *
 * Everything here is a pure function of the schedule, the rotation so far and
 * the next hand's button and head count.
 */

import { fitsDeck } from './deal.js';
import { VARIANTS, isVariantId, type VariantId } from './variants.js';

export type GameMode = 'dealers-choice' | 'sequence';

export type GameChange =
  | { readonly every: 'hand' }
  | { readonly every: 'round' }
  | { readonly every: 'hands'; readonly count: number };

export interface GameSchedule {
  readonly mode: GameMode;
  /** Dealer's choice: the games the button may pick. Sequence: the order they are played in. */
  readonly games: readonly VariantId[];
  readonly change: GameChange;
}

/** Where the table is in its schedule. */
export interface GameRotation {
  /** The current game; null before the first hand. */
  readonly game: VariantId | null;
  /** Position of the current game in a sequence; -1 in dealer's choice and before the first hand. */
  readonly index: number;
  /** Hands dealt with the current game since it was picked. */
  readonly hands: number;
  /** Button of the first hand of the current game. */
  readonly startButton: number | null;
  /** Button of the last hand. */
  readonly lastButton: number | null;
}

export const NEW_ROTATION: GameRotation = { game: null, index: -1, hands: 0, startButton: null, lastButton: null };

export interface NextHand {
  /** Seat of the next hand's button. */
  readonly button: number;
  /** Players to be dealt in. */
  readonly players: number;
}

export interface PlayedGame {
  readonly game: VariantId;
  /** The rotation after this hand: pass it to the next planGame call. */
  readonly rotation: GameRotation;
}

export type GamePlan =
  | ({ readonly kind: 'play' } & PlayedGame)
  | {
      readonly kind: 'choose';
      /** The button picks. */
      readonly chooser: number;
      readonly options: VariantId[];
      /** Played when the button does not pick in time: the previous game, or the first option. */
      readonly fallback: VariantId;
    }
  | { readonly kind: 'none' };

function assertSchedule(schedule: GameSchedule): void {
  if (schedule.mode !== 'dealers-choice' && schedule.mode !== 'sequence') {
    throw new RangeError(`unknown mode: ${String(schedule.mode)}`);
  }
  if (!Array.isArray(schedule.games) || schedule.games.length === 0) throw new RangeError('a schedule needs at least one game');
  for (const game of schedule.games) {
    if (!isVariantId(game)) throw new RangeError(`unknown game: ${String(game)}`);
  }
  const { change } = schedule;
  const every = (change as { every?: unknown }).every;
  if (every === 'hands') {
    const { count } = change as { count: number };
    if (!Number.isSafeInteger(count) || count < 1) throw new RangeError(`change every N hands needs N >= 1, got ${count}`);
  } else if (every !== 'hand' && every !== 'round') {
    throw new RangeError(`unknown change step: ${String(every)}`);
  }
}

/** Whether going clockwise from seat `from` to seat `to` reaches or passes seat `mark`. */
function reaches(from: number, to: number, mark: number): boolean {
  if (from === to) return true;
  return from < to ? mark > from && mark <= to : mark > from || mark <= to;
}

function started(game: VariantId, index: number, button: number): GameRotation {
  return { game, index, hands: 1, startButton: button, lastButton: button };
}

/** What the next hand plays, or who has to choose it. */
export function planGame(schedule: GameSchedule, rotation: GameRotation, next: NextHand): GamePlan {
  assertSchedule(schedule);
  if (!Number.isSafeInteger(next.players) || next.players < 2) throw new RangeError('a hand needs at least two players');
  if (!Number.isSafeInteger(next.button) || next.button < 0) throw new RangeError(`bad button seat: ${next.button}`);

  const fits = (game: VariantId): boolean => fitsDeck(game, next.players);
  const { game: current } = rotation;
  const inSchedule =
    current !== null &&
    (schedule.mode === 'sequence' ? schedule.games[rotation.index] === current : schedule.games.includes(current));
  const keep = inSchedule && fits(current);

  let due = !keep;
  if (!due) {
    const { change } = schedule;
    if (change.every === 'hand') due = true;
    else if (change.every === 'hands') due = rotation.hands >= change.count;
    else due = rotation.lastButton === null || rotation.startButton === null || reaches(rotation.lastButton, next.button, rotation.startButton);
  }

  if (!due && current !== null) {
    return {
      kind: 'play',
      game: current,
      rotation: { ...rotation, hands: rotation.hands + 1, lastButton: next.button },
    };
  }

  if (schedule.mode === 'sequence') {
    const n = schedule.games.length;
    for (let k = 1; k <= n; k += 1) {
      const index = (((rotation.index + k) % n) + n) % n;
      const game = schedule.games[index] as VariantId;
      if (fits(game)) return { kind: 'play', game, rotation: started(game, index, next.button) };
    }
    return { kind: 'none' };
  }

  const options = [...new Set(schedule.games)].filter(fits);
  if (options.length === 0) return { kind: 'none' };
  const fallback = current !== null && options.includes(current) ? current : (options[0] as VariantId);
  return { kind: 'choose', chooser: next.button, options, fallback };
}

/** The game the button picked, or the fallback if the pick is missing or not an option. */
export function chooseGame(plan: Extract<GamePlan, { kind: 'choose' }>, choice: VariantId | null): PlayedGame {
  const game = choice !== null && plan.options.includes(choice) ? choice : plan.fallback;
  return { game, rotation: started(game, -1, plan.chooser) };
}

// ---------------------------------------------------------------------------
// Bomb pots
// ---------------------------------------------------------------------------

export interface BombPotSettings {
  /** Whether the two-board games are played as bomb pots. */
  readonly enabled: boolean;
  /** The bomb everyone puts in, in big blinds. */
  readonly bigBlinds: number;
  /**
   * The random bomb pot (stage D5): a hand that is not a bomb pot by the rule above is one with this chance, in
   * percent, in the same game. Older tables leave it out: 0.
   */
  readonly chance?: number;
  /** Where the chance plays: every game, Omaha (4, 5, 4-2, 5-2) or the two-board games alone. Older tables: every game. */
  readonly chanceIn?: BombChanceGames;
}

export type BombChanceGames = 'all' | 'omaha' | 'two-boards';

export const BOMB_CHANCE_GAMES: readonly BombChanceGames[] = ['all', 'omaha', 'two-boards'];

export const DEFAULT_BOMB_POT: BombPotSettings = { enabled: true, bigBlinds: 3 };

/** Whether the random bomb pot is drawn for a hand of this game. */
export function bombChanceApplies(variant: VariantId, settings: BombPotSettings): boolean {
  const scope = settings.chanceIn ?? 'all';
  if (scope === 'two-boards') return VARIANTS[variant].boards === 2;
  if (scope === 'omaha') return variant.startsWith('omaha');
  return true;
}

/** The bomb in chips for a hand of this game, or null when it is not a bomb pot. */
export function bombPotAnte(variant: VariantId, bigBlind: number, settings: BombPotSettings = DEFAULT_BOMB_POT): number | null {
  if (!isVariantId(variant)) throw new RangeError(`unknown variant: ${String(variant)}`);
  if (!Number.isSafeInteger(settings.bigBlinds) || settings.bigBlinds < 1) {
    throw new RangeError(`a bomb is a whole number of big blinds, at least one; got ${settings.bigBlinds}`);
  }
  if (!Number.isSafeInteger(bigBlind) || bigBlind < 1) throw new RangeError(`bad big blind: ${bigBlind}`);
  if (!settings.enabled || VARIANTS[variant].boards !== 2) return null;
  return settings.bigBlinds * bigBlind;
}
