import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  act,
  cardToString,
  legalActions,
  nextDue,
  payForTime,
  replayTable,
  revealFile,
  startHand,
  type HandState,
  type TableEvent,
  type TableState,
} from '../src/index.js';
import { verifyReveal } from '../../verifier/src/index.js';
import { CONFIG, Harness } from './table-harness.js';

type Fixture = {
  events: TableEvent[];
  expected: { stacks: Record<string, number>; away: Record<string, boolean>; handNo: number; button: number; seq: number; reveal: unknown };
};

const fixture = (name: string): Fixture =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as Fixture;

function seated(players = 3, buyIn = 200, config: Partial<typeof CONFIG> = {}): Harness {
  const table = new Harness({ ...CONFIG, rebuyMs: 10_000, ...config });
  table.seat('host', 1, buyIn);
  const others = ['bob', 'cat', 'dan', 'eve'];
  for (let k = 0; k < players - 1; k += 1) table.seat(others[k] as string, k + 2, buyIn);
  table.run({ type: 'start', playerId: 'host' });
  return table;
}

const idAt = (table: Harness, seat: number): string => table.state.players.find((p) => p.seat === seat)?.playerId as string;
const player = (table: Harness, id: string) => table.state.players.find((p) => p.playerId === id);
const chips = (state: TableState): number => state.players.reduce((sum, p) => sum + p.stack + p.pending, 0);

/** Plays the current hand to its end by checks and calls. */
function playOut(table: Harness): void {
  for (let guard = 0; guard < 500; guard += 1) {
    const hand = table.state.hand?.state;
    if (hand === undefined || hand.phase === 'complete') return;
    const legal = legalActions(hand);
    if (legal === null) throw new Error('nobody to act');
    table.run({ type: 'act', playerId: idAt(table, legal.seat), action: legal.canCheck ? { type: 'check' } : { type: 'call' } });
  }
  throw new Error('the hand does not end');
}

/** Deals; host and bob go all in, cat folds. */
function shoveAndCall(table: Harness): void {
  table.deal();
  for (let guard = 0; guard < 20; guard += 1) {
    const hand = table.state.hand?.state as HandState;
    if (hand.phase === 'complete') return;
    const legal = legalActions(hand);
    if (legal === null) return;
    const id = idAt(table, legal.seat);
    if (id === 'cat') table.run({ type: 'act', playerId: id, action: { type: 'fold' } });
    else if (legal.raise !== null) table.run({ type: 'act', playerId: id, action: { type: 'raise', to: legal.raise.max } });
    else table.run({ type: 'act', playerId: id, action: { type: 'call' } });
  }
}

/** All-in hands between host and bob until one of them has lost everything (a split pot leaves both). */
function bust(table: Harness): void {
  for (let k = 0; k < 10; k += 1) {
    shoveAndCall(table);
    if (table.state.players.some((p) => p.stack === 0)) return;
  }
  throw new Error('nobody lost');
}

describe('old tables', () => {
  for (const name of ['stage3-journal.json', 'stage5b-journal.json']) {
    it(`${name}: replays to the same table, with the stage 6 defaults`, () => {
      const { events, expected } = fixture(name);
      const state = replayTable(events);
      expect(Object.fromEntries(state.players.map((p) => [p.playerId, p.stack]))).toEqual(expected.stacks);
      expect(Object.fromEntries(state.players.map((p) => [p.playerId, p.away]))).toEqual(expected.away);
      expect([state.handNo, state.button, state.seq]).toEqual([expected.handNo, expected.button, expected.seq]);
      // Since stage 7b the file also says what was thrown in pineapple; everything else is as it was.
      const file = revealFile(state) as { hands: Array<Record<string, unknown>> };
      const stripped = { ...file, hands: file.hands.map(({ discarded: _discarded, ...hand }) => hand) };
      expect(stripped).toEqual(expected.reveal);
      for (const hand of file.hands) {
        if (hand.variant !== 'pineapple') expect(hand.discarded).toBeUndefined();
        for (const [seat, card] of Object.entries((hand.discarded ?? {}) as Record<string, string>)) {
          expect((hand.hole as Record<string, string[]>)[seat]).toContain(card);
        }
      }
      expect(state.actingHostId).toBe(state.hostId);
      expect(state.config.timeBank).toEqual({ ms: 20_000, price: 10 });
      // No window to buy again: an old table deals on as it did.
      expect(state.config.rebuyMs).toBe(0);
      // The buy-ins of an old table are its first buy-ins: the table chart adds up.
      const first = events.filter((e): e is Extract<TableEvent, { type: 'seat-requested' }> => e.type === 'seat-requested');
      for (const p of state.players.filter((p) => p.seat !== null)) {
        expect(p.buyIns).toBe(first.filter((e) => e.playerId === p.playerId).at(-1)?.buyIn);
      }
      expect(state.players.reduce((s, p) => s + p.stack, 0)).toBe(state.players.reduce((s, p) => s + p.buyIns, 0));
    });
  }
});

