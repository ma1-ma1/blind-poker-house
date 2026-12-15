import { createHash } from 'node:crypto';
import {
  apply,
  createTable,
  decide,
  initialState,
  legalActions,
  viewFor,
  type TableCommand,
  type TableConfigInput,
  type TableEvent,
  type TableState,
  type TableView,
} from '../src/index.js';

/** A table driven through decide and apply, for the table tests. */
export const CONFIG: TableConfigInput = {
  tableId: 'test-table',
  smallBlind: 1,
  bigBlind: 2,
  buyIn: 200,
  seats: 9,
  keyWindowMs: 2000,
  turnMs: 25000,
  pauseMs: 0,
  runoutStepMs: 0,
};

export const hex = (seed: string): string => createHash('sha256').update(seed).digest('hex');
export const sha = (keyHex: string): string => createHash('sha256').update(Buffer.from(keyHex, 'hex')).digest('hex');

/** A table driven through decide and apply, keeping the journal. */
export class Harness {
  events: TableEvent[];
  state: TableState;
  now = 1_000_000;
  secrets = 0;

  constructor(config: TableConfigInput = CONFIG) {
    this.events = createTable(config, { playerId: 'host', nick: 'Host' }, this.now);
    this.state = initialState(this.events[0] as TableEvent);
  }

  run(command: TableCommand): TableEvent[] {
    const result = decide(this.state, command, this.now);
    if (!result.ok) throw new Error(`${command.type}: ${result.error.code}: ${result.error.message}`);
    for (const event of result.events) {
      this.state = apply(this.state, event);
      this.events.push(event);
    }
    return result.events;
  }

  attempt(command: TableCommand) {
    return decide(this.state, command, this.now);
  }

  seat(playerId: string, seat: number, buyIn = 200): void {
    if (playerId !== 'host') {
      this.run({ type: 'join', playerId, nick: playerId });
      this.run({ type: 'request-seat', playerId, seat, buyIn });
      this.run({ type: 'approve', playerId: 'host', target: playerId });
    } else {
      this.run({ type: 'request-seat', playerId, seat, buyIn });
    }
  }

  startAttempt(): void {
    this.secrets += 1;
    this.run({ type: 'start-attempt', serverSecret: hex(`server ${this.secrets}`) });
  }

  keyOf(playerId: string): string {
    const attempt = this.state.attempt;
    if (attempt === null) throw new Error('no attempt');
    return hex(`key ${playerId} ${attempt.handNo} ${attempt.attemptNo}`);
  }

  commit(playerId: string): void {
    const attempt = this.state.attempt;
    if (attempt === null) throw new Error('no attempt');
    this.run({ type: 'commit', playerId, handNo: attempt.handNo, attemptNo: attempt.attemptNo, commitment: sha(this.keyOf(playerId)) });
  }

  reveal(playerId: string, key = this.keyOf(playerId)): void {
    const attempt = this.state.attempt;
    if (attempt === null) throw new Error('no attempt');
    this.run({ type: 'reveal', playerId, handNo: attempt.handNo, attemptNo: attempt.attemptNo, key });
  }

  /** Every player in the attempt commits and reveals. */
  deal(skip: { commit?: string[]; reveal?: string[] } = {}): void {
    this.startAttempt();
    const ids = this.inAttempt();
    for (const id of ids) if (!(skip.commit ?? []).includes(id)) this.commit(id);
    if (this.state.attempt?.phase === 'commit') this.tick(this.state.config.keyWindowMs);
    for (const id of ids) {
      if ((skip.commit ?? []).includes(id) || (skip.reveal ?? []).includes(id)) continue;
      if (this.state.attempt === null) break;
      this.reveal(id);
    }
  }

  inAttempt(): string[] {
    const attempt = this.state.attempt;
    if (attempt === null) return [];
    return attempt.seats.map((seat) => this.state.players.find((p) => p.seat === seat)?.playerId as string);
  }

  tick(ms: number): TableEvent[] {
    this.now += ms;
    return this.run({ type: 'tick' });
  }

  view(playerId: string): TableView {
    return viewFor(this.state, playerId, new Set(this.state.players.map((p) => p.playerId)), this.now);
  }
}

export function threeSeated(config?: TableConfigInput): Harness {
  const table = new Harness(config);
  table.seat('host', 1);
  table.seat('bob', 3);
  table.seat('cat', 5);
  table.run({ type: 'start', playerId: 'host' });
  return table;
}


/** Folds or checks the current hand to its end. */
export function finishHand(table: Harness): void {
  while (table.state.hand !== null && table.state.hand.state.phase !== 'complete') {
    const legal = legalActions(table.state.hand.state);
    if (legal === null) throw new Error('nobody to act');
    const id = table.state.players.find((p) => p.seat === legal.seat)?.playerId as string;
    table.run({ type: 'act', playerId: id, action: legal.canCheck ? { type: 'check' } : { type: 'fold' } });
  }
}

