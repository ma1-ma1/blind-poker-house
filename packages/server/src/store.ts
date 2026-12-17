/**
 * The server's SQLite database: the journal of every table, and the players'
 * credentials kept apart from it. The journal holds the table's secrets (the
 * server secret of every attempt) and never leaves the server; credentials
 * hold only a slow salted hash of each pin and a hash of the session token,
 * and the count of wrong pins under each nick, so that a restart does not
 * give a guesser five more tries.
 */

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import type { TableEvent } from '@bph/engine';

export interface Credentials {
  tableId: string;
  playerId: string;
  /** The nick as compared: lower case. */
  nickKey: string;
  salt: string;
  pinHash: string;
  /** SHA-256 of the current session token; one device at a time. */
  tokenHash: string;
}

export interface PinFailure {
  count: number;
  lockedUntil: number;
}

interface CredentialsRow {
  table_id: string;
  player_id: string;
  nick_key: string;
  salt: string;
  pin_hash: string;
  token_hash: string;
}

const fromRow = (row: CredentialsRow): Credentials => ({
  tableId: row.table_id,
  playerId: row.player_id,
  nickKey: row.nick_key,
  salt: row.salt,
  pinHash: row.pin_hash,
  tokenHash: row.token_hash,
});

export class Store {
  private readonly db: Database.Database;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    if (path !== ':memory:') this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        table_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        at INTEGER NOT NULL,
        type TEXT NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (table_id, seq)
      );
      CREATE TABLE IF NOT EXISTS credentials (
        table_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        nick_key TEXT NOT NULL,
        salt TEXT NOT NULL,
        pin_hash TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        PRIMARY KEY (table_id, player_id),
        UNIQUE (table_id, nick_key)
      );
      CREATE TABLE IF NOT EXISTS pin_failures (
        table_id TEXT NOT NULL,
        nick_key TEXT NOT NULL,
        count INTEGER NOT NULL,
        locked_until INTEGER NOT NULL,
        PRIMARY KEY (table_id, nick_key)
      );
    `);
  }

  tableIds(): string[] {
    return (this.db.prepare('SELECT DISTINCT table_id FROM events ORDER BY table_id').all() as Array<{ table_id: string }>).map(
      (row) => row.table_id,
    );
  }

  events(tableId: string): TableEvent[] {
    const rows = this.db.prepare('SELECT data FROM events WHERE table_id = ? ORDER BY seq').all(tableId) as Array<{ data: string }>;
    return rows.map((row) => JSON.parse(row.data) as TableEvent);
  }

  /** Appends events numbered from `firstSeq`. */
  append(tableId: string, firstSeq: number, events: readonly TableEvent[]): void {
    const insert = this.db.prepare('INSERT INTO events (table_id, seq, at, type, data) VALUES (?, ?, ?, ?, ?)');
    events.forEach((event, k) => insert.run(tableId, firstSeq + k, event.at, event.type, JSON.stringify(event)));
  }

  byNick(tableId: string, nickKey: string): Credentials | undefined {
    const row = this.db.prepare('SELECT * FROM credentials WHERE table_id = ? AND nick_key = ?').get(tableId, nickKey) as
      | CredentialsRow
      | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  byToken(tableId: string, tokenHash: string): Credentials | undefined {
    const row = this.db.prepare('SELECT * FROM credentials WHERE table_id = ? AND token_hash = ?').get(tableId, tokenHash) as
      | CredentialsRow
      | undefined;
    return row === undefined ? undefined : fromRow(row);
  }

  addCredentials(credentials: Credentials): void {
    this.db
      .prepare('INSERT INTO credentials (table_id, player_id, nick_key, salt, pin_hash, token_hash) VALUES (?, ?, ?, ?, ?, ?)')
      .run(credentials.tableId, credentials.playerId, credentials.nickKey, credentials.salt, credentials.pinHash, credentials.tokenHash);
  }

  setToken(tableId: string, playerId: string, tokenHash: string): void {
    this.db.prepare('UPDATE credentials SET token_hash = ? WHERE table_id = ? AND player_id = ?').run(tokenHash, tableId, playerId);
  }

  transaction<T>(work: () => T): T {
    return this.db.transaction(work)();
  }

  /** The host reset the pin: the next login under this nick sets a new one. */
  resetPin(tableId: string, playerId: string): void {
    this.db.prepare("UPDATE credentials SET salt = '', pin_hash = '' WHERE table_id = ? AND player_id = ?").run(tableId, playerId);
  }

  setPin(tableId: string, playerId: string, salt: string, pinHash: string): void {
    this.db.prepare('UPDATE credentials SET salt = ?, pin_hash = ? WHERE table_id = ? AND player_id = ?').run(salt, pinHash, tableId, playerId);
  }

  /** Wrong pins in a row under a nick, and until when it is locked (0: not locked). Kept over a restart. */
  failure(tableId: string, nickKey: string): PinFailure | undefined {
    const row = this.db.prepare('SELECT count, locked_until FROM pin_failures WHERE table_id = ? AND nick_key = ?').get(tableId, nickKey) as
      | { count: number; locked_until: number }
      | undefined;
    return row === undefined ? undefined : { count: row.count, lockedUntil: row.locked_until };
  }

  setFailure(tableId: string, nickKey: string, failure: PinFailure): void {
    this.db
      .prepare('INSERT INTO pin_failures (table_id, nick_key, count, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT (table_id, nick_key) DO UPDATE SET count = excluded.count, locked_until = excluded.locked_until')
      .run(tableId, nickKey, failure.count, failure.lockedUntil);
  }

  clearFailure(tableId: string, nickKey: string): void {
    this.db.prepare('DELETE FROM pin_failures WHERE table_id = ? AND nick_key = ?').run(tableId, nickKey);
  }

  close(): void {
    this.db.close();
  }
}
