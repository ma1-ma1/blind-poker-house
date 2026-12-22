import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyReveal } from '../../verifier/src/index.js';
import {
  VARIANT_IDS,
  apply,
  cardToString,
  legalActions,
  nextDue,
  replayTable,
  revealFile,
  viewFor,
  type TableConfig,
  type TableEvent,
  type TableState,
  type VariantId,
} from '../src/index.js';
import { mulberry32 } from './helpers.js';
import { CONFIG, Harness } from './table-harness.js';

const games = (mode: 'sequence' | 'dealers-choice', list: VariantId[]): Partial<TableConfig> => ({
  schedule: { mode, games: list, change: { every: 'hand' } },
});

function seated(config: Partial<TableConfig>, players = 3, buyIn = 200): Harness {
  const table = new Harness({ ...CONFIG, ...config });
  table.seat('host', 1, buyIn);
  const others = ['bob', 'cat', 'dan', 'eve', 'fay', 'gus', 'hal', 'ivy'];
  for (let k = 0; k < players - 1; k += 1) table.seat(others[k] as string, k + 2, buyIn);
  table.run({ type: 'start', playerId: 'host' });
  return table;
}

const idAt = (table: Harness, seat: number): string => table.state.players.find((p) => p.seat === seat)?.playerId as string;

/** Plays the current hand to its end: checks and calls, discards the first card, refuses to run twice. */
function playOut(table: Harness): void {
  for (let guard = 0; guard < 500; guard += 1) {
    const hand = table.state.hand?.state;
    if (hand === undefined || hand.phase === 'complete') return;
    if (hand.phase === 'discard') {
      const seat = hand.pending[0] as number;
      const card = hand.seats.find((s) => s.seat === seat)?.hole[0] as number;
      table.run({ type: 'act', playerId: idAt(table, seat), action: { type: 'discard', card: cardToString(card) } });
      continue;
    }
    if (hand.phase === 'run-it-twice') {
      table.run({ type: 'act', playerId: idAt(table, hand.pending[0] as number), action: { type: 'run-it-twice', agree: false } });
      continue;
    }
    const legal = legalActions(hand);
    if (legal === null) throw new Error('nobody to act');
    table.run({ type: 'act', playerId: idAt(table, legal.seat), action: legal.canCheck ? { type: 'check' } : { type: 'call' } });
  }
  throw new Error('the hand does not end');
}

describe('old journals', () => {
  it('a journal written by the stage 3 code replays to the same table, and the table plays on as texas', () => {
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/stage3-journal.json', import.meta.url), 'utf8')) as {
      events: TableEvent[];
      expected: { stacks: Record<string, number>; away: Record<string, boolean>; handNo: number; button: number; seq: number; reveal: unknown };
    };
    const state = replayTable(fixture.events);
    expect(Object.fromEntries(state.players.map((p) => [p.playerId, p.stack]))).toEqual(fixture.expected.stacks);
    expect(Object.fromEntries(state.players.map((p) => [p.playerId, p.away]))).toEqual(fixture.expected.away);
    expect([state.handNo, state.button, state.seq]).toEqual([fixture.expected.handNo, fixture.expected.button, fixture.expected.seq]);
    expect(revealFile(state)).toEqual(fixture.expected.reveal);
    expect(state.config.schedule).toEqual({ mode: 'sequence', games: ['texas'], change: { every: 'hand' } });
    expect(state.config.runItTwice).toBe(false);
  });
});

