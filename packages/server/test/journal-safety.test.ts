/**
 * The journal and the table never part (stage 9). An event the table cannot apply is not written: once it is in
 * the journal the table cannot be replayed, and a server that cannot replay one table must still bring up the rest.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { replayTable, type TableEvent } from '@bph/engine';
import type { ProgramClient } from './client.js';
import { openTable, startServer, type Running } from './helpers.js';

const servers: Running[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.app.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function database(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bph-journal-'));
  dirs.push(dir);
  return join(dir, 'bph.db');
}

async function start(dbPath: string): Promise<Running> {
  const server = await startServer({ dbPath, timing: { keyWindowMs: 400, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0 }, logger: false });
  servers.push(server);
  return server;
}

async function stop(server: Running): Promise<void> {
  await server.app.close();
  servers.splice(servers.indexOf(server), 1);
}

/** Writes an event straight into the journal, as an older or a damaged journal could hold it. */
function inject(dbPath: string, tableId: string, event: TableEvent): void {
  const db = new Database(dbPath);
  const { seq } = db.prepare('SELECT MAX(seq) AS seq FROM events WHERE table_id = ?').get(tableId) as { seq: number };
  db.prepare('INSERT INTO events (table_id, seq, at, type, data) VALUES (?, ?, ?, ?, ?)').run(tableId, seq + 1, event.at, event.type, JSON.stringify(event));
  db.close();
}

const seats = [
  { nick: 'Alice', pin: '1111', seat: 1, buyIn: 500 },
  [{ nick: 'Bob', pin: '2222', seat: 2, buyIn: 500 }],
] as const;

describe('the journal holds only what the table could apply', () => {
  it('a deal that throws is not written: the table stays as it was and comes back after a restart', async () => {
    const dbPath = database();
    const first = await start(dbPath);
    const { tableId, clients } = await openTable(first.base, seats[0], [...seats[1]], {}, false);
    await stop(first);
    // A bomb no hand can be dealt with, as a journal written before the limits could hold it.
    inject(dbPath, tableId, { type: 'config-changed', at: Date.now(), by: clients[0]?.playerId as string, changes: { bombPot: { enabled: true, bigBlinds: Number.MAX_SAFE_INTEGER, chance: 100 } } });

    const second = await start(dbPath);
    for (const client of clients) {
      client.base = second.base;
      await client.connect();
    }
    const host = clients[0] as ProgramClient;
    await host.waitFor((view) => view.config.bombPot.bigBlinds === Number.MAX_SAFE_INTEGER, 'the table back');
    host.send({ type: 'start' });
    // The last key would deal the hand; the deal throws.
    for (let waited = 0; !clients.some((client) => client.errors.some((error) => error.code === 'server-error')); waited += 20) {
      if (waited > 10_000) throw new Error('no refusal');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const journal = second.app.tables.journal(tableId);
    expect(journal.some((event) => event.type === 'hand-dealt')).toBe(false);
    // Every event in the journal is one the table took: it replays to the table the server holds.
    expect(replayTable(journal)).toEqual(second.app.tables.stateOf(tableId));
    for (const client of clients) client.behaviour = { commit: false, reveal: false, act: false };
    await stop(second);

    const third = await start(dbPath);
    expect(third.app.tables.stateOf(tableId)).toBeDefined();
    expect((await fetch(`${third.base}/api/tables/${tableId}`)).status).toBe(200);
  }, 30_000);

  it('a table that cannot be replayed does not keep the other tables down', async () => {
    const dbPath = database();
    const first = await start(dbPath);
    const good = await openTable(first.base, seats[0], [...seats[1]], {}, false);
    const bad = await openTable(first.base, seats[0], [...seats[1]], {}, false);
    await stop(first);
    // An action with no hand to act in: nothing the table could ever have written itself.
    inject(dbPath, bad.tableId, { type: 'acted', at: Date.now(), action: { seat: 1, type: 'fold' } });

    const second = await start(dbPath);
    expect(second.app.tables.stateOf(good.tableId)).toBeDefined();
    expect((await fetch(`${second.base}/api/tables/${good.tableId}`)).status).toBe(200);
    expect(second.app.tables.stateOf(bad.tableId)).toBeUndefined();
    expect((await fetch(`${second.base}/api/tables/${bad.tableId}`)).status).toBe(404);
    // The good table plays.
    for (const client of good.clients) {
      client.base = second.base;
      await client.connect();
    }
    good.clients[0]?.send({ type: 'start' });
    await (good.clients[0] as ProgramClient).waitFor((view) => view.hand !== null, 'a hand at the good table');
    for (const client of good.clients) client.behaviour.act = false;
  }, 30_000);
});
