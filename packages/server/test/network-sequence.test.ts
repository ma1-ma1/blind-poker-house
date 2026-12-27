/**
 * The host's own order of games, with repeats (stage D9, 7). Aleksandr, 27.12.2026: two Texas, then two Omaha 4, then
 * 5-2 as a bomb pot. The engine played such a list already; a player's screen could not tell which of two Texas in a row
 * was on the table, and so not what comes next.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { headerTitle, settingsChanges, settingsForm } from '../../web/src/table/state.js';
import type { ProgramClient } from './client.js';
import { openTable, startServer, type Running } from './helpers.js';

const FAST = { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 40, foldPauseMs: 40, runoutStepMs: 0, choiceMs: 60_000, discardMs: 60_000, runItTwiceMs: 60_000, rebuyMs: 0 };
const WISH = ['texas', 'texas', 'omaha-4', 'omaha-4', 'omaha-5-double'];
const NAMES: Record<string, string> = { texas: 'дальше Texas', 'omaha-4': 'дальше Omaha 4', 'omaha-5-double': 'дальше 5-2 · Bomb Pot', pineapple: 'дальше Pineapple' };

let running: Running | undefined;
afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

/**
 * Every hand a client saw: the game, whether a bomb pot, and what the header said came next, during it and after it, to
 * the end of the pause and the keys of the next: every different thing it said, in order.
 */
function seen(client: ProgramClient): Array<{ game: string; bomb: boolean; next: Array<string | null> }> {
  const hands = new Map<number, { game: string; bomb: boolean; next: Set<string | null> }>();
  for (const frame of client.frames) {
    const { view } = JSON.parse(frame) as { view?: NonNullable<ProgramClient['view']> };
    if (view?.hand == null || view.closed !== null) continue;
    const entry = hands.get(view.hand.handNo) ?? { game: view.hand.variant, bomb: view.hand.bombPot !== null, next: new Set() };
    entry.next.add(headerTitle(view).next);
    hands.set(view.hand.handNo, entry);
  }
  return [...hands.values()].map(({ game, bomb, next }) => ({ game, bomb, next: [...next] }));
}

const open = (games: string[]) =>
  openTable(running?.base as string, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 5000 }, [
    { nick: 'Bob', pin: '2222', seat: 2, buyIn: 5000 },
    { nick: 'Cat', pin: '3333', seat: 3, buyIn: 5000 },
  ], { buyIn: 5000, games }, false);

describe('a sequence of games with repeats', () => {
  it('two Texas, two Omaha 4, 5-2 as a bomb pot, and round again; every screen says what comes next, the same game too', async () => {
    running = await startServer({ timing: FAST });
    const { clients } = await open(WISH);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    alice.send({ type: 'start' });
    await alice.waitFor((view) => view.handsPlayed >= 12, 'twelve hands', 40_000);
    for (const client of clients) client.behaviour.act = false;
    for (const client of [alice, bob]) {
      const hands = seen(client).slice(0, 11);
      expect(hands.map((hand) => hand.game)).toEqual([...WISH, ...WISH, 'texas']);
      expect(hands.map((hand) => hand.bomb)).toEqual(hands.map((hand) => hand.game === 'omaha-5-double'));
      // A game with one more hand to go says so and what follows it (stage D10, 9); while that hand's keys are
      // gathered the line says the game being dealt.
      const after = (k: number): string => NAMES[WISH[(k + 1) % WISH.length] as string] as string;
      hands.forEach((hand, k) => {
        const again = WISH[(k + 1) % WISH.length] === WISH[k % WISH.length];
        expect(hand.next, `hand ${k + 1}`).toEqual(again ? [`ещё 1 раздача · ${after(k + 1)}`, after(k)] : [after(k)]);
      });
    }
  }, 60_000);

  it('saved in the settings during the game, it goes on from the same place of the new list', async () => {
    running = await startServer({ timing: { ...FAST, pauseMs: 0, foldPauseMs: 0 } });
    const { clients } = await open(['texas']);
    const [alice] = clients as [ProgramClient];
    alice.send({ type: 'start' });
    const before = await alice.waitFor((view) => view.hand?.phase === 'betting' && view.handsPlayed === 2, 'the second hand');
    expect(headerTitle(before).next).toBeNull();
    // As the host's sheet sends it.
    const form = { ...settingsForm(before.config), games: ['pineapple', 'texas', 'texas'] };
    const changes = settingsChanges(form, before.config);
    expect(changes).toEqual({ schedule: { mode: 'sequence', games: ['pineapple', 'texas', 'texas'], change: { every: 'hand' } } });
    alice.send({ type: 'set-config', changes });
    await alice.waitFor((view) => view.handsPlayed >= 9, 'nine hands', 30_000);
    for (const client of clients) client.behaviour.act = false;
    const hands = seen(alice).slice(0, 8);
    // The first place was played: the second and the third follow, then the first.
    expect(hands.map((hand) => hand.game)).toEqual(['texas', 'texas', 'texas', 'texas', 'pineapple', 'texas', 'texas', 'pineapple']);
    // Said from the moment it is saved, in the hand it was saved in.
    expect(hands[1]?.next).toEqual([null, 'дальше Texas']);
    // The first of two Texas says it has one more hand, and then that Texas is dealt.
    const twice = ['ещё 1 раздача · дальше Pineapple', 'дальше Texas'];
    expect(hands.slice(2, 7).map((hand) => hand.next)).toEqual([twice, ['дальше Pineapple'], ['дальше Texas'], twice, ['дальше Pineapple']]);
    // Nothing the host did not change is sent, and the saved list reads back as it was.
    expect(settingsForm(alice.view?.config as never).games).toEqual(['pineapple', 'texas', 'texas']);
    expect(settingsChanges(settingsForm(alice.view?.config as never), alice.view?.config as never)).toEqual({});
  }, 60_000);

  it('after the button’s choice the row starts from its first game, and is said so', async () => {
    running = await startServer({ timing: { ...FAST, pauseMs: 0, foldPauseMs: 0 } });
    const { clients } = await open(['texas', 'pineapple']);
    const [alice] = clients as [ProgramClient];
    alice.send({ type: 'set-config', changes: { schedule: { mode: 'dealers-choice', games: ['texas', 'pineapple'], change: { every: 'hand' } } } });
    alice.send({ type: 'start' });
    await alice.waitFor((view) => view.hand?.phase === 'betting' && view.handsPlayed === 2, 'the second hand', 20_000);
    const games = ['omaha-4', 'texas', 'texas'];
    alice.send({ type: 'set-config', changes: { schedule: { mode: 'sequence', games, change: { every: 'hand' } } } });
    await alice.waitFor((view) => view.handsPlayed >= 6, 'six hands', 30_000);
    for (const client of clients) client.behaviour.act = false;
    const hands = seen(alice).slice(0, 5);
    expect(hands.slice(2).map((hand) => hand.game)).toEqual(games);
    expect(hands.slice(1).map((hand) => hand.next)).toEqual([['дальше выбор баттона', 'дальше Omaha 4'], ['дальше Texas'], ['ещё 1 раздача · дальше Omaha 4', 'дальше Texas'], ['дальше Omaha 4']]);
  }, 60_000);
});
