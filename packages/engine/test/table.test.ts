import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyReveal } from '../../verifier/src/index.js';
import {
  apply,
  createTable,
  decide,
  initialState,
  legalActions,
  nextButton,
  nextDue,
  replayTable,
  revealFile,
  viewFor,
  type TableCommand,
  type TableConfig,
  type TableEvent,
  type TableState,
  type TableView,
} from '../src/index.js';
import { mulberry32 } from './helpers.js';

const CONFIG: TableConfig = {
  tableId: 'test-table',
  smallBlind: 1,
  bigBlind: 2,
  buyIn: 200,
  seats: 9,
  keyWindowMs: 2000,
  turnMs: 25000,
  pauseMs: 0,
};

const hex = (seed: string): string => createHash('sha256').update(seed).digest('hex');
const sha = (keyHex: string): string => createHash('sha256').update(Buffer.from(keyHex, 'hex')).digest('hex');

/** A table driven through decide and apply, keeping the journal. */
class Harness {
  events: TableEvent[];
  state: TableState;
  now = 1_000_000;
  secrets = 0;

  constructor(config: TableConfig = CONFIG) {
    this.events = createTable(config, { playerId: 'host', nick: 'Host' }, this.now);
    this.state = initialState(this.events[0] as TableEvent);
  }

  run(command: TableCommand): TableEvent[] {
    const result = decide(this.state, command, this.now);
    if (!result.ok) throw new Error(`${command.type}: ${result.error.code}: ${result.error.message}`);
    for (const event of result.events) {
      this.state = apply(this.state, event);
      this.events.push(event);
    }
    return result.events;
  }

  attempt(command: TableCommand) {
    return decide(this.state, command, this.now);
  }

  seat(playerId: string, seat: number, buyIn = 200): void {
    if (playerId !== 'host') {
      this.run({ type: 'join', playerId, nick: playerId });
      this.run({ type: 'request-seat', playerId, seat, buyIn });
      this.run({ type: 'approve', playerId: 'host', target: playerId });
    } else {
      this.run({ type: 'request-seat', playerId, seat, buyIn });
    }
  }

  startAttempt(): void {
    this.secrets += 1;
    this.run({ type: 'start-attempt', serverSecret: hex(`server ${this.secrets}`) });
  }

  keyOf(playerId: string): string {
    const attempt = this.state.attempt;
    if (attempt === null) throw new Error('no attempt');
    return hex(`key ${playerId} ${attempt.handNo} ${attempt.attemptNo}`);
  }

  commit(playerId: string): void {
    const attempt = this.state.attempt;
    if (attempt === null) throw new Error('no attempt');
    this.run({ type: 'commit', playerId, handNo: attempt.handNo, attemptNo: attempt.attemptNo, commitment: sha(this.keyOf(playerId)) });
  }

  reveal(playerId: string, key = this.keyOf(playerId)): void {
    const attempt = this.state.attempt;
    if (attempt === null) throw new Error('no attempt');
    this.run({ type: 'reveal', playerId, handNo: attempt.handNo, attemptNo: attempt.attemptNo, key });
  }

  /** Every player in the attempt commits and reveals. */
  deal(skip: { commit?: string[]; reveal?: string[] } = {}): void {
    this.startAttempt();
    const ids = this.inAttempt();
    for (const id of ids) if (!(skip.commit ?? []).includes(id)) this.commit(id);
    if (this.state.attempt?.phase === 'commit') this.tick(this.state.config.keyWindowMs);
    for (const id of ids) {
      if ((skip.commit ?? []).includes(id) || (skip.reveal ?? []).includes(id)) continue;
      if (this.state.attempt === null) break;
      this.reveal(id);
    }
  }

  inAttempt(): string[] {
    const attempt = this.state.attempt;
    if (attempt === null) return [];
    return attempt.seats.map((seat) => this.state.players.find((p) => p.seat === seat)?.playerId as string);
  }

  tick(ms: number): TableEvent[] {
    this.now += ms;
    return this.run({ type: 'tick' });
  }

  view(playerId: string): TableView {
    return viewFor(this.state, playerId, new Set(this.state.players.map((p) => p.playerId)), this.now);
  }
}

function threeSeated(config?: TableConfig): Harness {
  const table = new Harness(config);
  table.seat('host', 1);
  table.seat('bob', 3);
  table.seat('cat', 5);
  table.run({ type: 'start', playerId: 'host' });
  return table;
}

