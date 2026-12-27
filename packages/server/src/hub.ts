/**
 * The tables this server runs. Each table is its journal folded by the
 * engine; this file adds what the engine leaves out on purpose: the clock,
 * the server's randomness, the database, the players' sockets and their
 * credentials.
 *
 * Every change goes the same way: decide, append the events to the journal,
 * apply them, send every connected player his view, and set the one timer
 * the table needs next (the key window, the turn clock or the next deal),
 * from the times in the journal. After a restart the journal is replayed, an
 * attempt to deal that was not finished is voided, and the timers are set
 * again the same way.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  apply,
  createTable,
  decide,
  initialState,
  nextDue,
  normalizeNick,
  replayTable,
  tableLog,
  viewFor,
  type DecideResult,
  type LogEntry,
  type TableCommand,
  type TableConfigInput,
  type TableState,
  type VariantId,
  runoutSteps,
  type HandState,
} from '@bph/engine';
import { EquityWorker } from './equity.js';
import { checkPin, hashPin, PIN_PATTERN } from './pin.js';
import type { Store } from './store.js';

export interface Timing {
  keyWindowMs: number;
  turnMs: number;
  pauseMs: number;
  choiceMs: number;
  discardMs: number;
  runItTwiceMs: number;
  /** Time to buy chips again after losing them all. */
  rebuyMs: number;
  /** The host out of touch this long: his right goes to the next player in touch. */
  hostAwayMs: number;
  /** A new table closes by itself after this long with nothing happening. */
  idleMs: number;
  /** One step of the show of an all-in run-out; the next hand waits for the show. */
  runoutStepMs: number;
  /** New tables pause by how a hand ended: 3 s, 6 s, 7.5 s on two boards (stage D3). */
  pauseByHand: boolean;
  /** New tables wait this long after a pot without a showdown, whatever the host's pause (stage D7). */
  foldPauseMs: number;
  /** After a rabbit the next hand waits at least this long (stage D5). */
  rabbitMs: number;
}

/**
 * 2 s for the keys (plan), 20 + 5 s to act, 6 s between hands, 10 s to choose a game, 15 s to throw a card or answer
 * run it twice, 10 s to buy chips again, 2 minutes out of touch for the host.
 */
export const DEFAULT_TIMING: Timing = {
  keyWindowMs: 2000,
  turnMs: 25_000,
  pauseMs: 6000,
  choiceMs: 10_000,
  discardMs: 15_000,
  runItTwiceMs: 15_000,
  rebuyMs: 10_000,
  hostAwayMs: 120_000,
  idleMs: 30 * 60_000,
  runoutStepMs: 4000,
  pauseByHand: true,
  foldPauseMs: 3000,
  rabbitMs: 2500,
};

export const PIN_TRIES = 5;
const MAX_TIMER_MS = 2 ** 31 - 1;

/** The quick reactions; at most one a second from a player. */
export const REACTIONS = ['👍', '👏', '😂', '😮', '😢', '🔥'];
const REACTION_GAP_MS = 1000;
export const LOCK_MS = 5 * 60_000;
/**
 * Nicks at a table, seated or not (decided by Claude 17.12.2026, the list "for a chat on Opus", point 1): every nick is
 * a slow pin hash and a line in every view, and a table has nine seats.
 */
export const MAX_NICKS = 30;
/** Slow pin hashes a minute at one table, new nicks and known ones alike: a flood of joins cannot hold the server. */
export const JOIN_HASHES_PER_MINUTE = 30;
/** A player's log is read anew at most once in this long; the journal is played whole for it. */
export const LOG_GAP_MS = 1000;

/** The part of a socket the hub needs. */
export interface Peer {
  send(text: string): void;
  close(code: number, reason: string): void;
}

export interface HubOptions {
  store: Store;
  /** Code that opens table creation; creation is closed without it. */
  ownerCode?: string | undefined;
  timing?: Partial<Timing>;
  now?: () => number;
  random?: (bytes: number) => Buffer;
  log?: (message: string, error?: unknown) => void;
}