describe('the games at the table', () => {
  it('a sequence: the next game every hand, in order; every deck is the deck of its game', async () => {
    const table = seated(games('sequence', ['texas', 'omaha-4', 'pineapple']));
    for (let k = 0; k < 4; k += 1) {
      table.deal();
      expect(table.view('bob').hand?.variant).toBe(['texas', 'omaha-4', 'pineapple', 'texas'][k]);
      playOut(table);
    }
    expect(table.state.hands.map((h) => h.variant)).toEqual(['texas', 'omaha-4', 'pineapple', 'texas']);
    const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(table.state))));
    expect(report.hands.every((h) => h.ok)).toBe(true);
  });

  it("dealer's choice: the coming button chooses; nobody else, nothing else; time runs out to the previous game", () => {
    const table = seated(games('dealers-choice', ['texas', 'omaha-4', 'omaha-5']));
    table.startAttempt();
    expect(table.state.attempt).toBeNull();
    expect(table.state.choosing).toMatchObject({ chooser: 1, options: ['texas', 'omaha-4', 'omaha-5'], fallback: 'texas' });
    expect(table.view('cat').choosing).toMatchObject({ chooser: 1 });
    expect(table.attempt({ type: 'choose-game', playerId: 'bob', game: 'omaha-4' })).toMatchObject({ ok: false, error: { code: 'not-chooser' } });
    expect(table.attempt({ type: 'choose-game', playerId: 'host', game: 'pineapple' })).toMatchObject({ ok: false, error: { code: 'bad-game' } });
    table.run({ type: 'choose-game', playerId: 'host', game: 'omaha-4' });
    table.deal();
    expect(table.state.hand?.state.setup.variant).toBe('omaha-4');
    playOut(table);
    // Hand 2: seat 2 chooses and lets the time run out: the previous game again.
    table.startAttempt();
    expect(table.state.choosing?.chooser).toBe(2);
    expect(table.tick(CONFIG.keyWindowMs * 0 + 10_000).map((e) => e.type)).toEqual(['game-chosen']);
    table.deal();
    expect(table.state.hand?.state.setup.variant).toBe('omaha-4');
  });

  it('a voided attempt keeps its game', () => {
    const table = seated(games('sequence', ['omaha-4', 'texas']));
    table.deal({ reveal: ['bob'] });
    table.tick(CONFIG.keyWindowMs);
    table.deal();
    expect(table.state.hands[0]).toMatchObject({ variant: 'omaha-4' });
    expect(table.state.hands[0]?.voided).toHaveLength(1);
    // In dealer's choice the game once chosen survives the void: nobody chooses again.
    const choice = seated(games('dealers-choice', ['texas', 'omaha-4']));
    choice.startAttempt();
    choice.run({ type: 'choose-game', playerId: 'host', game: 'omaha-4' });
    choice.deal({ reveal: ['bob'] });
    choice.tick(CONFIG.keyWindowMs);
    expect(choice.state.choosing).toBeNull();
    choice.deal();
    expect(choice.state.hand?.state.setup.variant).toBe('omaha-4');
  });

  it('a two-board game is a bomb pot by default: three big blinds each, the hand starts on the flop', () => {
    const table = seated(games('sequence', ['omaha-4-double']));
    table.deal();
    const view = table.view('bob').hand;
    expect(table.state.hand?.state.setup.bombPot).toBe(6);
    expect(view).toMatchObject({ bombPot: 6, street: 'flop', variant: 'omaha-4-double' });
    expect(view?.boards).toHaveLength(2);
    expect(view?.boards.every((b) => b.length === 3)).toBe(true);
    const off = seated({ ...games('sequence', ['omaha-4-double']), bombPot: { enabled: false, bigBlinds: 3 } });
    off.deal();
    expect(off.state.hand?.state.setup.bombPot).toBeUndefined();
  });

  it('no game fits the table: no hand, and the table says so', () => {
    const table = seated(games('sequence', ['omaha-5-double']), 9, 100);
    expect(nextDue(table.state)).toBeNull();
    expect(table.view('host').noGame).toBe(true);
  });
});

