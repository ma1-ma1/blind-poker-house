/**
 * A program client for the server tests: joins a table over HTTP, plays over
 * the table's socket with the web client's own fairness code, and keeps every
 * frame it received so that tests can look at exactly what was sent to it.
 */

import { commitFor, dealtEntry, handKeyMark, protocolStep, revealedEntry, type KeyMark, type KeyRing } from '../../web/src/table/protocol.js';
import { seenEntry, seenKeyless, type ShownHands } from '../../web/src/table/seen.js';
import type { ClientMessage, PlayerAction, ServerMessage, TableView } from '../../web/src/table/types.js';

export interface Behaviour {
  commit: boolean;
  reveal: boolean;
  act: boolean;
  /** How often to go all in when a raise is open. */
  allIn?: number;
  /** Stop acting once this is true of a view, until cleared. */
  stopAt?: ((view: TableView) => boolean) | undefined;
  /** How often to buy more time before acting. */
  buyTime?: number;
  /** Chips to ask for when the stack is gone. */
  rebuy?: number;
  /** As the host: approve every request for chips. */
  approve?: boolean;
  /** How often to ask for the rabbit after a hand that ended before the river (stage D5). */
  rabbit?: number;
  /** Turn the straddle switch on once the table allows it (stage D5). */
  straddle?: boolean;
  /** How often to show a part of the hand with the button, once it is over (stage D8). */
  show?: number;
  /** How often to show the whole hand once the next one is being set up: the keys, the choice of the game (stage D9). */
  showLate?: number;
}

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function post(base: string, path: string, body: unknown): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

export class ProgramClient {
  frames: string[] = [];
  view: TableView | null = null;
  keys: KeyRing = {};
  /** Hands it was shown under numbers it has no key for. */
  shown: ShownHands = {};
  /** Hands whose cards were shown to this client while the next one was being set up. */
  seenLate = new Set<number>();
  marks = new Map<number, KeyMark>();
  errors: Array<{ code: string; message: string }> = [];
  notices: string[] = [];
  /** The games this client chose as the button, in order. */
  chosen: string[] = [];
  /** How many times this client bought more time. */
  timesBought = 0;
  /** Every message other than a view, as it came. */
  messages: ServerMessage[] = [];
  closed: { code: number; reason: string } | null = null;
  token = '';
  playerId = '';
  behaviour: Behaviour = { commit: true, reveal: true, act: true };
  /** A changed server (stage D8): what it sends this client in place of an honest view. The client sees only this. */
  tamper: ((view: TableView) => TableView) | null = null;
  private socket: WebSocket | null = null;
  private committing = new Set<string>();
  private revealed = new Set<string>();
  private acted = new Set<string>();
  private waiters: Array<() => void> = [];
  private readonly rand: () => number;

  constructor(
    public base: string,
    readonly tableId: string,
    readonly nick: string,
    readonly pin: string,
    seed = 1,
  ) {
    this.rand = seeded(seed);
  }

  async join(): Promise<void> {
    const { status, json } = await post(this.base, `/api/tables/${this.tableId}/join`, { nick: this.nick, pin: this.pin });
    if (status !== 200) throw new Error(`${this.nick} could not join: ${status} ${JSON.stringify(json)}`);
    this.token = json.token;
    this.playerId = json.playerId;
  }

  connect(): Promise<void> {
    const url = `${this.base.replace(/^http/, 'ws')}/api/tables/${this.tableId}/ws`;
    const socket = new WebSocket(url);
    this.socket = socket;
    this.closed = null;
    socket.addEventListener('message', (event) => this.receive(String(event.data)));
    socket.addEventListener('close', (event) => {
      this.closed = { code: event.code, reason: event.reason };
      this.wake();
    });
    return new Promise((resolve, reject) => {
      socket.addEventListener('open', () => {
        this.send({ type: 'hello', token: this.token });
        resolve();
      });
      socket.addEventListener('error', () => reject(new Error(`${this.nick}: socket error`)));
    });
  }

  /** Goes away without a word, as a closed laptop does. */
  disconnect(): void {
    this.behaviour = { ...this.behaviour, act: false, commit: false, reveal: false };
    this.socket?.close();
    this.socket = null;
  }

  send(message: ClientMessage): void {
    this.socket?.send(JSON.stringify(message));
  }

  /** Sends text as it is, for tests of malformed messages. */
  socketSendRaw(text: string): void {
    this.socket?.send(text);
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
  }

