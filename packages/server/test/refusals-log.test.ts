/**
 * Refused commands in the server's log (stage D9). On 27.12.2026 a player said that showing his cards gave an error,
 * and nothing on the server told which: a refusal went to the player alone. Now each one is a line — the table, the
 * nick, the kind of command, the code — and nothing of what the command held: a card, a key, a sum or a message.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { ProgramClient } from './client.js';
import { openTable, startServer, type Running } from './helpers.js';

let running: Running | null = null;
afterEach(async () => {
  await running?.app.close();
  running = null;
});

const FAST = { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 60_000, foldPauseMs: 60_000, runoutStepMs: 0, rebuyMs: 0, hostAwayMs: 600_000 };

async function logged(): Promise<{ clients: ProgramClient[]; tableId: string; lines: () => Array<Record<string, unknown>> }> {
  const written: string[] = [];
  running = await startServer({ timing: FAST, logger: { level: 'info', stream: { write: (line: string) => void written.push(line) } } });
  const { clients, tableId } = await openTable(running.base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 200 }, [{ nick: 'Боб', pin: '2222', seat: 2, buyIn: 200 }], { buyIn: 200 }, false);
  for (const client of clients) client.behaviour = { ...client.behaviour, act: false };
  return { clients, tableId, lines: () => written.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line.msg === 'command refused') };
}

/** Waits for the errors a client got to reach a number: the server writes the line before it sends the error. */
async function errors(client: ProgramClient, count: number): Promise<void> {
  for (let k = 0; k < 500 && client.errors.length < count; k += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(client.errors).toHaveLength(count);
}

describe('refused commands in the log', () => {
  it('a line for each: the table, the nick, the kind of command, the code — and nothing else', async () => {
    const { clients, tableId, lines } = await logged();
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    alice.send({ type: 'start' });
    await bob.waitFor((view) => view.hand?.phase === 'betting', 'a hand');
    await alice.waitFor((view) => view.hand?.phase === 'betting', 'a hand');
    // What is taken leaves no line.
    expect(lines()).toEqual([]);

    const mine = bob.view?.hand?.seats.find((seat) => seat.playerId === bob.playerId)?.cards as string[];
    const key = 'ab'.repeat(32);
    bob.send({ type: 'show-cards', cards: mine });
    bob.send({ type: 'act', action: { type: 'raise', to: 987_654 } });
    bob.send({ type: 'reveal', handNo: 1, attemptNo: 1, key });
    bob.send({ type: 'rebuy', amount: 456_789 });
    bob.send({ type: 'set-config', changes: { smallBlind: 321_123 } });
    bob.send({ type: 'chat', text: `secret ${'x'.repeat(400)}` });
    bob.send({ type: 'react', emoji: 'not-a-reaction' });
    await errors(bob, 7);
    alice.send({ type: 'approve', playerId: 'nobody-here' });
    await errors(alice, 1);

    const found = lines();
    const line = (nick: string, command: string, code: string) => ({ table: tableId, nick, command, code });
    const said = found.map(({ table, nick, command, code }) => ({ table, nick, command, code }));
    const action = bob.view?.hand?.toAct === 2 ? 'refused' : 'not-your-turn';
    expect(said).toEqual([
      line('Боб', 'show-cards', 'wrong-phase'),
      line('Боб', 'act', action),
      line('Боб', 'reveal', 'wrong-attempt'),
      line('Боб', 'rebuy', 'in-hand'),
      line('Боб', 'set-config', 'not-host'),
      line('Боб', 'chat', 'bad-message'),
      line('Боб', 'react', 'bad-reaction'),
      line('Alice', 'approve', 'unknown-player'),
    ]);
    // The same codes the player got.
    expect(bob.errors.map((error) => error.code)).toEqual(said.slice(0, 7).map((entry) => entry.code));
    // At the level of information, with the logger's own fields and these four: no word of what was in the command.
    for (const entry of found) {
      expect(entry.level).toBe(30);
      expect(Object.keys(entry).sort()).toEqual(['code', 'command', 'hostname', 'level', 'msg', 'nick', 'pid', 'table', 'time']);
    }
    const text = JSON.stringify(found);
    for (const part of [...mine, key, '987654', '456789', '321123', 'secret', 'not-a-reaction', 'nobody-here', alice.playerId, bob.token]) expect(text).not.toContain(part);
  });

  it('a message that is no command is a line too, by its kind if that is a known one, never by its words', async () => {
    const { clients, lines } = await logged();
    const bob = clients[1] as ProgramClient;
    bob.socketSendRaw('As Kd {');
    bob.socketSendRaw(JSON.stringify({ type: 'my cards are As Kd' }));
    bob.socketSendRaw(JSON.stringify({ type: { cards: ['As'] } }));
    const known = [
      'request-seat', 'approve', 'decline', 'commit', 'reveal', 'act', 'choose-game', 'set-config', 'chat', 'set-straddle', 'show-cards', 'rebuy',
      'approve-rebuy', 'decline-rebuy', 'reset-pin', 'transfer-host', 'unseat', 'vote-host',
    ];
    for (const type of known) bob.socketSendRaw(JSON.stringify({ type }));
    await errors(bob, 3 + known.length);
    expect(lines().map((entry) => entry.command)).toEqual(['unknown', 'unknown', 'unknown', ...known]);
    expect(new Set(lines().map((entry) => entry.code))).toEqual(new Set(['bad-message']));
    expect(JSON.stringify(lines())).not.toMatch(/As|Kd/);
    // From a socket nobody signed in on: no player, no line.
    const count = lines().length;
    const socket = new WebSocket(`${bob.base.replace(/^http/, 'ws')}/api/tables/As-Kd/ws`);
    const answer = new Promise<string>((resolve) => socket.addEventListener('message', (event) => resolve(String(event.data))));
    socket.addEventListener('open', () => socket.send('not json'));
    expect(JSON.parse(await answer)).toMatchObject({ type: 'error', code: 'bad-message' });
    socket.close();
    expect(lines()).toHaveLength(count);
  });
});
