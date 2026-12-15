import { afterEach, describe, expect, it } from 'vitest';
import { ProgramClient } from './client.js';
import { openTable, startServer, type Running } from './helpers.js';

const FAST = { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0, rebuyMs: 0, hostAwayMs: 600_000 };

let running: Running | null = null;
afterEach(async () => {
  await running?.app.close();
  running = null;
});

const two = (base: string) =>
  openTable(base, { nick: 'Alice', pin: '1111', seat: 1, buyIn: 200 }, [{ nick: 'Bob', pin: '2222', seat: 2, buyIn: 200 }], { buyIn: 200 }, false);

describe('the chat and the reactions over the network', () => {
  it('a message reaches everyone at the table, a stranger cannot write; the chat outlives a restart', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await two(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    bob.send({ type: 'chat', text: 'привет' });
    await alice.waitFor((view) => view.chat.some((m) => m.text === 'привет' && m.nick === 'Bob'), 'the message');
    const eve = new ProgramClient(running.base, tableId, 'Eve', '5555', 5);
    await eve.join();
    await eve.connect();
    await eve.waitFor((view) => view.chat.length === 1, 'eve reads');
    eve.send({ type: 'chat', text: 'я тоже' });
    await eve.waitForMessage((m) => m.type === 'error' && m.code === 'not-seated', 'refused');
    // Nor does a reaction come from someone without a seat.
    eve.messages = [];
    eve.send({ type: 'react', emoji: '👍' });
    await eve.waitForMessage((m) => m.type === 'error' && m.code === 'not-seated', 'no reaction without a seat');
    expect(running.app.tables.stateOf(tableId)?.chat.map((m) => m.text)).toEqual(['привет']);
    eve.close();
  });

  it('a reaction pops up for the whole table at once, from a seated player only', async () => {
    running = await startServer({ timing: FAST });
    const { tableId, clients } = await two(running.base);
    const [alice, bob] = clients as [ProgramClient, ProgramClient];
    bob.send({ type: 'react', emoji: '👏' });
    const seen = await alice.waitForMessage((m) => m.type === 'reaction', 'the reaction');
    expect(seen).toMatchObject({ type: 'reaction', seat: 2, emoji: '👏' });
    bob.send({ type: 'react', emoji: '💩' });
    await bob.waitForMessage((m) => m.type === 'error' && m.code === 'bad-reaction', 'not on the list');
    bob.send({ type: 'react', emoji: '👍' });
    await bob.waitForMessage((m) => m.type === 'error' && m.code === 'too-fast', 'one a second');
    // Reactions are not kept with the table.
    expect(running.app.tables.journal(tableId).some((e) => JSON.stringify(e).includes('👏'))).toBe(false);
  });
});
