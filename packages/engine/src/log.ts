/**
 * The log of a table for one player, built from its journal: every hand as it
 * was played, and a note for everything else that happened at the table
 * (seats, rebuys, time, the host). Before the table closes a player sees in it
 * what he saw at the table: his own cards and the cards turned up or shown.
 * Once the table is closed every card is in it, thrown ones too (V3).
 */

import { cardToString, type Card } from './cards.js';
import type { HistoryEntry } from './hand.js';
import { apply, initialState, type TableEvent, type TableState } from './table.js';

export interface LogHand {
  kind: 'hand';
  handNo: number;
  variant: string;
  button: number;
  /** When the hand ended. */
  at: number;
  /** Everyone dealt in, with the stack the hand started with. */
  players: Array<{ seat: number; nick: string; stack: number }>;
  actions: Array<{ street: HistoryEntry['street']; seat: number; type: HistoryEntry['type']; amount: number; to: number; allIn: boolean }>;
  boards: string[][];
  secondRun: string[] | null;
  pots: Array<{ amount: number; winners: number[]; results: number[][] }>;
  /** Cards the viewer may see; null when they stay hidden. */
  hands: Array<{ seat: number; cards: string[] | null; discarded: string | null; shown: 'showdown' | 'button' | null }>;
  net: Array<{ seat: number; amount: number }>;
  /** Chips paid for time, in the main pot. */
  dead: number;
  serverCommitment: string;
  /** Rabbit hunting after the hand: who asked and the cards that would have come, by board (the whole table saw them). */
  rabbit: { seat: number; boards: string[][] } | null;
}

export interface LogNote {
  kind: 'note';
  at: number;
  event: TableEvent['type'];
  /** Who it is about. */
  nick: string | null;
  detail: Record<string, unknown>;
}

export type LogEntry = LogHand | LogNote;

/** Events that make a note in the log. */
const NOTED = new Set<TableEvent['type']>([
  'seat-approved',
  'seat-left',
  'seat-cleared',
  'seat-returned',
  'away',
  'rebought',
  'time-bought',
  'config-changed',
  'host-changed',
  'pin-reset',
  'cards-shown',
  'close-requested',
  'table-closed',
  // A deal cancelled before the cards, and a restart of the server: the table reads them at once (stage 9).
  'attempt-voided',
  'restarted',
]);

interface RawHand {
  entry: Omit<LogHand, 'hands'>;
  holes: Array<{ seat: number; hole: Card[]; discarded: Card | null; showdown: boolean }>;
  button: Record<string, Card[]>;
}

const names = (cards: readonly Card[]): string[] => cards.map(cardToString);

function nickAt(state: TableState, seat: number): string | null {
  return state.players.find((player) => player.seat === seat)?.nick ?? null;
}

function subject(state: TableState, event: TableEvent): string | null {
  const byId = (id: unknown): string | null =>
    typeof id === 'string' ? (state.players.find((player) => player.playerId === id)?.nick ?? null) : null;
  switch (event.type) {
    case 'time-bought':
    case 'cards-shown':
      return nickAt(state, event.seat);
    case 'host-changed':
      return byId(event.to);
    case 'pin-reset':
      return byId(event.target);
    case 'config-changed':
    case 'close-requested':
      return byId(event.by);
    case 'table-closed':
    case 'restarted':
    case 'attempt-voided':
      return null;
    default:
      return byId((event as { playerId?: unknown }).playerId);
  }
}

