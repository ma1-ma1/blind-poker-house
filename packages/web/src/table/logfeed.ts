/**
 * The log as a feed (stage D10, 5): one list for all the hands, a line for everything that happened at the table, each
 * with its time — the arrangement of PokerNow's session log, our own look. Here the lines are worked out, in the order
 * things happened; the sheet draws them the newest first. Nothing here knows more than the log the server sent: other
 * players' hidden cards and thrown cards are not in it.
 */
import { bestFive, handWords } from './hands';
import { cardFace, gameTitle, noteWords } from './state';
import type { LogEntryView } from './types';

type LogHand = Extract<LogEntryView, { kind: 'hand' }>;
type LogNote = Extract<LogEntryView, { kind: 'note' }>;

/** A piece of a line: plain words, words in bold (a nick, a sum), or a small mark (the button's D). */
export type Part = string | { b: string } | { tag: string };

export type FeedIcon =
  | 'sb' | 'bb' | 'st' | 'ante' | 'fold' | 'check' | 'call' | 'bet' | 'raise'
  | 'eye' | 'back' | 'rit' | 'rabbit' | 'time' | 'discard' | 'cards' | 'stacks' | 'deck'
  | 'chips' | 'seat' | 'away' | 'gear' | 'host' | 'warn' | 'lock' | 'game' | 'note';

export interface FeedWin {
  nick: string;
  /** "Борд 1", "Прогон 2"; null on one board. */
  label: string | null;
  board: number | null;
  /** "Straight (Q)", as at the table; null where the pot was taken with no showdown or the hand is not in the log. */
  words: string | null;
  /** The five cards that won, the ranks that make the hand first. */
  five: string[];
  amount: number;
  /** What each pot gave, where more than one did: "41 + 1502". */
  parts: number[];
  /** The others folded. */
  fold: boolean;
}

export type FeedRow =
  | { kind: 'line'; at: number; icon: FeedIcon; parts: Part[]; grey?: boolean; allIn?: boolean; cards?: Array<{ card: string; dim?: boolean }>; full?: string }
  | { kind: 'street'; at: number; label: string; rows: Array<{ label: string | null; cards: string[]; fresh: number }> }
  | { kind: 'start'; at: number; handNo: number; game: string; bomb: boolean; double: boolean }
  | { kind: 'end'; at: number; handNo: number; took: string }
  | { kind: 'result'; at: number; handNo: number; title: string; wins: FeedWin[] };

/** A hand with everything that happened during it, or the notes between two hands (handNo null). Rows oldest first. */
export interface FeedBlock {
  handNo: number | null;
  rows: FeedRow[];
}

const cardWord = (card: string): string => {
  const face = cardFace(card);
  return `${face.rank}${face.suit}`;
};
const cardWords = (cards: readonly string[]): string => cards.map(cardWord).join(' ');
const plural = (count: number, one: string, few: string, many: string): string => {
  const [tens, ones] = [count % 100, count % 10];
  if (tens >= 11 && tens <= 14) return many;
  return ones === 1 ? one : ones >= 2 && ones <= 4 ? few : many;
};

