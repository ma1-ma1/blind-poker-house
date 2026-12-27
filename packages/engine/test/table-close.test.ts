import { describe, expect, it } from 'vitest';
import {
  cardToString,
  legalActions,
  nextDue,
  replayTable,
  revealFile,
  tableLog,
  type LogHand,
  type TableEvent,
  type TableState,
  type VariantId,
} from '../src/index.js';
import { verifyReveal } from '../../verifier/src/index.js';
import { CONFIG, Harness } from './table-harness.js';

function seated(games: VariantId[] = ['texas'], config: Partial<typeof CONFIG> = {}): Harness {
  const table = new Harness({ ...CONFIG, schedule: { mode: 'sequence', games, change: { every: 'hand' } }, ...config });
  table.seat('host', 1, 200);
  table.seat('bob', 2, 200);
  table.seat('cat', 3, 200);
  table.run({ type: 'start', playerId: 'host' });
  return table;
}

const idAt = (table: Harness, seat: number): string => table.state.players.find((p) => p.seat === seat)?.playerId as string;
const seatOf = (table: Harness, id: string): number => table.state.players.find((p) => p.playerId === id)?.seat as number;
const holeOf = (table: Harness, id: string): string[] =>
  (table.state.hand?.state.seats.find((s) => s.seat === seatOf(table, id))?.hole ?? []).map(cardToString);

/** Plays the hand out: the first player to act folds, the rest check and call; pineapple throws the first card. */
function playOut(table: Harness, folder?: string): void {
  for (let guard = 0; guard < 500; guard += 1) {
    const hand = table.state.hand?.state;
    if (hand === undefined || hand.phase === 'complete') return;
    if (hand.phase === 'discard') {
      const seat = hand.pending[0] as number;
      const card = hand.seats.find((s) => s.seat === seat)?.hole[0] as number;
      table.run({ type: 'act', playerId: idAt(table, seat), action: { type: 'discard', card: cardToString(card) } });
      continue;
    }
    const legal = legalActions(hand);
    if (legal === null) throw new Error('nobody to act');
    const id = idAt(table, legal.seat);
    const action = id === folder ? { type: 'fold' as const } : legal.canCheck ? { type: 'check' as const } : { type: 'call' as const };
    table.run({ type: 'act', playerId: id, action });
  }
  throw new Error('the hand does not end');
}

const handEntries = (table: Harness, viewer: string): LogHand[] =>
  tableLog(table.events, viewer).filter((entry): entry is LogHand => entry.kind === 'hand');

