/**
 * The server restarts (stage 9): whatever was on a clock gets its time again. A turn, a discard, an answer about
 * running it twice, the choice of the game or the window to buy chips that ran out while the server was away would
 * cost a player his hand for the server's own absence — and would let whoever restarts the server fold a player.
 */
import { describe, expect, it } from 'vitest';
import { cardToString, deriveDeck, fromHex, legalActions, nextDue, replayTable, revealFile, tableLog, type TableConfig, type VariantId } from '../src/index.js';
import { verifyReveal } from '../../verifier/src/index.js';
import { CONFIG, Harness, finishHand, threeSeated } from './table-harness.js';

const games = (mode: 'sequence' | 'dealers-choice', list: VariantId[]): Partial<TableConfig> => ({
  schedule: { mode, games: list, change: { every: 'hand' } },
});
const idAt = (table: Harness, seat: number): string => table.state.players.find((p) => p.seat === seat)?.playerId as string;
const AWAY = 120_000;

describe('a restart gives back the time the server was away', () => {
  it('the player to act is not folded: his turn starts again', () => {
    const table = threeSeated();
    table.deal();
    const toAct = table.state.hand?.state.toAct as number;
    const deadline = table.state.hand?.turnDeadline as number;
    // The server is away for two minutes: the turn has long run out.
    table.now += AWAY;
    expect(table.now).toBeGreaterThan(deadline);
    expect(table.run({ type: 'restart' })).toEqual([{ type: 'restarted', at: table.now }]);
    expect(table.state.hand?.turnDeadline).toBe(table.now + CONFIG.turnMs);
    expect(nextDue(table.state)).toEqual({ kind: 'tick', at: table.now + CONFIG.turnMs });
    expect(table.attempt({ type: 'tick' })).toMatchObject({ ok: false, error: { code: 'nothing-due' } });
    expect(table.state.hand?.state.toAct).toBe(toAct);
    expect(table.state.hand?.state.seats.every((seat) => !seat.folded)).toBe(true);
    expect(table.state.players.every((player) => player.timeouts === 0 && !player.away)).toBe(true);
    // He plays on, and when his new time runs out the table acts for him as always.
    table.run({ type: 'act', playerId: idAt(table, toAct), action: { type: 'call' } });
    const events = table.tick(CONFIG.turnMs);
    expect(events[0]).toMatchObject({ type: 'acted', timeout: true });
    expect(replayTable(table.events)).toEqual(table.state);
  });

  it('time bought before the restart is not taken away', () => {
    const table = threeSeated();
    table.deal();
    const toAct = table.state.hand?.state.toAct as number;
    table.run({ type: 'buy-time', playerId: idAt(table, toAct) });
    const bought = table.state.hand?.turnDeadline as number;
    table.now += 1000;
    table.run({ type: 'restart' });
    expect(table.state.hand?.turnDeadline).toBe(bought);
    expect(table.state.hand?.timeBought).toBe(toAct);
  });

  it('the pineapple discard and the answer about running it twice get their time again', () => {
    const table = new Harness({ ...CONFIG, ...games('sequence', ['pineapple']), runItTwice: true, discardMs: 15_000, runItTwiceMs: 15_000 });
    table.seat('host', 1, 50);
    table.seat('bob', 2, 50);
    table.run({ type: 'start', playerId: 'host' });
    table.deal();
    // Both all in before the flop: the flop comes, both throw a card, then the offer to run it twice.
    for (let guard = 0; table.state.hand?.state.phase === 'betting'; guard += 1) {
      if (guard > 10) throw new Error('the betting does not end');
      const legal = legalActions(table.state.hand.state);
      if (legal === null) throw new Error('nobody to act');
      table.run({ type: 'act', playerId: idAt(table, legal.seat), action: legal.raise !== null ? { type: 'raise', to: legal.raise.max } : { type: 'call' } });
    }
    expect(table.state.hand?.state.phase).toBe('discard');
    table.now += AWAY;
    expect(table.run({ type: 'restart' })).toEqual([{ type: 'restarted', at: table.now }]);
    expect(table.state.hand?.turnDeadline).toBe(table.now + 15_000);
    expect(table.attempt({ type: 'tick' })).toMatchObject({ ok: false, error: { code: 'nothing-due' } });
    expect(table.state.hand?.state.seats.every((seat) => seat.discarded === null)).toBe(true);
    for (const seat of table.state.hand?.state.seats ?? []) {
      const card = table.view(idAt(table, seat.seat)).hand?.seats.find((entry) => entry.seat === seat.seat)?.cards?.[0] as string;
      table.run({ type: 'act', playerId: idAt(table, seat.seat), action: { type: 'discard', card } });
    }
    expect(table.state.hand?.state.phase).toBe('run-it-twice');
    table.now += AWAY;
    table.run({ type: 'restart' });
    expect(table.state.hand?.turnDeadline).toBe(table.now + 15_000);
    expect(table.attempt({ type: 'tick' })).toMatchObject({ ok: false, error: { code: 'nothing-due' } });
    expect(table.state.hand?.state.runItTwice?.agreed).toEqual([]);
  });

  it('the button keeps his choice of the game, and a player without chips his window to buy again', () => {
    const table = new Harness({ ...CONFIG, ...games('dealers-choice', ['texas', 'omaha-4']), rebuyMs: 10_000, pauseMs: 6000 });
    table.seat('host', 1, 40);
    table.seat('bob', 2, 40);
    table.seat('cat', 3, 40);
    table.run({ type: 'start', playerId: 'host' });
    table.startAttempt();
    expect(table.state.choosing).not.toBeNull();
    table.now += AWAY;
    expect(table.run({ type: 'restart' })).toEqual([{ type: 'restarted', at: table.now }]);
    expect(table.state.choosing?.deadline).toBe(table.now + table.state.config.choiceMs);
    expect(table.attempt({ type: 'tick' })).toMatchObject({ ok: false, error: { code: 'nothing-due' } });
    table.run({ type: 'choose-game', playerId: idAt(table, table.state.choosing?.chooser as number), game: 'omaha-4' });

    // Somebody loses everything: he has ten seconds to buy again, and the next hand waits for them.
    for (let guard = 0; table.state.players.every((player) => player.stack > 0 || player.seat === null); guard += 1) {
      if (guard > 60) throw new Error('nobody lost his chips');
      if (table.state.choosing !== null) table.run({ type: 'choose-game', playerId: idAt(table, table.state.choosing.chooser), game: 'omaha-4' });
      const due = nextDue(table.state);
      if (due !== null) table.now = Math.max(table.now, due.at);
      table.deal();
      for (let step = 0; table.state.hand !== null && table.state.hand.state.phase !== 'complete'; step += 1) {
        const legal = legalActions(table.state.hand.state);
        if (legal === null) throw new Error('nobody to act');
        table.run({ type: 'act', playerId: idAt(table, legal.seat), action: legal.raise !== null ? { type: 'raise', to: legal.raise.max } : legal.call > 0 ? { type: 'call' } : { type: 'check' } });
      }
    }
    const broke = table.state.players.find((player) => player.stack === 0 && player.seat !== null);
    expect(broke?.rebuyUntil).toBe(table.now + 10_000);
    table.now += AWAY;
    expect(table.run({ type: 'restart' })).toEqual([{ type: 'restarted', at: table.now }]);
    expect(table.state.players.find((player) => player.playerId === broke?.playerId)?.rebuyUntil).toBe(table.now + 10_000);
    // The window is open: he buys with one tap, no host needed.
    expect(table.run({ type: 'rebuy', playerId: broke?.playerId as string, amount: 40 })).toMatchObject([{ type: 'rebought', by: null }]);
  });

  it('an attempt cut short is voided, and the next one waits the pause for the players to come back', () => {
    const table = threeSeated({ ...CONFIG, pauseMs: 6000 });
    table.startAttempt();
    for (const id of ['host', 'bob', 'cat']) table.commit(id);
    table.reveal('host');
    table.now += AWAY;
    expect(table.run({ type: 'restart' })).toEqual([
      { type: 'attempt-voided', at: table.now, reason: 'restart', away: [] },
      { type: 'restarted', at: table.now },
    ]);
    expect(table.state.players.every((player) => !player.away)).toBe(true);
    expect(nextDue(table.state)).toEqual({ kind: 'start-attempt', at: table.now + 6000 });
  });

  it('a table with nothing on a clock is left as it is', () => {
    const table = threeSeated({ ...CONFIG, pauseMs: 6000 });
    expect(table.run({ type: 'restart' })).toEqual([]);
    table.deal();
    finishHand(table);
    const before = table.state;
    table.now += AWAY;
    expect(table.run({ type: 'restart' })).toEqual([]);
    expect(table.state).toBe(before);
  });

  it('a restart during the key exchange leaves its trace: the attempt is published, and whose key was not in', async () => {
    // What the published code cannot rule out: the owner of the server plays too, reads the secret and the other
    // players' keys from his own database, works out the deck with the key he has not sent yet — and restarts the
    // server instead of sending it. Nobody is put away for a restart, and the hand is dealt again.
    const table = threeSeated();
    table.startAttempt();
    for (const id of ['host', 'bob', 'cat']) table.commit(id);
    table.reveal('bob');
    table.reveal('cat');
    const attempt = table.state.attempt;
    if (attempt === null) throw new Error('no attempt');
    const turnedDown = deriveDeck({
      serverSecret: fromHex(attempt.serverSecret),
      tableId: table.state.config.tableId,
      handNo: attempt.handNo,
      variant: attempt.variant,
      keys: [...Object.entries(attempt.keys).map(([seat, key]) => ({ seat: Number(seat), key: fromHex(key) })), { seat: 1, key: fromHex(table.keyOf('host')) }],
    });
    expect(table.run({ type: 'restart' })[0]).toMatchObject({ type: 'attempt-voided', reason: 'restart', away: [] });
    table.deal();
    const dealt = table.state.hand?.state.setup.deck.map(cardToString);
    expect(dealt).not.toEqual(turnedDown.map(cardToString));

    // The trace: the hand carries the voided attempt, with the server's secret, the whole set and the keys that
    // came — bob's and cat's. The one key that would give the deck he turned down is the owner's, and it is missing.
    const file = JSON.parse(JSON.stringify(revealFile(table.state))) as { hands: Array<{ voided: Array<{ commitments: Record<string, string>; keys: Record<string, string> }> }> };
    const voided = file.hands[0]?.voided ?? [];
    expect(voided).toHaveLength(1);
    expect(Object.keys(voided[0]?.commitments ?? {})).toEqual(['1', '3', '5']);
    expect(Object.keys(voided[0]?.keys ?? {})).toEqual(['3', '5']);
    const report = await verifyReveal(file);
    expect(report.hands[0]).toMatchObject({ ok: true, voidedAttempts: 1 });

    // And everybody at the table reads it in the log at once, not only in the file after the game.
    const notes = tableLog(table.events, 'cat').filter((entry) => entry.kind === 'note' && (entry.event === 'attempt-voided' || entry.event === 'restarted'));
    expect(notes).toMatchObject([
      { event: 'attempt-voided', detail: { reason: 'restart', away: [], nicks: ['Host'], handNo: 1 } },
      { event: 'restarted' },
    ]);
  });

  it('every voided attempt is a note in the log: why, and whose key was not in', () => {
    const table = threeSeated();
    // Cat commits and does not reveal: voided, she is put away.
    table.deal({ reveal: ['cat'] });
    table.tick(CONFIG.keyWindowMs);
    // Nobody commits at all.
    table.run({ type: 'back', playerId: 'cat' });
    table.startAttempt();
    table.tick(CONFIG.keyWindowMs);
    // Bob reveals a key that is not the one he committed to.
    table.startAttempt();
    for (const id of ['host', 'bob', 'cat']) table.commit(id);
    table.reveal('bob', 'ab'.repeat(32));
    const notes = tableLog(table.events, 'host').flatMap((entry) => (entry.kind === 'note' && entry.event === 'attempt-voided' ? [entry.detail] : []));
    expect(notes).toEqual([
      { reason: 'key-missing', away: [5], nicks: ['cat'], handNo: 1 },
      { reason: 'no-keys', away: [], nicks: [], handNo: 1 },
      { reason: 'key-mismatch', away: [3], nicks: ['bob'], handNo: 1 },
    ]);
    // Nothing in a note but that: no secret, no key, no commitment.
    expect(JSON.stringify(tableLog(table.events, 'host'))).not.toMatch(/[0-9a-f]{64}/);
  });
});