describe('the pineapple discard', () => {
  function toDiscard(): Harness {
    const table = seated(games('sequence', ['pineapple']));
    table.deal();
    // Preflop: everyone calls or checks to the flop.
    while (table.state.hand?.state.phase === 'betting') {
      const legal = legalActions(table.state.hand.state);
      table.run({ type: 'act', playerId: idAt(table, legal?.seat as number), action: legal?.canCheck ? { type: 'check' } : { type: 'call' } });
    }
    return table;
  }

  it('everyone throws one card, in any order; a card not in the hand is refused', () => {
    const table = toDiscard();
    const hand = table.state.hand?.state;
    expect(hand?.phase).toBe('discard');
    expect(table.view('bob').hand).toMatchObject({ phase: 'discard', pending: [2, 3, 1] });
    const bob = hand?.seats.find((s) => s.seat === 2)?.hole ?? [];
    const notMine = hand?.seats.find((s) => s.seat === 3)?.hole[0] as number;
    expect(table.attempt({ type: 'act', playerId: 'bob', action: { type: 'discard', card: cardToString(notMine) } })).toMatchObject({
      ok: false,
      error: { code: 'refused' },
    });
    expect(table.attempt({ type: 'act', playerId: 'bob', action: { type: 'discard', card: 'Zz' } })).toMatchObject({ ok: false });
    table.run({ type: 'act', playerId: 'bob', action: { type: 'discard', card: cardToString(bob[1] as number) } });
    expect(table.view('bob').hand?.seats.find((s) => s.seat === 2)?.thrown).toBe(cardToString(bob[1] as number));
    expect(table.view('cat').hand?.seats.find((s) => s.seat === 2)?.thrown).toBeNull();
  });

  it('time runs out: the last card dealt goes, and it is not counted as a missed turn', () => {
    const table = toDiscard();
    const hole = table.state.hand?.state.seats.map((s) => [s.seat, s.hole[2]]) ?? [];
    expect(nextDue(table.state)).toEqual({ kind: 'tick', at: table.now + 15_000 });
    const events = table.tick(15_000);
    expect(events.every((e) => e.type === 'acted' && e.auto === true)).toBe(true);
    for (const [seat, last] of hole) expect(table.state.hand?.state.seats.find((s) => s.seat === seat)?.discarded).toBe(last);
    expect(table.state.players.every((p) => p.timeouts === 0)).toBe(true);
  });

  it('a missed discard neither counts as a missed turn nor wipes one out', () => {
    const table = seated(games('sequence', ['pineapple']));
    table.deal();
    // Preflop: the big blind lets the time run out and checks by timeout.
    while (table.state.hand?.state.phase === 'betting') {
      const legal = legalActions(table.state.hand.state);
      if (legal?.canCheck) table.tick(CONFIG.turnMs);
      else table.run({ type: 'act', playerId: idAt(table, legal?.seat as number), action: { type: 'call' } });
    }
    const missed = table.state.players.filter((p) => p.timeouts === 1).map((p) => p.playerId);
    expect(missed).toHaveLength(1);
    table.tick(15_000);
    expect(table.state.players.filter((p) => p.timeouts === 1).map((p) => p.playerId)).toEqual(missed);
  });

  it("nobody sees another player's thrown card, not even at the showdown", () => {
    const table = toDiscard();
    const thrown = new Map<number, number>();
    for (const seat of [...(table.state.hand?.state.pending ?? [])]) {
      const card = table.state.hand?.state.seats.find((s) => s.seat === seat)?.hole[0] as number;
      thrown.set(seat, card);
      table.run({ type: 'act', playerId: idAt(table, seat), action: { type: 'discard', card: cardToString(card) } });
    }
    playOut(table);
    expect(table.state.hand?.state.phase).toBe('complete');
    expect(table.state.hand?.state.result?.shown.length).toBeGreaterThan(0);
    for (const viewer of ['host', 'bob', 'cat']) {
      const view = table.view(viewer);
      const mine = view.you?.seat;
      for (const [seat, card] of thrown) {
        if (seat === mine) continue;
        expect(JSON.stringify(view)).not.toContain(`"${cardToString(card)}"`);
      }
      for (const seat of view.hand?.seats ?? []) {
        if (seat.seat !== mine && seat.cards !== null) expect(seat.cards).toHaveLength(2);
      }
    }
    // The record keeps what was thrown, for the reveal.
    expect(Object.keys(table.state.hands[0]?.discarded ?? {})).toHaveLength(3);
  });
});

