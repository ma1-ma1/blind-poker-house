/**
 * A device let go for another one is gone at once (stage 9). The server closes its socket, but a changed client
 * need not answer the close: until the server gives up on it, its messages kept coming in and were played as the
 * player's own.
 */
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { ProgramClient } from './client.js';
import { openTable, startServer, type Running } from './helpers.js';

let running: Running | undefined;
const raws: Array<{ end: () => void }> = [];
afterEach(async () => {
  for (const raw of raws.splice(0)) raw.end();
  await running?.app.close();
  running = undefined;
});

/** A socket that never answers a close frame: what a changed client can do. */
function rawSocket(base: string, path: string): Promise<{ send: (text: string) => void; received: string[]; end: () => void }> {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(url.port), url.hostname);
    const received: string[] = [];
    let upgraded = false;
    let buffer = Buffer.alloc(0);
    socket.on('error', reject);
    socket.on('connect', () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: ${url.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    const send = (text: string): void => {
      const payload = Buffer.from(text, 'utf8');
      const mask = randomBytes(4);
      const header = payload.length < 126 ? Buffer.from([0x81, 0x80 | payload.length]) : Buffer.from([0x81, 0x80 | 126, payload.length >> 8, payload.length & 255]);
      const masked = Buffer.from(payload.map((byte, i) => byte ^ (mask[i % 4] as number)));
      socket.write(Buffer.concat([header, mask, masked]));
    };
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        upgraded = true;
        buffer = buffer.subarray(end + 4);
        resolve({ send, received, end: () => socket.destroy() });
      }
      for (;;) {
        if (buffer.length < 2) return;
        const opcode = (buffer[0] as number) & 0x0f;
        let length = (buffer[1] as number) & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (buffer.length < 10) return;
          length = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (buffer.length < offset + length) return;
        const payload = buffer.subarray(offset, offset + length);
        buffer = buffer.subarray(offset + length);
        if (opcode === 1) received.push(payload.toString('utf8'));
        if (opcode === 8) received.push(`CLOSE ${payload.readUInt16BE(0)}`);
        // A close frame is not answered.
      }
    });
  });
}

describe('a device let go for another one', () => {
  it('no longer plays for the player, whether or not it answers the close', async () => {
    running = await startServer();
    const { tableId, clients } = await openTable(running.base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 500 }, [{ nick: 'Bob', pin: '2222', seat: 2, buyIn: 500 }], {}, false);
    const bob = clients[1] as ProgramClient;
    const state = () => running?.app.tables.stateOf(tableId)?.players.find((player) => player.nick === 'Bob');

    // Bob's old device: a socket of its own with his token, that never answers a close.
    const old = await rawSocket(running.base, `/api/tables/${tableId}/ws`);
    raws.push(old);
    old.send(JSON.stringify({ type: 'hello', token: bob.token }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    old.send(JSON.stringify({ type: 'away' }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(state()?.away).toBe(true);
    old.send(JSON.stringify({ type: 'back' }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(state()?.away).toBe(false);

    // Bob signs in on another device: the old one is told to close and is not listened to any more.
    const again = new ProgramClient(running.base, tableId, 'Bob', '2222');
    await again.join();
    await again.connect();
    await again.waitFor((view) => view.you?.nick === 'Bob', 'the new device');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(old.received.filter((text) => text.startsWith('CLOSE'))).toEqual(['CLOSE 4001']);
    const frames = old.received.length;
    old.send(JSON.stringify({ type: 'away' }));
    old.send(JSON.stringify({ type: 'get-log' }));
    old.send(JSON.stringify({ type: 'chat', text: 'still here' }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(state()?.away).toBe(false);
    expect(running.app.tables.stateOf(tableId)?.chat).toEqual([]);
    expect(old.received).toHaveLength(frames);
    // The new device plays.
    again.send({ type: 'away' });
    await again.waitFor((view) => view.you?.away === true, 'the new device away');
  }, 30_000);
});