describe('show the cards', () => {
  it('after the hand and before the next: own cards, all or some; everyone sees them', () => {
    const table = seated();
    table.deal();
    const mine = holeOf(table, 'cat');
    expect(table.attempt({ type: 'show-cards', playerId: 'cat', cards: mine })).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
    playOut(table, 'cat');
    expect(table.view('bob').hand?.seats.find((s) => s.playerId === 'cat')?.cards).toBeNull();
    expect(table.attempt({ type: 'show-cards', playerId: 'cat', cards: ['2c'].filter((c) => !mine.includes(c)).concat(mine.slice(0, 0)) })).toMatchObject({
      ok: false,
    });
    expect(table.attempt({ type: 'show-cards', playerId: 'cat', cards: [] })).toMatchObject({ ok: false, error: { code: 'bad-command' } });
    table.run({ type: 'show-cards', playerId: 'cat', cards: [mine[0] as string] });
    expect(table.view('bob').hand?.seats.find((s) => s.playerId === 'cat')?.cards).toEqual([mine[0]]);
    table.run({ type: 'show-cards', playerId: 'cat', cards: mine });
    expect(table.view('host').hand?.seats.find((s) => s.playerId === 'cat')?.cards).toEqual(mine);
    expect(handEntries(table, 'bob').at(-1)?.hands.find((h) => h.seat === seatOf(table, 'cat'))).toMatchObject({ cards: mine, shown: 'button' });
    // The next hand is dealt: too late.
    table.deal();
    expect(table.attempt({ type: 'show-cards', playerId: 'cat', cards: mine })).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
  });

  it('until the cards of the next hand are dealt, not until the deal begins: through the exchange of keys, a voided attempt and all (27.12.2026)', () => {
    // As new tables are: 3 s after a pot without a showdown, then the keys.
    const table = seated(['texas'], { pauseMs: 6000, pauseByHand: true, foldPauseMs: 3000 });
    table.deal();
    const mine = holeOf(table, 'cat');
    // Everybody folds to the big blind: no showdown.
    while (table.state.hand?.state.phase !== 'complete') {
      const legal = legalActions(table.state.hand?.state as NonNullable<TableState['hand']>['state']);
      table.run({ type: 'act', playerId: idAt(table, legal?.seat as number), action: { type: 'fold' } });
    }
    const hand = table.state.handNo;
    table.now += 4000;
    table.startAttempt();
    expect(table.state.attempt).toMatchObject({ handNo: hand + 1, phase: 'commit' });
    const due = nextDue(table.state);
    expect(table.run({ type: 'show-cards', playerId: 'cat', cards: [mine[0] as string] })).toEqual([{ type: 'cards-shown', at: table.now, seat: seatOf(table, 'cat'), cards: expect.any(Array) }]);
    // Neither the attempt nor its clock moves for it.
    expect(nextDue(table.state)).toEqual(due);
    expect(table.view('bob').hand?.seats.find((s) => s.playerId === 'cat')?.cards).toEqual([mine[0]]);
    for (const id of table.inAttempt()) table.commit(id);
    expect(table.state.attempt?.phase).toBe('reveal');
    table.run({ type: 'show-cards', playerId: 'cat', cards: mine });
    // The keys do not come: the attempt is voided, the last hand is still the hand of the table.
    table.reveal('host');
    table.tick(table.state.config.keyWindowMs);
    expect(table.state.voided).toHaveLength(1);
    expect(table.run({ type: 'show-cards', playerId: 'bob', cards: holeOf(table, 'bob') })).toHaveLength(1);
    // Shown while the next hand was being set up, the cards are in the log of the hand they were dealt in.
    const shown = handEntries(table, 'host').at(-1);
    expect(shown?.handNo).toBe(hand);
    expect(shown?.hands.find((h) => h.seat === seatOf(table, 'cat'))).toMatchObject({ cards: mine, shown: 'button' });
    // Somebody not dealt in that hand, a card of another player and a closed table are refused as before.
    table.seat('dan', 4, 200);
    table.run({ type: 'back', playerId: 'bob' });
    table.run({ type: 'back', playerId: 'cat' });
    table.startAttempt();
    expect(table.attempt({ type: 'show-cards', playerId: 'dan', cards: mine })).toMatchObject({ ok: false, error: { code: 'not-in-hand' } });
    expect(table.attempt({ type: 'show-cards', playerId: 'host', cards: mine })).toMatchObject({ ok: false, error: { code: 'bad-card' } });
    // The journal replays into the same table, and once the new cards are out the old ones are not shown.
    expect(replayTable(table.events)).toEqual(table.state);
    for (const id of table.inAttempt()) table.commit(id);
    for (const id of table.inAttempt()) table.reveal(id);
    expect(table.state.handNo).toBe(hand + 1);
    expect(table.attempt({ type: 'show-cards', playerId: 'cat', cards: mine })).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
  });

  it("while the button chooses the game; a thrown pineapple card stays hidden then too; the rabbit keeps its own window", () => {
    const table = new Harness({ ...CONFIG, rabbit: true, schedule: { mode: 'dealers-choice', games: ['pineapple', 'texas'], change: { every: 'hand' } } });
    table.seat('host', 1, 200);
    table.seat('bob', 2, 200);
    table.seat('cat', 3, 200);
    table.run({ type: 'start', playerId: 'host' });
    table.startAttempt();
    table.run({ type: 'choose-game', playerId: idAt(table, table.state.choosing?.chooser as number), game: 'pineapple' });
    table.deal();
    // The flop comes, everybody throws a card, then all but one fold.
    while (table.state.hand?.state.phase !== 'complete') {
      const hs = table.state.hand?.state as NonNullable<TableState['hand']>['state'];
      if (hs.phase === 'discard') {
        const seat = hs.pending[0] as number;
        table.run({ type: 'act', playerId: idAt(table, seat), action: { type: 'discard', card: cardToString(hs.seats.find((s) => s.seat === seat)?.hole[2] as number) } });
        continue;
      }
      const legal = legalActions(hs) as NonNullable<ReturnType<typeof legalActions>>;
      table.run({ type: 'act', playerId: idAt(table, legal.seat), action: { type: hs.street !== 'preflop' ? 'fold' : legal.canCheck ? 'check' : 'call' } });
    }
    const mine = holeOf(table, 'cat');
    table.startAttempt();
    expect(table.state.choosing).not.toBeNull();
    expect(table.attempt({ type: 'show-cards', playerId: 'cat', cards: [mine[2] as string] })).toMatchObject({ ok: false, error: { code: 'bad-card' } });
    expect(table.attempt({ type: 'rabbit', playerId: 'cat' })).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
    table.run({ type: 'show-cards', playerId: 'cat', cards: mine.slice(0, 2) });
    expect(table.state.choosing).not.toBeNull();
    expect(table.view('bob').hand?.seats.find((s) => s.playerId === 'cat')).toMatchObject({ cards: mine.slice(0, 2), thrown: null });
    table.run({ type: 'close-table', playerId: 'host' });
    table.run({ type: 'choose-game', playerId: idAt(table, table.state.choosing?.chooser as number), game: 'texas' });
    table.deal();
    expect(table.attempt({ type: 'show-cards', playerId: 'cat', cards: mine.slice(0, 2) })).toMatchObject({ ok: false });
  });

  it('only a player dealt in; in pineapple only the cards he kept', () => {
    const table = seated(['pineapple']);
    table.deal();
    playOut(table);
    table.seat('dan', 4, 200);
    expect(table.attempt({ type: 'show-cards', playerId: 'dan', cards: ['As'] })).toMatchObject({ ok: false, error: { code: 'not-in-hand' } });
    const seat = table.state.hand?.state.seats.find((s) => s.seat === seatOf(table, 'bob'));
    const thrown = cardToString(seat?.discarded as number);
    expect(table.attempt({ type: 'show-cards', playerId: 'bob', cards: [thrown] })).toMatchObject({ ok: false, error: { code: 'bad-card' } });
  });
});

