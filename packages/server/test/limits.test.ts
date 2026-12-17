/** How much a table takes (the list "for a chat on Opus", point 1): nicks, slow pin hashes, the log. */
import { afterEach, describe, expect, it } from 'vitest';
import { post } from './client.js';
import { OWNER, startServer, type Running } from './helpers.js';
import { JOIN_HASHES_PER_MINUTE, LOG_GAP_MS, MAX_NICKS } from '../src/hub.js';

let running: Running | undefined;
afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

const create = async (base: string) =>
  (await post(base, '/api/tables', { ownerCode: OWNER, nick: 'Host', pin: '4321', smallBlind: 1, bigBlind: 2, buyIn: 200 })).json as {
    tableId: string;
    playerId: string;
  };
const join = (base: string, tableId: string, nick: string, pin = '5555') => post(base, `/api/tables/${tableId}/join`, { nick, pin });

describe('a table takes so many nicks, and so many slow pin checks a minute', () => {
  it('30 nicks; the 31st is refused at once, known nicks still come back; 30 pin hashes a minute', async () => {
    expect([MAX_NICKS, JOIN_HASHES_PER_MINUTE]).toEqual([30, 30]);
    let clock = 1_800_000_000_000;
    running = await startServer({ now: () => clock });
    const { tableId } = await create(running.base);
    for (let k = 1; k < MAX_NICKS; k += 1) expect((await join(running.base, tableId, `P${k}`)).status).toBe(200);
    const full = await join(running.base, tableId, 'Late');
    expect(full.status).toBe(409);
    expect(full.json.error).toBe('table-full');
    // 29 hashes so far this minute: one more known nick, then no more.
    expect((await join(running.base, tableId, 'P1')).status).toBe(200);
    const many = await join(running.base, tableId, 'P2');
    expect(many.status).toBe(429);
    expect(many.json).toMatchObject({ error: 'too-many', retryAfterSeconds: 60 });
    // A wrong pin is refused the same way: it is a slow hash too, and it is not counted against the nick.
    expect((await join(running.base, tableId, 'P3', '0000')).json.error).toBe('too-many');
    clock += 61_000;
    expect((await join(running.base, tableId, 'P2')).status).toBe(200);
    expect((await join(running.base, tableId, 'P3', '0000')).json.error).toBe('wrong-pin');
  }, 30_000);

  it('nicks sent all at once do not pass the limit while their pins are hashed', async () => {
    let clock = 1_800_000_000_000;
    running = await startServer({ now: () => clock });
    const { tableId } = await create(running.base);
    for (let k = 1; k < MAX_NICKS - 2; k += 1) expect((await join(running.base, tableId, `P${k}`)).status).toBe(200);
    clock += 61_000;
    const base = running.base;
    const answers = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((nick) => join(base, tableId, nick)));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 200, 409, 409, 409]);
    expect(running.app.tables.stateOf(tableId)?.players).toHaveLength(MAX_NICKS);
  }, 30_000);
});

describe('the log is not played again for every request', () => {
  it('the same log while nothing happened; at most one new reading a second for a player', async () => {
    let clock = 1_800_000_000_000;
    running = await startServer({ now: () => clock });
    const { tableId, playerId } = await create(running.base);
    const hub = running.app.tables;
    const first = hub.logFor(tableId, playerId);
    expect(hub.logFor(tableId, playerId)).toBe(first);
    clock += 10_000;
    expect(hub.logFor(tableId, playerId)).toBe(first);
    expect(hub.command(tableId, { type: 'chat', playerId, text: 'привет' })).toBeNull();
    // Something happened, but the last reading is less than a second old: the same answer.
    clock += LOG_GAP_MS - 1;
    hub.logFor(tableId, playerId);
    clock += 1;
    const after = hub.logFor(tableId, playerId);
    expect(after).not.toBe(first);
    expect(after).toEqual(hub.logFor(tableId, playerId));
  });
});
