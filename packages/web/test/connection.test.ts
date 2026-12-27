/**
 * The table's socket in the browser, driven with a socket and a storage of the test's own: the page's side of the
 * fairness protocol as the page itself runs it. What it keeps in the browser before a key leaves is what the check at
 * the end of the game holds the published file to (stage 9).
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TableConnection, type ClientState } from '../src/table/connection.js';
import { keysKey, ownKeysCheck, shownKey } from '../src/table/state.js';
import type { KeyRing } from '../src/table/protocol.js';
import type { AttemptView, HandView, TableView } from '../src/table/types.js';

const sha = (hex: string): string => createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const SERVER = 'c'.repeat(64);

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = FakeSocket.OPEN;
  sent: Array<Record<string, unknown>> = [];
  private listeners = new Map<string, Array<(event: unknown) => void>>();
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  send(text: string): void {
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }
  close(): void {
    this.readyState = 3;
  }
  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  view(view: TableView): void {
    this.emit('message', { data: JSON.stringify({ type: 'view', view }) });
  }
}

const stored = new Map<string, string>();
const globals = globalThis as Record<string, unknown>;
const saved: Record<string, PropertyDescriptor | undefined> = {};

beforeEach(() => {
  stored.clear();
  FakeSocket.last = null;
  const fakes: Record<string, unknown> = {
    WebSocket: FakeSocket,
    window: { clearTimeout, setTimeout },
    location: { protocol: 'https:', host: 'table.test' },
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    },
  };
  for (const [name, value] of Object.entries(fakes)) {
    saved[name] = Object.getOwnPropertyDescriptor(globals, name);
    Object.defineProperty(globals, name, { value, configurable: true, writable: true });
  }
});

afterEach(() => {
  for (const [name, descriptor] of Object.entries(saved)) {
    if (descriptor === undefined) delete globals[name];
    else Object.defineProperty(globals, name, descriptor);
  }
});

function view(attempt: Partial<AttemptView> | null, hand: Partial<HandView> | null = null): TableView {
  return {
    tableId: 't1',
    seq: 1,
    serverTime: 0,
    you: { playerId: 'me', nick: 'me', seat: 3, stack: 100, away: false, host: false, connected: true, request: null, owner: false, buyIns: 100, left: false, rebuyRequest: null, rebuyUntil: null, lastBuyIn: 100 },
    config: {},
    running: true,
    paused: false,
    players: [],
    attempt: attempt === null ? null : { variant: 'texas', handNo: 7, attemptNo: 1, seats: [3, 5], serverCommitment: SERVER, phase: 'commit', deadline: 0, committed: [], commitments: null, revealed: [], ...attempt },
    hand: hand === null ? null : ({ handNo: 7, serverCommitment: SERVER, commitments: {}, seats: [{ seat: 3 }, { seat: 5 }], ...hand } as HandView),
    handsPlayed: 6,
    choosing: null,
    noGame: false,
    votes: {},
    myVote: null,
    configNext: null,
    closed: null,
    closing: false,
    chat: [],
  } as unknown as TableView;
}

const ring = (): KeyRing => JSON.parse(stored.get(keysKey('t1')) ?? '{}') as KeyRing;
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe('the page plays its side of the fairness protocol', () => {
  it('keeps the key before its commitment leaves, the set before the key leaves, and that the hand was dealt', async () => {
    const states: ClientState[] = [];
    const connection = new TableConnection('t1', { token: 'token' } as never, (state) => states.push(state));
    connection.start();
    const socket = FakeSocket.last as FakeSocket;
    expect(socket.url).toBe('wss://table.test/api/tables/t1/ws');
    socket.emit('open', {});
    expect(socket.sent).toEqual([{ type: 'hello', token: 'token' }]);

    // The attempt is announced with the server's commitment: the page commits to a key of its own.
    socket.view(view({}));
    await settle();
    const commit = socket.sent[1] as { type: string; handNo: number; attemptNo: number; commitment: string };
    expect(commit).toMatchObject({ type: 'commit', handNo: 7, attemptNo: 1 });
    const kept = ring()['7:1'];
    expect(kept).toMatchObject({ handNo: 7, attemptNo: 1, seat: 3, commitment: commit.commitment, serverCommitment: SERVER });
    expect(sha(kept?.key as string)).toBe(commit.commitment);
    expect(kept?.revealed).toBeUndefined();

    // The set is fixed with the page's commitment in it: the set is kept, then the key leaves.
    const set = { '3': commit.commitment, '5': 'b'.repeat(64) };
    socket.view(view({ phase: 'reveal', committed: [3, 5], commitments: set }));
    await settle();
    expect(socket.sent[2]).toEqual({ type: 'reveal', handNo: 7, attemptNo: 1, key: kept?.key });
    expect(ring()['7:1']).toEqual({ ...kept, set, revealed: true });
    // The same view again sends nothing more.
    socket.view(view({ phase: 'reveal', committed: [3, 5], commitments: set }));
    await settle();
    expect(socket.sent).toHaveLength(3);

    // The hand is dealt from that attempt: kept as dealt, and the mark of the hand is "included".
    socket.view(view(null, { commitments: set }));
    await settle();
    expect(ring()['7:1']).toEqual({ ...kept, set, revealed: true, dealt: true, seen: { from: SERVER, cards: {}, boards: [], bomb: false } });
    expect(states.at(-1)?.marks[7]).toBe('included');
    expect(connection.ownKeys()).toEqual(ring());

    // The file at the end: as announced it passes; with another server commitment it does not.
    const published = { hands: [{ handNo: 7, serverCommitment: SERVER, commitments: set, keys: { '3': kept?.key, '5': 'e'.repeat(64) } }] };
    expect(ownKeysCheck(published, connection.ownKeys())).toEqual({ matched: 1, mismatched: [], missing: 0, changed: [], hidden: [], terms: [] });
    (published.hands[0] as { serverCommitment: string }).serverCommitment = 'f'.repeat(64);
    expect(ownKeysCheck(published, connection.ownKeys()).changed).toEqual([7]);
    connection.stop();
  });

  it('says at once when a card on the screen becomes another one, and again after a reload; the file reddens the shield too', async () => {
    const states: ClientState[] = [];
    const connection = new TableConnection('t1', { token: 'token' } as never, (state) => states.push(state));
    connection.start();
    const socket = FakeSocket.last as FakeSocket;
    socket.emit('open', {});
    socket.view(view({}));
    await settle();
    const set = { '3': (socket.sent[1] as { commitment: string }).commitment, '5': 'b'.repeat(64) };
    socket.view(view({ phase: 'reveal', committed: [3, 5], commitments: set }));
    await settle();
    const seats = [{ seat: 3, playerId: 'me', cards: ['As', 'Kd'] }, { seat: 5, playerId: 'bob', cards: null }] as HandView['seats'];
    const shown = (boards: string[][]) => view(null, { commitments: set, seats, boards, history: [], bombPot: null });
    socket.view(shown([['2h', '9s', 'Tc']]));
    expect(states.at(-1)).toMatchObject({ marks: { 7: 'included' }, wrong: {} });
    socket.view(shown([['2h', '9d', 'Tc', '4c']]));
    const line = 'Раздача 7: по ходу раздачи на экране стало другим: борд';
    expect(states.at(-1)).toMatchObject({ marks: { 7: 'altered' }, wrong: { 7: line } });
    connection.stop();

    const again = new TableConnection('t1', { token: 'token' } as never, (state) => states.push(state));
    again.start();
    (FakeSocket.last as FakeSocket).view(shown([['2h', '9s', 'Tc']]));
    expect(states.at(-1)).toMatchObject({ marks: { 7: 'altered' }, wrong: { 7: line } });

    // The check at the end of the game: the shield of that hand stays red, whatever views come after.
    again.fileChecked({ hands: 0, wrong: [{ handNo: 7, parts: ['own', 'board'] }], unseen: [] });
    const said = { marks: { 7: 'altered' }, wrong: { 7: 'Раздача 7: на экране были другие карты, чем в файле (свои карты, борд)' } };
    expect(states.at(-1)).toMatchObject(said);
    (FakeSocket.last as FakeSocket).view(shown([['2h', '9s', 'Tc']]));
    expect(states.at(-1)).toMatchObject(said);
    again.stop();

    // A hand that looked right all along, until the file: its shield goes red then.
    stored.clear();
    const calm = new TableConnection('t1', { token: 'token' } as never, (state) => states.push(state));
    calm.start();
    const last = FakeSocket.last as FakeSocket;
    last.view(view({}));
    await settle();
    const own = { '3': (last.sent[0] as { commitment: string }).commitment };
    last.view(view(null, { commitments: own, seats, boards: [], history: [], bombPot: null }));
    expect(states.at(-1)?.marks).toEqual({ 7: 'included' });
    calm.fileChecked({ hands: 0, wrong: [{ handNo: 7, parts: ['own'] }], unseen: [] });
    expect(states.at(-1)?.marks).toEqual({ 7: 'altered' });
    calm.stop();
  });

  it('keeps a hand shown under a number it has no key for, beside the keys, over a reload; not in the file, its shield is red', async () => {
    const states: ClientState[] = [];
    const seats = [{ seat: 3, playerId: 'me', cards: ['As', 'Kd'] }, { seat: 5, playerId: 'bob', cards: null }] as HandView['seats'];
    const shown = (boards: string[][], cards = seats) => view(null, { handNo: 1007, commitments: {}, seats: cards, boards, history: [], bombPot: null });
    const first = new TableConnection('t1', { token: 'token' } as never, (state) => states.push(state));
    first.start();
    (FakeSocket.last as FakeSocket).view(shown([]));
    first.stop();
    const again = new TableConnection('t1', { token: 'token' } as never, (state) => states.push(state));
    again.start();
    const socket = FakeSocket.last as FakeSocket;
    // My cards may be gone from the screen by now: it is the same hand, and what was seen of it is still held.
    socket.view(shown([['2h', '9s', 'Tc']], seats.map((seat) => ({ ...seat, cards: null }))));
    const kept = { [`1007:${SERVER}`]: { handNo: 1007, seat: 3, seen: { from: SERVER, cards: { 3: ['As', 'Kd'] }, own: true, boards: [['2h', '9s', 'Tc']], bomb: false } } };
    expect(again.shownHands()).toEqual(kept);
    expect(JSON.parse(stored.get(shownKey('t1')) ?? '')).toEqual(kept);
    // The keys are left alone: nothing there is a key.
    expect(ring()).toEqual({});
    expect(states.at(-1)).toMatchObject({ marks: { 1007: 'missing' }, wrong: {} });
    // A card changed on the screen is red at once, with no key too.
    socket.view(shown([['2h', '9d', 'Tc']]));
    expect(states.at(-1)).toMatchObject({ marks: { 1007: 'altered' }, wrong: { 1007: 'Раздача 1007: по ходу раздачи на экране стало другим: борд' } });
    again.fileChecked({ hands: 0, wrong: [{ handNo: 1007, parts: ['hand'] }], unseen: [] });
    expect(states.at(-1)).toMatchObject({ marks: { 1007: 'altered' }, wrong: { 1007: 'Раздача 1007: на экране была раздача, которой в файле нет' } });
    again.stop();
  });

  it('does not reveal into a set without its own commitment, and a reload keeps the keys', async () => {
    const first = new TableConnection('t1', { token: 'token' } as never, () => undefined);
    first.start();
    const socket = FakeSocket.last as FakeSocket;
    socket.emit('open', {});
    socket.view(view({}));
    await settle();
    const commitment = (socket.sent[1] as { commitment: string }).commitment;
    // The server fixed a set with another commitment at this seat: the key stays in the browser.
    socket.view(view({ phase: 'reveal', committed: [3, 5], commitments: { '3': 'd'.repeat(64), '5': 'b'.repeat(64) } }));
    await settle();
    expect(socket.sent).toHaveLength(2);
    expect(ring()['7:1']?.revealed).toBeUndefined();
    first.stop();

    // The page is reloaded in the middle of the exchange: the key is still there and is revealed into the right set.
    const second = new TableConnection('t1', { token: 'token' } as never, () => undefined);
    second.start();
    const again = FakeSocket.last as FakeSocket;
    again.emit('open', {});
    const set = { '3': commitment, '5': 'b'.repeat(64) };
    again.view(view({ phase: 'reveal', committed: [3, 5], commitments: set }));
    await settle();
    expect(again.sent[1]).toMatchObject({ type: 'reveal', handNo: 7, attemptNo: 1 });
    expect(sha((again.sent[1] as { key: string }).key)).toBe(commitment);
    expect(ring()['7:1']).toMatchObject({ set, revealed: true });
    second.stop();
  });
});

describe('when the hand on the table ended (stage D10)', () => {
  const states: ClientState[] = [];
  const connect = () => {
    states.length = 0;
    const link = new TableConnection('t1', { token: 'x', playerId: 'me', nick: 'me' }, (state) => states.push(state));
    link.start();
    const socket = FakeSocket.last as FakeSocket;
    socket.emit('open', {});
    return { link, socket };
  };
  const over = (serverTime: number): TableView => ({ ...view(null, { phase: 'complete', boards: [], history: [], result: null } as Partial<HandView>), serverTime });
  const asked = (socket: FakeSocket) => socket.sent.filter((message) => message.type === 'get-log').length;
  const log = (socket: FakeSocket, handNo: number, at: number) => socket.emit('message', { data: JSON.stringify({ type: 'log', entries: [{ kind: 'note', at: 5 }, { kind: 'hand', handNo, at }] }) });

  it('seen as it happens: now; the log is not asked', () => {
    const { socket } = connect();
    socket.view(view(null, { phase: 'betting', boards: [], history: [], result: null } as Partial<HandView>));
    socket.view(over(50_000));
    const { ended, receivedAt } = states.at(-1) as ClientState;
    expect(ended).toEqual({ handNo: 7, at: receivedAt, found: false });
    expect(asked(socket)).toBe(0);
    // A log asked for later, by the player, moves nothing.
    log(socket, 7, 40_000);
    expect(states.at(-1)?.ended).toEqual(ended);
    // Nor does another view of the same hand.
    socket.view(over(53_000));
    expect(states.at(-1)?.ended).toEqual(ended);
  });

  it('a page opened in the middle of the pause: the log is asked, and the end is where the table had it', () => {
    const { socket } = connect();
    socket.view(over(50_000));
    expect(asked(socket)).toBe(1);
    const { receivedAt } = states.at(-1) as ClientState;
    log(socket, 6, 20_000);
    expect(states.at(-1)?.ended?.found).toBe(false);
    log(socket, 7, 46_500);
    expect(states.at(-1)?.ended).toEqual({ handNo: 7, at: receivedAt - 3500, found: true });
  });

  it('a clock that goes back does not put the end after the view', () => {
    const { socket } = connect();
    socket.view(over(50_000));
    const { receivedAt } = states.at(-1) as ClientState;
    log(socket, 7, 51_000);
    expect(states.at(-1)?.ended?.at).toBe(receivedAt);
  });
});