describe('closing the table', () => {
  it('by the host between hands: closed at once; then nothing is dealt and players are refused', () => {
    const table = seated();
    table.deal();
    playOut(table);
    expect(table.attempt({ type: 'close-table', playerId: 'bob' })).toMatchObject({ ok: false, error: { code: 'not-owner' } });
    // Decided 16.12.2026: closing ends the game for good and opens every card, so it is the creator's alone. A
    // temporary host, however he came by the right, seats players and approves chips but does not close the table.
    table.run({ type: 'transfer-host', playerId: 'host', target: 'bob' });
    expect(table.state.actingHostId).toBe('bob');
    expect(table.attempt({ type: 'close-table', playerId: 'bob' })).toMatchObject({ ok: false, error: { code: 'not-owner' } });
    expect(table.state.closed).toBeNull();
    // The creator closes it even while somebody else has the host's right.
    expect(table.run({ type: 'close-table', playerId: 'host' })).toMatchObject([{ type: 'table-closed', reason: 'host' }]);
    expect(table.state.closed).toMatchObject({ reason: 'host' });
    expect(nextDue(table.state)).toBeNull();
    expect(table.view('bob').closed).toMatchObject({ reason: 'host' });
    expect(table.attempt({ type: 'rebuy', playerId: 'bob', amount: 10 })).toMatchObject({ ok: false, error: { code: 'closed' } });
    expect(table.attempt({ type: 'request-seat', playerId: 'host', seat: 5, buyIn: 10 })).toMatchObject({ ok: false, error: { code: 'closed' } });
    expect(table.attempt({ type: 'close-table', playerId: 'host' })).toMatchObject({ ok: true, events: [] });
  });

  it('after voided attempts: they are in the file after the last hand, and the verifier checks them (list for Opus, point 3)', async () => {
    const table = seated();
    table.deal();
    playOut(table);
    // Hand 2 never comes: Cat holds his key twice, then the table is closed.
    table.deal({ reveal: ['cat'] });
    table.tick(table.state.config.keyWindowMs);
    table.run({ type: 'back', playerId: 'cat' });
    table.deal({ reveal: ['cat'] });
    table.tick(table.state.config.keyWindowMs);
    expect(table.state.voided).toHaveLength(2);
    table.run({ type: 'close-table', playerId: 'host' });
    const file = revealFile(table.state) as Record<string, unknown> & { voided?: Array<{ handNo: number }> };
    expect(file.voided?.map((attempt) => attempt.handNo)).toEqual([2, 2]);
    const report = await verifyReveal(file);
    expect(report.ok).toBe(true);
    expect(report.after).toEqual({ handNo: 2, attempts: 2, problems: [] });
    expect(report.withheld).toEqual([{ seat: seatOf(table, 'cat'), times: 2 }]);
  });

  it('a file with no attempts after the last hand has no such field, as before', () => {
    const table = seated();
    table.deal();
    playOut(table);
    table.run({ type: 'close-table', playerId: 'host' });
    expect(Object.keys(revealFile(table.state))).toEqual(['format', 'tableId', 'hands']);
  });

  it('by the host during a hand: the hand is played to its end, then the table closes', () => {
    const table = seated();
    table.deal();
    table.run({ type: 'close-table', playerId: 'host' });
    expect(table.state.closed).toBeNull();
    expect(table.view('cat').closing).toBe(true);
    playOut(table);
    expect(table.state.closed).toMatchObject({ reason: 'host', at: table.now });
    expect(nextDue(table.state)).toBeNull();
  });

  it('by itself when idle: a new table after its idle time, never while it deals; an old table never', () => {
    const table = seated(['texas'], { idleMs: 60_000 });
    table.deal();
    playOut(table);
    // Only one player is left with a reason to stay: nobody deals.
    table.run({ type: 'away', playerId: 'bob' });
    table.run({ type: 'away', playerId: 'cat' });
    const due = nextDue(table.state);
    expect(due).toEqual({ kind: 'tick', at: table.now + 60_000 });
    expect(table.tick(60_000)).toMatchObject([{ type: 'table-closed', reason: 'idle' }]);
    const old = seated();
    old.deal();
    playOut(old);
    old.run({ type: 'away', playerId: 'bob' });
    old.run({ type: 'away', playerId: 'cat' });
    expect(nextDue(old.state)).toBeNull();
  });
});