describe('run it twice at the table', () => {
  function allIn(): Harness {
    const table = seated({ ...games('sequence', ['texas']), runItTwice: true }, 2, 100);
    table.deal();
    // Heads-up, button 1 posts the small blind and acts first: all in, called.
    table.run({ type: 'act', playerId: 'host', action: { type: 'raise', to: 100 } });
    table.run({ type: 'act', playerId: 'bob', action: { type: 'call' } });
    return table;
  }

  it('offered when nobody can bet; everyone agrees: a second run from the same deck', () => {
    const table = allIn();
    expect(table.view('bob').hand).toMatchObject({ phase: 'run-it-twice', runItTwice: { from: 'preflop', agreed: [] }, pending: [2, 1] });
    table.run({ type: 'act', playerId: 'bob', action: { type: 'run-it-twice', agree: true } });
    table.run({ type: 'act', playerId: 'host', action: { type: 'run-it-twice', agree: true } });
    const view = table.view('bob').hand;
    expect(view?.phase).toBe('complete');
    expect(view?.secondRun).toHaveLength(5);
    expect(view?.result?.pots[0]?.results).toHaveLength(2);
  });

  it('an answer that crossed a refusal is let go quietly', () => {
    const table = allIn();
    table.run({ type: 'act', playerId: 'bob', action: { type: 'run-it-twice', agree: false } });
    expect(table.state.hand?.state.phase).toBe('complete');
    expect(table.run({ type: 'act', playerId: 'host', action: { type: 'run-it-twice', agree: true } })).toEqual([]);
    // Anything else after the hand is still refused.
    expect(table.attempt({ type: 'act', playerId: 'host', action: { type: 'check' } })).toMatchObject({ ok: false, error: { code: 'not-in-hand' } });
  });

  it('no answer in time is a refusal: one run', () => {
    const table = allIn();
    table.run({ type: 'act', playerId: 'bob', action: { type: 'run-it-twice', agree: true } });
    expect(nextDue(table.state)).toMatchObject({ kind: 'tick' });
    const events = table.tick(15_000);
    expect(events).toMatchObject([{ type: 'acted', auto: true, action: { type: 'run-it-twice', agree: false } }]);
    expect(table.state.hand?.state.secondRun).toBeNull();
    expect(table.state.hand?.state.phase).toBe('complete');
  });

  it('a table that turned it off never offers it', () => {
    const table = seated(games('sequence', ['texas']), 2, 100);
    table.deal();
    table.run({ type: 'act', playerId: 'host', action: { type: 'raise', to: 100 } });
    table.run({ type: 'act', playerId: 'bob', action: { type: 'call' } });
    expect(table.state.hand?.state.phase).toBe('complete');
  });
});

describe('random games of every kind', () => {
  it('chips add up, the journal replays, the verifier accepts every hand, no thrown card leaks', async () => {
    const rand = mulberry32(5151);
    const table = seated({ ...games('sequence', [...VARIANT_IDS]), runItTwice: true }, 4, 300);
    const seen = new Set<string>();
    let guard = 0;
    let state: TableState = table.state;
    let checkedViews = 0;
    while (table.state.hands.length < 90 || (table.state.hand !== null && table.state.hand.state.phase !== 'complete')) {
      if ((guard += 1) > 50_000) throw new Error('stuck');
      const hand = table.state.hand?.state;
      if (hand !== undefined && hand.phase !== 'complete') {
        seen.add(`${hand.setup.variant}:${hand.phase}`);
        if (rand() < 0.03) {
          table.tick(30_000);
        } else if (hand.phase === 'discard') {
          const seat = hand.pending[Math.floor(rand() * hand.pending.length)] as number;
          const hole = hand.seats.find((s) => s.seat === seat)?.hole ?? [];
          table.run({ type: 'act', playerId: idAt(table, seat), action: { type: 'discard', card: cardToString(hole[Math.floor(rand() * 3)] as number) } });
        } else if (hand.phase === 'run-it-twice') {
          table.run({ type: 'act', playerId: idAt(table, hand.pending[0] as number), action: { type: 'run-it-twice', agree: rand() < 0.7 } });
        } else {
          const legal = legalActions(hand);
          if (legal === null) throw new Error('nobody to act');
          const r = rand();
          const action =
            legal.raise !== null && r < 0.3
              ? { type: 'raise' as const, to: rand() < 0.4 ? legal.raise.max : legal.raise.min }
              : legal.call > 0
                ? r < 0.45
                  ? { type: 'fold' as const }
                  : { type: 'call' as const }
                : { type: 'check' as const };
          table.run({ type: 'act', playerId: idAt(table, legal.seat), action });
        }
      } else {
        for (const p of table.state.players) if (p.away) table.run({ type: 'back', playerId: p.playerId });
        const due = nextDue(table.state);
        if (due === null) {
          // Top up the broke through new players' buy-ins: chips still add up to the buy-ins.
          const broke = table.state.players.filter((p) => p.seat !== null && p.stack === 0);
          if (broke.length === 0) throw new Error('nothing due');
          const free = [5, 6, 7, 8, 9].find((s) => !table.state.players.some((p) => p.seat === s));
          if (free === undefined) break;
          table.seat(`p${table.state.players.length}`, free, 300);
          continue;
        }
        table.now = Math.max(table.now, due.at);
        table.deal({ reveal: rand() < 0.04 ? [table.inAttempt()[0] as string] : [] });
        if (table.state.attempt !== null) table.tick(CONFIG.keyWindowMs);
      }
      // Every view after every step: nobody else's thrown card.
      for (const event of table.events.slice(state.seq)) state = apply(state, event);
      if (guard % 7 === 0) {
        for (const player of state.players) {
          const view = viewFor(state, player.playerId, new Set(), 0);
          for (const seat of state.hand?.state.seats ?? []) {
            if (seat.seat === player.seat || seat.discarded === null) continue;
            expect(JSON.stringify(view.hand)).not.toContain(`"${cardToString(seat.discarded)}"`);
            checkedViews += 1;
          }
        }
      }
    }
    for (const variant of VARIANT_IDS) expect(table.state.hands.filter((h) => h.variant === variant).length, variant).toBeGreaterThan(8);
    expect(seen.has('pineapple:discard')).toBe(true);
    expect([...seen].some((s) => s.endsWith(':run-it-twice'))).toBe(true);
    expect(table.state.hands.some((h) => h.secondRun !== null)).toBe(true);
    expect(checkedViews).toBeGreaterThan(50);
    expect(replayTable(table.events)).toEqual(table.state);
    const bought = table.events
      .filter((e): e is Extract<TableEvent, { type: 'seat-requested' }> => e.type === 'seat-requested')
      .reduce((sum, e) => sum + e.buyIn, 0);
    expect(table.state.players.reduce((sum, p) => sum + p.stack, 0)).toBe(bought);
    const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(table.state))));
    expect(report.problems).toEqual([]);
    expect(report.hands.filter((h) => !h.ok)).toEqual([]);
  }, 60_000);
});