describe('the host changes the table', () => {
  it('only the host; between hands at once, during a hand from the next one', () => {
    const table = seated();
    expect(table.attempt({ type: 'set-config', playerId: 'bob', changes: { bigBlind: 4 } })).toMatchObject({ ok: false, error: { code: 'not-host' } });
    expect(table.attempt({ type: 'set-config', playerId: 'host', changes: { smallBlind: 5, bigBlind: 4 } })).toMatchObject({ ok: false, error: { code: 'bad-config' } });
    expect(table.attempt({ type: 'set-config', playerId: 'host', changes: { schedule: { mode: 'sequence', games: [], change: { every: 'hand' } } } })).toMatchObject({ ok: false, error: { code: 'bad-config' } });
    table.run({ type: 'set-config', playerId: 'host', changes: { smallBlind: 2, bigBlind: 4 } });
    expect(table.state.config.bigBlind).toBe(4);
    table.deal();
    expect(table.state.hand?.state.setup.bigBlind).toBe(4);
    table.run({ type: 'set-config', playerId: 'host', changes: { smallBlind: 5, bigBlind: 10, turnMs: 40_000, pauseMs: 3000, timeBank: { ms: 30_000, price: 20 } } });
    // The hand in play keeps its blinds and its clock; the change waits for the end of the hand.
    expect(table.state.config.bigBlind).toBe(4);
    expect(table.view('host').configNext).toMatchObject({ bigBlind: 10 });
    expect(table.view('bob').configNext).toMatchObject({ bigBlind: 10 });
    playOut(table);
    expect(table.state.config).toMatchObject({ smallBlind: 5, bigBlind: 10, turnMs: 40_000, pauseMs: 3000, timeBank: { ms: 30_000, price: 20 } });
    expect(table.state.pendingConfig).toBeNull();
    expect(nextDue(table.state)).toEqual({ kind: 'start-attempt', at: table.now + 3000 });
    table.now += 3000;
    table.deal();
    expect(table.state.hand?.state.setup.bigBlind).toBe(10);
    expect(table.state.hand?.turnDeadline).toBe(table.now + 40_000);
  });

  it('the games, the mode and the bomb pot are the host’s too', () => {
    const table = seated();
    table.run({ type: 'set-config', playerId: 'host', changes: { schedule: { mode: 'sequence', games: ['omaha-4'], change: { every: 'hand' } }, runItTwice: false } });
    table.deal();
    expect(table.state.hand?.state.setup.variant).toBe('omaha-4');
    playOut(table);
    table.run({ type: 'set-config', playerId: 'host', changes: { schedule: { mode: 'sequence', games: ['omaha-4-double'], change: { every: 'hand' } }, bombPot: { enabled: true, bigBlinds: 5 } } });
    table.deal();
    expect(table.state.hand?.state.setup.bombPot).toBe(10);
  });
});

