import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { replayTable, revealFile, type TableEvent, type TableState } from '@bph/engine';
import { verifyReveal } from '@bph/verifier';
import { buildApp } from '../src/app.js';
import { Store } from '../src/store.js';
import { ProgramClient, post } from './client.js';
import { OWNER, openTable, startServer, type Running } from './helpers.js';

const FAST = { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0, choiceMs: 60_000, discardMs: 60_000, runItTwiceMs: 60_000, rebuyMs: 300, hostAwayMs: 400 };

let running: Running | null = null;
afterEach(async () => {
  await running?.app.close();
  running = null;
});

const three = (base: string, buyIn = 200) =>
  openTable(base, { nick: 'Alice', pin: '1111', seat: 1, buyIn }, [
    { nick: 'Bob', pin: '2222', seat: 2, buyIn },
    { nick: 'Cat', pin: '3333', seat: 3, buyIn },
  ], { buyIn }, false);

const hostOf = (view: ProgramClient['view']) => view?.players.find((p) => p.host)?.nick;

describe('the host over the network', () => {
  it('takes a player off his seat: the stack waits, he is back when the host seats him', async () => {
    running = await startServer({ timing: FAST });
    const { clients } = await three(running.base);
    const [alice, bob, cat] = clients as [ProgramClient, ProgramClient, ProgramClient];
    cat.send({ type: 'unseat', playerId: bob.playerId });
    await cat.waitFor(() => cat.errors.some((e) => e.code === 'not-host'), 'not the host');
    alice.send({ type: 'unseat', playerId: bob.playerId });
    await bob.waitFor((view) => view.you?.seat === null && view.you.benched === true && view.you.stack === 200, 'off his seat');
    bob.send({ type: 'request-seat', seat: 5, buyIn: 1 });
    await alice.waitFor((view) => view.players.some((p) => p.nick === 'Bob' && p.request?.seat === 5 && p.request.buyIn === 200), 'asks to come back');
    alice.send({ type: 'approve', playerId: bob.playerId });
    await bob.waitFor((view) => view.you?.seat === 5 && view.you.benched === false && view.you.stack === 200 && view.you.buyIns === 200, 'back');
  });

  it('resets a pin: the player chooses a new one, the old one no longer opens the table', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await three(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    const bobId = bob.playerId;
    bob.send({ type: 'reset-pin', playerId: bobId });
    await bob.waitFor(() => bob.errors.some((e) => e.code === 'not-owner'), 'not the creator of the table');
    alice.send({ type: 'reset-pin', playerId: bobId });
    await alice.waitFor((view) => view.seq > 0 && running?.app.tables.journal(tableId).some((e) => e.type === 'pin-reset') === true, 'pin reset');
    const fresh = await post(running.base, `/api/tables/${tableId}/join`, { nick: 'Bob', pin: '9876' });
    expect(fresh.status).toBe(200);
    expect(fresh.json.playerId).toBe(bobId);
    expect((await post(running.base, `/api/tables/${tableId}/join`, { nick: 'Bob', pin: '2222' })).status).toBe(401);
    expect((await post(running.base, `/api/tables/${tableId}/join`, { nick: 'Bob', pin: '9876' })).status).toBe(200);
  });

  it('a temporary host cannot take a seat over: the pin of a player is reset by the creator of the table alone', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await three(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    // The creator is out of touch: the host's right goes to Bob.
    alice.disconnect();
    await bob.waitFor((view) => hostOf(view) === 'Bob', 'Bob is the host');
    bob.send({ type: 'reset-pin', playerId: alice.playerId });
    await bob.waitFor(() => bob.errors.some((e) => e.code === 'not-owner'), 'the refusal');
    expect(running.app.tables.journal(tableId).some((e) => e.type === 'pin-reset')).toBe(false);
    // Alice's nick still needs Alice's pin.
    expect((await post(running.base, `/api/tables/${tableId}/join`, { nick: 'Alice', pin: '9876' })).status).toBe(401);
    expect((await post(running.base, `/api/tables/${tableId}/join`, { nick: 'Alice', pin: '1111' })).status).toBe(200);
  });

  it('out of touch: the right goes to the next player in touch, and back when the host returns', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await three(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    expect(hostOf(bob.view)).toBe('Alice');
    alice.disconnect();
    await bob.waitFor((view) => hostOf(view) === 'Bob', 'Bob is the host', 5000);
    const journal = running.app.tables.journal(tableId);
    expect(journal.at(-1)).toMatchObject({ type: 'host-changed', reason: 'offline' });
    const back = new ProgramClient(running.base, tableId, 'Alice', '1111', 9);
    back.token = alice.token;
    back.playerId = alice.playerId;
    await back.connect();
    await bob.waitFor((view) => hostOf(view) === 'Alice', 'Alice is back', 5000);
    back.disconnect();
  });

  it('a vote: two of three in touch elect a temporary host', async () => {
    running = await startServer({ timing: FAST });
    const { clients } = await three(running.base);
    const [alice, bob, cat] = clients as [ProgramClient, ProgramClient, ProgramClient];
    bob.send({ type: 'vote-host', playerId: cat.playerId });
    await alice.waitFor((view) => view.votes[cat.playerId] === 1, 'one vote');
    expect(hostOf(alice.view)).toBe('Alice');
    cat.send({ type: 'vote-host', playerId: cat.playerId });
    await alice.waitFor((view) => hostOf(view) === 'Cat', 'Cat is the host');
  });

  it('settings from the host apply with the next hand', async () => {
    running = await startServer({ timing: FAST });
    const { clients } = await three(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    bob.send({ type: 'set-config', changes: { smallBlind: 5, bigBlind: 10 } });
    await bob.waitFor(() => bob.errors.some((e) => e.code === 'not-host'), 'not the host');
    alice.send({ type: 'set-config', changes: { smallBlind: 5, bigBlind: 10, schedule: { mode: 'sequence', games: ['omaha-4'], change: { every: 'hand' } } } });
    await bob.waitFor((view) => view.config.bigBlind === 10, 'new blinds');
    alice.send({ type: 'start' });
    await bob.waitFor((view) => view.hand !== null && view.hand.bigBlind === 10 && view.hand.variant === 'omaha-4', 'a hand of omaha at 5/10');
  });
});

describe('chips at the table over the network', () => {
  it('time for 10 chips and rebuys: the chips add up to the buy-ins, every hand checks out (P13)', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await openTable(
      running.base,
      { nick: 'Alice', pin: '1111', seat: 1, buyIn: 40 },
      [
        { nick: 'Bob', pin: '2222', seat: 2, buyIn: 40 },
        { nick: 'Cat', pin: '3333', seat: 3, buyIn: 40 },
      ],
      { buyIn: 40 },
    );
    for (const client of clients) {
      client.behaviour.buyTime = 0.1;
      client.behaviour.rebuy = 40;
      client.behaviour.allIn = 0.15;
    }
    (clients[0] as ProgramClient).behaviour.approve = true;
    const host = clients[0] as ProgramClient;
    await host.waitFor((view) => view.handsPlayed >= 80 && view.hand?.phase === 'complete', '80 hands', 90_000);
    for (const client of clients) client.behaviour.act = false;
    const state = running.app.tables.stateOf(tableId) as TableState;
    const total = state.players.reduce((sum, p) => sum + p.stack + p.pending, 0);
    expect(total).toBe(state.players.reduce((sum, p) => sum + p.buyIns, 0));
    const journal = running.app.tables.journal(tableId);
    expect(journal.filter((e) => e.type === 'time-bought').length).toBeGreaterThan(5);
    expect(journal.filter((e) => e.type === 'rebought').length).toBeGreaterThan(2);
    expect(clients.reduce((sum, c) => sum + c.timesBought, 0)).toBeGreaterThan(5);
    // The 10 chips are in the pot a player sees.
    expect(clients.some((c) => c.frames.some((frame) => /"dead":[1-9]/.test(frame)))).toBe(true);
    const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(state))));
    expect(report.hands.filter((h) => !h.ok)).toEqual([]);
    expect(clients.flatMap((c) => c.errors)).toEqual([]);
  }, 120_000);

  it('leaving the seat and coming back with the same stack over the network', async () => {
    running = await startServer({ timing: FAST });
    const { clients } = await three(running.base);
    const cat = clients[2] as ProgramClient;
    cat.send({ type: 'leave-seat' });
    await cat.waitFor((view) => view.you?.left === true && view.you.seat === null, 'cat left');
    cat.send({ type: 'request-seat', seat: 6, buyIn: 1 });
    await cat.waitFor((view) => view.you?.seat === 6 && view.you.stack === 200 && view.you.left === false, 'cat is back');
  });
});

describe('old tables on the new server', () => {
  it('a stage 5b journal in the database: restored as it was, the time and rebuy rules of old tables', async () => {
    const fixture = JSON.parse(readFileSync(new URL('../../engine/test/fixtures/stage5b-journal.json', import.meta.url), 'utf8')) as {
      events: TableEvent[];
      expected: { stacks: Record<string, number>; reveal: unknown };
    };
    const dir = mkdtempSync(join(tmpdir(), 'bph-old-'));
    const dbPath = join(dir, 'old.db');
    const store = new Store(dbPath);
    const tableId = (fixture.events[0] as Extract<TableEvent, { type: 'table-created' }>).config.tableId;
    store.append(tableId, 1, fixture.events);
    store.close();
    const app = await buildApp({ dbPath, ownerCode: OWNER, timing: FAST });
    try {
      const state = app.tables.stateOf(tableId) as TableState;
      const replayed = replayTable(fixture.events);
      expect(Object.fromEntries(state.players.map((p) => [p.playerId, p.stack]))).toEqual(fixture.expected.stacks);
      expect(revealFile(state)).toEqual(revealFile(replayed));
      expect(state.config.rebuyMs).toBe(0);
    } finally {
      await app.close();
    }
  });
});
