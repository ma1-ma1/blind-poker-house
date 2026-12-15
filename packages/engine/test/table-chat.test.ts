import { describe, expect, it } from 'vitest';
import { replayTable, revealFile, tableLog, type TableEvent } from '../src/index.js';
import { CONFIG, Harness } from './table-harness.js';

function table(): Harness {
  const t = new Harness({ ...CONFIG });
  t.seat('host', 1, 200);
  t.seat('bob', 2, 200);
  t.run({ type: 'join', playerId: 'eve', nick: 'eve' });
  return t;
}

describe('the chat at the table', () => {
  it('everyone the host let in writes, a stranger does not; everyone at the table reads', () => {
    const t = table();
    t.run({ type: 'chat', playerId: 'bob', text: '  привет,   всем  ' });
    t.run({ type: 'chat', playerId: 'host', text: 'играем' });
    expect(t.attempt({ type: 'chat', playerId: 'eve', text: 'а я?' })).toMatchObject({ ok: false, error: { code: 'not-seated' } });
    expect(t.view('eve').chat.map((m) => [m.nick, m.text])).toEqual([
      ['bob', 'привет, всем'],
      ['Host', 'играем'],
    ]);
    expect(t.view('bob').chat[0]).toMatchObject({ playerId: 'bob', at: t.now });
  });

  it('a player away or out of his seat still writes', () => {
    const t = table();
    t.run({ type: 'away', playerId: 'bob' });
    t.run({ type: 'chat', playerId: 'bob', text: 'отошёл' });
    t.run({ type: 'leave-seat', playerId: 'bob' });
    t.run({ type: 'chat', playerId: 'bob', text: 'вышел' });
    expect(t.view('host').chat.map((m) => m.text)).toEqual(['отошёл', 'вышел']);
  });

  it('one line of 1 to 300 characters; five messages in ten seconds at most', () => {
    const t = table();
    expect(t.attempt({ type: 'chat', playerId: 'bob', text: '   ' })).toMatchObject({ ok: false, error: { code: 'bad-message' } });
    expect(t.attempt({ type: 'chat', playerId: 'bob', text: 'x'.repeat(301) })).toMatchObject({ ok: false, error: { code: 'bad-message' } });
    t.run({ type: 'chat', playerId: 'bob', text: 'a\nb' });
    expect(t.view('bob').chat.at(-1)?.text).toBe('a b');
    for (let k = 0; k < 4; k += 1) t.run({ type: 'chat', playerId: 'bob', text: String(k) });
    expect(t.attempt({ type: 'chat', playerId: 'bob', text: 'ещё' })).toMatchObject({ ok: false, error: { code: 'too-fast' } });
    t.now += 10_001;
    t.run({ type: 'chat', playerId: 'bob', text: 'ещё' });
  });

  it('the view keeps the last 50, the table keeps 200; after the close the chat goes on', () => {
    const t = table();
    for (let k = 0; k < 230; k += 1) {
      t.now += 3000;
      t.run({ type: 'chat', playerId: k % 2 === 0 ? 'bob' : 'host', text: `m${k}` });
    }
    expect(t.view('bob').chat).toHaveLength(50);
    expect(t.view('bob').chat.at(-1)?.text).toBe('m229');
    expect(t.state.chat).toHaveLength(200);
    t.run({ type: 'close-table', playerId: 'host' });
    t.run({ type: 'chat', playerId: 'bob', text: 'спасибо за игру' });
    expect(t.view('host').chat.at(-1)?.text).toBe('спасибо за игру');
  });

  it('the chat is not in the hand log and not in the reveal file; the journal replays with it', () => {
    const t = table();
    t.run({ type: 'start', playerId: 'host' });
    t.run({ type: 'chat', playerId: 'bob', text: 'удачи' });
    t.deal();
    t.run({ type: 'chat', playerId: 'host', text: 'и тебе' });
    expect(JSON.stringify(tableLog(t.events, 'bob'))).not.toMatch(/удачи|и тебе/);
    expect(JSON.stringify(revealFile(t.state))).not.toMatch(/удачи|и тебе/);
    expect(replayTable(JSON.parse(JSON.stringify(t.events)) as TableEvent[])).toEqual(t.state);
  });
});