describe('time for 10 chips (P13)', () => {
  it('in the engine: the chips leave the stack, go to the main pot and are not a bet', () => {
    const deck = Array.from({ length: 52 }, (_, k) => k);
    const hand = startHand({ variant: 'texas', button: 1, smallBlind: 1, bigBlind: 2, players: [{ seat: 1, stack: 100 }, { seat: 2, stack: 100 }, { seat: 3, stack: 30 }], deck });
    const toAct = hand.toAct as number;
    const before = legalActions(hand);
    const paid = payForTime(hand, toAct, 10);
    if (!paid.ok) throw new Error(paid.error.message);
    const after = paid.state;
    expect(after.seats.find((s) => s.seat === toAct)?.stack).toBe(90);
    expect(after.seats.find((s) => s.seat === toAct)?.committed).toBe(0);
    expect(after.dead).toBe(10);
    expect(legalActions(after)).toEqual({ ...before, raise: before?.raise === null ? null : { min: before?.raise?.min, max: Math.min(before?.raise?.max as number, 90) } });
    expect(payForTime(hand, toAct === 1 ? 2 : 1, 10)).toMatchObject({ ok: false, error: { code: 'not-your-turn' } });
    expect(payForTime(hand, toAct, 100)).toMatchObject({ ok: false, error: { code: 'bad-amount' } });
    // Everyone folds to the big blind: he takes the blinds and the 10.
    let state = after;
    while (state.phase !== 'complete') {
      const legal = legalActions(state);
      const r = act(state, { seat: legal?.seat as number, type: 'fold' });
      if (!r.ok) throw new Error(r.error.message);
      state = r.state;
    }
    expect(state.result?.pots[0]?.amount).toBe(12);
    const total = state.seats.reduce((s, seat) => s + seat.stack, 0);
    expect(total).toBe(230);
  });

  it('at the table: once a turn, 20 more seconds, the price into the pot', () => {
    const table = seated();
    table.deal();
    const hand = table.state.hand as NonNullable<TableState['hand']>;
    const id = idAt(table, hand.state.toAct as number);
    const other = idAt(table, (hand.state.order.find((s) => s !== hand.state.toAct) as number));
    const deadline = hand.turnDeadline as number;
    const pot = table.view(other).hand?.pot as number;
    expect(table.attempt({ type: 'buy-time', playerId: other })).toMatchObject({ ok: false, error: { code: 'not-your-turn' } });
    table.now += 20_000;
    table.run({ type: 'buy-time', playerId: id });
    expect(table.state.hand?.turnDeadline).toBe(deadline + 20_000);
    expect(table.state.hand?.state.dead).toBe(10);
    expect(table.view(id).hand?.timeBought).toBe(hand.state.toAct);
    expect(table.view(other).hand?.dead).toBe(10);
    expect(table.view(other).hand?.pot).toBe(pot + 10);
    expect(table.attempt({ type: 'buy-time', playerId: id })).toMatchObject({ ok: false, error: { code: 'already-bought' } });
    // The clock runs out even so: a turn missed.
    table.tick(deadline + 20_000 - table.now);
    // The next player may buy time on his own turn.
    const next = idAt(table, table.state.hand?.state.toAct as number);
    table.run({ type: 'buy-time', playerId: next });
    playOut(table);
    expect(chips(table.state)).toBe(600);
  });

  it('once a turn means again on the next turn of the same player', () => {
    const table = seated(2);
    table.deal();
    const first = idAt(table, table.state.hand?.state.toAct as number);
    table.run({ type: 'buy-time', playerId: first });
    table.run({ type: 'act', playerId: first, action: { type: 'call' } });
    const second = idAt(table, table.state.hand?.state.toAct as number);
    table.run({ type: 'act', playerId: second, action: { type: 'check' } });
    // The flop: both check round to the first player again.
    while (idAt(table, table.state.hand?.state.toAct as number) !== first) {
      table.run({ type: 'act', playerId: idAt(table, table.state.hand?.state.toAct as number), action: { type: 'check' } });
    }
    expect(table.state.hand?.state.street).toBe('flop');
    table.run({ type: 'buy-time', playerId: first });
    expect(table.state.hand?.state.dead).toBe(20);
  });

  it('a stack that cannot pay keeps its turn as it is', () => {
    const table = seated(2, 11);
    table.deal();
    const id = idAt(table, table.state.hand?.state.toAct as number);
    expect(table.attempt({ type: 'buy-time', playerId: id })).toMatchObject({ ok: false, error: { code: 'cannot-afford' } });
  });
});