describe('the table: seats and the start', () => {
  it('a player asks for a seat with his first buy-in and the host seats him', () => {
    const table = new Harness();
    table.run({ type: 'join', playerId: 'bob', nick: 'Bob' });
    table.run({ type: 'request-seat', playerId: 'bob', seat: 4, buyIn: 300 });
    expect(table.state.players.find((p) => p.playerId === 'bob')).toMatchObject({ seat: null, request: { seat: 4, buyIn: 300 } });
    expect(table.attempt({ type: 'approve', playerId: 'bob', target: 'bob' })).toMatchObject({ ok: false, error: { code: 'not-host' } });
    table.run({ type: 'approve', playerId: 'host', target: 'bob' });
    expect(table.state.players.find((p) => p.playerId === 'bob')).toMatchObject({ seat: 4, stack: 300, request: null });
    // The host seats himself.
    table.run({ type: 'request-seat', playerId: 'host', seat: 1, buyIn: 200 });
    expect(table.state.players.find((p) => p.playerId === 'host')).toMatchObject({ seat: 1, stack: 200 });
  });

  it('refuses taken nicks, taken seats, bad seats and bad amounts', () => {
    const table = new Harness();
    table.run({ type: 'join', playerId: 'bob', nick: 'Bob' });
    expect(table.attempt({ type: 'join', playerId: 'bob2', nick: '  bob ' })).toMatchObject({ ok: false, error: { code: 'nick-taken' } });
    expect(table.attempt({ type: 'join', playerId: 'x', nick: '' })).toMatchObject({ ok: false, error: { code: 'bad-nick' } });
    expect(table.attempt({ type: 'join', playerId: 'x', nick: 'a'.repeat(21) })).toMatchObject({ ok: false, error: { code: 'bad-nick' } });
    table.seat('host', 2);
    expect(table.attempt({ type: 'request-seat', playerId: 'bob', seat: 2, buyIn: 100 })).toMatchObject({ ok: false, error: { code: 'seat-taken' } });
    expect(table.attempt({ type: 'request-seat', playerId: 'bob', seat: 10, buyIn: 100 })).toMatchObject({ ok: false, error: { code: 'bad-seat' } });
    expect(table.attempt({ type: 'request-seat', playerId: 'bob', seat: 3, buyIn: 0 })).toMatchObject({ ok: false, error: { code: 'bad-amount' } });
    expect(table.attempt({ type: 'request-seat', playerId: 'bob', seat: 3, buyIn: 1.5 })).toMatchObject({ ok: false, error: { code: 'bad-amount' } });
    table.run({ type: 'request-seat', playerId: 'bob', seat: 3, buyIn: 100 });
    table.run({ type: 'decline', playerId: 'host', target: 'bob' });
    expect(table.state.players.find((p) => p.playerId === 'bob')?.request).toBeNull();
  });

  it('no hand before the host starts the game and two players have chips', () => {
    const table = new Harness();
    table.seat('host', 1);
    table.seat('bob', 2);
    expect(nextDue(table.state)).toBeNull();
    expect(table.attempt({ type: 'start', playerId: 'bob' })).toMatchObject({ ok: false, error: { code: 'not-host' } });
    table.run({ type: 'start', playerId: 'host' });
    expect(nextDue(table.state)).toMatchObject({ kind: 'start-attempt' });
  });
});

