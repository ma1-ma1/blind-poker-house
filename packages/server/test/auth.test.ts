import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { TableView as EngineView } from '@bph/engine';
import type { TableView as WireView } from '../../web/src/table/types.js';
import { ProgramClient, post } from './client.js';
import { OWNER, startServer, type Running } from './helpers.js';

// The web client's copy of the view must keep up with the engine's: this line fails to compile otherwise.
export const wireMatchesEngine = (view: EngineView): WireView => view;

let running: Running | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await running?.app.close();
  running = undefined;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const create = (base: string, body: Record<string, unknown>) =>
  post(base, '/api/tables', { ownerCode: OWNER, nick: 'Host', pin: '4321', smallBlind: 1, bigBlind: 2, buyIn: 200, ...body });

describe('creating a table', () => {
  it('is closed when no owner code is set', async () => {
    running = await startServer({ ownerCode: undefined });
    const response = await create(running.base, {});
    expect(response.status).toBe(403);
    expect(response.json.error).toBe('creation-closed');
  });

  it('needs the owner code', async () => {
    running = await startServer();
    expect((await create(running.base, { ownerCode: 'wrong' })).status).toBe(403);
    expect((await create(running.base, { ownerCode: undefined })).status).toBe(403);
    const response = await create(running.base, {});
    expect(response.status).toBe(201);
    expect(response.json).toMatchObject({ tableId: expect.stringMatching(/^[a-z0-9]{10}$/), playerId: expect.any(String), token: expect.any(String) });
    expect(response.json.link).toBe(`/t/${response.json.tableId}`);
    const info = await fetch(`${running.base}/api/tables/${response.json.tableId}`);
    expect(await info.json()).toMatchObject({ tableId: response.json.tableId, smallBlind: 1, bigBlind: 2, buyIn: 200, seats: 9 });
    expect((await fetch(`${running.base}/api/tables/nosuchtable`)).status).toBe(404);
  });

  it('refuses a bad pin, nick or blinds', async () => {
    running = await startServer();
    expect((await create(running.base, { pin: '12' })).status).toBe(400);
    expect((await create(running.base, { pin: 'abcd' })).status).toBe(400);
    expect((await create(running.base, { nick: '' })).status).toBe(400);
    expect((await create(running.base, { smallBlind: 3, bigBlind: 2 })).status).toBe(400);
    expect((await create(running.base, { buyIn: -5 })).status).toBe(400);
  });
});