describe('buying chips again', () => {
  it('after a lost all-in: 10 seconds; up to the buy-in at once, the next hand waits', () => {
    const table = seated(3, 100);
    bust(table);
    const loser = table.state.players.find((p) => p.stack === 0) as NonNullable<ReturnType<typeof player>>;
    expect(loser.rebuyUntil).toBe(table.now + 10_000);
    expect(nextDue(table.state)).toEqual({ kind: 'start-attempt', at: table.now + 10_000 });
    expect(table.view(loser.playerId).you?.rebuyUntil).toBe(table.now + 10_000);
    table.run({ type: 'rebuy', playerId: loser.playerId, amount: 100 });
    expect(player(table, loser.playerId)).toMatchObject({ stack: 100, buyIns: 200, rebuyUntil: null, lastBuyIn: 100 });
    expect(nextDue(table.state)).toEqual({ kind: 'start-attempt', at: table.now + CONFIG.pauseMs });
    expect(chips(table.state)).toBe(400);
    expect(table.state.players.reduce((sum, p) => sum + p.buyIns, 0)).toBe(400);
  });

  it('more than the buy-in in the window goes to the host; nothing in time: through the host', () => {
    const table = seated(3, 100);
    bust(table);
    const loser = (table.state.players.find((p) => p.stack === 0) as NonNullable<ReturnType<typeof player>>).playerId;
    table.run({ type: 'rebuy', playerId: loser, amount: 250 });
    expect(player(table, loser)).toMatchObject({ stack: 0, rebuyRequest: 250, rebuyUntil: null });
    expect(table.view('host').players.find((p) => p.playerId === loser)?.rebuyRequest).toBe(250);
    // Decided: the next hand need not wait.
    expect(nextDue(table.state)).toEqual({ kind: 'start-attempt', at: table.now });
    expect(table.attempt({ type: 'rebuy', playerId: loser, amount: 50 })).toMatchObject({ ok: false, error: { code: 'already-asked' } });
    expect(table.attempt({ type: 'approve-rebuy', playerId: 'cat', target: loser })).toMatchObject({ ok: false, error: { code: 'not-host' } });
    expect(table.attempt({ type: 'approve-rebuy', playerId: 'host', target: 'cat' })).toMatchObject({ ok: false, error: { code: 'no-request' } });
    table.run({ type: 'decline-rebuy', playerId: 'host', target: loser });
    expect(player(table, loser)).toMatchObject({ stack: 0, rebuyRequest: null });
    table.run({ type: 'rebuy', playerId: loser, amount: 250 });
    table.run({ type: 'approve-rebuy', playerId: 'host', target: loser });
    expect(player(table, loser)).toMatchObject({ stack: 250, buyIns: 350, rebuyRequest: null, lastBuyIn: 250 });

    const fresh = seated(3, 100);
    bust(fresh);
    const out = (fresh.state.players.find((p) => p.stack === 0) as NonNullable<ReturnType<typeof player>>).playerId;
    fresh.now += 10_000;
    // The window is over: the next hand goes without him, a rebuy goes to the host.
    expect(nextDue(fresh.state)).toEqual({ kind: 'start-attempt', at: fresh.now });
    fresh.run({ type: 'rebuy', playerId: out, amount: 50 });
    expect(player(fresh, out)).toMatchObject({ stack: 0, rebuyRequest: 50 });
  });

  it('asked outside a hand at any time; in a hand only once folded, credited when the hand ends', () => {
    const table = seated(3, 200);
    expect(table.attempt({ type: 'rebuy', playerId: 'bob', amount: 0 })).toMatchObject({ ok: false, error: { code: 'bad-amount' } });
    table.run({ type: 'rebuy', playerId: 'bob', amount: 100 });
    table.run({ type: 'approve-rebuy', playerId: 'host', target: 'bob' });
    expect(player(table, 'bob')).toMatchObject({ stack: 300, buyIns: 300 });
    table.deal();
    const hand = table.state.hand?.state as HandState;
    const first = idAt(table, hand.toAct as number);
    expect(table.attempt({ type: 'rebuy', playerId: first, amount: 50 })).toMatchObject({ ok: false, error: { code: 'in-hand' } });
    table.run({ type: 'act', playerId: first, action: { type: 'fold' } });
    table.run({ type: 'rebuy', playerId: first, amount: 50 });
    table.run({ type: 'approve-rebuy', playerId: 'host', target: first });
    const start = player(table, first)?.stack as number;
    expect(player(table, first)).toMatchObject({ stack: start, pending: 50 });
    playOut(table);
    expect(player(table, first)).toMatchObject({ pending: 0 });
    expect(player(table, first)?.stack).toBe((table.state.hand?.state.seats.find((s) => s.seat === player(table, first)?.seat)?.stack as number) + 50);
    expect(chips(table.state)).toBe(750);
  });
});