export class HubError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const nickKey = (nick: string): string => nick.toLocaleLowerCase('ru');

function randomId(random: (bytes: number) => Buffer, length: number): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  while (id.length < length) {
    for (const byte of random(length)) {
      // 252 = 7 * 36: no letter is likelier than another.
      if (byte < 252 && id.length < length) id += alphabet[byte % 36];
    }
  }
  return id;
}

class TableRunner {
  state: TableState;
  readonly peers = new Map<string, Peer>();
  /** The shares of the last all-in run-out, for whoever comes in during the show. */
  private equity: { handNo: number; text: string } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private hostTimer: NodeJS.Timeout | null = null;
  /** New nicks whose pins are being hashed: they count against the limit of nicks already. */
  joining = 0;
  /** When the slow pin hashes of the last minute began. */
  hashes: number[] = [];
  /** The last reading of each player's log, and the table's step it was read at. */
  readonly logs = new Map<string, { seq: number; at: number; entries: LogEntry[] }>();

  constructor(
    private readonly hub: TableHub,
    state: TableState,
  ) {
    this.state = state;
  }

  get tableId(): string {
    return this.state.config.tableId;
  }

  /** Decides, journals, applies, tells everyone and sets the next timer. `alongside` runs in the same transaction. */
  handle(command: TableCommand, alongside?: () => void): DecideResult {
    const now = this.hub.now();
    const result = decide(this.state, command, now);
    if (!result.ok) return result;
    if (result.events.length === 0 && alongside === undefined) return result;
    // Applied before it is written: an event the table cannot take must never reach the journal, or the table could
    // not be replayed again. If apply throws, nothing has changed and the caller gets the error.
    let next = this.state;
    for (const event of result.events) next = apply(next, event);
    const firstSeq = this.state.seq + 1;
    this.hub.store.transaction(() => {
      this.hub.store.append(this.tableId, firstSeq, result.events);
      alongside?.();
    });
    const before = this.state.hand;
    this.state = next;
    for (const event of result.events) {
      // The pin is the server's: the table keeps only the record of the reset.
      if (event.type === 'pin-reset') this.hub.store.resetPin(this.tableId, event.target);
    }
    this.broadcast();
    this.schedule();
    this.watchHost();
    const hand = this.state.hand;
    if (hand !== null && hand.state.phase === 'complete' && (before?.handNo !== hand.handNo || before.state.phase !== 'complete')) this.sendEquity(hand.handNo, hand.state);
    return result;
  }

  /**
   * An all-in hand that ran out: everyone's share of the pot at each step of the show.
   * After the view has gone out, so the hand is never held up; not journaled. By now
   * every card it uses is turned up on the table. Worked out in a thread of its own:
   * up to two seconds in 5-2 with many players, when no table would be answered.
   */
  private sendEquity(handNo: number, state: HandState): void {
    if (runoutSteps(state) === 0) return;
    this.hub.equity
      .compute(state, this.hub.random(4).readUInt32BE(0))
      .then((steps) => {
        if (this.hub.closed) return;
        const bySeat = steps.map((step) => Object.fromEntries(step.map(({ seat, percent }) => [seat, percent])));
        // On two boards the shares on each go with them: by step, by board (stage D9).
        const count = steps[0]?.[0]?.boards?.length ?? 0;
        const boards = steps.map((step) => Array.from({ length: count }, (_, b) => Object.fromEntries(step.map((entry) => [entry.seat, entry.boards?.[b] ?? 0]))));
        const text = JSON.stringify({ type: 'equity', handNo, steps: bySeat, ...(count === 0 ? {} : { boards }) });
        this.equity = { handNo, text };
        for (const peer of this.peers.values()) peer.send(text);
      })
      .catch((error: unknown) => this.hub.log(`table ${this.tableId}: equity failed`, error));
  }