describe('the fairness protocol at the table', () => {
  it('an attempt announces the commitment to the server secret first, then deals from every key of the set', () => {
    const table = threeSeated();
    table.startAttempt();
    const attempt = table.state.attempt;
    expect(attempt).toMatchObject({ handNo: 1, attemptNo: 1, seats: [1, 3, 5], phase: 'commit' });
    expect(attempt?.serverCommitment).toBe(sha(attempt?.serverSecret as string));
    // Nothing is dealt and no button is shown before the keys are in.
    const before = table.view('bob');
    expect(before.hand).toBeNull();
    expect(JSON.stringify(before)).not.toContain('"button"');
    expect(JSON.stringify(before)).not.toContain(attempt?.serverSecret as string);
    for (const id of ['host', 'bob', 'cat']) table.commit(id);
    expect(table.state.attempt?.phase).toBe('reveal');
    expect(table.view('bob').attempt?.commitments).toEqual(table.state.attempt?.commitments);
    for (const id of ['host', 'bob', 'cat']) table.reveal(id);
    expect(table.state.attempt).toBeNull();
    expect(table.state.hand?.handNo).toBe(1);
    expect(table.view('bob').hand?.button).toBe(1);
  });

  it('D9: a key of the set not revealed: no cards, the attempt in the journal, the player away, a new attempt with a new secret', () => {
    const table = threeSeated();
    table.deal({ reveal: ['bob'] });
    expect(table.state.hand).toBeNull();
    const first = table.state.attempt;
    expect(first?.phase).toBe('reveal');
    const voided = table.tick(CONFIG.keyWindowMs);
    expect(voided).toEqual([{ type: 'attempt-voided', at: table.now, reason: 'key-missing', away: [3] }]);
    expect(table.state.hand).toBeNull();
    expect(table.state.hands).toHaveLength(0);
    expect(table.state.players.find((p) => p.playerId === 'bob')?.away).toBe(true);
    expect(table.state.voided).toHaveLength(1);

    table.deal();
    expect(table.state.hand?.handNo).toBe(1);
    const record = table.state.hands[0];
    expect(record?.seats).toEqual([1, 5]);
    expect(record?.serverSecret).not.toBe(table.state.hands[0]?.voided[0]?.serverCommitment);
    expect(record?.voided).toHaveLength(1);
    expect(record?.voided[0]?.serverSecret).not.toBe(record?.serverSecret);
    expect(record?.voided[0]?.keys).not.toHaveProperty('3');
    expect(table.events.filter((event) => event.type === 'attempt-voided')).toHaveLength(1);
  });

  it('a key that does not match its commitment voids the attempt at once', () => {
    const table = threeSeated();
    table.startAttempt();
    for (const id of ['host', 'bob', 'cat']) table.commit(id);
    table.reveal('host');
    const events = table.run({
      type: 'reveal',
      playerId: 'bob',
      handNo: 1,
      attemptNo: 1,
      key: hex('not the key'),
    });
    expect(events.map((event) => event.type)).toEqual(['key-revealed', 'attempt-voided']);
    expect(table.state.players.find((p) => p.playerId === 'bob')?.away).toBe(true);
    expect(table.state.voided[0]).toMatchObject({ reason: 'key-mismatch', away: [3] });
  });

  it('a player whose commitment did not come is not in the set but gets cards', () => {
    const table = threeSeated();
    table.deal({ commit: ['cat'] });
    expect(table.state.hand?.handNo).toBe(1);
    expect(Object.keys(table.state.hands[0]?.commitments ?? {})).toEqual(['1', '3']);
    expect(table.state.hand?.state.order).toContain(5);
  });

  it('no commitment at all three times in a row pauses the table; a player coming back lifts the pause', () => {
    const table = threeSeated();
    for (let k = 0; k < 3; k += 1) {
      table.startAttempt();
      const events = table.tick(CONFIG.keyWindowMs);
      expect(events.map((event) => event.type)).toEqual(['commitments-fixed', 'attempt-voided']);
    }
    expect(table.state.paused).toBe(true);
    expect(nextDue(table.state)).toBeNull();
    // A spectator coming back does not lift it; a seated player does.
    table.run({ type: 'join', playerId: 'eve', nick: 'Eve' });
    expect(table.run({ type: 'connected', playerId: 'eve' })).toEqual([]);
    expect(table.run({ type: 'connected', playerId: 'bob' }).map((event) => event.type)).toEqual(['resumed']);
    expect(table.state.paused).toBe(false);
    // Nobody is put away for an empty set.
    expect(table.state.players.every((p) => !p.away)).toBe(true);
  });

  it('the host lifts the pause by hand', () => {
    const table = threeSeated();
    for (let k = 0; k < 3; k += 1) {
      table.startAttempt();
      table.tick(CONFIG.keyWindowMs);
    }
    expect(table.attempt({ type: 'resume', playerId: 'bob' })).toMatchObject({ ok: false, error: { code: 'not-host' } });
    table.run({ type: 'resume', playerId: 'host' });
    expect(table.state.paused).toBe(false);
  });

  it('refuses commitments and keys out of turn', () => {
    const table = threeSeated();
    table.startAttempt();
    const sendCommit = (playerId: string, handNo: number, attemptNo: number, commitment: string) =>
      table.attempt({ type: 'commit', playerId, handNo, attemptNo, commitment });
    expect(sendCommit('bob', 1, 2, sha(hex('k')))).toMatchObject({ ok: false, error: { code: 'wrong-attempt' } });
    expect(sendCommit('bob', 1, 1, 'XYZ')).toMatchObject({ ok: false, error: { code: 'bad-key' } });
    table.run({ type: 'join', playerId: 'eve', nick: 'Eve' });
    expect(sendCommit('eve', 1, 1, sha(hex('k')))).toMatchObject({ ok: false, error: { code: 'not-in-hand' } });
    table.commit('bob');
    expect(sendCommit('bob', 1, 1, sha(hex('k')))).toMatchObject({ ok: false, error: { code: 'already-sent' } });
    expect(table.attempt({ type: 'reveal', playerId: 'bob', handNo: 1, attemptNo: 1, key: table.keyOf('bob') })).toMatchObject({
      ok: false,
      error: { code: 'wrong-phase' },
    });
    expect(table.attempt({ type: 'tick' })).toMatchObject({ ok: false, error: { code: 'nothing-due' } });
  });

  it('a key from outside the set and a commitment after it is fixed are refused', () => {
    const table = threeSeated();
    table.startAttempt();
    table.commit('host');
    table.commit('bob');
    table.tick(CONFIG.keyWindowMs);
    const late = table.attempt({ type: 'commit', playerId: 'cat', handNo: 1, attemptNo: 1, commitment: sha(hex('late')) });
    expect(late).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
    const outside = table.attempt({ type: 'reveal', playerId: 'cat', handNo: 1, attemptNo: 1, key: hex('late') });
    expect(outside).toMatchObject({ ok: false, error: { code: 'not-in-hand' } });
    expect(Object.keys(table.state.attempt?.commitments ?? {})).toEqual(['1', '3']);
  });

  it('the next attempt waits for the pause between hands', () => {
    const table = threeSeated({ ...CONFIG, pauseMs: 6000 });
    table.deal();
    finishHand(table);
    const ended = table.now;
    expect(nextDue(table.state)).toEqual({ kind: 'start-attempt', at: ended + 6000 });
    table.now = ended + 5999;
    expect(table.attempt({ type: 'start-attempt', serverSecret: hex('early') })).toMatchObject({ ok: false, error: { code: 'nothing-due' } });
    table.now = ended + 6000;
    table.startAttempt();
    expect(table.state.attempt?.handNo).toBe(2);
  });

  it('a restart voids an attempt not yet dealt and puts nobody away', () => {
    const table = threeSeated();
    table.startAttempt();
    for (const id of ['host', 'bob', 'cat']) table.commit(id);
    table.reveal('host');
    const events = table.run({ type: 'restart' });
    expect(events).toEqual([{ type: 'attempt-voided', at: table.now, reason: 'restart', away: [] }]);
    expect(table.state.players.every((p) => !p.away)).toBe(true);
    table.deal();
    expect(table.state.hands[0]?.voided).toHaveLength(1);
    // A restart in the middle of a hand changes nothing: the hand is in the journal.
    expect(table.run({ type: 'restart' })).toEqual([]);
  });
});