describe('leaving the seat', () => {
  it('between hands only; the seat is free, the stack is kept, back to any free seat without the host', () => {
    const table = seated(3, 200);
    table.deal();
    expect(table.attempt({ type: 'leave-seat', playerId: 'cat' })).toMatchObject({ ok: false, error: { code: 'in-hand' } });
    playOut(table);
    const stack = player(table, 'cat')?.stack as number;
    table.run({ type: 'leave-seat', playerId: 'cat' });
    expect(player(table, 'cat')).toMatchObject({ seat: null, stack, left: true });
    expect(table.view('host').players.find((p) => p.playerId === 'cat')).toMatchObject({ seat: null, left: true, stack });
    expect(table.attempt({ type: 'leave-seat', playerId: 'cat' })).toMatchObject({ ok: false, error: { code: 'not-seated' } });
    expect(table.attempt({ type: 'request-seat', playerId: 'cat', seat: 1, buyIn: 500 })).toMatchObject({ ok: false, error: { code: 'seat-taken' } });
    table.run({ type: 'request-seat', playerId: 'cat', seat: 7, buyIn: 500 });
    expect(player(table, 'cat')).toMatchObject({ seat: 7, stack, left: false, request: null, buyIns: 200 });
  });
});

describe('the host takes a player off his seat (the list "for a chat on Opus", point 2)', () => {
  it('a player who keeps holding his key: away, back, away again; the host clears the seat, the stack waits, the host seats him again', () => {
    const table = seated(3, 200);
    table.deal({ reveal: ['cat'] });
    table.tick(table.state.config.keyWindowMs);
    expect(table.state.attempt).toBeNull();
    expect(player(table, 'cat')?.away).toBe(true);
    table.run({ type: 'back', playerId: 'cat' });
    // Not while he is in the attempt or the hand.
    table.startAttempt();
    for (const id of table.inAttempt()) table.commit(id);
    expect(table.attempt({ type: 'unseat', playerId: 'host', target: 'cat' })).toMatchObject({ ok: false, error: { code: 'in-hand' } });
    table.reveal('host');
    table.reveal('bob');
    table.tick(table.state.config.keyWindowMs);
    expect(player(table, 'cat')?.away).toBe(true);
    // The host alone, and only a seated player.
    expect(table.attempt({ type: 'unseat', playerId: 'bob', target: 'cat' })).toMatchObject({ ok: false, error: { code: 'not-host' } });
    expect(table.attempt({ type: 'unseat', playerId: 'host', target: 'nobody' })).toMatchObject({ ok: false, error: { code: 'unknown-player' } });
    expect(table.attempt({ type: 'unseat', playerId: 'host', target: 'host' })).toMatchObject({ ok: false, error: { code: 'refused' } });
    const stack = player(table, 'cat')?.stack as number;
    const events = table.run({ type: 'unseat', playerId: 'host', target: 'cat' });
    expect(events).toEqual([{ type: 'seat-cleared', at: table.now, playerId: 'cat', by: 'host' }]);
    expect(player(table, 'cat')).toMatchObject({ seat: null, stack, left: true, away: false, benched: true });
    expect(table.attempt({ type: 'unseat', playerId: 'host', target: 'cat' })).toMatchObject({ ok: false, error: { code: 'not-seated' } });
    // Back only through the host, with the same stack and no new buy-in.
    table.run({ type: 'request-seat', playerId: 'cat', seat: 7, buyIn: 999 });
    expect(player(table, 'cat')).toMatchObject({ seat: null, request: { seat: 7, buyIn: stack } });
    table.run({ type: 'approve', playerId: 'host', target: 'cat' });
    expect(player(table, 'cat')).toMatchObject({ seat: 7, stack, left: false, benched: false, buyIns: 200, request: null });
    // Chips stay where they were.
    expect(chips(table.state)).toBe(600);
    // The journal plays into the same table.
    expect(replayTable(table.events)).toEqual(table.state);
  });

  it('a player off his seat is taken out of the hand that waits for him: nothing waits for his chips or his vote', () => {
    const table = seated(4, 200);
    table.run({ type: 'vote-host', playerId: 'cat', candidate: 'dan', connected: ['cat', 'dan', 'bob'] });
    table.run({ type: 'unseat', playerId: 'host', target: 'dan' });
    expect(table.state.votes).toEqual({});
    expect(table.view('host').players.find((p) => p.playerId === 'dan')).toMatchObject({ seat: null, left: true });
    table.deal();
    expect(table.state.hand?.state.order).not.toContain(4);
  });
});