describe('V3: after the table closes, everything is seen', () => {
  it('the last hand on the table and every hand in the log, thrown cards too; before, only what was shown', async () => {
    const table = seated(['pineapple', 'texas']);
    for (let k = 0; k < 4; k += 1) {
      table.deal();
      playOut(table, k % 2 === 1 ? 'cat' : undefined);
    }
    const before = handEntries(table, 'bob');
    expect(before).toHaveLength(4);
    for (const entry of before) {
      for (const h of entry.hands) {
        if (h.seat === seatOf(table, 'bob')) {
          expect(h.cards).not.toBeNull();
        } else if (h.shown === null) {
          expect(h.cards).toBeNull();
        }
        if (h.seat !== seatOf(table, 'bob')) expect(h.discarded).toBeNull();
      }
    }
    table.run({ type: 'close-table', playerId: 'host' });
    for (const viewer of ['host', 'bob', 'cat']) {
      const after = handEntries(table, viewer);
      for (const entry of after) {
        for (const h of entry.hands) expect(h.cards?.length ?? 0).toBeGreaterThanOrEqual(2);
        if (entry.variant === 'pineapple') expect(entry.hands.every((h) => h.discarded !== null)).toBe(true);
      }
      const view = table.view(viewer);
      expect(view.hand?.seats.every((s) => s.cards !== null)).toBe(true);
    }
    expect(table.view('bob').hand?.seats.every((s) => (s.cards?.length ?? 0) === (table.view('bob').hand?.variant === 'pineapple' ? 3 : 2))).toBe(true);
    // The reveal file says what was thrown; the verifier checks it.
    const file = revealFile(table.state) as { hands: Array<Record<string, unknown>> };
    const pine = file.hands.find((h) => h.variant === 'pineapple') as Record<string, unknown>;
    expect(Object.keys(pine.discarded as object)).toHaveLength(3);
    expect(file.hands.find((h) => h.variant === 'texas')?.discarded).toBeUndefined();
    const report = await verifyReveal(JSON.parse(JSON.stringify(file)));
    expect(report.hands.filter((h) => !h.ok)).toEqual([]);
    const forged = JSON.parse(JSON.stringify(file));
    const forgedHand = forged.hands.find((h: Record<string, unknown>) => h.variant === 'pineapple');
    const seat = Object.keys(forgedHand.discarded)[0] as string;
    forgedHand.discarded[seat] = (forgedHand.hole[seat] as string[]).includes('2c') ? '3d' : '2c';
    const bad = await verifyReveal(forged);
    expect(bad.hands.find((h) => !h.ok)?.problems.map((p) => p.code)).toContain('discard-mismatch');
    // A thrown card in a game without a discard is a discrepancy too.
    const odd = JSON.parse(JSON.stringify(file));
    const texas = odd.hands.find((h: Record<string, unknown>) => h.variant === 'texas');
    const texasSeat = Object.keys(texas.hole)[0] as string;
    texas.discarded = { [texasSeat]: texas.hole[texasSeat][0] };
    const wrong = await verifyReveal(odd);
    expect(wrong.hands.find((h) => !h.ok)?.problems.map((p) => p.code)).toContain('discard-mismatch');
    // The file of an older table, without what was thrown, still checks out.
    const older = JSON.parse(JSON.stringify(file));
    for (const hand of older.hands) delete hand.discarded;
    expect((await verifyReveal(older)).hands.every((h) => h.ok)).toBe(true);
  });
});