describe('a game picked for eight is not dealt to nine (stage D8)', () => {
  // 5-2 serves eight at most. The ninth player comes back from Away after the game was picked: nothing may deal it to
  // nine — the deal threw, and the last player to reveal his key was put away for it.
  const nine = (mode: 'sequence' | 'dealers-choice', list: VariantId[]): Harness => {
    const table = seated(games(mode, list), 9);
    table.run({ type: 'away', playerId: 'ivy' });
    return table;
  };

  it('the button picks 5-2 while the ninth is away; he comes back: the button chooses again, from the games that fit', () => {
    const table = nine('dealers-choice', ['omaha-5-double', 'texas', 'omaha-4-double']);
    table.startAttempt();
    expect(table.state.choosing?.options).toEqual(['omaha-5-double', 'texas', 'omaha-4-double']);
    table.run({ type: 'back', playerId: 'ivy' });
    table.run({ type: 'choose-game', playerId: idAt(table, table.state.choosing?.chooser as number), game: 'omaha-5-double' });
    table.startAttempt();
    expect(table.state.attempt).toBeNull();
    expect(table.state.choosing?.options).toEqual(['texas', 'omaha-4-double']);
    table.run({ type: 'choose-game', playerId: idAt(table, table.state.choosing?.chooser as number), game: 'texas' });
    table.deal();
    expect(table.state.hand?.setup.variant).toBe('texas');
    expect(table.state.hand?.setup.players).toHaveLength(9);
    expect(replayTable(table.events)).toEqual(table.state);
  });

  it('an attempt at 5-2 is voided and the ninth comes back: the next game that fits; with none, no hand', () => {
    for (const [list, next] of [[['omaha-5-double', 'pineapple'], 'pineapple'], [['omaha-5-double'], null]] as Array<[VariantId[], VariantId | null]>) {
      const table = nine('sequence', list);
      table.startAttempt();
      expect(table.state.attempt?.variant).toBe('omaha-5-double');
      table.run({ type: 'back', playerId: 'ivy' });
      table.run({ type: 'restart' });
      expect(table.state.attempt).toBeNull();
      if (next === null) {
        expect(nextDue(table.state)).toBeNull();
        expect(table.view('host').noGame).toBe(true);
        // He goes away again: the game picked before is dealt after all.
        table.run({ type: 'away', playerId: 'ivy' });
      }
      table.deal();
      expect(table.state.hand?.setup.variant).toBe(next ?? 'omaha-5-double');
      expect(table.state.hand?.setup.players).toHaveLength(next === null ? 8 : 9);
      expect(replayTable(table.events)).toEqual(table.state);
    }
  });
});