describe('the pin', () => {
  it('the host resets a pin: the journal has it', () => {
    const table = seated();
    expect(table.attempt({ type: 'reset-pin', playerId: 'bob', target: 'cat' })).toMatchObject({ ok: false, error: { code: 'not-owner' } });
    expect(table.attempt({ type: 'reset-pin', playerId: 'host', target: 'nobody' })).toMatchObject({ ok: false, error: { code: 'unknown-player' } });
    expect(table.run({ type: 'reset-pin', playerId: 'host', target: 'cat' })).toMatchObject([{ type: 'pin-reset', by: 'host', target: 'cat' }]);
  });

  it('only the creator of the table: a temporary host, however he came by the right, could take a seat over with it', () => {
    // With a reset pin anybody signs in under that nick, sees its cards and plays its chips.
    const refused = { ok: false, error: { code: 'not-owner' } };
    const passed = seated();
    passed.run({ type: 'transfer-host', playerId: 'host', target: 'bob' });
    expect(passed.state.actingHostId).toBe('bob');
    expect(passed.attempt({ type: 'reset-pin', playerId: 'bob', target: 'host' })).toMatchObject(refused);
    expect(passed.attempt({ type: 'reset-pin', playerId: 'bob', target: 'cat' })).toMatchObject(refused);
    // The creator keeps it while somebody else has the right.
    expect(passed.run({ type: 'reset-pin', playerId: 'host', target: 'cat' })).toMatchObject([{ type: 'pin-reset', by: 'host', target: 'cat' }]);

    const offline = seated();
    offline.run({ type: 'host-offline', connected: ['bob', 'cat'] });
    expect(offline.state.actingHostId).toBe('bob');
    expect(offline.attempt({ type: 'reset-pin', playerId: 'bob', target: 'host' })).toMatchObject(refused);

    const voted = seated();
    voted.run({ type: 'vote-host', playerId: 'cat', candidate: 'cat', connected: ['cat'] });
    expect(voted.state.actingHostId).toBe('cat');
    expect(voted.attempt({ type: 'reset-pin', playerId: 'cat', target: 'host' })).toMatchObject(refused);
  });
});