  /** Who comes in during a show gets its shares too. */
  sendLastEquity(playerId: string): void {
    if (this.equity !== null && this.equity.handNo === this.state.hand?.handNo) this.peers.get(playerId)?.send(this.equity.text);
  }

  /** The host out of touch for a while: his right goes to the next player in touch. */
  watchHost(): void {
    const away = !this.peers.has(this.state.actingHostId) && !this.hub.closed;
    if (!away) {
      if (this.hostTimer !== null) clearTimeout(this.hostTimer);
      this.hostTimer = null;
      return;
    }
    if (this.hostTimer !== null) return;
    this.hostTimer = setTimeout(() => {
      this.hostTimer = null;
      try {
        this.handle({ type: 'host-offline', connected: [...this.peers.keys()] });
      } catch (error) {
        this.hub.log(`table ${this.tableId}: host watch failed`, error);
      }
    }, this.hub.timing.hostAwayMs);
  }

  broadcast(): void {
    for (const playerId of this.peers.keys()) this.sendView(playerId);
  }

  sendView(playerId: string): void {
    const peer = this.peers.get(playerId);
    if (peer === undefined) return;
    const view = viewFor(this.state, playerId, new Set(this.peers.keys()), this.hub.now());
    peer.send(JSON.stringify({ type: 'view', view }));
  }

  notify(playerId: string, text: string): void {
    this.peers.get(playerId)?.send(JSON.stringify({ type: 'notice', text }));
  }

  schedule(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const due = nextDue(this.state);
    if (due === null || this.hub.closed) return;
    // A timer takes 2^31 - 1 ms at most; one that fires early finds nothing due and is set again.
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, due.at - this.hub.now()));
    this.timer = setTimeout(() => this.fire(), delay);
  }

  private fire(): void {
    this.timer = null;
    const due = nextDue(this.state);
    if (due === null) return;
    if (this.hub.now() < due.at) {
      this.schedule();
      return;
    }
    try {
      const command: TableCommand =
        due.kind === 'start-attempt' ? { type: 'start-attempt', serverSecret: this.hub.random(32).toString('hex') } : { type: 'tick' };
      const result = this.handle(command);
      if (!result.ok) this.schedule();
    } catch (error) {
      this.hub.log(`table ${this.tableId}: timer failed`, error);
    }
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.hostTimer !== null) clearTimeout(this.hostTimer);
    this.hostTimer = null;
  }
}

export class TableHub {
  readonly store: Store;
  readonly now: () => number;
  readonly random: (bytes: number) => Buffer;
  readonly log: (message: string, error?: unknown) => void;
  closed = false;
  readonly timing: Timing;
  /** The shares of all-in run-outs, off the main thread. */
  readonly equity: EquityWorker;
  private readonly ownerHash: Buffer | null;
  private readonly runners = new Map<string, TableRunner>();
  private readonly reacted = new Map<string, number>();

  constructor(options: HubOptions) {
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.random = options.random ?? randomBytes;
    this.log = options.log ?? ((message, error) => console.error(message, error));
    this.timing = { ...DEFAULT_TIMING, ...options.timing };
    this.ownerHash = options.ownerCode ? Buffer.from(sha256(options.ownerCode), 'hex') : null;
    this.equity = new EquityWorker(undefined, this.log);
  }

  /** Replays every table's journal; voids attempts a restart cut short; sets the timers. */
  restore(): void {
    for (const tableId of this.store.tableIds()) {
      try {
        const runner = new TableRunner(this, replayTable(this.store.events(tableId)));
        this.runners.set(tableId, runner);
        runner.handle({ type: 'restart' });
        runner.schedule();
        runner.watchHost();
      } catch (error) {
        // One table that cannot be replayed must not keep every other table down. Its journal stays in the database.
        this.runners.get(tableId)?.stop();
        this.runners.delete(tableId);
        this.log(`table ${tableId}: could not be restored`, error);
      }
    }
  }

