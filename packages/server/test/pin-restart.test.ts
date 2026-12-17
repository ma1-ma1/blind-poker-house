/** Wrong pins are counted in the database (the list "for a chat on Opus", point 5): a restart does not start them again. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { post } from './client.js';
import { OWNER, startServer, type Running } from './helpers.js';
import { LOCK_MS, PIN_TRIES } from '../src/hub.js';

const servers: Running[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.app.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('wrong pins and a restart of the server', () => {
  it('four wrong pins, a restart, the fifth locks the nick; the lock outlives another restart and runs out on time', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bph-pins-'));
    dirs.push(dir);
    const dbPath = join(dir, 'bph.db');
    let clock = 1_800_000_000_000;
    const start = async () => {
      const server = await startServer({ dbPath, now: () => clock });
      servers.push(server);
      return server;
    };
    let server = await start();
    const tableId = (await post(server.base, '/api/tables', { ownerCode: OWNER, nick: 'Host', pin: '4321', smallBlind: 1, bigBlind: 2, buyIn: 200 })).json.tableId as string;
    const enter = (pin: string) => post(server.base, `/api/tables/${tableId}/join`, { nick: 'Bob', pin });
    expect((await enter('5555')).status).toBe(200);
    for (let k = 1; k < PIN_TRIES; k += 1) expect((await enter('0000')).json.error).toBe('wrong-pin');
    await server.app.close();
    server = await start();
    const fifth = await enter('0000');
    expect(fifth.status).toBe(429);
    expect(fifth.json.error).toBe('locked');
    // Even the right pin waits out the lock, after another restart too.
    await server.app.close();
    server = await start();
    expect((await enter('5555')).json.error).toBe('locked');
    clock += LOCK_MS + 1;
    expect((await enter('5555')).status).toBe(200);
    // The right pin cleared the count: four wrong ones again before a lock.
    for (let k = 1; k < PIN_TRIES; k += 1) expect((await enter('0000')).json.error).toBe('wrong-pin');
    expect((await enter('5555')).status).toBe(200);
  }, 30_000);
});