describe('the right of the host', () => {
  it('passed by hand and taken back; the acting host has the rights, the owner keeps taking back', () => {
    const table = seated();
    expect(table.attempt({ type: 'transfer-host', playerId: 'bob', target: 'cat' })).toMatchObject({ ok: false, error: { code: 'not-host' } });
    table.run({ type: 'transfer-host', playerId: 'host', target: 'bob' });
    expect(table.state.actingHostId).toBe('bob');
    expect(table.view('cat').players.find((p) => p.playerId === 'bob')).toMatchObject({ host: true, owner: false });
    expect(table.view('cat').players.find((p) => p.playerId === 'host')).toMatchObject({ host: false, owner: true });
    expect(table.attempt({ type: 'set-config', playerId: 'host', changes: { bigBlind: 4 } })).toMatchObject({ ok: false, error: { code: 'not-host' } });
    table.run({ type: 'set-config', playerId: 'bob', changes: { smallBlind: 2, bigBlind: 4 } });
    expect(table.attempt({ type: 'take-host', playerId: 'cat' })).toMatchObject({ ok: false, error: { code: 'not-owner' } });
    table.run({ type: 'take-host', playerId: 'host' });
    expect(table.state.actingHostId).toBe('host');
    expect(table.attempt({ type: 'transfer-host', playerId: 'host', target: 'nobody' })).toMatchObject({ ok: false, error: { code: 'unknown-player' } });
  });

  it('a host out of touch: the next connected player clockwise; back when the owner returns', () => {
    const table = seated(4);
    expect(table.run({ type: 'host-offline', connected: ['host', 'bob', 'cat', 'dan'] })).toEqual([]);
    table.run({ type: 'host-offline', connected: ['cat', 'dan'] });
    expect(table.state.actingHostId).toBe('cat');
    // The acting host loses touch too: the next clockwise after him.
    table.run({ type: 'host-offline', connected: ['bob', 'dan'] });
    expect(table.state.actingHostId).toBe('dan');
    expect(table.run({ type: 'host-online', playerId: 'bob' })).toEqual([]);
    table.run({ type: 'host-online', playerId: 'host' });
    expect(table.state.actingHostId).toBe('host');
    expect(table.run({ type: 'host-offline', connected: [] })).toEqual([]);
  });

  it('a vote: the majority of the players at the table and in touch', () => {
    const table = seated(4);
    const connected = ['host', 'bob', 'cat', 'dan'];
    table.run({ type: 'vote-host', playerId: 'bob', candidate: 'cat', connected });
    table.run({ type: 'vote-host', playerId: 'dan', candidate: 'cat', connected });
    expect(table.state.actingHostId).toBe('host');
    expect(table.view('host').votes).toEqual({ cat: 2 });
    expect(table.view('bob').myVote).toBe('cat');
    // Bob changes his mind: his vote moves, it does not add up.
    table.run({ type: 'vote-host', playerId: 'bob', candidate: 'dan', connected });
    expect(table.view('host').votes).toEqual({ cat: 1, dan: 1 });
    table.run({ type: 'vote-host', playerId: 'bob', candidate: 'cat', connected });
    expect(table.run({ type: 'vote-host', playerId: 'cat', candidate: 'cat', connected })).toMatchObject([
      { type: 'host-voted' },
      { type: 'host-changed', to: 'cat', reason: 'vote' },
    ]);
    expect(table.state.votes).toEqual({});
    expect(table.attempt({ type: 'vote-host', playerId: 'bob', candidate: 'nobody', connected })).toMatchObject({ ok: false, error: { code: 'unknown-player' } });
    table.run({ type: 'leave-seat', playerId: 'dan' });
    expect(table.attempt({ type: 'vote-host', playerId: 'dan', candidate: 'bob', connected })).toMatchObject({ ok: false, error: { code: 'not-seated' } });
    // A vote of a player out of touch does not count.
    const quiet = seated(4);
    quiet.run({ type: 'vote-host', playerId: 'dan', candidate: 'cat', connected });
    expect(quiet.run({ type: 'vote-host', playerId: 'bob', candidate: 'cat', connected: ['host', 'bob', 'cat'] }).map((e) => e.type)).toEqual(['host-voted']);
    expect(quiet.run({ type: 'vote-host', playerId: 'cat', candidate: 'cat', connected: ['host', 'bob', 'cat'] }).at(-1)).toMatchObject({ type: 'host-changed', to: 'cat' });
    // Two of three in touch is a majority.
    table.run({ type: 'vote-host', playerId: 'bob', candidate: 'bob', connected: ['bob', 'host'] });
    expect(table.run({ type: 'vote-host', playerId: 'host', candidate: 'bob', connected: ['bob', 'host'] }).at(-1)).toMatchObject({ type: 'host-changed', to: 'bob' });
  });
});