  /** Resolves when the predicate holds of the latest view. */
  /** Waits for a message other than a view. */
  async waitForMessage(predicate: (message: ServerMessage) => boolean, what: string, timeoutMs = 20000): Promise<ServerMessage> {
    const start = Date.now();
    for (;;) {
      const found = this.messages.find(predicate);
      if (found !== undefined) return found;
      if (Date.now() - start > timeoutMs) throw new Error(`${this.nick}: no ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  waitFor(predicate: (view: TableView) => boolean, what: string, timeoutMs = 20000): Promise<TableView> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.nick}: timed out waiting for ${what}`)), timeoutMs);
      const check = (): void => {
        if (this.view !== null && predicate(this.view)) {
          clearTimeout(timer);
          resolve(this.view);
          return;
        }
        this.waiters.push(check);
      };
      check();
    });
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const waiter of waiters) waiter();
  }

  private receive(raw: string): void {
    this.frames.push(raw);
    const message = JSON.parse(raw) as ServerMessage;
    if (message.type === 'error') this.errors.push({ code: message.code, message: message.message });
    if (message.type !== 'view') this.messages.push(message);
    if (message.type === 'notice') this.notices.push(message.text);
    if (message.type === 'view') {
      if (this.tamper !== null) message.view = this.tamper(message.view);
      this.view = message.view;
      const dealt = dealtEntry(message.view, this.keys);
      if (dealt !== null) this.keys[dealt.id] = dealt.entry;
      const seen = seenEntry(message.view, this.keys);
      if (seen !== null) this.keys[seen.id] = seen.entry;
      if (seen !== null && message.view.hand !== null && (message.view.attempt !== null || message.view.choosing !== null)) this.seenLate.add(message.view.hand.handNo);
      const keyless = seenKeyless(message.view, this.keys, this.shown);
      if (keyless !== null) this.shown[keyless.id] = keyless.hand;
      const mark = handKeyMark(message.view, this.keys);
      if (mark !== null && message.view.hand !== null) this.marks.set(message.view.hand.handNo, mark);
      void this.react(message.view);
    }
    this.wake();
  }

  /** Re-reads the latest view, after the behaviour changed. */
  poke(): void {
    if (this.view !== null) void this.react(this.view);
  }

  private async react(view: TableView): Promise<void> {
    const step = protocolStep(view, this.keys);
    if (step?.kind === 'commit' && this.behaviour.commit) {
      const id = `${step.handNo}:${step.attemptNo}`;
      if (!this.committing.has(id)) {
        this.committing.add(id);
        const { entry, message } = await commitFor(step);
        this.keys[id] = entry;
        this.send(message);
      }
    }
    if (step?.kind === 'reveal' && this.behaviour.reveal) {
      const id = `${step.message.handNo}:${step.message.attemptNo}`;
      if (!this.revealed.has(id)) {
        this.revealed.add(id);
        const mine = this.keys[id];
        if (mine !== undefined) this.keys[id] = revealedEntry(mine, step.set);
        this.send(step.message);
      }
    }
    const seat = view.you?.seat ?? null;
    if (view.choosing !== null && view.choosing.chooser === seat && this.behaviour.act) {
      const id = `choose:${view.choosing.deadline}`;
      if (!this.acted.has(id)) {
        this.acted.add(id);
        const options = view.choosing.options;
        const game = options[Math.floor(this.rand() * options.length)] as string;
        this.chosen.push(game);
        this.send({ type: 'choose-game', game });
      }
    }
    const hand = view.hand;
    if (hand !== null && seat !== null && hand.pending.includes(seat) && this.behaviour.act && this.behaviour.stopAt?.(view) !== true) {
      const id = `${hand.handNo}:${hand.phase}`;
      if (!this.acted.has(id)) {
        this.acted.add(id);
        if (hand.phase === 'discard') {
          const mine = hand.seats.find((entry) => entry.seat === seat)?.cards ?? [];
          this.send({ type: 'act', action: { type: 'discard', card: mine[Math.floor(this.rand() * mine.length)] as string } });
        } else if (hand.phase === 'run-it-twice') {
          this.send({ type: 'act', action: { type: 'run-it-twice', agree: this.rand() < 0.7 } });
        }
      }
    }
    if (
      hand !== null &&
      seat !== null &&
      hand.phase === 'complete' &&
      view.attempt === null &&
      view.closed === null &&
      view.config.rabbit === true &&
      (hand.rabbit ?? null) === null &&
      hand.boards.some((board) => board.length < 5) &&
      hand.seats.some((entry) => entry.seat === seat) &&
      (this.behaviour.rabbit ?? 0) > 0
    ) {
      const id = `rabbit:${hand.handNo}`;
      if (!this.acted.has(id)) {
        this.acted.add(id);
        if (this.rand() < (this.behaviour.rabbit as number)) this.send({ type: 'rabbit' });
      }
    }
    if (hand !== null && seat !== null && hand.phase === 'complete' && view.attempt === null && view.choosing === null && view.closed === null && (this.behaviour.show ?? 0) > 0) {
      const mine = hand.seats.find((entry) => entry.seat === seat);
      const id = `show:${hand.handNo}`;
      if (mine?.cards != null && !(hand.result?.shown ?? []).includes(seat) && !this.acted.has(id)) {
        this.acted.add(id);
        const kept = mine.cards.filter((card) => card !== mine.thrown);
        // One card now, sometimes another after it: what the table sees of a hand grows.
        if (this.rand() < (this.behaviour.show as number)) this.send({ type: 'show-cards', cards: [kept[0] as string] });
        if (this.rand() < (this.behaviour.show as number) / 2) this.send({ type: 'show-cards', cards: [kept.at(-1) as string] });
      }
    }
    if (hand !== null && seat !== null && hand.phase === 'complete' && (view.attempt !== null || view.choosing !== null) && view.closed === null && (this.behaviour.showLate ?? 0) > 0) {
      const mine = hand.seats.find((entry) => entry.seat === seat);
      const id = `show-late:${hand.handNo}`;
      if (mine?.cards != null && !(hand.result?.shown ?? []).includes(seat) && !this.acted.has(id)) {
        this.acted.add(id);
        if (this.rand() < (this.behaviour.showLate as number)) this.send({ type: 'show-cards', cards: mine.cards.filter((card) => card !== mine.thrown) });
      }
    }
    if (this.behaviour.straddle === true && view.config.straddle === true && view.you?.seat != null && view.you.straddle !== true && view.closed === null) {
      const id = `straddle:${view.seq}`;
      if (!this.acted.has('straddle')) {
        this.acted.add('straddle');
        this.acted.add(id);
        this.send({ type: 'set-straddle', on: true });
      }
    }
    const me = view.you;
    if (me !== null && me.seat !== null && me.stack === 0 && me.rebuyRequest === null && (this.behaviour.rebuy ?? 0) > 0) {
      const live = hand !== null && hand.phase !== 'complete' && hand.seats.some((entry) => entry.seat === me.seat && !entry.folded);
      const id = `rebuy:${view.handsPlayed}`;
      if (!live && !this.acted.has(id)) {
        this.acted.add(id);
        this.send({ type: 'rebuy', amount: this.behaviour.rebuy as number });
      }
    }
    if (me?.host === true && this.behaviour.approve === true) {
      for (const other of view.players) {
        // Once a request: a view that was on its way when the approval went still shows the request.
        const id = `approve:${other.playerId}`;
        if (other.rebuyRequest === null) {
          this.acted.delete(id);
        } else if (!this.acted.has(id)) {
          this.acted.add(id);
          this.send({ type: 'approve-rebuy', playerId: other.playerId });
        }
      }
    }
    if (hand === null || hand.legal === null || !this.behaviour.act) return;
    if (this.behaviour.stopAt?.(view) === true) return;
    const id = `${hand.handNo}:${hand.history.length}`;
    if (this.acted.has(id)) return;
    this.acted.add(id);
    const mine = hand.seats.find((entry) => entry.seat === me?.seat);
    if (hand.timeBought === null && (mine?.stack ?? 0) > view.config.timeBank.price + 1 && this.rand() < (this.behaviour.buyTime ?? 0)) {
      this.timesBought += 1;
      this.send({ type: 'buy-time' });
      // The view after buying has fewer chips: act on that one.
      this.acted.delete(id);
      return;
    }
    this.send({ type: 'act', action: this.choose(view) });
  }

  /** Random play with no voluntary all-in: deep stacks keep everyone in the game. */
  private choose(view: TableView): PlayerAction {
    const hand = view.hand as NonNullable<TableView['hand']>;
    const legal = hand.legal as NonNullable<typeof hand.legal>;
    const roll = this.rand();
    if (legal.raise !== null && roll < (this.behaviour.allIn ?? 0)) return { type: 'raise', to: legal.raise.max };
    if (legal.raise !== null && roll < 0.25) {
      const to = Math.min(legal.raise.max, legal.raise.min + Math.floor(this.rand() * hand.bigBlind * 3));
      return { type: 'raise', to };
    }
    if (legal.call > 0) return roll < 0.45 && (this.behaviour.allIn ?? 0) < 1 ? { type: 'fold' } : { type: 'call' };
    return { type: 'check' };
  }
}