/** How long a hand took, for the line of its end: seconds under a minute, whole minutes after. */
export function tookWords(ms: number): string {
  if (ms <= 0) return '';
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} С` : `${Math.round(ms / 60_000)} МИН`;
}

const FORCED = new Set(['small-blind', 'big-blind', 'ante', 'straddle']);
const NOTE_ICONS: Record<string, FeedIcon> = {
  'seat-approved': 'seat', 'seat-left': 'seat', 'seat-cleared': 'seat', 'seat-returned': 'seat',
  away: 'away', rebought: 'chips', 'rebuy-requested': 'chips', 'time-bought': 'time', 'config-changed': 'gear',
  'host-changed': 'host', 'pin-reset': 'host', 'close-requested': 'lock', 'table-closed': 'lock',
  'attempt-voided': 'warn', restarted: 'warn', 'game-chosen': 'game',
};

/** The words of a note with its nick in bold. */
function noteParts(note: LogNote): Part[] {
  const nick = note.nick ?? '';
  if (note.event === 'game-chosen') {
    const game = { b: gameTitle(String(note.detail.game)) };
    return note.detail.auto === true ? ['Игра: ', game, ' — ', { b: nick }, ' не выбрал, время вышло'] : ['Игра: ', game, ' — выбрал ', { b: nick }];
  }
  if (note.event === 'rebuy-requested') return [{ b: nick }, ' просит докуп ', { b: String(note.detail.amount) }];
  if (note.event === 'time-bought') return [{ b: nick }, ` купил время · ${String(note.detail.price)}`];
  const words = noteWords(note.event, nick, note.detail);
  const at = nick === '' ? -1 : words.indexOf(nick);
  if (at < 0) return [words];
  return [words.slice(0, at), { b: nick }, words.slice(at + nick.length)].filter((part) => part !== '');
}

const noteRow = (note: LogNote): FeedRow => ({ kind: 'line', at: note.at, icon: NOTE_ICONS[note.event] ?? 'note', parts: noteParts(note) });

/** The five with the ranks that make the hand first: 7 7 7 K K, not as they were picked. */
function inOrder(five: readonly string[]): string[] {
  const ORDER = '23456789TJQKA';
  const count = (card: string): number => five.filter((other) => other.charAt(0) === card.charAt(0)).length;
  return five
    .map((card, k) => ({ card, k }))
    .sort((a, b) => count(b.card) - count(a.card) || ORDER.indexOf(b.card.charAt(0)) - ORDER.indexOf(a.card.charAt(0)) || a.k - b.k)
    .map(({ card }) => card);
}

/** Who took what at the end of a hand: a win for each board or run and each player, the first board first. */
export function logWins(hand: LogHand): FeedWin[] {
  const nick = (seat: number): string => hand.players.find((player) => player.seat === seat)?.nick ?? `место ${seat}`;
  const folded = new Set(hand.actions.filter((action) => action.type === 'fold').map((action) => action.seat));
  const alive = hand.players.filter((player) => !folded.has(player.seat));
  const rows = hand.secondRun !== null ? [hand.boards[0] ?? [], hand.secondRun] : hand.boards;
  const count = Math.max(1, ...hand.pots.map((pot) => pot.results.length));
  const many = count > 1;
  // What each board paid each player, pot by pot: an equal part of the pot for each board, the odd chips to the first
  // boards the player won — as the table shows it (showdown.ts).
  const sums = new Map<string, number[]>();
  const give = (board: number, seat: number, pot: number, amount: number): void => {
    const key = `${board}:${seat}`;
    const list = sums.get(key) ?? [];
    list[pot] = (list[pot] ?? 0) + amount;
    sums.set(key, list);
  };
  hand.pots.forEach((pot, p) => {
    const shares = pot.shares ?? pot.winners.map((seat) => ({ seat, amount: pot.results.reduce((sum, seats) => sum + (seats.includes(seat) ? Math.floor(pot.amount / (pot.results.length * seats.length)) : 0), 0) }));
    for (const share of shares) {
      const won = pot.results.flatMap((seats, k) => (seats.includes(share.seat) ? [{ k, part: Math.floor(pot.amount / (pot.results.length * seats.length)) }] : []));
      if (won.length === 0) won.push({ k: 0, part: share.amount });
      let odd = share.amount - won.reduce((sum, { part }) => sum + part, 0);
      for (const { k, part } of won) {
        give(k, share.seat, p, part + (odd > 0 ? 1 : 0));
        odd -= 1;
      }
    }
  });
  const wins: FeedWin[] = [];
  for (let k = 0; k < count; k += 1) {
    const takers = [...sums]
      .filter(([key]) => key.startsWith(`${k}:`))
      .map(([key, list]) => ({ seat: Number(key.split(':')[1]), list: list.filter((amount) => amount > 0) }))
      .map((one) => ({ ...one, amount: one.list.reduce((sum, amount) => sum + amount, 0) }))
      .filter((one) => one.amount > 0)
      .sort((a, b) => b.amount - a.amount || a.seat - b.seat);
    for (const taker of takers) {
      const fold = alive.length === 1;
      const entry = hand.hands.find((one) => one.seat === taker.seat);
      const best = fold || entry == null || entry.cards === null ? null : bestFive(hand.variant, entry.cards.filter((card) => card !== entry.discarded), rows[k] ?? []);
      wins.push({
        nick: nick(taker.seat),
        label: many ? `${hand.secondRun !== null ? 'Прогон' : 'Борд'} ${k + 1}` : null,
        board: many ? k : null,
        words: best === null ? null : handWords(best.five),
        five: best === null ? [] : inOrder(best.five),
        amount: taker.amount,
        parts: taker.list.length > 1 ? taker.list : [],
        fold,
      });
    }
  }
  return wins;
}

/** The lines of one hand, in the order things happened; `inside`: the table's notes that came during it. */
function handRows(hand: LogHand, me: string | null, inside: LogNote[]): FeedRow[] {
  const end = hand.at;
  const start = hand.startedAt ?? end;
  const nick = (seat: number): string => hand.players.find((player) => player.seat === seat)?.nick ?? `место ${seat}`;
  const mySeat = me === null ? null : (hand.players.find((player) => player.nick === me)?.seat ?? null);
  const bomb = hand.actions.some((action) => action.type === 'ante');
  const rows: FeedRow[] = [{ kind: 'start', at: start, handNo: hand.handNo, game: gameTitle(hand.variant), bomb, double: hand.boards.length > 1 }];
  const deck = hand.serverCommitment;
  if (deck !== '') rows.push({ kind: 'line', at: start, icon: 'deck', parts: [`Обязательство колоды ${deck.length > 12 ? `${deck.slice(0, 4)}…${deck.slice(-4)}` : deck}`], full: deck });
  rows.push({
    kind: 'line',
    at: start,
    icon: 'stacks',
    parts: hand.players.flatMap((player, k): Part[] => [...(k > 0 ? [' · '] : []), { b: player.nick }, ...(player.seat === hand.button ? [' ', { tag: 'D' }] : []), ` ${player.stack}`]),
  });
  const mine = hand.hands.find((one) => one.seat === mySeat);
  if (mine != null && mine.cards !== null) rows.push({ kind: 'line', at: start, icon: 'cards', parts: ['Ваши карты'], cards: mine.cards.map((card) => ({ card, dim: card === mine.discarded })) });

  // The streets: the whole board at each, the new cards apart.
  const STREETS = [['flop', 'FLOP', 3], ['turn', 'TURN', 4], ['river', 'RIVER', 5]] as const;
  const out = Math.max(0, ...hand.boards.map((board) => board.length));
  const strips = STREETS.filter(([, , cards]) => out >= cards).map(([street, label, cards]) => ({
    street,
    at: hand.streets?.find((one) => one.street === street)?.at ?? null,
    row: (at: number): FeedRow => ({
      kind: 'street',
      at,
      label,
      rows: hand.boards.map((board, k) => ({ label: hand.boards.length > 1 ? String(k + 1) : null, cards: board.slice(0, cards), fresh: cards === 3 ? 3 : 1 })),
    }),
  }));
  // What else has a time of its own: a thrown card, the answers to Run it twice, a note of the table.
  const extras: FeedRow[] = [
    ...(hand.discards ?? []).map((one): FeedRow => ({ kind: 'line', at: one.at, icon: 'discard', parts: [{ b: nick(one.seat) }, ' сбросил карту'] })),
    ...inside.map(noteRow),
  ];
  const rit = hand.runItTwice ?? null;
  if (rit !== null) {
    const against = rit.answers.find((answer) => !answer.agree);
    extras.push({ kind: 'line', at: rit.at, icon: 'rit', parts: against === undefined ? ['Run it twice: все согласны'] : ['Run it twice: ', { b: nick(against.seat) }, ' против — один прогон'] });
  }
  extras.sort((a, b) => a.at - b.at);
  let strip = 0;
  const comes = (street: string): void => {
    const upTo = strips.findIndex((one) => one.street === street);
    for (; strip <= upTo; strip += 1) {
      const one = strips[strip]!;
      rows.push(one.row(one.at ?? at));
    }
  };
  let at = start;
  const flush = (before: number): void => {
    while (extras.length > 0 && extras[0]!.at < before) rows.push(extras.shift()!);
  };
  const antes = hand.actions.filter((action) => action.type === 'ante');
  hand.actions.forEach((action) => {
    at = action.at ?? end;
    const who = { b: nick(action.seat) };
    if (action.type === 'ante') {
      // The antes of a bomb pot are one line, at the first of them.
      if (antes[0] === action) {
        const sum = antes.reduce((total, one) => total + one.amount, 0);
        rows.push({ kind: 'line', at, icon: 'ante', parts: ['Bomb Pot: ante ', { b: String(action.amount) }, ` × ${antes.length} · банк `, { b: String(sum) }] });
      }
      return;
    }
    if (!FORCED.has(action.type)) {
      comes(action.street);
      // With no times in the log nothing can be put between two actions.
      if (action.at !== undefined) flush(action.at);
    }
    const sum = (amount: number): Part => ({ b: String(amount) });
    const said: Record<string, { icon: FeedIcon; parts: Part[] }> = {
      'small-blind': { icon: 'sb', parts: [who, ' small blind ', sum(action.amount)] },
      'big-blind': { icon: 'bb', parts: [who, ' big blind ', sum(action.amount)] },
      straddle: { icon: 'st', parts: [who, ' straddle ', sum(action.amount)] },
      fold: { icon: 'fold', parts: [who, ' folds'] },
      check: { icon: 'check', parts: [who, ' checks'] },
      call: { icon: 'call', parts: [who, ' calls ', sum(action.amount)] },
      bet: { icon: 'bet', parts: [who, ' bets ', sum(action.to)] },
      raise: { icon: 'raise', parts: [who, ' raises to ', sum(action.to)] },
    };
    const one = said[action.type] ?? { icon: 'note' as FeedIcon, parts: [who, ` ${action.type}`] };
    rows.push({ kind: 'line', at, ...one, ...(action.type === 'fold' ? { grey: true } : {}), ...(action.allIn && action.type !== 'fold' ? { allIn: true } : {}) });
  });
  // What is left: the streets an all-in ran out, and what came with them, by the time.
  for (; strip < strips.length; strip += 1) {
    const one = strips[strip]!;
    if (one.at !== null) flush(one.at);
    rows.push(one.row(one.at ?? end));
  }
  rows.push(...extras.splice(0));
  if (hand.secondRun !== null) rows.push({ kind: 'street', at: end, label: 'RUN 2', rows: [{ label: null, cards: hand.secondRun, fresh: Math.max(0, hand.secondRun.length - (hand.boards[0]?.length ?? 0) + (5 - hand.secondRun.length)) }] });
  // The end: the hands turned up, the bet given back, who took what, and how long it all took.
  const shows = (how: 'showdown' | 'button', when: (seat: number) => number): FeedRow[] =>
    hand.hands.flatMap((one): FeedRow[] =>
      one.shown !== how || one.cards === null ? [] : [{ kind: 'line', at: when(one.seat), icon: 'eye', parts: [{ b: nick(one.seat) }, ' shows'], cards: one.cards.filter((card) => card !== one.discarded).map((card) => ({ card })) }],
    );
  rows.push(...shows('showdown', () => end));
  const back = hand.returned ?? null;
  if (back !== null) rows.push({ kind: 'line', at: end, icon: 'back', parts: ['Возврат ', { b: String(back.amount) }, ' — ', { b: nick(back.seat) }] });
  const wins = logWins(hand);
  const pot = hand.pots.reduce((sum, one) => sum + one.amount, 0);
  if (wins.length > 0) rows.push({ kind: 'result', at: end, handNo: hand.handNo, title: `${wins.length} ${plural(wins.length, 'выигрыш', 'выигрыша', 'выигрышей')} · банк ${pot}`, wins });
  rows.push({ kind: 'end', at: end, handNo: hand.handNo, took: hand.startedAt === undefined ? '' : tookWords(end - hand.startedAt) });
  // After the end: the cards that would have come, and cards shown by the button.
  if (hand.rabbit != null) rows.push({ kind: 'line', at: end, icon: 'rabbit', parts: ['Rabbit (', { b: nick(hand.rabbit.seat) }, ')'], cards: hand.rabbit.boards.flat().map((card) => ({ card })) });
  rows.push(...shows('button', (seat) => hand.shows?.find((one) => one.seat === seat)?.at ?? end));
  return rows;
}

/**
 * The feed: the hands in the order they were played, each with the notes of the table that came during it; the notes
 * between two hands are a block of their own. `me`: my nick — the line "Ваши карты" is mine alone.
 */
export function logFeed(log: readonly LogEntryView[], me: string | null): FeedBlock[] {
  const blocks: FeedBlock[] = [];
  let notes: LogNote[] = [];
  for (const entry of log) {
    if (entry.kind === 'note') {
      // Cards shown by the button are told by the hand itself, with the cards.
      if (entry.event !== 'cards-shown') notes.push(entry);
      continue;
    }
    // The notes that came after its cards were dealt belong to the hand; a server with no times sent none to tell by.
    const started = entry.startedAt;
    const inside = started === undefined ? [] : notes.filter((note) => note.at >= started && note.event !== 'attempt-voided');
    const before = notes.filter((note) => !inside.includes(note));
    if (before.length > 0) blocks.push({ handNo: null, rows: before.map(noteRow) });
    blocks.push({ handNo: entry.handNo, rows: handRows(entry, me, inside) });
    notes = [];
  }
  if (notes.length > 0) blocks.push({ handNo: null, rows: notes.map(noteRow) });
  return blocks;
}

/** A row as plain words: for tests, and for whoever reads the screen aloud. */
export function feedText(row: FeedRow): string {
  switch (row.kind) {
    case 'start':
      return `РАЗДАЧА ${row.handNo} · ${row.game}${row.bomb ? ' · Bomb Pot' : ''}`;
    case 'end':
      return `КОНЕЦ РАЗДАЧИ ${row.handNo}${row.took === '' ? '' : ` · ${row.took}`}`;
    case 'street':
      return `${row.label} ${row.rows.map((one) => `${one.label === null ? '' : `${one.label}: `}${cardWords(one.cards)}`).join(' ')}`;
    case 'result':
      return [row.title, ...row.wins.map((win) => `${win.nick} забрал ${win.amount} · ${win.fold ? 'остальные Fold' : `${win.words ?? ''} ${cardWords(win.five)}`.trim()}`)].join(' · ');
    default: {
      const words = row.parts.map((part) => (typeof part === 'string' ? part : 'b' in part ? part.b : part.tag)).join('');
      return `${words}${row.allIn === true ? ' ALL-IN' : ''}${row.cards === undefined ? '' : ` ${cardWords(row.cards.map((one) => one.card))}`}`;
    }
  }
}
