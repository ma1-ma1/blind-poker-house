import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppOptions } from '../src/app.js';
import { ProgramClient, post } from './client.js';

export const OWNER = 'owner-code-for-tests';

export interface Running {
  app: FastifyInstance;
  base: string;
}

export async function startServer(options: Partial<AppOptions> = {}): Promise<Running> {
  const app = await buildApp({
    dbPath: ':memory:',
    ownerCode: OWNER,
    timing: { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0 },
    ...options,
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  return { app, base: `http://127.0.0.1:${port}` };
}

export interface Seat {
  nick: string;
  pin: string;
  seat: number;
  buyIn: number;
}

/** The host creates a table and sits; the others join, ask for seats and are seated; the host starts. */
export async function openTable(
  base: string,
  host: Seat,
  others: Seat[],
  table: { smallBlind?: number; bigBlind?: number; buyIn?: number; games?: string[]; existing?: { tableId: string; token: string; playerId: string } } = {},
  start = true,
): Promise<{ tableId: string; clients: ProgramClient[] }> {
  const created = table.existing !== undefined ? { status: 201, json: table.existing } : await post(base, '/api/tables', {
    ownerCode: OWNER,
    nick: host.nick,
    pin: host.pin,
    smallBlind: table.smallBlind ?? 1,
    bigBlind: table.bigBlind ?? 2,
    buyIn: table.buyIn ?? host.buyIn,
    ...(table.games === undefined ? {} : { games: table.games }),
  });
  if (created.status !== 201) throw new Error(`could not create a table: ${JSON.stringify(created.json)}`);
  const tableId = created.json.tableId as string;
  const hostClient = new ProgramClient(base, tableId, host.nick, host.pin, 1);
  hostClient.token = created.json.token;
  hostClient.playerId = created.json.playerId;
  const clients = [hostClient, ...others.map((other, k) => new ProgramClient(base, tableId, other.nick, other.pin, k + 2))];
  for (const client of clients.slice(1)) await client.join();
  for (const client of clients) await client.connect();

  hostClient.send({ type: 'request-seat', seat: host.seat, buyIn: host.buyIn });
  for (const [k, other] of others.entries()) {
    const client = clients[k + 1] as ProgramClient;
    client.send({ type: 'request-seat', seat: other.seat, buyIn: other.buyIn });
    await hostClient.waitFor((view) => view.players.some((p) => p.playerId === client.playerId && p.request !== null), 'a request');
    hostClient.send({ type: 'approve', playerId: client.playerId });
    await client.waitFor((view) => view.you?.seat === other.seat, 'a seat');
  }
  if (start) hostClient.send({ type: 'start' });
  return { tableId, clients };
}

export const CARD = /^[2-9TJQKA][cdhs]$/;

/** Every string in a JSON value that reads as a card. */
export function cardsIn(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') {
    if (CARD.test(value)) found.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) cardsIn(item, found);
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) cardsIn(item, found);
  }
  return found;
}

/** Every key of every object in a JSON value. */
export function keysIn(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) keysIn(item, found);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      found.add(key);
      keysIn(item, found);
    }
  }
  return found;
}