  stateOf(tableId: string): TableState | undefined {
    return this.runners.get(tableId)?.state;
  }

  journal(tableId: string) {
    return this.store.events(tableId);
  }

  /** A quick reaction of a seated player, to everyone at the table at once. Not kept. */
  react(tableId: string, playerId: string, emoji: unknown): { code: string; message: string } | null {
    const runner = this.runners.get(tableId);
    if (runner === undefined) return { code: 'no-table', message: 'такого стола нет' };
    const seat = runner.state.players.find((player) => player.playerId === playerId)?.seat ?? null;
    if (seat === null) return { code: 'not-seated', message: 'реакции — у тех, кто за столом' };
    if (typeof emoji !== 'string' || !REACTIONS.includes(emoji)) return { code: 'bad-reaction', message: 'такой реакции нет' };
    const key = `${tableId}:${playerId}`;
    const last = this.reacted.get(key) ?? -Infinity;
    if (this.now() - last < REACTION_GAP_MS) return { code: 'too-fast', message: 'не чаще раза в секунду' };
    this.reacted.set(key, this.now());
    const text = JSON.stringify({ type: 'reaction', seat, emoji });
    for (const peer of runner.peers.values()) peer.send(text);
    return null;
  }

  /**
   * The table log as this player may see it now. Read anew only when the table moved on, and not more often than once
   * in LOG_GAP_MS: a request sooner gets the last reading (a log comes on request, and is a moment old anyway).
   */
  logFor(tableId: string, playerId: string): LogEntry[] {
    const runner = this.runners.get(tableId);
    if (runner === undefined) return [];
    const last = runner.logs.get(playerId);
    const now = this.now();
    if (last !== undefined && (last.seq === runner.state.seq || now - last.at < LOG_GAP_MS)) return last.entries;
    const entries = tableLog(this.store.events(tableId), playerId);
    runner.logs.set(playerId, { seq: runner.state.seq, at: now, entries });
    return entries;
  }

  /** One more slow pin hash at this table, or a refusal when the minute has had its share. */
  private countHash(runner: TableRunner): void {
    const now = this.now();
    runner.hashes = runner.hashes.filter((at) => now - at < 60_000);
    const oldest = runner.hashes[0];
    if (runner.hashes.length >= JOIN_HASHES_PER_MINUTE && oldest !== undefined) {
      throw new HubError(429, 'too-many', 'слишком много попыток входа за минуту', { retryAfterSeconds: Math.ceil((oldest + 60_000 - now) / 1000) });
    }
    runner.hashes.push(now);
  }

  info(tableId: string): Record<string, unknown> | undefined {
    const state = this.stateOf(tableId);
    if (state === undefined) return undefined;
    const { smallBlind, bigBlind, buyIn, seats } = state.config;
    return { tableId, smallBlind, bigBlind, buyIn, seats, players: state.players.length, running: state.running };
  }

  async createTable(body: Record<string, unknown>): Promise<{ tableId: string; playerId: string; token: string }> {
    if (this.ownerHash === null) throw new HubError(403, 'creation-closed', 'создание столов закрыто');
    const code = typeof body.ownerCode === 'string' ? Buffer.from(sha256(body.ownerCode), 'hex') : Buffer.alloc(32);
    if (!timingSafeEqual(code, this.ownerHash)) throw new HubError(403, 'wrong-owner-code', 'неверный код владельца');
    const nick = normalizeNick(body.nick);
    if (nick === null) throw new HubError(400, 'bad-nick', 'ник — от 1 до 20 символов');
    const pin = body.pin;
    if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) throw new HubError(400, 'bad-pin', 'пин-код — от 4 до 12 цифр');

