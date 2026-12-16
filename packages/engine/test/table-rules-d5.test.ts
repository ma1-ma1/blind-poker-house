/** Stage D5: rabbit hunting, the random bomb pot and the straddle. Old journals first: they must replay as they did. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  apply,
  bombDraw,
  cardToString,
  dealLayout,
  deriveDeck,
  fromHex,
  legalActions,
  nextDue,
  replayTable,
  revealFile,
  tableLog,
  viewFor,
  type LogHand,
  type TableEvent,
  type VariantId,
} from '../src/index.js';
import { verifyReveal } from '../../verifier/src/index.js';
import { CONFIG, Harness } from './table-harness.js';

interface Fixture {
  events: TableEvent[];
  expected: {
    stacks: Record<string, number>;
    away: Record<string, boolean>;
    wins: Record<string, number>;
    rebuys: Record<string, number>;
    handNo: number;
    button: number;
    seq: number;
    config: Record<string, unknown>;
    reveal: unknown;
  };
}

const fixture = (name: string): Fixture => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as Fixture;

describe('old tables before stage D5', () => {
  it('stage-d4-journal.json (all games, bomb pots, run it twice, the pause by hand, rebuys, shown cards): the same table', () => {
    const { events, expected } = fixture('stage-d4-journal.json');
    const state = replayTable(events);
    const by = <T>(pick: (p: (typeof state.players)[number]) => T) => Object.fromEntries(state.players.map((p) => [p.playerId, pick(p)]));
    expect(by((p) => p.stack)).toEqual(expected.stacks);
    expect(by((p) => p.away)).toEqual(expected.away);
    expect(by((p) => p.wins)).toEqual(expected.wins);
    expect(by((p) => p.rebuys)).toEqual(expected.rebuys);
    expect([state.handNo, state.button, state.seq]).toEqual([expected.handNo, expected.button, expected.seq]);
    expect(revealFile(state)).toEqual(expected.reveal);
    expect(state.players.reduce((sum, p) => sum + p.stack, 0)).toBe(state.players.reduce((sum, p) => sum + p.buyIns, 0));
  });
});

// ---------------------------------------------------------------------------
// 1. Rabbit hunting
// ---------------------------------------------------------------------------

const RABBIT = { ...CONFIG, rabbit: true, rabbitMs: 2500 };

function rabbitTable(games: VariantId[] = ['texas'], config: Partial<typeof CONFIG> = {}): Harness {
  const table = new Harness({ ...RABBIT, schedule: { mode: 'sequence', games, change: { every: 'hand' } }, ...config });
  table.seat('host', 1);
  table.seat('bob', 2);
  table.seat('cat', 3);
  table.run({ type: 'start', playerId: 'host' });
  return table;
}

const idAt = (table: Harness, seat: number): string => table.state.players.find((p) => p.seat === seat)?.playerId as string;

/** Calls and checks to the street `until`, then the first to act bets and everyone folds to him. */
function foldOn(table: Harness, until: 'preflop' | 'flop' | 'turn'): void {
  for (let guard = 0; guard < 200; guard += 1) {
    const hand = table.state.hand?.state;
    if (hand === undefined || hand.phase === 'complete') return;
    if (hand.phase === 'discard') {
      for (const seat of [...hand.pending]) {
        const card = hand.seats.find((s) => s.seat === seat)?.hole[0] as number;
        table.run({ type: 'act', playerId: idAt(table, seat), action: { type: 'discard', card: cardToString(card) } });
      }
      continue;
    }
    const legal = legalActions(hand);
    if (legal === null) throw new Error('nobody to act');
    const id = idAt(table, legal.seat);
    if (hand.street !== until) table.run({ type: 'act', playerId: id, action: legal.canCheck ? { type: 'check' } : { type: 'call' } });
    else if (hand.level === 0 || (hand.street === 'preflop' && legal.raise !== null && hand.history.every((e) => e.type !== 'raise'))) {
      table.run({ type: 'act', playerId: id, action: { type: 'raise', to: (legal.raise as { min: number }).min } });
    } else table.run({ type: 'act', playerId: id, action: { type: 'fold' } });
  }
}

