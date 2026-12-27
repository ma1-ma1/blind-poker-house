/**
 * The table's socket in the browser: says hello with the session token, keeps
 * the latest view, plays the player's side of the fairness protocol by
 * itself, keeps the player's keys in this browser until the game is over,
 * and comes back after a dropped connection.
 */

import { commitFor, dealtEntry, handKeyMark, protocolStep, revealedEntry, type KeyEntry, type KeyMark, type KeyRing } from './protocol.js';
import { handWrong, seenEntry, seenKeyless, seenLine, type SeenCheck, type ShownHands } from './seen.js';
import { keysKey, shownKey, type RunoutShares, type Session } from './state.js';
import type { ClientMessage, LogEntryView, ServerMessage, TableView } from './types.js';

export type LinkStatus = 'connecting' | 'online' | 'offline' | 'replaced' | 'signed-out';

export interface ClientState {
  link: LinkStatus;
  view: TableView | null;
  /** performance.now() when the view came, for the turn clock. */
  receivedAt: number;
  /**
   * When the hand on the table ended, in performance.now() (stage D10): who opens the table or reloads the page in the
   * middle of the pause sees the step of it that goes on. `found`: the screen did not see the end, the log told it.
   */
  ended: { handNo: number; at: number; found: boolean } | null;
  /** D10: per hand number, whether my key went into its deck. */
  marks: Record<number, KeyMark>;
  /** Per hand number, what on the screen was not as announced, or not as in the file (stage D8). */
  wrong: Record<number, string>;
  error: { code: string; message: string } | null;
  notices: string[];
  /** The table log, once asked for. */
  log: LogEntryView[] | null;
  /** Quick reactions as they came, the last few. */
  reactions: Array<{ seat: number; emoji: string; at: number }>;
  /** The shares of the last all-in run-out, step by step (stage D2). */
  equity: RunoutShares | null;
}

/** What this browser keeps under a name; nothing where there is none, or it cannot be read. */
function load<T extends object>(key: string): T {
  try {
    const text = localStorage.getItem(key);
    return (text === null ? {} : JSON.parse(text)) as T;
  } catch {
    return {} as T;
  }
}

function save(key: string, value: object): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode without storage: what is kept lives as long as the page.
  }
}

export class TableConnection {
  state: ClientState = { link: 'connecting', view: null, receivedAt: 0, ended: null, marks: {}, wrong: {}, error: null, notices: [], log: null, reactions: [], equity: null };
  private socket: WebSocket | null = null;
  private keys: KeyRing;
  private shown: ShownHands;
  private readonly committing = new Set<string>();
  private readonly revealed = new Set<string>();
  private retry = 0;
  private retryTimer: number | undefined;
  private stopped = false;
  /** The hand on the table was over before this screen saw it: the log is asked when. */
  private missed = false;
  /** Hands the published file does not bear out, with the line for each. */
  private failed = new Map<number, string>();