/** The log of a table as `viewer` may see it now. */
export function tableLog(events: readonly TableEvent[], viewer: string): LogEntry[] {
  const first = events[0];
  if (first === undefined) return [];
  let state = initialState(first);
  const entries: Array<RawHand | LogNote> = [];
  let last: RawHand | null = null;
  for (const event of events.slice(1)) {
    const before = state;
    state = apply(state, event);
    if (event.type === 'attempt-voided') {
      // Why the deal was cancelled and whose key was not in — the players put away for it, or, after a restart, those
      // whose commitment was fixed and whose key had not come. Nothing of the attempt's secrets.
      const attempt = before.attempt;
      const late = attempt === null || attempt.phase !== 'reveal' ? [] : Object.keys(attempt.commitments).map(Number).filter((seat) => attempt.keys[seat] === undefined);
      const seats = (event.reason === 'restart' ? late : event.away).sort((a, b) => a - b);
      const detail = { reason: event.reason, away: [...event.away], nicks: seats.map((seat) => nickAt(before, seat) ?? `место ${seat}`), handNo: attempt?.handNo ?? 0 };
      entries.push({ kind: 'note', at: event.at, event: event.type, nick: null, detail });
    } else if (NOTED.has(event.type)) {
      const { type: _type, at: _at, ...detail } = event as TableEvent & Record<string, unknown>;
      entries.push({ kind: 'note', at: event.at, event: event.type, nick: subject(state, event), detail: JSON.parse(JSON.stringify(detail)) });
    }
    if (event.type === 'cards-shown' && last !== null) last.button[String(event.seat)] = [...(state.hand?.shown[String(event.seat)] ?? [])];
    if (event.type === 'rabbit-shown' && last !== null) last.entry.rabbit = { seat: event.seat, boards: event.boards.map(names) };
    const hand = state.hand;
    const ended =
      hand !== null &&
      hand.state.phase === 'complete' &&
      (before.hand === null || before.hand.handNo !== hand.handNo || before.hand.state.phase !== 'complete');
    if (!ended) continue;
    const hs = hand.state;
    const result = hs.result;
    const record = state.hands.find((entry) => entry.handNo === hand.handNo);
    last = {
      entry: {
        kind: 'hand',
        handNo: hand.handNo,
        variant: hs.setup.variant,
        button: hs.setup.button,
        at: event.at,
        players: [...hs.order].sort((a, b) => a - b).map((seat) => ({
          seat,
          nick: nickAt(state, seat) ?? `место ${seat}`,
          stack: hs.setup.players.find((player) => player.seat === seat)?.stack ?? 0,
        })),
        actions: hs.history.map(({ street, seat, type, amount, to, allIn }) => ({ street, seat, type, amount, to, allIn })),
        boards: hs.boards.map(names),
        secondRun: hs.secondRun === null ? null : names(hs.secondRun.board),
        pots: (result?.pots ?? []).map((pot) => ({ amount: pot.amount, winners: [...pot.winners], results: pot.results.map((r) => [...r]) })),
        net: (result?.net ?? []).map((entry) => ({ ...entry })),
        dead: hs.dead,
        serverCommitment: record?.serverCommitment ?? '',
        rabbit: null,
      },
      holes: hs.seats.map((seat) => ({
        seat: seat.seat,
        hole: [...seat.hole],
        discarded: seat.discarded,
        showdown: (result?.shown ?? []).includes(seat.seat),
      })),
      button: {},
    };
    entries.push(last);
  }

  const open = state.closed !== null;
  const mySeat = (handPlayers: LogHand['players']): number | null => {
    const nick = state.players.find((player) => player.playerId === viewer)?.nick;
    return handPlayers.find((player) => player.nick === nick)?.seat ?? null;
  };
  return entries.map((item) => {
    if ('kind' in item) return item;
    const me = mySeat(item.entry.players);
    return {
      ...item.entry,
      hands: item.holes.map(({ seat, hole, discarded, showdown }) => {
        const kept = hole.filter((card) => card !== discarded);
        const byButton = item.button[String(seat)] ?? null;
        const own = seat === me;
        const cards = own || open ? hole : showdown ? kept : byButton;
        return {
          seat,
          cards: cards === null ? null : names(cards),
          discarded: (own || open) && discarded !== null ? cardToString(discarded) : null,
          shown: showdown ? ('showdown' as const) : byButton !== null ? ('button' as const) : null,
        };
      }),
    };
  });
}