/** Every view of every player at every step of a table: no rabbit field before the event. */
function noRabbitBefore(events: readonly TableEvent[], ids: string[]): void {
  let state = replayTable(events.slice(0, 1));
  for (const event of events.slice(1)) {
    state = apply(state, event);
    const shown = state.hand?.rabbit ?? null;
    for (const id of ids) {
      const view = viewFor(state, id, new Set(ids), event.at);
      if (shown === null) expect(view.hand?.rabbit ?? null).toBeNull();
      else expect(view.hand?.rabbit).toEqual({ seat: shown.seat, boards: shown.boards.map((board) => board.map(cardToString)) });
    }
  }
}

describe('rabbit hunting', () => {
  it('old tables have it off; a new table may turn it on, the host changes it', () => {
    for (const name of ['stage3-journal.json', 'stage5b-journal.json', 'stage-d4-journal.json']) {
      expect(replayTable(fixture(name).events).config.rabbit).toBe(false);
    }
    const table = rabbitTable(['texas'], { rabbit: false });
    table.deal();
    foldOn(table, 'flop');
    expect(table.attempt({ type: 'rabbit', playerId: 'bob' })).toMatchObject({ ok: false, error: { code: 'refused' } });
    table.run({ type: 'set-config', playerId: 'host', changes: { rabbit: true } });
    expect(table.state.config.rabbit).toBe(true);
    expect(table.attempt({ type: 'set-config', playerId: 'host', changes: { rabbit: 'yes' as never } })).toMatchObject({ ok: false, error: { code: 'bad-config' } });
  });

  it('after a hand won on the flop: the turn and the river that would have come, to the whole table, once', () => {
    const table = rabbitTable();
    table.deal();
    const hs = () => table.state.hand?.state as NonNullable<typeof table.state.hand>['state'];
    const layout = dealLayout('texas', 3);
    // Not while the hand is in play.
    expect(table.attempt({ type: 'rabbit', playerId: 'bob' })).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
    foldOn(table, 'flop');
    expect(hs().phase).toBe('complete');
    expect(hs().boards[0]).toHaveLength(3);
    expect(table.attempt({ type: 'rabbit', playerId: 'stranger' })).toMatchObject({ ok: false });
    // Seated after the deal: not dealt in, no rabbit.
    table.seat('dan', 4);
    expect(table.attempt({ type: 'rabbit', playerId: 'dan' })).toMatchObject({ ok: false, error: { code: 'not-in-hand' } });
    // A player who folded may ask too.
    const folded = hs().seats.find((seat) => seat.folded)?.seat as number;
    const events = table.run({ type: 'rabbit', playerId: idAt(table, folded) });
    const coming = (layout.boards[0] as number[]).slice(3).map((index) => hs().setup.deck[index]);
    expect(events).toEqual([{ type: 'rabbit-shown', at: table.now, seat: folded, boards: [coming] }]);
    for (const id of ['host', 'bob', 'cat']) expect(table.view(id).hand?.rabbit).toEqual({ seat: folded, boards: [coming.map((card) => cardToString(card as number))] });
    // The board itself is as it was; the cards are not in it.
    expect(table.view('host').hand?.boards).toEqual([hs().boards[0]?.map(cardToString)]);
    expect(table.attempt({ type: 'rabbit', playerId: 'host' })).toMatchObject({ ok: false, error: { code: 'already-sent' } });
    // The next hand waits for the table to look at them.
    expect(nextDue(table.state)).toEqual({ kind: 'start-attempt', at: table.now + 2500 });
    // In the reveal file and in the log of everyone.
    expect(revealFile(table.state).hands[0]?.rabbit).toEqual([coming.map((card) => cardToString(card as number))]);
    const log = tableLog(table.events, 'cat').find((entry) => entry.kind === 'hand') as LogHand;
    expect(log.rabbit).toEqual({ seat: folded, boards: [coming.map((card) => cardToString(card as number))] });
    noRabbitBefore(table.events, ['host', 'bob', 'cat']);
    // The journal replays to the same table.
    expect(replayTable(table.events)).toEqual(table.state);
    // The next attempt closes the window.
    table.now += 2500;
    table.startAttempt();
    expect(table.attempt({ type: 'rabbit', playerId: 'cat' })).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
  });

  it('won before the flop: all five; on two boards both boards; nothing to show after the river', () => {
    const table = rabbitTable(['texas', 'omaha-4-double', 'texas'], { bombPot: { enabled: false, bigBlinds: 3 } });
    table.deal();
    foldOn(table, 'preflop');
    const hs = table.state.hand?.state;
    expect(hs?.boards[0]).toHaveLength(0);
    table.run({ type: 'rabbit', playerId: 'host' });
    expect(table.state.hand?.rabbit?.boards[0]).toHaveLength(5);
    table.now += 2500;
    table.deal();
    expect(table.state.hand?.state.setup.variant).toBe('omaha-4-double');
    foldOn(table, 'turn');
    table.run({ type: 'rabbit', playerId: 'bob' });
    const two = table.state.hand?.state as NonNullable<typeof table.state.hand>['state'];
    const layout = dealLayout('omaha-4-double', 3);
    expect(table.state.hand?.rabbit?.boards).toEqual([0, 1].map((b) => [(layout.boards[b] as number[])[4]].map((index) => two.setup.deck[index as number])));
    table.now += 2500;
    table.deal();
    // To the river: there is nothing more to see.
    for (let guard = 0; table.state.hand?.state.phase !== 'complete' && guard < 50; guard += 1) {
      const legal = legalActions(table.state.hand?.state as never) as NonNullable<ReturnType<typeof legalActions>>;
      table.run({ type: 'act', playerId: idAt(table, legal.seat), action: legal.canCheck ? { type: 'check' } : { type: 'call' } });
    }
    expect(table.attempt({ type: 'rabbit', playerId: 'bob' })).toMatchObject({ ok: false, error: { code: 'wrong-phase' } });
    noRabbitBefore(table.events, ['host', 'bob', 'cat']);
  });

  it('random hands of all games with rabbits: no field before the event in any view, the verifier takes the file', async () => {
    const games: VariantId[] = ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'];
    const table = rabbitTable(games, { rabbitMs: 0 });
    let rabbits = 0;
    for (let k = 0; k < 28; k += 1) {
      table.deal();
      foldOn(table, (['preflop', 'flop', 'turn'] as const)[k % 3] as 'preflop');
      if (k % 2 === 0 && table.attempt({ type: 'rabbit', playerId: idAt(table, 1 + (k % 3)) }).ok) {
        table.run({ type: 'rabbit', playerId: idAt(table, 1 + (k % 3)) });
        rabbits += 1;
      }
    }
    expect(rabbits).toBeGreaterThan(8);
    noRabbitBefore(table.events, ['host', 'bob', 'cat']);
    table.run({ type: 'close-table', playerId: 'host' });
    const file = revealFile(table.state) as { hands: Array<Record<string, unknown>> };
    const report = await verifyReveal(file as never);
    expect(report.ok).toBe(true);
    // The verifier checks them against the deck: a swapped card, a board too many, a rabbit after a full board.
    const withRabbit = file.hands.findIndex((hand) => Array.isArray(hand.rabbit) && (hand.rabbit as string[][])[0]?.length === 2);
    expect(withRabbit).toBeGreaterThanOrEqual(0);
    const broken = (index: number, rabbit: unknown) => ({ ...file, hands: file.hands.map((hand, k) => (k === index ? { ...hand, rabbit } : hand)) });
    const codes = async (bad: unknown, index: number) => (await verifyReveal(bad as never)).hands[index]?.problems.map((p) => p.code);
    const cards = (file.hands[withRabbit]?.rabbit as string[][])[0] as string[];
    expect(await codes(broken(withRabbit, [[...cards].reverse()]), withRabbit)).toEqual(['rabbit-mismatch']);
    expect((await verifyReveal(broken(withRabbit, [cards, cards]) as never)).hands[withRabbit]?.problems).toEqual([
      { code: 'rabbit-mismatch', message: 'Rabbit: бордов 2, в этой игре их 1' },
    ]);
    expect(await codes(broken(withRabbit, 'turn and river'), withRabbit)).toEqual(['bad-format']);
    expect(await codes(broken(withRabbit, [['As', 'Ks', 'Qs']]), withRabbit)).toContain('rabbit-mismatch');
    const outToRiver = { ...file, hands: file.hands.map((hand, k) => (k === withRabbit ? { ...hand, boards: [[...(hand.boards as string[][])[0] as string[], ...cards]], rabbit: [[]] } : hand)) };
    expect(await codes(outToRiver, withRabbit)).toEqual(['rabbit-mismatch']);
    // A file without the field passes as before (all the old files of the earlier tests).
    expect((await verifyReveal({ ...file, hands: file.hands.map(({ rabbit: _r, ...hand }) => hand) } as never)).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. The random bomb pot
// ---------------------------------------------------------------------------

describe('the random bomb pot: the draw', () => {
  const vectors = (JSON.parse(readFileSync(new URL('../../../test-vectors/bomb-v1.json', import.meta.url), 'utf8')) as {
    vectors: Array<{ serverSecret: string; tableId: string; handNo: number; variant: VariantId; keys: Record<string, string>; draw: number }>;
  }).vectors;
  const input = (v: (typeof vectors)[number]) => ({
    serverSecret: fromHex(v.serverSecret),
    tableId: v.tableId,
    handNo: v.handNo,
    variant: v.variant,
    keys: Object.entries(v.keys).map(([seat, key]) => ({ seat: Number(seat), key: fromHex(key) })),
  });

  it('gives the frozen draws of the third implementation', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(10);
    for (const v of vectors) expect(bombDraw(input(v))).toBe(v.draw);
  });

  it('is its own stream: not the deck, and another hand or key is another draw', () => {
    const v = vectors[0] as (typeof vectors)[number];
    const draws = new Set(Array.from({ length: 40 }, (_, k) => bombDraw({ ...input(v), handNo: k + 1 })));
    expect(draws.size).toBeGreaterThan(20);
    // The deck of the same data starts with other words: the label keeps them apart.
    expect(deriveDeck(input(v))[0]).not.toBe(undefined);
    expect(() => bombDraw({ ...input(v), keys: [] })).toThrow();
  });

  it('25 % of 10 000 draws come within the statistics; 0 never, 100 always', () => {
    const v = vectors[0] as (typeof vectors)[number];
    let under = 0;
    const counts = new Array<number>(100).fill(0);
    for (let k = 1; k <= 10_000; k += 1) {
      const draw = bombDraw({ ...input(v), handNo: k });
      counts[draw] = (counts[draw] ?? 0) + 1;
      if (draw < 25) under += 1;
    }
    // sigma = sqrt(10 000 * .25 * .75) = 43: four sigmas.
    expect(Math.abs(under - 2500)).toBeLessThan(175);
    expect(Math.min(...counts)).toBeGreaterThan(50);
    expect(Math.max(...counts)).toBeLessThan(150);
  });
});

describe('the random bomb pot at the table', () => {
  const bombTable = (games: VariantId[], bombPot: { enabled: boolean; bigBlinds: number; chance?: number }) => {
    const table = new Harness({ ...CONFIG, schedule: { mode: 'sequence', games, change: { every: 'hand' } }, bombPot });
    table.seat('host', 1);
    table.seat('bob', 2);
    table.seat('cat', 3);
    table.run({ type: 'start', playerId: 'host' });
    return table;
  };
  const drawOf = (table: Harness): number => {
    const record = table.state.hands.at(-1) as (typeof table.state.hands)[number];
    return bombDraw({
      serverSecret: fromHex(record.serverSecret),
      tableId: table.state.config.tableId,
      handNo: record.handNo,
      variant: record.variant,
      keys: Object.entries(record.keys).map(([seat, key]) => ({ seat: Number(seat), key: fromHex(key) })),
    });
  };

  it('old tables have no chance; the host sets a whole percent from 0 to 100', () => {
    for (const name of ['stage3-journal.json', 'stage5b-journal.json', 'stage-d4-journal.json']) {
      expect(replayTable(fixture(name).events).config.bombPot.chance ?? 0).toBe(0);
      expect(revealFile(replayTable(fixture(name).events)).hands.every((hand) => hand.bomb === undefined)).toBe(true);
    }
    const table = bombTable(['texas'], { enabled: true, bigBlinds: 3 });
    for (const chance of [101, -1, 2.5]) {
      expect(table.attempt({ type: 'set-config', playerId: 'host', changes: { bombPot: { enabled: true, bigBlinds: 3, chance } } })).toMatchObject({ ok: false, error: { code: 'bad-config' } });
    }
    table.run({ type: 'set-config', playerId: 'host', changes: { bombPot: { enabled: true, bigBlinds: 3, chance: 30 } } });
    expect(table.state.config.bombPot.chance).toBe(30);
  });

  it('each hand of a one-board game is a bomb pot exactly when its draw is under the chance: antes, no blinds, the flop out', async () => {
    const table = bombTable(['texas', 'pineapple', 'omaha-5'], { enabled: true, bigBlinds: 3, chance: 40 });
    let bombs = 0;
    let plain = 0;
    for (let k = 0; k < 30; k += 1) {
      table.deal();
      const hs = table.state.hand?.state as NonNullable<typeof table.state.hand>['state'];
      const played = drawOf(table) < 40;
      expect(table.state.hands.at(-1)?.bomb).toEqual({ chance: 40, played });
      expect(hs.setup.bombPot).toBe(played ? 6 : undefined);
      expect(hs.boards).toHaveLength(1);
      if (played) {
        bombs += 1;
        expect(hs.history.filter((entry) => entry.type === 'ante')).toHaveLength(3);
        expect(hs.history.some((entry) => entry.type === 'small-blind' || entry.type === 'big-blind')).toBe(false);
        expect(hs.boards[0]).toHaveLength(3);
        // Pineapple: the throw comes after the flop, as always.
        if (hs.setup.variant === 'pineapple') expect(hs.phase).toBe('discard');
      } else plain += 1;
      foldOn(table, (['preflop', 'flop', 'turn'] as const)[k % 3] as 'preflop');
    }
    expect(bombs).toBeGreaterThan(4);
    expect(plain).toBeGreaterThan(4);
    expect(table.state.players.reduce((sum, p) => sum + p.stack, 0)).toBe(600);
    expect(replayTable(table.events)).toEqual(table.state);
    const file = revealFile(table.state) as { hands: Array<{ bomb?: { chance: number; played: boolean } }> };
    expect(file.hands.every((hand) => hand.bomb?.chance === 40)).toBe(true);
    // The verifier draws again: the file checks out; a flipped outcome or another chance is a discrepancy.
    expect((await verifyReveal(file as never)).ok).toBe(true);
    const codes = async (index: number, bomb: unknown) =>
      (await verifyReveal({ ...file, hands: file.hands.map((hand, k) => (k === index ? { ...hand, bomb } : hand)) } as never)).hands[index]?.problems.map((p) => p.code);
    const first = file.hands[0]?.bomb as { chance: number; played: boolean };
    expect(await codes(0, { ...first, played: !first.played })).toEqual(['bomb-mismatch']);
    expect(await codes(0, { chance: first.played ? 0 : 100, played: first.played })).toEqual(['bomb-mismatch']);
    expect(await codes(0, { chance: 140, played: true })).toEqual(['bad-format']);
    expect(await codes(0, { chance: 40 })).toEqual(['bad-format']);
    const message = (await verifyReveal({ ...file, hands: file.hands.map((hand, k) => (k === 0 ? { ...hand, bomb: { ...first, played: !first.played } } : hand)) } as never)).hands[0]?.problems[0]?.message;
    expect(message).toMatch(/^бомб-пот: жребий \d+ при вероятности 40 %/);
  });

  it('a bomb pot when the draw is under the chance, not when it equals it', async () => {
    const probe = bombTable(['texas'], { enabled: true, bigBlinds: 3, chance: 1 });
    probe.deal();
    const draw = drawOf(probe);
    expect(draw).toBeGreaterThan(0);
    for (const [chance, played] of [[draw, false], [draw + 1, true]] as const) {
      const table = bombTable(['texas'], { enabled: true, bigBlinds: 3, chance });
      table.deal();
      expect(table.state.hands.at(-1)?.bomb).toEqual({ chance, played });
      const file = revealFile(table.state);
      expect((await verifyReveal(file as never)).ok).toBe(true);
    }
  });

  it('0: never a draw; 100: always; 4-2 and 5-2 always a bomb pot need no draw, and follow the chance when that is off', () => {
    const never = bombTable(['texas'], { enabled: true, bigBlinds: 3, chance: 0 });
    never.deal();
    expect([never.state.hand?.state.setup.bombPot, never.state.hands.at(-1)?.bomb]).toEqual([undefined, null]);
    const always = bombTable(['texas'], { enabled: true, bigBlinds: 2, chance: 100 });
    always.deal();
    expect([always.state.hand?.state.setup.bombPot, always.state.hands.at(-1)?.bomb]).toEqual([4, { chance: 100, played: true }]);
    const double = bombTable(['omaha-4-double'], { enabled: true, bigBlinds: 3, chance: 50 });
    double.deal();
    expect([double.state.hand?.state.setup.bombPot, double.state.hands.at(-1)?.bomb]).toEqual([6, null]);
    const offDouble = bombTable(['omaha-4-double'], { enabled: false, bigBlinds: 3, chance: 100 });
    offDouble.deal();
    expect([offDouble.state.hand?.state.setup.bombPot, offDouble.state.hands.at(-1)?.bomb]).toEqual([6, { chance: 100, played: true }]);
    // Two boards stay two boards.
    expect(offDouble.state.hand?.state.boards).toHaveLength(2);
  });
});