    const { hostAwayMs: _hostAwayMs, ...tableTiming } = this.timing;
    const tableId = randomId(this.random, 10);
    const playerId = randomId(this.random, 12);
    // Games: texas alone unless the creator lists them; run it twice on unless he turns it off.
    const games = Array.isArray(body.games) && body.games.length > 0 ? (body.games as VariantId[]) : (['texas'] as VariantId[]);
    const config: TableConfigInput = {
      tableId,
      smallBlind: Number(body.smallBlind),
      bigBlind: Number(body.bigBlind),
      buyIn: Number(body.buyIn),
      seats: body.seats === undefined ? 9 : Number(body.seats),
      ...tableTiming,
      schedule: { mode: body.mode === 'dealers-choice' ? 'dealers-choice' : 'sequence', games, change: { every: 'hand' } },
      runItTwice: body.runItTwice !== false,
      // Rabbit hunting: new tables have it on (stage D5).
      rabbit: body.rabbit !== false,
    };
    let events;
    try {
      events = createTable(config, { playerId, nick }, this.now());
    } catch (error) {
      throw new HubError(400, 'bad-table', error instanceof Error ? error.message : 'bad table');
    }
    const { salt, pinHash } = await hashPin(pin);
    const token = this.random(32).toString('base64url');
    this.store.transaction(() => {
      this.store.append(tableId, 1, events);
      this.store.addCredentials({ tableId, playerId, nickKey: nickKey(nick), salt, pinHash, tokenHash: sha256(token) });
    });
    const runner = new TableRunner(this, initialState(events[0] as (typeof events)[number]));
    this.runners.set(tableId, runner);
    return { tableId, playerId, token };
  }

  async join(tableId: string, body: Record<string, unknown>): Promise<{ playerId: string; token: string }> {
    const runner = this.runners.get(tableId);
    if (runner === undefined) throw new HubError(404, 'no-table', 'такого стола нет');
    const nick = normalizeNick(body.nick);
    if (nick === null) throw new HubError(400, 'bad-nick', 'ник — от 1 до 20 символов');
    const pin = body.pin;
    if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) throw new HubError(400, 'bad-pin', 'пин-код — от 4 до 12 цифр');

    // Wrong pins are counted in the database: a restart of the server does not start them again.
    const lockKey = nickKey(nick);
    const failure = this.store.failure(tableId, lockKey);
    if (failure !== undefined && failure.lockedUntil > this.now()) {
      throw new HubError(429, 'locked', 'вход под этим ником временно закрыт', {
        retryAfterSeconds: Math.ceil((failure.lockedUntil - this.now()) / 1000),
      });
    }

    const known = this.store.byNick(tableId, nickKey(nick));
    if (known === undefined && runner.state.players.length + runner.joining >= MAX_NICKS) {
      throw new HubError(409, 'table-full', `за столом уже ${MAX_NICKS} ников`);
    }
    this.countHash(runner);
    if (known !== undefined) {
      if (known.pinHash === '') {
        // The host reset the pin: this one is the new pin.
        const { salt, pinHash } = await hashPin(pin);
        this.store.setPin(tableId, known.playerId, salt, pinHash);
      } else {
        // The try is counted before the slow hash, not after it: pins sent all at once would otherwise each see the
        // count as it stood before the others, and none of them would lock the nick. A lock that has run out starts
        // the count again.
        const expired = failure !== undefined && failure.lockedUntil !== 0 && failure.lockedUntil <= this.now();
        const count = expired ? 1 : (failure?.count ?? 0) + 1;
        const lockedUntil = count >= PIN_TRIES ? this.now() + LOCK_MS : 0;
        const mine = { count, lockedUntil };
        this.store.setFailure(tableId, lockKey, mine);
        if (!(await checkPin(pin, known.salt, known.pinHash))) {
          if (lockedUntil > 0) {
            runner.notify(
              runner.state.hostId,
              `Пять неверных пин-кодов подряд для ника «${nick}»: вход под ним закрыт на ${LOCK_MS / 60_000} минут.`,
            );
            throw new HubError(429, 'locked', 'вход под этим ником временно закрыт', { retryAfterSeconds: LOCK_MS / 1000 });
          }
          throw new HubError(401, 'wrong-pin', 'неверный пин-код');
        }
        // The right pin clears the count it was itself counted in, and no later one (a later try counted one more).
        const now = this.store.failure(tableId, lockKey);
        if (now !== undefined && now.count === mine.count && now.lockedUntil === mine.lockedUntil) this.store.clearFailure(tableId, lockKey);
      }
      if (known.pinHash === '') this.store.clearFailure(tableId, lockKey);
      const token = this.random(32).toString('base64url');
      this.store.setToken(tableId, known.playerId, sha256(token));
      // One device at a time: the old one is let go.
      const old = runner.peers.get(known.playerId);
      if (old !== undefined) {
        runner.peers.delete(known.playerId);
        old.close(4001, 'вход с другого устройства');
        runner.broadcast();
      }
      return { playerId: known.playerId, token };
    }

    runner.joining += 1;
    let hashed: { salt: string; pinHash: string };
    try {
      hashed = await hashPin(pin);
    } finally {
      runner.joining -= 1;
    }
    const { salt, pinHash } = hashed;
    const playerId = randomId(this.random, 12);
    const token = this.random(32).toString('base64url');
    if (runner.state.players.length >= MAX_NICKS) throw new HubError(409, 'table-full', `за столом уже ${MAX_NICKS} ников`);
    // The pin hash took a while: the nick could have been taken since. The table decides.
    const result = runner.handle({ type: 'join', playerId, nick }, () =>
      this.store.addCredentials({ tableId, playerId, nickKey: nickKey(nick), salt, pinHash, tokenHash: sha256(token) }),
    );
    if (!result.ok) throw new HubError(409, result.error.code, 'этот ник за столом занят');
    return { playerId, token };
  }

  /** The player a session token belongs to, or null. */
  authenticate(tableId: string, token: unknown): string | null {
    if (typeof token !== 'string' || token.length === 0 || !this.runners.has(tableId)) return null;
    return this.store.byToken(tableId, sha256(token))?.playerId ?? null;
  }

  attach(tableId: string, playerId: string, peer: Peer): void {
    const runner = this.runners.get(tableId);
    if (runner === undefined) return;
    const old = runner.peers.get(playerId);
    if (old !== undefined && old !== peer) old.close(4001, 'вход с другого устройства');
    runner.peers.set(playerId, peer);
    const result = runner.handle({ type: 'connected', playerId });
    if (!result.ok || result.events.length === 0) runner.broadcast();
    runner.sendLastEquity(playerId);
    // The creator of the table is back: his right comes back to him.
    if (playerId === runner.state.hostId) runner.handle({ type: 'host-online', playerId });
    runner.watchHost();
  }

  detach(tableId: string, playerId: string, peer: Peer): void {
    const runner = this.runners.get(tableId);
    if (runner === undefined || runner.peers.get(playerId) !== peer) return;
    runner.peers.delete(playerId);
    runner.broadcast();
    runner.watchHost();
  }

  /** A player's command; the error to send back, if any. */
  command(tableId: string, command: TableCommand): { code: string; message: string } | null {
    const runner = this.runners.get(tableId);
    if (runner === undefined) return { code: 'no-table', message: 'такого стола нет' };
    try {
      const filled: TableCommand = command.type === 'vote-host' ? { ...command, connected: [...runner.peers.keys()] } : command;
      const result = runner.handle(filled);
      return result.ok ? null : result.error;
    } catch (error) {
      this.log(`table ${tableId}: command ${command.type} failed`, error);
      return { code: 'server-error', message: 'ошибка сервера' };
    }
  }

  close(): void {
    this.closed = true;
    void this.equity.close();
    for (const runner of this.runners.values()) {
      runner.stop();
      for (const peer of runner.peers.values()) peer.close(1001, 'сервер перезапускается');
      runner.peers.clear();
    }
  }
}