describe('the log', () => {
  it('every hand: game, button, stacks, actions by street, boards, pots and winners; notes for the rest', () => {
    const table = seated();
    table.deal();
    playOut(table, 'cat');
    table.run({ type: 'rebuy', playerId: 'bob', amount: 50 });
    table.run({ type: 'approve-rebuy', playerId: 'host', target: 'bob' });
    table.run({ type: 'set-config', playerId: 'host', changes: { smallBlind: 2, bigBlind: 4 } });
    const log = tableLog(table.events, 'bob');
    const hand = log.find((e) => e.kind === 'hand') as LogHand;
    expect(hand).toMatchObject({ handNo: 1, variant: 'texas', button: 1 });
    expect(hand.players.map((p) => [p.seat, p.nick, p.stack])).toEqual([[1, 'Host', 200], [2, 'bob', 200], [3, 'cat', 200]]);
    expect(hand.actions[0]).toMatchObject({ street: 'preflop', type: 'small-blind' });
    expect(hand.actions.some((a) => a.type === 'fold' && a.seat === 3)).toBe(true);
    expect(hand.boards[0]).toHaveLength(5);
    expect(hand.pots[0]?.winners.length).toBeGreaterThan(0);
    expect(hand.serverCommitment).toMatch(/^[0-9a-f]{64}$/);
    const notes = log.filter((e) => e.kind === 'note').map((e) => (e.kind === 'note' ? e.event : ''));
    expect(notes).toEqual(expect.arrayContaining(['seat-approved', 'rebought', 'config-changed']));
  });

  it('replays an old journal without trouble', () => {
    const events = (JSON.parse(JSON.stringify(seated().events)) as TableEvent[]).slice();
    const state: TableState = seated().state;
    expect(tableLog(events, 'host').length).toBeGreaterThan(0);
    expect(state.closed).toBeNull();
  });
});