describe('the button and away', () => {
  it('moves clockwise to the next player dealt in, skipping away and empty seats', () => {
    expect(nextButton([1, 3, 5], null)).toBe(1);
    expect(nextButton([1, 3, 5], 1)).toBe(3);
    expect(nextButton([1, 3, 5], 5)).toBe(1);
    expect(nextButton([1, 5], 3)).toBe(5);
  });

  it('a button put away during the attempt: the attempt is dealt again without him, the button to the next', () => {
    const table = threeSeated();
    table.deal();
    // Hand 1, button 1. Finish it: everyone folds to the big blind.
    finishHand(table);
    table.startAttempt();
    expect(table.state.attempt?.button).toBe(3);
    for (const id of ['host', 'bob', 'cat']) table.commit(id);
    table.reveal('host');
    table.reveal('cat');
    table.tick(CONFIG.keyWindowMs); // bob, the button, never reveals
    table.deal();
    expect(table.state.hand?.state.setup.button).toBe(5);
    expect(table.state.hand?.state.order).toEqual([1, 5]);
  });

  it('after a hand the table keeps the stacks the hand ended with, and the next hand starts from them', () => {
    const table = threeSeated();
    table.deal();
    finishHand(table);
    const final = table.state.hand?.state.seats.map((seat) => [seat.seat, seat.stack]);
    expect(final?.some(([, stack]) => stack !== 200)).toBe(true);
    for (const [seat, stack] of final ?? []) expect(table.state.players.find((p) => p.seat === seat)?.stack).toBe(stack);
    table.deal();
    expect(table.state.hand?.setup.players.map((p) => [p.seat, p.stack]).sort()).toEqual([...(final ?? [])].sort());
  });

  it('a turn played in time clears the count of timeouts', () => {
    const table = threeSeated();
    table.deal();
    table.tick(CONFIG.turnMs); // seat 1 folds on time out
    finishHand(table);
    table.deal();
    // Hand 2, button 3: seat 1 is the big blind. Everyone calls, seat 1 checks in time.
    const playUntilSeat1 = (): void => {
      while (table.state.hand?.state.toAct !== 1) {
        const toAct = table.state.hand?.state.toAct as number;
        const id = table.state.players.find((p) => p.seat === toAct)?.playerId as string;
        const legal = legalActions(table.state.hand?.state as NonNullable<TableState['hand']>['state']);
        table.run({ type: 'act', playerId: id, action: legal?.canCheck ? { type: 'check' } : { type: 'call' } });
      }
    };
    playUntilSeat1();
    table.run({ type: 'act', playerId: 'host', action: { type: 'check' } });
    playUntilSeat1();
    expect(table.tick(CONFIG.turnMs).map((event) => event.type)).toEqual(['acted']);
    expect(table.state.players.find((p) => p.playerId === 'host')?.away).toBe(false);
  });

  it('a turn that runs out checks or folds; two in a row put the player away', () => {
    const table = threeSeated();
    table.deal();
    // Preflop, three-handed, button 1: seat 1 is first to act and faces the big blind.
    const first = table.tick(CONFIG.turnMs);
    expect(first[0]).toMatchObject({ type: 'acted', action: { seat: 1, type: 'fold' }, timeout: true });
    finishHand(table);
    table.deal();
    // Hand 2, button 3: seat 1 posts the big blind and is last to act; make him time out again.
    while (table.state.hand?.state.toAct !== 1 && table.state.hand?.state.phase !== 'complete') {
      const toAct = table.state.hand?.state.toAct as number;
      const id = table.state.players.find((p) => p.seat === toAct)?.playerId as string;
      table.run({ type: 'act', playerId: id, action: { type: 'call' } });
    }
    const second = table.tick(CONFIG.turnMs);
    expect(second.map((event) => event.type)).toEqual(['acted', 'away']);
    expect(table.state.players.find((p) => p.playerId === 'host')?.away).toBe(true);
    table.run({ type: 'back', playerId: 'host' });
    expect(table.state.players.find((p) => p.playerId === 'host')).toMatchObject({ away: false, timeouts: 0 });
  });
});

