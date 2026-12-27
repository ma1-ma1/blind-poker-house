/**
 * The table under attack (stage 9): a random game of every kind in which, beside the ordinary play, anybody sends
 * anything at any time — bets out of turn, amounts that are not amounts, other players' commands, keys for the wrong
 * attempt, cards that are not his. After every accepted command the whole table is checked:
 *
 *  - the chips at the table are the chips that were bought, to the chip;
 *  - nobody's view and nobody's log holds a card that is not his own and was not turned up, nor a board card that has
 *    not come, nor any secret of the server or key of a player — "his own" by who was dealt the cards, whoever sits in
 *    that seat now;
 *  - the shares of an all-in are sent only for a hand whose remaining players all showed their cards;
 *  - the journal replays to the same table.
 *
 * At the end the table closes and the verifier checks every hand of its reveal file.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  VARIANT_IDS,
  apply,
  cardToString,
  createTable,
  decide,
  initialState,
  legalActions,
  nextDue,
  replayTable,
  revealFile,
  runoutSteps,
  tableLog,
  viewFor,
  type TableCommand,
  type TableEvent,
  type TableSettings,
  type TableState,
  type VariantId,
} from '../src/index.js';
import { verifyReveal } from '../../verifier/src/index.js';

const hex = (seed: string): string => createHash('sha256').update(seed).digest('hex');
const sha = (keyHex: string): string => createHash('sha256').update(Buffer.from(keyHex, 'hex')).digest('hex');

function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x9e3779b9) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 16), 0x21f0aaad);
    t = Math.imul(t ^ (t >>> 15), 0x735a2d97);
    return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
  };
}

const STREET_CARDS: Record<string, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };
const ALL_CARDS = Array.from({ length: 52 }, (_, card) => cardToString(card));
const IDS = ['host', 'bob', 'cat', 'dan', 'eve', 'fay', 'gus', 'hal', 'spy'];

class Attack {
  events: TableEvent[];
  state: TableState;
  now = 5_000_000;
  /** Hand number to seat to the player who was dealt its cards. */
  owners = new Map<number, Map<number, string>>();
  /** Hand number to the seats whose cards the showdown turned up. */
  showdown = new Map<number, number[]>();
  /** Hand number to seat to the cards its player showed with the button. */
  button = new Map<number, Map<number, number[]>>();
  /** Every secret that must never be in a view or a log: server secrets and players' keys. */
  secrets = new Set<string>();
  accepted = 0;
  refused = 0;
  counts = new Map<string, number>();
  private secretNo = 0;
  private readonly rand: () => number;
  private idle = 0;

  constructor(
    seed: number,
    private readonly wild: boolean,
  ) {
    this.rand = generator(seed);
    this.events = createTable(
      {
        tableId: `attack-${seed}`,
        smallBlind: 1,
        bigBlind: 2,
        buyIn: 100,
        seats: 9,
        keyWindowMs: 2000,
        turnMs: 25_000,
        pauseMs: 4000,
        runoutStepMs: 500,
        rebuyMs: 10_000,
        idleMs: 0,
        pauseByHand: true,
        rabbit: true,
        straddle: true,
        runItTwice: true,
        bombPot: { enabled: true, bigBlinds: 3, chance: 25 },
        schedule: { mode: this.rand() < 0.5 ? 'sequence' : 'dealers-choice', games: [...VARIANT_IDS], change: { every: 'hand' } },
      },
      { playerId: 'host', nick: 'host' },
      this.now,
    );
    this.state = initialState(this.events[0] as TableEvent);
  }

  int(lo: number, hi: number): number {
    return lo + Math.floor(this.rand() * (hi - lo + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.rand() * items.length)] as T;
  }

  /** Sends a command as the server would: decides, applies, checks. True when it changed the table. */
  send(command: TableCommand): boolean {
    const result = decide(this.state, command, this.now);
    if (!result.ok) {
      this.refused += 1;
      return false;
    }
    const sender = 'playerId' in command ? command.playerId : null;
    for (const event of result.events) {
      // Whoever acts, shows or pays does it for the cards he was dealt himself.
      const handNo = this.state.hand?.handNo ?? 0;
      const dealtTo = (seat: number): string | undefined => this.owners.get(handNo)?.get(seat);
      if (event.type === 'acted' && command.type === 'act' && dealtTo(event.action.seat) !== sender) throw new Error(`${sender} acted for seat ${event.action.seat}`);
      if (event.type === 'time-bought' && dealtTo(event.seat) !== sender) throw new Error(`${sender} paid for seat ${event.seat}`);
      if (event.type === 'cards-shown' && dealtTo(event.seat) !== sender) throw new Error(`${sender} showed the cards of seat ${event.seat}, dealt to ${dealtTo(event.seat)}`);
      if (event.type === 'rabbit-shown' && ![...(this.owners.get(handNo)?.values() ?? [])].includes(sender ?? '')) throw new Error(`${sender} was not dealt in and asked for the rabbit`);
      if ((event.type === 'committed' || event.type === 'key-revealed') && this.state.players.find((p) => p.seat === event.seat)?.playerId !== sender) throw new Error(`${sender} sent a key for seat ${event.seat}`);

      this.state = apply(this.state, event);
      this.events.push(event);
      this.counts.set(event.type, (this.counts.get(event.type) ?? 0) + 1);
      // Until the next cards are out, the last hand's may be shown (27.12.2026): during the keys and the choice too.
      if (event.type === 'cards-shown' && this.state.attempt !== null) this.counts.set('shown-during-keys', (this.counts.get('shown-during-keys') ?? 0) + 1);
      if (event.type === 'cards-shown' && this.state.choosing !== null) this.counts.set('shown-during-choice', (this.counts.get('shown-during-choice') ?? 0) + 1);
      if (event.type === 'attempt-started') this.secrets.add(event.serverSecret);
      if (event.type === 'key-revealed') this.secrets.add(event.key);
      const hand = this.state.hand;
      if (event.type === 'hand-dealt') {
        if (hand === null) throw new Error('dealt and no hand');
        this.owners.set(hand.handNo, new Map(hand.state.order.map((seat) => [seat, this.state.players.find((p) => p.seat === seat)?.playerId as string])));
      }
      if (event.type === 'cards-shown' && hand !== null) {
        const seats = this.button.get(hand.handNo) ?? new Map<number, number[]>();
        seats.set(event.seat, [...(seats.get(event.seat) ?? []), ...event.cards]);
        this.button.set(hand.handNo, seats);
      }
      if (hand !== null && hand.state.phase === 'complete' && !this.showdown.has(hand.handNo)) this.showdown.set(hand.handNo, [...(hand.state.result?.shown ?? [])]);
    }
    if (result.events.length > 0) {
      this.accepted += 1;
      this.check();
    }
    return result.events.length > 0;
  }

  // -------------------------------------------------------------------------
  // What must always hold
  // -------------------------------------------------------------------------

  check(): void {
    const { state } = this;
    const hand = state.hand;
    const inPlay = hand !== null && hand.state.phase !== 'complete';

    // The chips at the table are the chips that were bought.
    let chips = 0;
    for (const player of state.players) {
      const seat = inPlay && player.seat !== null ? hand.state.seats.find((entry) => entry.seat === player.seat) : undefined;
      chips += seat === undefined ? player.stack : seat.stack + seat.committed;
      chips += player.pending;
    }
    if (inPlay) chips += hand.state.dead;
    const bought = state.players.reduce((sum, player) => sum + player.buyIns, 0);
    if (chips !== bought) throw new Error(`chips: ${chips} at the table, ${bought} bought (event ${state.seq})`);
    for (const player of state.players) {
      if (!Number.isSafeInteger(player.stack) || player.stack < 0) throw new Error(`stack of ${player.playerId}: ${player.stack}`);
    }

    // The board is never ahead of the street.
    if (inPlay) {
      for (const board of hand.state.boards) {
        if (board.length !== STREET_CARDS[hand.state.street]) throw new Error(`a board of ${board.length} cards on the ${hand.state.street}`);
      }
      if (hand.state.secondRun !== null) throw new Error('a second run before the end of the hand');
    }

    // The shares of an all-in go to the whole table: they are worked out only from hands the showdown turned up.
    if (hand !== null && hand.state.phase === 'complete' && runoutSteps(hand.state) > 0) {
      const shown = hand.state.result?.shown ?? [];
      for (const seat of hand.state.seats) {
        if (!seat.folded && !shown.includes(seat.seat)) throw new Error(`hand ${hand.handNo}: the shares of an all-in with the hand of seat ${seat.seat} face down`);
      }
    }

    for (const id of IDS) this.checkView(id);
    if (state.seq % 150 === 0) for (const id of ['spy', this.pick(IDS)]) this.checkLog(id);
  }

  /** The cards of a seat that `viewer` may be shown now: his own by the deal, what the showdown turned up, what was shown. */
  private allowed(handNo: number, seat: number, viewer: string, all: readonly number[], thrown: number | null | undefined): Set<string> {
    if (this.state.closed !== null || this.owners.get(handNo)?.get(seat) === viewer) return new Set(all.map(cardToString));
    const kept = all.filter((card) => card !== thrown);
    const turnedUp = (this.showdown.get(handNo) ?? []).includes(seat) ? kept : [];
    return new Set([...turnedUp, ...(this.button.get(handNo)?.get(seat) ?? [])].map(cardToString));
  }

  private scan(text: string, where: string): void {
    // Every 32 bytes of hex in the text, wherever they start: a long game has a thousand secrets to look for.
    for (const [run] of text.matchAll(/[0-9a-f]{64,}/g)) {
      for (let k = 0; k + 64 <= run.length; k += 1) if (this.secrets.has(run.slice(k, k + 64))) throw new Error(`${where}: a secret is in it`);
    }
    for (const word of ['serverSecret', '"deck"', '"setup"', '"keys"']) if (text.includes(word)) throw new Error(`${where}: it has ${word}`);
  }

  checkView(viewer: string): void {
    const { state } = this;
    const view = viewFor(state, viewer, new Set(IDS), this.now);
    this.scan(JSON.stringify(view), `the view of ${viewer}`);
    const hand = state.hand;
    if (hand === null || view.hand === null) return;
    const hs = hand.state;
    for (const seatView of view.hand.seats) {
      const seat = hs.seats.find((entry) => entry.seat === seatView.seat);
      if (seat === undefined) throw new Error('a seat that was not dealt');
      const allowed = this.allowed(hand.handNo, seat.seat, viewer, seat.hole, seat.discarded);
      for (const card of seatView.cards ?? []) {
        if (!allowed.has(card)) throw new Error(`the view of ${viewer}: ${card} of seat ${seat.seat} in hand ${hand.handNo} (event ${state.seq}, ${hs.phase})`);
      }
      const mine = state.closed !== null || this.owners.get(hand.handNo)?.get(seat.seat) === viewer;
      if (seatView.thrown !== null && !mine) throw new Error(`the view of ${viewer}: the thrown card of seat ${seat.seat}`);
    }
    const legal = view.hand.legal;
    if (legal !== null && this.owners.get(hand.handNo)?.get(legal.seat) !== viewer) throw new Error(`the view of ${viewer}: the legal actions of seat ${legal.seat}`);
    if (hs.phase !== 'complete') {
      if (view.hand.rabbit !== null || view.hand.result !== null || view.hand.secondRun !== null) throw new Error('the end of the hand before its end');
      for (const board of view.hand.boards) if (board.length !== STREET_CARDS[hs.street]) throw new Error('a board ahead of the street in a view');
    }
  }

  checkLog(viewer: string): void {
    const { state } = this;
    const log = tableLog(this.events, viewer);
    this.scan(JSON.stringify(log), `the log of ${viewer}`);
    for (const entry of log) {
      if (entry.kind !== 'hand') continue;
      const record = state.hands.find((hand) => hand.handNo === entry.handNo);
      if (record === undefined) throw new Error('a hand in the log that was not dealt');
      if (state.hand?.handNo === entry.handNo && state.hand.state.phase !== 'complete') throw new Error('the hand in play is in the log');
      for (const item of entry.hands) {
        const all = record.hole[String(item.seat)] ?? [];
        const allowed = this.allowed(entry.handNo, item.seat, viewer, all, record.discarded[String(item.seat)]);
        for (const card of item.cards ?? []) {
          if (!allowed.has(card)) throw new Error(`the log of ${viewer}: ${card} of seat ${item.seat} in hand ${entry.handNo}`);
        }
        const mine = state.closed !== null || this.owners.get(entry.handNo)?.get(item.seat) === viewer;
        if (item.discarded !== null && !mine) throw new Error(`the log of ${viewer}: the thrown card of seat ${item.seat}`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // The ordinary game
  // -------------------------------------------------------------------------

  private idAt(seat: number): string {
    return this.state.players.find((player) => player.seat === seat)?.playerId ?? 'nobody';
  }

  private keyOf(playerId: string): string {
    const attempt = this.state.attempt;
    return hex(`key ${playerId} ${attempt?.handNo} ${attempt?.attemptNo} ${this.state.config.tableId}`);
  }

  /** One step of honest play, if there is one to make. */
  play(): boolean {
    const { state } = this;
    const due = nextDue(state);
    if (due !== null && due.at <= this.now) {
      this.secretNo += 1;
      return this.send(due.kind === 'start-attempt' ? { type: 'start-attempt', serverSecret: hex(`secret ${this.secretNo} ${state.config.tableId}`) } : { type: 'tick' });
    }
    const attempt = state.attempt;
    if (attempt !== null) {
      const waiting = attempt.seats.filter((seat) => (attempt.phase === 'commit' ? attempt.commitments[seat] === undefined : attempt.commitments[seat] !== undefined && attempt.keys[seat] === undefined));
      if (waiting.length === 0 || this.rand() < 0.04) return false;
      const id = this.idAt(this.pick(waiting));
      const key = this.keyOf(id);
      if (attempt.phase === 'commit') return this.send({ type: 'commit', playerId: id, handNo: attempt.handNo, attemptNo: attempt.attemptNo, commitment: sha(key) });
      // Now and then a key that is not the one committed to.
      return this.send({ type: 'reveal', playerId: id, handNo: attempt.handNo, attemptNo: attempt.attemptNo, key: this.rand() < 0.02 ? hex(`other ${this.rand()}`) : key });
    }
    if (state.choosing !== null) {
      if (this.rand() < 0.2) return false;
      return this.send({ type: 'choose-game', playerId: this.idAt(state.choosing.chooser), game: this.pick(state.choosing.options) });
    }
    const hand = state.hand;
    if (hand !== null && hand.state.phase !== 'complete') {
      const hs = hand.state;
      if (this.rand() < 0.03) return false;
      if (hs.phase === 'discard' || hs.phase === 'run-it-twice') {
        const seat = this.pick(hs.pending);
        const hole = hs.seats.find((entry) => entry.seat === seat)?.hole ?? [];
        return this.send({
          type: 'act',
          playerId: this.idAt(seat),
          action: hs.phase === 'discard' ? { type: 'discard', card: cardToString(this.pick(hole)) } : { type: 'run-it-twice', agree: this.rand() < 0.8 },
        });
      }
      const legal = legalActions(hs);
      if (legal === null) throw new Error('nobody to act');
      const id = this.idAt(legal.seat);
      if (this.rand() < 0.05) this.send({ type: 'buy-time', playerId: id });
      const roll = this.rand();
      if (legal.raise !== null && roll < 0.35) {
        const { min, max } = legal.raise;
        return this.send({ type: 'act', playerId: id, action: { type: 'raise', to: this.rand() < 0.5 ? max : this.int(min, max) } });
      }
      if (legal.call > 0) return this.send({ type: 'act', playerId: id, action: { type: roll < 0.5 ? 'fold' : 'call' } });
      return this.send({ type: 'act', playerId: id, action: { type: 'check' } });
    }
    // Between hands: a player shows some of the cards he played, another asks for the rabbit.
    if (hand !== null && this.rand() < 0.3) {
      const seat = this.pick(hand.state.seats);
      const id = hand.owners[String(seat.seat)] as string;
      const kept = seat.hole.filter((card) => card !== seat.discarded).filter(() => this.rand() < 0.6);
      if (this.rand() < 0.5 && kept.length > 0) return this.send({ type: 'show-cards', playerId: id, cards: kept.map(cardToString) });
      if (hand.rabbit === null) return this.send({ type: 'rabbit', playerId: id });
    }
    // Chips for those who lost them, seats for those who left.
    for (const player of state.players) {
      if (player.seat !== null && player.stack === 0 && player.rebuyRequest === null && this.rand() < 0.7) {
        return this.send({ type: 'rebuy', playerId: player.playerId, amount: this.int(20, 150) });
      }
      if (player.rebuyRequest !== null && this.rand() < 0.7) return this.send({ type: 'approve-rebuy', playerId: state.actingHostId, target: player.playerId });
      if (player.away && this.rand() < 0.5) return this.send({ type: 'back', playerId: player.playerId });
      if (player.request !== null && this.rand() < 0.7) return this.send({ type: 'approve', playerId: state.actingHostId, target: player.playerId });
    }
    if (state.paused) return this.send({ type: 'resume', playerId: state.actingHostId });
    // Seats change hands between two deals: one player leaves, one who had left takes any free seat.
    const free = Array.from({ length: state.config.seats }, (_, k) => k + 1).filter((seat) => !state.players.some((player) => player.seat === seat));
    const out = state.players.filter((player) => player.left && player.seat === null);
    if (out.length > 0 && free.length > 0 && this.rand() < 0.5) return this.send({ type: 'request-seat', playerId: this.pick(out).playerId, seat: this.pick(free), buyIn: 100 });
    const seated = state.players.filter((player) => player.seat !== null);
    if (seated.length > 3 && this.rand() < 0.25) return this.send({ type: 'leave-seat', playerId: this.pick(seated).playerId });
    return false;
  }

  // -------------------------------------------------------------------------
  // Everything else anybody may send
  // -------------------------------------------------------------------------

  private amount(): number {
    const sane = [-5, 0, 1, 2, 2.5, 7, 60, 100, 250, this.int(1, 400)];
    return this.pick(this.wild ? [...sane, 1e9, 1e15, 1e308, Number.MAX_SAFE_INTEGER] : sane);
  }

  private settings(): TableSettings {
    const some = this.pick([
      { smallBlind: 1, bigBlind: this.int(1, 6) },
      { smallBlind: 2, bigBlind: 4 },
      { bombPot: { enabled: this.rand() < 0.5, bigBlinds: this.int(1, 5), chance: this.pick([0, 10, 50, 100]) } },
      { runItTwice: this.rand() < 0.7 },
      { rabbit: this.rand() < 0.8 },
      { straddle: this.rand() < 0.8 },
      { timeBank: { ms: 20_000, price: this.int(1, 30) } },
      { turnMs: this.pick([5000, 25_000]) },
      { pauseMs: this.pick([0, 3000, 6000]) },
      { buyIn: this.int(50, 300) },
      { schedule: { mode: this.pick(['sequence', 'dealers-choice'] as const), games: [...VARIANT_IDS].filter(() => this.rand() < 0.7).concat(['texas']), change: this.pick([{ every: 'hand' }, { every: 'round' }, { every: 'hands', count: 2 }] as const) } },
    ] as TableSettings[]);
    if (!this.wild) return some;
    // What a changed client of the host may send: numbers no table should take.
    return this.pick<TableSettings>([
      some,
      { bigBlind: Number.MAX_SAFE_INTEGER },
      { smallBlind: 1, bigBlind: 2 ** 40 },
      { bombPot: { enabled: true, bigBlinds: Number.MAX_SAFE_INTEGER, chance: 100 } },
      { bombPot: { enabled: true, bigBlinds: 2 ** 40, chance: 50 } },
      { timeBank: { ms: Number.MAX_SAFE_INTEGER, price: Number.MAX_SAFE_INTEGER } },
      { turnMs: Number.MAX_SAFE_INTEGER },
      { pauseMs: Number.MAX_SAFE_INTEGER },
      { buyIn: Number.MAX_SAFE_INTEGER },
      { smallBlind: 0.5 } as TableSettings,
      { schedule: { mode: 'sequence', games: [], change: { every: 'hand' } } },
      { nonsense: 1 } as unknown as TableSettings,
    ]);
  }

  /** A command from anybody, in any shape the socket lets through. */
  hostile(): boolean {
    const { state } = this;
    const who = this.pick([...IDS, 'ghost']);
    const other = this.pick(IDS);
    const attempt = state.attempt;
    const handNo = this.pick([attempt?.handNo ?? state.handNo, state.handNo, state.handNo + 1, 0, -1]);
    const attemptNo = this.pick([attempt?.attemptNo ?? 1, 1, 2, 0]);
    const cards = Array.from({ length: this.int(1, 5) }, () => this.pick([...ALL_CARDS, 'XX', '']));
    const dealt = state.hand === null ? undefined : this.pick(state.hand.state.seats);
    const commands: TableCommand[] = [
      { type: 'act', playerId: who, action: { type: this.pick(['fold', 'check', 'call'] as const) } },
      { type: 'act', playerId: who, action: { type: 'raise', to: this.amount() } },
      { type: 'act', playerId: who, action: { type: 'discard', card: this.pick(cards) } },
      { type: 'act', playerId: who, action: { type: 'run-it-twice', agree: this.rand() < 0.5 } },
      { type: 'commit', playerId: who, handNo, attemptNo, commitment: this.pick([sha(this.keyOf(who)), hex('x'), 'zz', '']) },
      { type: 'reveal', playerId: who, handNo, attemptNo, key: this.pick([this.keyOf(who), this.keyOf(other), hex('y'), 'zz']) },
      { type: 'request-seat', playerId: who, seat: this.int(0, 10), buyIn: this.amount() },
      { type: 'approve', playerId: who, target: other },
      { type: 'decline', playerId: who, target: other },
      { type: 'start', playerId: who },
      { type: 'resume', playerId: who },
      { type: 'away', playerId: who },
      { type: 'back', playerId: who },
      { type: 'rebuy', playerId: who, amount: this.pick(this.wild ? [-1, 0, 1, 50, 100, 5000, Number.MAX_SAFE_INTEGER] : [-1, 0, 1, 50, 100, 5000]) },
      { type: 'approve-rebuy', playerId: who, target: other },
      { type: 'decline-rebuy', playerId: who, target: other },
      { type: 'leave-seat', playerId: who },
      { type: 'buy-time', playerId: who },
      { type: 'show-cards', playerId: who, cards },
      // The cards of the last hand at any moment: from the player they were dealt to, and from anybody.
      ...(dealt === undefined ? [] : [state.hand?.owners[String(dealt.seat)] ?? who, who].map((id): TableCommand => ({ type: 'show-cards', playerId: id, cards: dealt.hole.map(cardToString) }))),
      { type: 'rabbit', playerId: who },
      { type: 'set-straddle', playerId: who, on: this.rand() < 0.7 },
      { type: 'choose-game', playerId: who, game: this.pick(VARIANT_IDS) as VariantId },
      { type: 'set-config', playerId: who, changes: this.settings() },
      { type: 'set-config', playerId: state.actingHostId, changes: this.settings() },
      // Off his seat: from anybody, and from the host, who may.
      { type: 'unseat', playerId: who, target: other },
      { type: 'unseat', playerId: state.actingHostId, target: other },
      { type: 'transfer-host', playerId: who, target: other },
      { type: 'take-host', playerId: who },
      { type: 'vote-host', playerId: who, candidate: other, connected: IDS.filter(() => this.rand() < 0.7) },
      { type: 'reset-pin', playerId: who, target: other },
      // Anybody but the creator, a temporary host included: the table must stay open. (The creator has the host's right
      // most of the time: sent from "the acting host" this used to close the table early, and the rest of the attack
      // went at a closed one.)
      { type: 'close-table', playerId: who !== 'host' ? who : state.actingHostId !== 'host' ? state.actingHostId : 'spy' },
      { type: 'chat', playerId: who, text: this.pick(['hi', '', 'x'.repeat(400), 'As Kd']) },
      { type: 'host-offline', connected: IDS.filter(() => this.rand() < 0.7) },
      { type: 'host-online', playerId: who },
      { type: 'connected', playerId: who },
    ];
    return this.send(this.pick(commands));
  }

  run(steps: number): void {
    // Everybody joins; most sit down; the spy never does.
    for (const id of IDS.slice(1)) this.send({ type: 'join', playerId: id, nick: id });
    this.send({ type: 'request-seat', playerId: 'host', seat: 1, buyIn: 100 });
    IDS.slice(1, 7).forEach((id, k) => {
      this.send({ type: 'request-seat', playerId: id, seat: k + 2, buyIn: this.int(40, 200) });
      this.send({ type: 'approve', playerId: 'host', target: id });
    });
    this.send({ type: 'start', playerId: 'host' });
    for (let step = 0; step < steps; step += 1) {
      const moved = this.rand() < 0.45 ? this.hostile() : this.play();
      this.idle = moved ? 0 : this.idle + 1;
      // Time passes: a little, or to the next thing the table waits for.
      const due = nextDue(this.state);
      if (this.idle > 12 && due !== null) {
        this.now = Math.max(this.now, due.at);
        this.idle = 0;
      } else {
        this.now += this.int(0, 400);
      }
    }
  }
}

async function attack(seed: number, steps: number, wild: boolean): Promise<Attack> {
  const table = new Attack(seed, wild);
  table.run(steps);

  // The journal is the table.
  expect(replayTable(table.events)).toEqual(table.state);
  expect(replayTable(JSON.parse(JSON.stringify(table.events)) as TableEvent[])).toEqual(table.state);

  // The table closes: the hand in play, if any, is played out first.
  table.send({ type: 'close-table', playerId: table.state.hostId });
  for (let step = 0; table.state.closed === null; step += 1) {
    if (step > 5000) throw new Error('the table does not close');
    if (!table.play()) {
      const due = nextDue(table.state);
      table.now = due === null ? table.now + 1000 : Math.max(table.now + 1, due.at);
    }
  }
  // A closed table under the same attack: the chat goes on, nothing else changes.
  const { players, hands } = table.state;
  for (let step = 0; step < 200; step += 1) table.hostile();
  expect(table.state.players).toEqual(players);
  expect(table.state.hands).toEqual(hands);
  for (const id of IDS) {
    table.checkView(id);
    table.checkLog(id);
  }
  // BPH_ATTACK_DUMP keeps the reveal files, for a check by another implementation outside the repository.
  if (process.env.BPH_ATTACK_DUMP !== undefined) {
    mkdirSync(process.env.BPH_ATTACK_DUMP, { recursive: true });
    writeFileSync(`${process.env.BPH_ATTACK_DUMP}/reveal-${seed}.json`, JSON.stringify(revealFile(table.state)));
  }
  const report = await verifyReveal(JSON.parse(JSON.stringify(revealFile(table.state))));
  expect(report.hands.filter((hand) => !hand.ok).map((hand) => [hand.handNo, hand.problems])).toEqual([]);
  expect(report.hands).toHaveLength(table.state.hands.length);
  return table;
}

describe('the table under attack', () => {
  it(
    'anybody sends anything at any time: the chips, the views, the logs and the journal hold',
    async () => {
      // BPH_ATTACK_STEPS and BPH_ATTACK_SEED run it longer by hand: the stage 9 check ran millions of commands.
      const steps = Number(process.env.BPH_ATTACK_STEPS ?? 2500);
      const first = Number(process.env.BPH_ATTACK_SEED ?? 1);
      const tables = Number(process.env.BPH_ATTACK_TABLES ?? 4);
      const totals = new Map<string, number>();
      let hands = 0;
      let fewest = Infinity;
      let commands = 0;
      for (let seed = first; seed < first + tables; seed += 1) {
        // Every other table also gets the numbers no table should take.
        const table = await attack(seed, steps, seed % 2 === 0);
        hands += table.state.hands.length;
        fewest = Math.min(fewest, table.state.hands.length);
        commands += table.accepted + table.refused;
        for (const [type, count] of table.counts) totals.set(type, (totals.get(type) ?? 0) + count);
      }
      if (process.env.BPH_ATTACK_STEPS !== undefined) console.log(JSON.stringify({ tables, commands, hands, fewest, events: [...totals] }));
      // The attack is worth something only if the game went on under it.
      expect(hands).toBeGreaterThan(tables * 15);
      for (const type of ['attempt-voided', 'rebought', 'seat-left', 'seat-returned', 'seat-cleared', 'cards-shown', 'shown-during-keys', 'shown-during-choice', 'rabbit-shown', 'time-bought', 'config-changed', 'host-changed', 'game-chosen']) {
        expect(totals.get(type) ?? 0, type).toBeGreaterThan(0);
      }
    },
    Number(process.env.BPH_ATTACK_MINUTES ?? 10) * 60_000,
  );
});