describe('joining with a nick and a pin', () => {
  it('a new nick joins; the same nick with its pin comes back on another device, which takes over', async () => {
    running = await startServer();
    const table = (await create(running.base, {})).json;
    const first = new ProgramClient(running.base, table.tableId, 'Bob', '5555');
    await first.join();
    await first.connect();
    await first.waitFor((view) => view.you?.nick === 'Bob', 'the first view');

    const second = new ProgramClient(running.base, table.tableId, 'bob', '5555');
    await second.join();
    expect(second.playerId).toBe(first.playerId);
    expect(second.token).not.toBe(first.token);
    // The old device is let go at the login itself.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(first.closed?.code).toBe(4001);
    await second.connect();
    await second.waitFor((view) => view.you?.playerId === first.playerId, 'the view on the new device');

    // The same token on a second socket: the newer socket stays.
    const twin = new ProgramClient(running.base, table.tableId, 'Bob', '5555');
    twin.token = second.token;
    await twin.connect();
    await twin.waitFor((view) => view.you?.playerId === first.playerId, 'the twin view');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(second.closed?.code).toBe(4001);
    expect(twin.closed).toBeNull();

    // The old token no longer opens the table.
    const stale = new ProgramClient(running.base, table.tableId, 'Bob', '5555');
    stale.token = first.token;
    await stale.connect();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(stale.closed?.code).toBe(4401);
    expect(stale.view).toBeNull();
  });

  it('a wrong pin is refused; five in a row lock the nick for a while and tell the host', async () => {
    running = await startServer();
    const table = (await create(running.base, {})).json;
    const host = new ProgramClient(running.base, table.tableId, 'Host', '4321');
    host.token = table.token;
    host.playerId = table.playerId;
    await host.connect();
    await new ProgramClient(running.base, table.tableId, 'Bob', '5555').join();
    for (let k = 0; k < 4; k += 1) {
      expect((await post(running.base, `/api/tables/${table.tableId}/join`, { nick: 'Bob', pin: '0000' })).status).toBe(401);
    }
    const fifth = await post(running.base, `/api/tables/${table.tableId}/join`, { nick: 'Bob', pin: '0000' });
    expect(fifth.status).toBe(429);
    const locked = await post(running.base, `/api/tables/${table.tableId}/join`, { nick: 'Bob', pin: '5555' });
    expect(locked.status).toBe(429);
    expect(locked.json.retryAfterSeconds).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(host.notices.some((text) => text.includes('Bob'))).toBe(true);
    // Another nick is not locked.
    expect((await post(running.base, `/api/tables/${table.tableId}/join`, { nick: 'Cat', pin: '1234' })).status).toBe(200);
  });

  it('pins sent all at once count like pins sent one by one: five are tried, the rest are not looked at', async () => {
    running = await startServer();
    const table = (await create(running.base, {})).json;
    const host = new ProgramClient(running.base, table.tableId, 'Host', '4321');
    host.token = table.token;
    host.playerId = table.playerId;
    await host.connect();
    await new ProgramClient(running.base, table.tableId, 'Bob', '5555').join();
    const join = (pin: string) => post(running?.base as string, `/api/tables/${table.tableId}/join`, { nick: 'Bob', pin });
    // Ten wrong pins leave together; while the server is still hashing them, the right pin and more wrong ones follow.
    const first = Array.from({ length: 10 }, (_, k) => join(String(1000 + k)));
    await new Promise((resolve) => setTimeout(resolve, 30));
    const right = join('5555');
    const more = Array.from({ length: 20 }, (_, k) => join(String(2000 + k)));
    const statuses = (await Promise.all([...first, ...more])).map((answer) => answer.status);
    // A try counts when it comes in, not when its hash is done: five tries, and nothing after them is tried at all.
    expect(statuses.filter((status) => status !== 429)).toHaveLength(4);
    expect(statuses.filter((status) => status === 429)).toHaveLength(26);
    expect((await right).status).toBe(429);
    expect((await join('5555')).status).toBe(429);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(host.notices.filter((text) => text.includes('Bob'))).toHaveLength(1);
  });

  it('the right pin among wrong ones sent with it signs in, and the wrong ones still count', async () => {
    running = await startServer();
    const table = (await create(running.base, {})).json;
    await new ProgramClient(running.base, table.tableId, 'Bob', '5555').join();
    const join = (pin: string) => post(running?.base as string, `/api/tables/${table.tableId}/join`, { nick: 'Bob', pin });
    // The right pin first, four wrong ones behind it while it is still being hashed: five tries in all.
    const right = join('5555');
    await new Promise((resolve) => setTimeout(resolve, 5));
    const wrong = Array.from({ length: 4 }, (_, k) => join(String(3000 + k)));
    expect((await right).status).toBe(200);
    // Three are told the pin is wrong; the one that came fifth is told the nick is locked.
    expect((await Promise.all(wrong)).map((answer) => answer.status).sort()).toEqual([401, 401, 401, 429]);
    // The right pin cleared nothing that came after it: the nick is locked.
    expect((await join('5555')).status).toBe(429);
  });

  it('keeps only a slow salted hash of the pin', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bph-auth-'));
    dirs.push(dir);
    const dbPath = join(dir, 'bph.db');
    running = await startServer({ dbPath });
    const table = (await create(running.base, { pin: '73914826' })).json;
    await new ProgramClient(running.base, table.tableId, 'Bob', '61839274').join();
    await running.app.close();
    running = undefined;
    const db = new Database(dbPath, { readonly: true });
    const rows = db.prepare('SELECT * FROM credentials').all() as Array<Record<string, string>>;
    db.close();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.pin_hash).toMatch(/^scrypt\$/);
      expect(row.salt).toMatch(/^[0-9a-f]{32}$/);
    }
    expect(rows[0]?.salt).not.toBe(rows[1]?.salt);
    const files = ['bph.db', 'bph.db-wal'].map((name) => {
      try {
        return readFileSync(join(dir, name)).toString('latin1');
      } catch {
        return '';
      }
    });
    for (const file of files) {
      expect(file.includes('73914826')).toBe(false);
      expect(file.includes('61839274')).toBe(false);
    }
  });

  it('a socket without a valid hello is closed', async () => {
    running = await startServer();
    const table = (await create(running.base, {})).json;
    // A valid token in a first message that is not the hello does not open the table.
    const rude = new WebSocket(`${running.base.replace(/^http/, 'ws')}/api/tables/${table.tableId}/ws`);
    const frames: string[] = [];
    rude.addEventListener('message', (event) => frames.push(String(event.data)));
    const rudeClosed = new Promise<number>((resolve) => rude.addEventListener('close', (event) => resolve(event.code)));
    rude.addEventListener('open', () => rude.send(JSON.stringify({ type: 'start', token: table.token })));
    expect(await rudeClosed).toBe(4401);
    expect(frames).toEqual([]);
    const client = new ProgramClient(running.base, table.tableId, 'Eve', '9999');
    client.token = 'not-a-token';
    await client.connect();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(client.closed?.code).toBe(4401);
  });

  it('commands from a player are checked by the table', async () => {
    running = await startServer();
    const table = (await create(running.base, {})).json;
    const bob = new ProgramClient(running.base, table.tableId, 'Bob', '5555');
    await bob.join();
    await bob.connect();
    await bob.waitFor((view) => view.you !== null, 'a view');
    bob.send({ type: 'start' });
    bob.send({ type: 'request-seat', seat: 42, buyIn: 100 });
    bob.socketSendRaw('not json');
    bob.socketSendRaw(JSON.stringify({ type: 'teleport' }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(bob.errors.map((error) => error.code)).toEqual(['not-host', 'bad-seat', 'bad-message', 'bad-message']);
  });
});