/** Folds or checks the current hand to its end. */
function finishHand(table: Harness): void {
  while (table.state.hand !== null && table.state.hand.state.phase !== 'complete') {
    const legal = legalActions(table.state.hand.state);
    if (legal === null) throw new Error('nobody to act');
    const id = table.state.players.find((p) => p.seat === legal.seat)?.playerId as string;
    table.run({ type: 'act', playerId: id, action: legal.canCheck ? { type: 'check' } : { type: 'fold' } });
  }
}

/** Plays random hands with random actions and occasional lost keys. */
function randomGame(hands: number, seed: number): Harness {
  const rand = mulberry32(seed);
  const table = new Harness({ ...CONFIG, buyIn: 100 });
  const ids = ['host', 'bob', 'cat', 'dan'];
  ids.forEach((id, k) => table.seat(id, [1, 4, 6, 8][k] as number, 60 + Math.floor(rand() * 200)));
  table.run({ type: 'start', playerId: 'host' });
  let guard = 0;
  while (table.state.hands.length < hands || (table.state.hand !== null && table.state.hand.state.phase !== 'complete')) {
    guard += 1;
    if (guard > 100_000) throw new Error('the game does not move');
    for (const player of table.state.players) {
      if (player.away && rand() < 0.5) table.run({ type: 'back', playerId: player.playerId });
    }
    const hand = table.state.hand;
    if (hand !== null && hand.state.phase !== 'complete') {
      const legal = legalActions(hand.state);
      if (legal === null) throw new Error('nobody to act');
      const id = table.state.players.find((p) => p.seat === legal.seat)?.playerId as string;
      const roll = rand();
      if (roll < 0.02) {
        table.tick(CONFIG.turnMs);
        continue;
      }
      const action =
        legal.raise !== null && roll < 0.3
          ? { type: 'raise' as const, to: rand() < 0.3 ? legal.raise.max : legal.raise.min }
          : legal.call > 0
            ? roll < 0.5
              ? { type: 'fold' as const }
              : { type: 'call' as const }
            : { type: 'check' as const };
      table.run({ type: 'act', playerId: id, action });
      continue;
    }
    const due = nextDue(table.state);
    if (due === null) {
      // Everyone broke but one: top the table up through the journal of a new player.
      const newcomer = `p${table.state.players.length}`;
      const free = [2, 3, 5, 7, 9].find((seat) => !table.state.players.some((p) => p.seat === seat));
      if (free === undefined) break;
      table.seat(newcomer, free, 150);
      continue;
    }
    table.startAttempt();
    const lost = rand();
    const ids = table.inAttempt();
    for (const id of ids) if (!(lost < 0.05 && id === ids[0])) table.commit(id);
    if (table.state.attempt?.phase === 'commit') table.tick(CONFIG.keyWindowMs);
    if (table.state.attempt === null) continue;
    for (const id of ids) {
      if (table.state.attempt === null) break;
      if (lost >= 0.05 && lost < 0.08 && id === ids[1]) continue;
      if (table.state.attempt.commitments[table.state.players.find((p) => p.playerId === id)?.seat as number] === undefined) continue;
      table.reveal(id);
    }
    if (table.state.attempt !== null) table.tick(CONFIG.keyWindowMs);
  }
  return table;
}