describe('a long game with all of it', () => {
  it('rebuys, time, leaving, settings: the chips add up to the buy-ins, the journal replays, the verifier accepts', async () => {
    let seed = 6161;
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const table = seated(4, 60, { runItTwice: true, schedule: { mode: 'sequence', games: ['texas', 'pineapple', 'omaha-4', 'omaha-5-double'], change: { every: 'hand' } } });
    let guard = 0;
    let rebuys = 0;
    let times = 0;
    let lefts = 0;
    // The counters at the plates (stage D3), worked out here from each hand's result and each rebuy.
    const wins: Record<string, number> = {};
    const rebuysOf: Record<string, number> = {};
    const counted = new Set<number>();
    const countWins = (): void => {
      const hand = table.state.hand;
      if (hand === null || hand.state.phase !== 'complete' || counted.has(hand.handNo)) return;
      counted.add(hand.handNo);
      const won = new Set(hand.state.result?.pots.flatMap((pot) => pot.shares.filter((share) => share.amount > 0).map((share) => share.seat)) ?? []);
      for (const seat of won) wins[idAt(table, seat)] = (wins[idAt(table, seat)] ?? 0) + 1;
    };
    while (table.state.hands.length < 120) {
      countWins();
      if ((guard += 1) > 60_000) throw new Error('stuck');
      const hand = table.state.hand?.state;
      if (hand !== undefined && hand.phase !== 'complete') {
        if (hand.phase === 'discard') {
          const seat = hand.pending[0] as number;
          const hole = hand.seats.find((s) => s.seat === seat)?.hole ?? [];
          table.run({ type: 'act', playerId: idAt(table, seat), action: { type: 'discard', card: cardToString(hole[0] as number) } });
          continue;
        }
        if (hand.phase === 'run-it-twice') {
          table.run({ type: 'act', playerId: idAt(table, hand.pending[0] as number), action: { type: 'run-it-twice', agree: rand() < 0.5 } });
          continue;
        }
        const seat = legalActions(hand)?.seat;
        if (seat === undefined) throw new Error('nobody to act');
        const id = idAt(table, seat);
        if (rand() < 0.05 && table.attempt({ type: 'buy-time', playerId: id }).ok) {
          table.run({ type: 'buy-time', playerId: id });
          times += 1;
        }
        // Bought time leaves fewer chips to bet.
        const legal = legalActions(table.state.hand?.state as HandState);
        if (legal === null) throw new Error('nobody to act');
        const r = rand();
        const action =
          legal.raise !== null && r < 0.25 ? { type: 'raise' as const, to: rand() < 0.5 ? legal.raise.max : legal.raise.min } : legal.call > 0 ? (r < 0.4 ? { type: 'fold' as const } : { type: 'call' as const }) : { type: 'check' as const };
        table.run({ type: 'act', playerId: id, action });
        continue;
      }
      // Between hands: rebuys, leaving and coming back, a change of blinds now and then.
      for (const p of table.state.players) {
        if (p.seat !== null && p.stack === 0 && p.rebuyRequest === null) {
          table.run({ type: 'rebuy', playerId: p.playerId, amount: rand() < 0.7 ? 60 : 90 });
          rebuys += 1;
          rebuysOf[p.playerId] = (rebuysOf[p.playerId] ?? 0) + 1;
        }
        if (p.rebuyRequest !== null) table.run({ type: 'approve-rebuy', playerId: table.state.actingHostId, target: p.playerId });
      }
      const leaver = table.state.players.find((p) => p.playerId !== 'host' && p.seat !== null && rand() < 0.02);
      if (leaver !== undefined) {
        table.run({ type: 'leave-seat', playerId: leaver.playerId });
        lefts += 1;
      }
      const gone = table.state.players.find((p) => p.left);
      if (gone !== undefined && rand() < 0.3) {
        const free = [1, 2, 3, 4, 5, 6].find((s) => !table.state.players.some((p) => p.seat === s)) as number;
        table.run({ type: 'request-seat', playerId: gone.playerId, seat: free, buyIn: 1 });
      }
      if (rand() < 0.03) table.run({ type: 'set-config', playerId: table.state.actingHostId, changes: rand() < 0.5 ? { smallBlind: 1, bigBlind: 2 } : { smallBlind: 2, bigBlind: 4 } });
      expect(chips(table.state)).toBe(table.state.players.reduce((s, p) => s + p.buyIns, 0));
      const due = nextDue(table.state);
      if (due === null) {
        const back = table.state.players.find((p) => p.away);
        if (back !== undefined) table.run({ type: 'back', playerId: back.playerId });
        continue;
      }
      table.now = Math.max(table.now, due.at);
      table.deal();
    }
    expect(rebuys).toBeGreaterThan(10);
    expect(times).toBeGreaterThan(10);
    expect(lefts).toBeGreaterThan(0);
    countWins();
    for (const p of table.state.players) {
      expect(p.wins, p.playerId).toBe(wins[p.playerId] ?? 0);
      expect(p.rebuys, p.playerId).toBe(rebuysOf[p.playerId] ?? 0);
      expect(table.view('host').players.find((v) => v.playerId === p.playerId)).toMatchObject({ wins: p.wins, rebuys: p.rebuys });
    }
    // Every completed hand has a winner; with an uncalled bet alone nobody is counted twice.
    expect(table.state.players.reduce((sum, p) => sum + p.wins, 0)).toBeGreaterThanOrEqual(counted.size);
    const replayed = replayTable(JSON.parse(JSON.stringify(table.events)) as TableEvent[]);
    expect(replayed).toEqual(table.state);
    const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(table.state))));
    expect(report.hands.filter((h) => !h.ok)).toEqual([]);
  }, 60_000);
});