  constructor(
    private readonly tableId: string,
    private readonly session: Session,
    private readonly onChange: (state: ClientState) => void,
  ) {
    this.keys = load<KeyRing>(keysKey(tableId));
    this.shown = load<ShownHands>(shownKey(tableId));
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.retryTimer);
    this.socket?.close(1000, 'leaving');
    this.socket = null;
  }

  /** The keys this device made, for the check at the end of the game. */
  ownKeys(): KeyRing {
    return { ...this.keys };
  }

  /** The hands it was shown under numbers it has no key for. */
  shownHands(): ShownHands {
    return { ...this.shown };
  }

  /** The check of the cards seen against the file, at the end of the game: the shield of a hand that failed goes red. */
  fileChecked(check: SeenCheck): void {
    this.failed = new Map(check.wrong.map(({ handNo, parts }) => [handNo, seenLine(handNo, parts)]));
    if (this.failed.size > 0 && this.state.view !== null) this.update(this.handState(this.state.view));
  }

  /** The mark of the hand on the table and, when something on the screen was wrong, the line that says what. */
  private handState(view: TableView): Pick<ClientState, 'marks' | 'wrong'> {
    const { marks, wrong } = this.state;
    const handNo = view.hand?.handNo ?? 0;
    const mark = handKeyMark(view, this.keys);
    const failed = this.failed.get(handNo);
    const line = failed ?? handWrong(view, this.keys, this.shown);
    return {
      marks: mark === null ? marks : { ...marks, [handNo]: line !== null && (mark === 'included' || mark === 'missing') ? 'altered' : mark },
      wrong: line === null ? wrong : { ...wrong, [handNo]: line },
    };
  }

  send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  clearError(): void {
    this.update({ error: null });
  }

  private update(change: Partial<ClientState>): void {
    this.state = { ...this.state, ...change };
    this.onChange(this.state);
  }

  private open(): void {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${scheme}://${location.host}/api/tables/${this.tableId}/ws`);
    this.socket = socket;
    this.update({ link: 'connecting' });
    socket.addEventListener('open', () => {
      this.retry = 0;
      socket.send(JSON.stringify({ type: 'hello', token: this.session.token }));
    });
    socket.addEventListener('message', (event) => this.receive(String(event.data)));
    socket.addEventListener('close', (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (event.code === 4001) return this.update({ link: 'replaced' });
      if (event.code === 4401) return this.update({ link: 'signed-out' });
      if (this.stopped) return;
      this.update({ link: 'offline' });
      this.retry += 1;
      this.retryTimer = window.setTimeout(() => this.open(), Math.min(5000, 500 * 2 ** Math.min(this.retry, 4)));
    });
  }

  private receive(raw: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    if (message.type === 'error') return this.update({ error: { code: message.code, message: message.message } });
    if (message.type === 'notice') return this.update({ notices: [...this.state.notices, message.text].slice(-3) });
    if (message.type === 'log') return this.update({ log: message.entries, ...this.endFromLog(message.entries) });
    if (message.type === 'equity') {
      return this.update({ equity: { handNo: message.handNo, steps: message.steps, ...(message.boards === undefined ? {} : { boards: message.boards }) } });
    }
    if (message.type === 'reaction') {
      return this.update({ reactions: [...this.state.reactions, { seat: message.seat, emoji: message.emoji, at: performance.now() }].slice(-12) });
    }
    const view = message.view;
    // The hand dealt from an attempt of mine: kept, so that a file without that hand is noticed at the end.
    const dealt = dealtEntry(view, this.keys);
    if (dealt !== null) this.keep(dealt.id, dealt.entry);
    // What this view shows of the hand: kept too, and wrong at once when it is not what was announced or shown before.
    const seen = seenEntry(view, this.keys);
    if (seen !== null) this.keep(seen.id, seen.entry);
    const keyless = seenKeyless(view, this.keys, this.shown);
    if (keyless !== null) {
      this.shown = { ...this.shown, [keyless.id]: keyless.hand };
      save(shownKey(this.tableId), this.shown);
    }
    const now = performance.now();
    // The first view since the socket opened may find the hand long over: the table's log knows when it ended.
    const late = this.state.link !== 'online';
    const { hand } = view;
    const over = hand !== null && hand.phase === 'complete' && this.state.ended?.handNo !== hand.handNo;
    this.update({ link: 'online', view, receivedAt: now, ...(over ? { ended: { handNo: hand.handNo, at: now, found: false } } : {}), ...this.handState(view) });
    if (over && late && view.attempt === null && view.choosing === null && view.closed === null) {
      this.missed = true;
      this.send({ type: 'get-log' });
    } else if (over) this.missed = false;
    void this.protocol(view);
  }

  /** The end of the hand by the table's clock, for a screen that did not see it. */
  private endFromLog(entries: LogEntryView[]): Partial<ClientState> {
    const { ended, view, receivedAt } = this.state;
    if (ended === null || ended.found || view === null || !this.missed) return {};
    const entry = entries.find((one) => one.kind === 'hand' && one.handNo === ended.handNo);
    if (entry === undefined) return {};
    this.missed = false;
    return { ended: { handNo: ended.handNo, at: Math.min(ended.at, receivedAt - (view.serverTime - entry.at)), found: true } };
  }

  private async protocol(view: TableView): Promise<void> {
    const step = protocolStep(view, this.keys);
    if (step === null) return;
    if (step.kind === 'commit') {
      const id = `${step.handNo}:${step.attemptNo}`;
      if (this.committing.has(id)) return;
      this.committing.add(id);
      const { entry, message } = await commitFor(step);
      // The key is kept before its commitment leaves: a reload cannot lose it.
      this.keep(id, entry);
      this.send(message);
      return;
    }
    const id = `${step.message.handNo}:${step.message.attemptNo}`;
    if (this.revealed.has(id)) return;
    this.revealed.add(id);
    // The set the key is revealed into is kept before the key leaves: the file at the end is held to it.
    const mine = this.keys[id];
    if (mine !== undefined) this.keep(id, revealedEntry(mine, step.set));
    this.send(step.message);
  }

  private keep(id: string, entry: KeyEntry): void {
    this.keys = { ...this.keys, [id]: entry };
    save(keysKey(this.tableId), this.keys);
  }
}