describe('the journal', () => {
  it('V4: replaying the journal gives the same state, at every step', () => {
    const table = randomGame(60, 99);
    expect(replayTable(table.events)).toEqual(table.state);
    for (const cut of [5, 40, 200, table.events.length - 3]) {
      let state = initialState(table.events[0] as TableEvent);
      for (const event of table.events.slice(1, cut)) state = apply(state, event);
      expect(replayTable(table.events.slice(0, cut))).toEqual(state);
    }
    // The journal survives JSON, as the server stores it.
    expect(replayTable(JSON.parse(JSON.stringify(table.events)) as TableEvent[])).toEqual(table.state);
  });

  it('every dealt hand of a random game passes the verifier, voided attempts included; chips are conserved', async () => {
    const table = randomGame(120, 7);
    const file = revealFile(table.state);
    const report = await verifyReveal(JSON.parse(JSON.stringify(file)));
    expect(report.problems).toEqual([]);
    expect(report.hands.every((hand) => hand.ok)).toBe(true);
    expect(report.hands.length).toBe(table.state.hands.length);
    expect(table.state.hands.some((hand) => hand.voided.length > 0)).toBe(true);
    expect(table.state.hands.some((hand) => Object.keys(hand.commitments).length < hand.seats.length)).toBe(true);
    const bought = table.events
      .filter((event): event is Extract<TableEvent, { type: 'seat-requested' }> => event.type === 'seat-requested')
      .reduce((sum, event) => sum + event.buyIn, 0);
    const stacks = table.state.players.reduce((sum, player) => sum + player.stack, 0);
    expect(stacks).toBe(bought);
  });
});

describe('what a player sees', () => {
  it('V1 and V2: his own cards, the board so far, other cards only when turned up', () => {
    const table = randomGame(40, 3);
    // Replay the journal and look at every player's view after every event.
    let state = initialState(table.events[0] as TableEvent);
    let checked = 0;
    for (const event of table.events.slice(1)) {
      state = apply(state, event);
      for (const player of state.players) {
        const view = viewFor(state, player.playerId, new Set(), 0);
        const text = JSON.stringify(view);
        for (const record of state.hands) expect(text).not.toContain(record.serverSecret);
        if (state.attempt !== null) expect(text).not.toContain(state.attempt.serverSecret);
        expect(text).not.toMatch(/"deck"|"serverSecret"|"keys"|"setup"|"discarded"/);
        const hand = view.hand;
        if (hand === null) continue;
        const real = state.hands.find((record) => record.handNo === hand.handNo);
        const handState = state.hand?.state;
        for (const seat of hand.seats) {
          if (seat.cards === null) continue;
          const own = seat.seat === player.seat;
          if (!own) {
            expect(hand.phase).toBe('complete');
            expect(hand.result?.shown).toContain(seat.seat);
          }
          expect(seat.cards).toEqual((real?.hole[seat.seat] ?? []).map((card) => cardName(card)));
          checked += 1;
        }
        expect(hand.boards).toEqual(handState?.boards.map((board) => board.map(cardName)));
        if (hand.legal !== null) expect(hand.toAct).toBe(player.seat);
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});

function cardName(card: number): string {
  return `${'23456789TJQKA'[card % 13]}${'cdhs'[Math.floor(card / 13)]}`;
}
