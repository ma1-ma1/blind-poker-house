import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { replayTable, revealFile } from '@bph/engine';
import { verifyReveal } from '@bph/verifier';
import type { ProgramClient } from './client.js';
import { openTable, startServer, type Running } from './helpers.js';

const servers: Running[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.app.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('no such table');
  return value;
}

async function start(dbPath: string, pauseMs = 0): Promise<Running> {
  const server = await startServer({ dbPath, timing: { keyWindowMs: 500, turnMs: 60_000, pauseMs, runoutStepMs: 0 } });
  servers.push(server);
  return server;
}

async function reconnect(clients: ProgramClient[], base: string): Promise<void> {
  for (const client of clients) {
    client.base = base;
    await client.connect();
  }
}

describe('V4: the server restarts', () => {
  it('in the middle of a hand: the table comes back from the journal and the hand is played out with the same cards', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bph-restart-'));
    dirs.push(dir);
    const dbPath = join(dir, 'bph.db');
    const first = await start(dbPath);
    const { tableId, clients } = await openTable(first.base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 5000 }, [
      { nick: 'Bob', pin: '2222', seat: 4, buyIn: 5000 },
      { nick: 'Cat', pin: '3333', seat: 6, buyIn: 5000 },
    ]);
    const midHand = (view: { hand: { handNo: number; street: string; phase: string } | null }): boolean =>
      view.hand !== null && view.hand.handNo >= 3 && view.hand.street === 'flop' && view.hand.phase === 'betting';
    for (const client of clients) client.behaviour.stopAt = midHand;
    const host = clients[0] as ProgramClient;
    const before = await host.waitFor(midHand, 'a hand on the flop', 60_000);
    const handNo = before.hand?.handNo as number;
    const seen = clients.map((client) => client.view?.hand?.seats.find((seat) => seat.seat === client.view?.you?.seat)?.cards);
    const board = before.hand?.boards;
    const stateBefore = must(first.app.tables.stateOf(tableId));

    // The server goes away and a new one starts on the same database.
    await first.app.close();
    servers.splice(servers.indexOf(first), 1);
    const second = await start(dbPath);
    const restored = must(second.app.tables.stateOf(tableId));
    // The same table, with the turn's clock started again for the player to act.
    expect(second.app.tables.journal(tableId).at(-1)).toMatchObject({ type: 'restarted' });
    expect(restored.hand?.state).toEqual(stateBefore.hand?.state);
    expect(restored.players).toEqual(stateBefore.players);
    expect(restored.hands).toEqual(stateBefore.hands);
    expect(restored.hand?.turnDeadline).toBeGreaterThanOrEqual(stateBefore.hand?.turnDeadline as number);
    expect(replayTable(second.app.tables.journal(tableId))).toEqual(restored);

    await reconnect(clients, second.base);
    const after = await host.waitFor((view) => view.hand?.handNo === handNo, 'the hand back');
    expect(after.hand?.boards).toEqual(board);
    clients.forEach((client, k) => {
      expect(client.view?.hand?.seats.find((seat) => seat.seat === client.view?.you?.seat)?.cards).toEqual(seen[k]);
    });

    for (const client of clients) {
      client.behaviour.stopAt = undefined;
      client.poke();
    }
    await host.waitFor((view) => view.handsPlayed > handNo, 'the next hand');
    const state = must(second.app.tables.stateOf(tableId));
    const record = state.hands.find((entry) => entry.handNo === handNo);
    expect(record?.boards[0]?.slice(0, 3)).toEqual(stateBefore.hands.find((entry) => entry.handNo === handNo)?.boards[0]);
    for (const client of clients) client.behaviour.act = false;
    const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(state))));
    expect(report.hands.filter((hand) => !hand.ok)).toEqual([]);
  });

  it('for longer than a turn: nobody is folded for the time the server was away', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bph-restart-'));
    dirs.push(dir);
    const dbPath = join(dir, 'bph.db');
    const timing = { keyWindowMs: 500, turnMs: 25_000, pauseMs: 0, runoutStepMs: 0 };
    const first = await startServer({ dbPath, timing });
    servers.push(first);
    const { tableId, clients } = await openTable(first.base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 5000 }, [
      { nick: 'Bob', pin: '2222', seat: 4, buyIn: 5000 },
      { nick: 'Cat', pin: '3333', seat: 6, buyIn: 5000 },
    ]);
    const facingBlinds = (view: { hand: { phase: string; toAct: number | null; street: string } | null }): boolean =>
      view.hand !== null && view.hand.phase === 'betting' && view.hand.toAct !== null && view.hand.street === 'preflop';
    for (const client of clients) client.behaviour.stopAt = facingBlinds;
    const host = clients[0] as ProgramClient;
    const before = await host.waitFor(facingBlinds, 'a player to act', 30_000);
    const toAct = before.hand?.toAct as number;
    const handNo = before.hand?.handNo as number;

    await first.app.close();
    servers.splice(servers.indexOf(first), 1);
    // The server is back two minutes later: the turn of 25 seconds ran out long ago.
    const later = (): number => Date.now() + 120_000;
    const second = await startServer({ dbPath, timing, now: later });
    servers.push(second);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const restored = must(second.app.tables.stateOf(tableId));
    expect(second.app.tables.journal(tableId).filter((event) => event.type === 'acted' && event.timeout === true)).toEqual([]);
    expect(restored.hand?.state.toAct).toBe(toAct);
    expect(restored.hand?.state.seats.every((seat) => !seat.folded)).toBe(true);
    expect(restored.players.every((player) => player.timeouts === 0 && !player.away)).toBe(true);
    expect((restored.hand?.turnDeadline as number) - later()).toBeGreaterThan(20_000);

    // The players come back and play the hand out.
    await reconnect(clients, second.base);
    for (const client of clients) {
      client.behaviour.stopAt = undefined;
      client.poke();
    }
    await host.waitFor((view) => view.handsPlayed > handNo, 'the next hand');
    for (const client of clients) client.behaviour.act = false;
  });

  it('in the middle of an attempt: the attempt is voided, nobody is put away, the hand is dealt again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bph-restart-'));
    dirs.push(dir);
    const dbPath = join(dir, 'bph.db');
    const first = await start(dbPath);
    const { tableId, clients } = await openTable(
      first.base,
      { nick: 'Alice', pin: '1111', seat: 1, buyIn: 500 },
      [{ nick: 'Bob', pin: '2222', seat: 2, buyIn: 500 }],
      {},
      false,
    );
    const host = clients[0] as ProgramClient;
    for (const client of clients) {
      client.behaviour.reveal = false;
      client.behaviour.act = false;
    }
    host.send({ type: 'start' });
    await host.waitFor((view) => view.attempt?.phase === 'reveal', 'the fixed set');

    await first.app.close();
    servers.splice(servers.indexOf(first), 1);
    const second = await start(dbPath);
    const restored = must(second.app.tables.stateOf(tableId));
    expect(restored.attempt).toBeNull();
    expect(restored.voided).toHaveLength(1);
    expect(restored.voided[0]?.reason).toBe('restart');
    expect(restored.players.every((player) => !player.away)).toBe(true);

    for (const client of clients) client.behaviour.reveal = true;
    await reconnect(clients, second.base);
    await host.waitFor((view) => view.hand !== null, 'a hand');
    const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(must(second.app.tables.stateOf(tableId))))));
    expect(report.hands[0]).toMatchObject({ ok: true, voidedAttempts: 1 });
  });

  it('in the pause between hands: the next hand starts by itself', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bph-restart-'));
    dirs.push(dir);
    const dbPath = join(dir, 'bph.db');
    const first = await start(dbPath, 1500);
    const { clients } = await openTable(first.base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 500 }, [
      { nick: 'Bob', pin: '2222', seat: 2, buyIn: 500 },
    ]);
    const host = clients[0] as ProgramClient;
    await host.waitFor((view) => view.hand?.phase === 'complete', 'the end of the first hand');
    await first.app.close();
    servers.splice(servers.indexOf(first), 1);
    const second = await start(dbPath, 1500);
    await reconnect(clients, second.base);
    await host.waitFor((view) => (view.hand?.handNo ?? 0) >= 2, 'the second hand', 10_000);
  });
});
