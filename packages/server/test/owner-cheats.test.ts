/**
 * The owner of the server cheats with the file (stage 9). The verifier checks a reveal file against itself, so a
 * file made up after the game passes it as long as it is consistent. What ties the file to the game is each
 * player's own device: it keeps what the server announced before the player's key left — the server's commitment
 * and the fixed set of commitments — and what it saw dealt, and holds the published file to that.
 *
 * Three ways to pick the deck that a consistent file hides and a player's device does not:
 *  - the server secret picked after the keys were in (the published commitment is another one);
 *  - the owner's own key picked after the other keys were in (the published set is another one);
 *  - attempts dealt again and again until the deck suits, with the unwanted ones left out of the file.
 *
 * And a server that publishes an honest file of a hand it did not show (stage D8): other cards on the screen, a bomb
 * pot against the draw, a chance it did not announce, another straddle than announced. The deck, the keys and the file
 * are all in order; only what the device was shown of the hand tells.
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { cardToString, dealLayout, dealOrder, deriveDeck, fromHex, type VariantId } from '@bph/engine';
import { verifyReveal } from '@bph/verifier';
import { seenCheck, seenVerdict } from '../../web/src/table/seen.js';
import { keysVerdict, ownKeysCheck } from '../../web/src/table/state.js';
import type { TableView } from '../../web/src/table/types.js';
import { ProgramClient, post } from './client.js';
import { openTable, OWNER, startServer, type Running } from './helpers.js';

let running: Running | undefined;
afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

interface Published {
  handNo: number;
  variant: VariantId;
  button: number;
  seats: number[];
  serverCommitment: string;
  serverSecret: string;
  commitments: Record<string, string>;
  keys: Record<string, string>;
  hole: Record<string, string[]>;
  boards: string[][];
  voided?: Array<{ serverCommitment: string; serverSecret: string; commitments: Record<string, string>; keys: Record<string, string> }>;
}
interface File {
  format: string;
  tableId: string;
  hands: Published[];
}

const sha = (hex: string): string => createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const copy = (file: File): File => JSON.parse(JSON.stringify(file)) as File;

/** The cards of a hand as its published secret and keys deal them: what an honest server would have dealt. */
function redeal(file: File, hand: Published): void {
  const keys = Object.entries(hand.keys).map(([seat, key]) => ({ seat: Number(seat), key: fromHex(key) }));
  const deck = deriveDeck({ serverSecret: fromHex(hand.serverSecret), tableId: file.tableId, handNo: hand.handNo, variant: hand.variant, keys });
  const order = dealOrder(hand.seats, hand.button);
  const layout = dealLayout(hand.variant, order.length);
  order.forEach((seat, position) => {
    hand.hole[String(seat)] = (layout.hole[position] as number[]).map((index) => cardToString(deck[index] as number));
  });
  hand.boards = hand.boards.map((board, b) => (layout.boards[b] as number[]).slice(0, board.length).map((index) => cardToString(deck[index] as number)));
}

/** Tries values until the owner's seat is dealt two aces. */
function pickUntilAces(file: File, hand: Published, seat: number, set: (value: string) => void): void {
  for (let n = 0; n < 100_000; n += 1) {
    set(createHash('sha256').update(`picked ${n}`).digest('hex'));
    redeal(file, hand);
    if ((hand.hole[String(seat)] ?? []).every((card) => card.startsWith('A'))) return;
  }
  throw new Error('no aces in a hundred thousand decks');
}

/** A table of three plays a few hands of texas, with one attempt voided on the way, and closes. */
async function game(): Promise<{ file: File; clients: ProgramClient[] }> {
  running = await startServer({ timing: { keyWindowMs: 400, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0, rabbitMs: 0 } });
  const base = running.base;
  const created = await post(base, '/api/tables', { ownerCode: OWNER, nick: 'Owner', pin: '1111', smallBlind: 1, bigBlind: 2, buyIn: 5000, runItTwice: false, rabbit: false });
  const tableId = created.json.tableId as string;
  const owner = new ProgramClient(base, tableId, 'Owner', '1111', 1);
  owner.token = created.json.token;
  owner.playerId = created.json.playerId;
  const bob = new ProgramClient(base, tableId, 'Bob', '2222', 2);
  const cat = new ProgramClient(base, tableId, 'Cat', '3333', 3);
  const clients = [owner, bob, cat];
  for (const client of [bob, cat]) await client.join();
  for (const client of clients) await client.connect();
  owner.send({ type: 'request-seat', seat: 1, buyIn: 5000 });
  for (const [k, client] of [bob, cat].entries()) {
    client.send({ type: 'request-seat', seat: k + 2, buyIn: 5000 });
    await owner.waitFor((view) => view.players.some((player) => player.playerId === client.playerId && player.request !== null), 'a request');
    owner.send({ type: 'approve', playerId: client.playerId });
    await client.waitFor((view) => view.you?.seat === k + 2, 'a seat');
  }
  owner.send({ type: 'start' });
  await owner.waitFor((view) => view.handsPlayed >= 3, 'three hands', 30_000);
  // Cat does not reveal one key: that attempt is voided, she is put away and comes back.
  cat.behaviour.reveal = false;
  await cat.waitFor((view) => view.you?.away === true, 'the voided attempt', 30_000);
  cat.behaviour.reveal = true;
  cat.send({ type: 'back' });
  const hands = owner.view?.handsPlayed ?? 0;
  await owner.waitFor((view) => view.handsPlayed >= hands + 4, 'four more hands', 30_000);
  owner.send({ type: 'close-table' });
  await owner.waitFor((view) => view.closed !== null, 'the table closed', 30_000);
  for (const client of clients) client.behaviour.act = false;
  const file = (await (await fetch(`${base}/api/tables/${tableId}/reveal`)).json()) as File;
  return { file, clients };
}

describe('a file made up after the game', () => {
  it('passes the verifier and fails on the devices of the players', async () => {
    const { file, clients } = await game();
    const [owner, bob, cat] = clients as [ProgramClient, ProgramClient, ProgramClient];
    const verdict = (client: ProgramClient, published: File) => keysVerdict(ownKeysCheck(published, client.keys));
    const passes = async (published: File): Promise<boolean> => (await verifyReveal(JSON.parse(JSON.stringify(published)))).ok;

    // The honest file: the verifier and every device agree.
    expect(await passes(file)).toBe(true);
    for (const client of clients) {
      expect(verdict(client, file).ok).toBe(true);
      expect(ownKeysCheck(file, client.keys).matched).toBeGreaterThanOrEqual(6);
    }
    const voided = file.hands.find((hand) => (hand.voided ?? []).length > 0) as Published;
    expect(voided).toBeDefined();
    const target = file.hands[1] as Published;

    // 1. The server secret picked after the keys were in, until the owner holds two aces.
    const secret = copy(file);
    const first = secret.hands[1] as Published;
    pickUntilAces(secret, first, 1, (value) => {
      first.serverSecret = value;
      first.serverCommitment = sha(value);
    });
    expect(first.hole['1']?.every((card) => card.startsWith('A'))).toBe(true);
    expect(first.serverSecret).not.toBe(target.serverSecret);
    expect(await passes(secret)).toBe(true);
    // The players' keys are all there as they sent them: a check of the keys alone finds nothing.
    for (const client of [bob, cat]) {
      expect(ownKeysCheck(secret, client.keys).mismatched).toEqual([]);
      expect(ownKeysCheck(secret, client.keys).changed).toEqual([target.handNo]);
      expect(verdict(client, secret).ok).toBe(false);
    }

    // 2. The owner's own key picked after the other keys were in.
    const key = copy(file);
    const second = key.hands[1] as Published;
    pickUntilAces(key, second, 1, (value) => {
      second.keys['1'] = value;
      second.commitments['1'] = sha(value);
    });
    expect(second.serverCommitment).toBe(target.serverCommitment);
    expect(await passes(key)).toBe(true);
    for (const client of [bob, cat]) {
      expect(ownKeysCheck(key, client.keys).mismatched).toEqual([]);
      expect(ownKeysCheck(key, client.keys).changed).toEqual([target.handNo]);
      expect(verdict(client, key).ok).toBe(false);
    }

    // 3. An attempt that did not suit, left out of the file: here the one that was voided.
    const hidden = copy(file);
    delete (hidden.hands.find((hand) => hand.handNo === voided.handNo) as Published).voided;
    expect(await passes(hidden)).toBe(true);
    for (const client of [owner, bob]) {
      // They revealed their keys into that attempt; Cat did not, and has nothing to hold against the file.
      expect(ownKeysCheck(hidden, client.keys).hidden).toEqual([voided.handNo]);
      expect(verdict(client, hidden).ok).toBe(false);
    }
    expect(verdict(cat, hidden).ok).toBe(true);

    // The last hands cut off the file.
    const cut = copy(file);
    const gone = cut.hands.splice(-2).map((hand) => hand.handNo);
    expect(await passes(cut)).toBe(true);
    for (const client of clients) expect(ownKeysCheck(cut, client.keys).hidden).toEqual(gone);
  }, 120_000);
});

describe('the chance of the random bomb pot written into the file afterwards (the list "for a chat on Opus", point 4)', () => {
  it('passes the verifier and fails on the devices: the chance was announced with the attempt, before the keys', async () => {
    running = await startServer({ timing: { keyWindowMs: 400, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0, rabbitMs: 0 } });
    const base = running.base;
    const created = await post(base, '/api/tables', { ownerCode: OWNER, nick: 'Owner', pin: '1111', smallBlind: 1, bigBlind: 2, buyIn: 5000, runItTwice: false, rabbit: false });
    const tableId = created.json.tableId as string;
    const owner = new ProgramClient(base, tableId, 'Owner', '1111', 1);
    owner.token = created.json.token;
    owner.playerId = created.json.playerId;
    const bob = new ProgramClient(base, tableId, 'Bob', '2222', 2);
    await bob.join();
    for (const client of [owner, bob]) await client.connect();
    owner.send({ type: 'request-seat', seat: 1, buyIn: 5000 });
    bob.send({ type: 'request-seat', seat: 2, buyIn: 5000 });
    await owner.waitFor((view) => view.players.some((player) => player.playerId === bob.playerId && player.request !== null), 'a request');
    owner.send({ type: 'approve', playerId: bob.playerId });
    owner.send({ type: 'set-config', changes: { bombPot: { enabled: false, bigBlinds: 3, chance: 50 } } });
    await owner.waitFor((view) => view.config.bombPot.chance === 50 && view.players.filter((p) => p.seat !== null).length === 2, 'the chance set');
    owner.send({ type: 'start' });
    // Every attempt announces its chance to the table before any key.
    await bob.waitFor((view) => view.attempt?.bombChance === 50, 'the chance announced', 30_000);
    await owner.waitFor((view) => view.handsPlayed >= 6, 'six hands', 30_000);
    owner.send({ type: 'close-table' });
    await owner.waitFor((view) => view.closed !== null, 'the table closed', 30_000);
    for (const client of [owner, bob]) client.behaviour.act = false;
    const file = (await (await fetch(`${base}/api/tables/${tableId}/reveal`)).json()) as Omit<File, 'hands'> & { hands: Array<Published & { bomb?: { chance: number; played: boolean } }> };
    expect(file.hands.every((hand) => hand.bomb?.chance === 50)).toBe(true);
    expect(keysVerdict(ownKeysCheck(file, bob.keys)).ok).toBe(true);
    // A chance moved after the keys, as far as the draw still agrees with it: the verifier sees nothing wrong.
    const made = JSON.parse(JSON.stringify(file)) as typeof file;
    const target = made.hands[1] as (typeof made.hands)[number];
    const bomb = target.bomb as { chance: number; played: boolean };
    bomb.chance = bomb.played ? 51 : 49;
    expect((await verifyReveal(JSON.parse(JSON.stringify(made)))).ok).toBe(true);
    expect(ownKeysCheck(made, bob.keys).terms).toEqual([target.handNo]);
    expect(keysVerdict(ownKeysCheck(made, bob.keys)).ok).toBe(false);
  }, 60_000);
});

describe('a changed server shows a hand that is not the one it publishes (stage D8)', () => {
  const FAST = { keyWindowMs: 1000, turnMs: 60_000, pauseMs: 0, runoutStepMs: 0, rabbitMs: 0, choiceMs: 60_000, discardMs: 60_000, runItTwiceMs: 60_000, rebuyMs: 0 };
  type Changes = Record<string, unknown>;

  /**
   * A table of the players, with these settings, for so many hands at least and `until` the game has had what the test is
   * about; `tamper`: what the changed server sends all but the owner, or everyone.
   */
  async function play(seatsAt: number[], hands: number, options: { games?: string[]; settings?: Changes; tamper?: (view: TableView) => TableView; everyone?: boolean; ready?: (clients: ProgramClient[]) => void; pauseMs?: number; until?: (clients: ProgramClient[]) => boolean }) {
    running = await startServer({ timing: { ...FAST, pauseMs: options.pauseMs ?? 0 } });
    const nicks = ['Owner', 'Bob', 'Cat', 'Dan'];
    const seat = (k: number) => ({ nick: nicks[k] as string, pin: String(k + 1).repeat(4), seat: seatsAt[k] as number, buyIn: 400 });
    const { tableId, clients } = await openTable(running.base, seat(0), seatsAt.slice(1).map((_, k) => seat(k + 1)), { buyIn: 400, ...(options.games === undefined ? {} : { games: options.games }) }, false);
    const [owner, bob] = clients as [ProgramClient, ProgramClient];
    for (const client of clients) client.behaviour = { ...client.behaviour, rebuy: 400 };
    owner.behaviour.approve = true;
    options.ready?.(clients);
    for (const client of options.everyone === true ? clients : clients.slice(1)) client.tamper = options.tamper ?? null;
    if (options.settings !== undefined) {
      owner.send({ type: 'set-config', changes: options.settings as never });
      const straddle = options.settings.straddle === true;
      await owner.waitFor((view) => view.config.straddle === straddle && view.players.every((player) => !straddle || player.straddle === true), 'the settings', 10_000);
    }
    owner.send({ type: 'start' });
    await owner.waitFor((view) => view.handsPlayed >= hands && view.hand?.phase === 'complete' && (options.until?.(clients) ?? true), `${hands} hands`, 300_000);
    owner.send({ type: 'close-table' });
    await bob.waitFor((view) => view.closed !== null, 'the table closed', 30_000);
    const file = (await (await fetch(`${running.base}/api/tables/${tableId}/reveal`)).json()) as { hands: Array<Published & { bomb?: { chance: number; played: boolean }; secondRun?: unknown; rabbit?: unknown; discarded?: unknown }> };
    expect((await verifyReveal(JSON.parse(JSON.stringify(file)))).ok).toBe(true);
    return { file, clients, owner, bob };
  }
  const copyOf = (view: TableView): TableView => JSON.parse(JSON.stringify(view)) as TableView;
  const suits: Record<string, string> = { s: 'h', h: 'd', d: 'c', c: 's' };
  /**
   * A copy of the view with every suit moved on by one: the hands are as strong as they were. Moved in a ring, no two
   * cards are ever each other: spades and hearts changed for each other would leave a pair of aces of the two as it was.
   */
  const swapped = (view: TableView): TableView =>
    JSON.parse(JSON.stringify(view).replace(/"([2-9TJQKA])([cdhs])"/g, (_, rank: string, suit: string) => `"${rank}${suits[suit]}"`)) as TableView;

  it('other suits on the screen: the verifier and the keys are content, the cards seen are not', async () => {
    const { file, owner, bob } = await play([1, 2], 8, { tamper: swapped });
    // What the finding was: the file against itself, and the keys against the file, say that all is well.
    expect(keysVerdict(ownKeysCheck(file, bob.keys)).ok).toBe(true);
    expect([...bob.marks.values()].every((mark) => mark === 'included')).toBe(true);
    const found = seenCheck(file, bob.keys);
    expect(found.hands).toBe(0);
    expect(found.wrong.map(({ handNo }) => handNo)).toEqual(file.hands.map(({ handNo }) => handNo));
    expect(found.wrong.every(({ parts }) => parts.includes('own'))).toBe(true);
    expect(found.wrong.some(({ parts }) => parts.includes('board'))).toBe(true);
    const verdict = seenVerdict(found);
    expect(verdict.ok).toBe(false);
    expect(verdict.lines[0]).toMatch(/^Раздача 1: на экране были другие карты, чем в файле \(свои карты/);
    // The other player got honest views at the same table.
    expect(seenVerdict(seenCheck(file, owner.keys))).toEqual({ ok: true, lines: [expect.stringMatching(/^Карты, которые вы видели, — те же, что в файле: \d+ раздач/)], notes: [] });
  }, 60_000);

  it('other suits under hand numbers no key was made for: hands the file does not have, for both players', async () => {
    // A thousand off; and one off, with the hand taken away while the next one's keys are exchanged, so that it never
    // stands beside a key of its number.
    for (const [shift, hide] of [[1000, false], [1, true], [1, false]] as const) {
      const tamper = (view: TableView): TableView => {
        const changed = swapped(view);
        if (changed.hand !== null) changed.hand.handNo += shift;
        if (hide && changed.attempt !== null) changed.hand = null;
        return changed;
      };
      const { file, clients } = await play([1, 2], 6, { tamper, everyone: true });
      const last = file.hands.length;
      for (const client of clients) {
        // The keys and the file are in order, and by the keys alone the device never saw a hand of the file.
        expect(keysVerdict(ownKeysCheck(file, client.keys)).ok).toBe(true);
        const found = seenCheck(file, client.keys, client.shown);
        const verdict = seenVerdict(found);
        expect(verdict.ok).toBe(false);
        expect(found.hands).toBe(0);
        // Every hand on the screen is there, the last one too.
        expect(found.wrong.map(({ handNo }) => handNo)).toEqual(file.hands.map(({ handNo }) => handNo + shift));
        expect(verdict.lines.at(-1)).toBe(`Раздача ${last + shift}: на экране была раздача, которой в файле нет`);
        if (shift === 1000 || hide) expect(verdict.lines.every((line) => line.endsWith('на экране была раздача, которой в файле нет'))).toBe(true);
      }
      await running?.app.close();
      running = undefined;
    }
  }, 60_000);

  it('an honest table, a device with no key: signed in in the middle of a hand, or never in time with one — nothing is red', async () => {
    running = await startServer({ timing: { ...FAST, keyWindowMs: 300 } });
    const seat = (nick: string, k: number) => ({ nick, pin: String(k).repeat(4), seat: k, buyIn: 400 });
    const { tableId, clients } = await openTable(running.base, seat('Owner', 1), [seat('Bob', 2), seat('Cat', 3)], { buyIn: 400 }, false);
    const [owner, bob, cat] = clients as [ProgramClient, ProgramClient, ProgramClient];
    // Cat's commitments never leave: she is dealt in without a key.
    cat.behaviour.commit = false;
    for (const client of clients) client.behaviour.stopAt = (view) => view.hand?.handNo === 3 && view.hand.history.length >= 3;
    owner.send({ type: 'start' });
    await owner.waitFor((view) => view.hand?.handNo === 3 && view.hand.history.length >= 3, 'the third hand', 30_000);
    // Bob signs in on another device: the first one is let go, the second has his cards of this hand and no key of it.
    const phone = new ProgramClient(running.base, tableId, 'Bob', '2222', 9);
    await phone.join();
    await phone.connect();
    await phone.waitFor((view) => view.hand?.handNo === 3 && view.hand.phase !== 'complete', 'the hand in play');
    for (const client of [owner, cat, phone]) client.behaviour.stopAt = undefined;
    for (const client of [owner, cat]) client.poke();
    await owner.waitFor((view) => view.handsPlayed >= 7 && view.hand?.phase === 'complete', 'seven hands', 30_000);
    owner.send({ type: 'close-table' });
    for (const client of [owner, cat, phone]) await client.waitFor((view) => view.closed !== null, 'the table closed', 30_000);
    const file = (await (await fetch(`${running.base}/api/tables/${tableId}/reveal`)).json()) as { hands: Published[] };
    expect(phone.shown[`3:${file.hands[2]?.serverCommitment}`]?.seen.own).toBe(true);
    expect(Object.keys(cat.shown)).toHaveLength(file.hands.length);
    expect(cat.keys).toEqual({});
    for (const client of [owner, bob, cat, phone]) {
      const found = seenCheck(file, client.keys, client.shown);
      expect(found.wrong).toEqual([]);
      expect(found.hands).toBeGreaterThanOrEqual(client === bob ? 2 : client === phone ? 4 : 7);
      expect(seenVerdict(found).ok).toBe(true);
      expect(keysVerdict(ownKeysCheck(file, client.keys)).ok).toBe(true);
    }
  }, 60_000);

  it('a card changed in the middle of a hand is red at once', async () => {
    const reds: string[] = [];
    const tamper = (view: TableView): TableView => {
      const changed = copyOf(view);
      const board = changed.hand?.boards[0];
      // The river of the honest deck does not suit: another turn card from the river on.
      if (board !== undefined && board.length === 5) [board[3], board[4]] = [board[4] as string, board[3] as string];
      return changed;
    };
    const { bob } = await play([1, 2], 25, { tamper });
    for (const [handNo, mark] of bob.marks) if (mark === 'altered') reds.push(String(handNo));
    expect(reds.length).toBeGreaterThan(0);
    expect(Object.values(bob.keys).filter((entry) => entry.seen?.wrong !== undefined).every((entry) => entry.seen?.wrong?.join() === 'board')).toBe(true);
  }, 60_000);

  it('a bomb pot against the draw', async () => {
    const tamper = (view: TableView): TableView => {
      const changed = copyOf(view);
      if (changed.hand !== null) changed.hand.bombPot = changed.hand.bombPot === null ? 6 : null;
      return changed;
    };
    const { file, owner, bob } = await play([1, 2], 12, { tamper, settings: { bombPot: { enabled: false, bigBlinds: 3, chance: 50 } } });
    expect(new Set(file.hands.map((hand) => hand.bomb?.played)).size).toBe(2);
    expect(keysVerdict(ownKeysCheck(file, bob.keys)).ok).toBe(true);
    const found = seenCheck(file, bob.keys);
    expect(found.wrong).toEqual(file.hands.map(({ handNo }) => ({ handNo, parts: ['bomb'] })));
    expect(seenVerdict(found).lines[0]).toBe('Раздача 1: на экране были другие карты, чем в файле (бомб-пот)');
    expect(seenVerdict(seenCheck(file, owner.keys)).ok).toBe(true);
  }, 60_000);

  it('4-2 dealt with blinds where the table\'s rule makes it a bomb pot: red as soon as it is dealt', async () => {
    const tamper = (view: TableView): TableView => {
      const changed = copyOf(view);
      if (changed.hand !== null) changed.hand.bombPot = null;
      return changed;
    };
    const { file, owner, bob } = await play([1, 2], 6, { tamper, games: ['omaha-4-double'] });
    // Nothing of it is in the file: the rule draws no lots.
    expect(file.hands.every((hand) => hand.bomb === undefined)).toBe(true);
    expect([...bob.marks.values()].every((mark) => mark === 'altered')).toBe(true);
    expect(seenCheck(file, bob.keys, bob.shown).wrong).toEqual(file.hands.map(({ handNo }) => ({ handNo, parts: ['bomb'] })));
    expect([...owner.marks.values()].every((mark) => mark === 'included')).toBe(true);
    expect(seenVerdict(seenCheck(file, owner.keys, owner.shown)).ok).toBe(true);
  }, 60_000);

  it('the chance not announced, 100 in the file', async () => {
    const tamper = (view: TableView): TableView => {
      const changed = copyOf(view);
      delete changed.attempt?.bombChance;
      return changed;
    };
    const { file, owner, bob } = await play([1, 2], 5, { tamper, settings: { bombPot: { enabled: false, bigBlinds: 3, chance: 100 } } });
    expect(file.hands.every((hand) => hand.bomb?.chance === 100 && hand.bomb.played)).toBe(true);
    expect(ownKeysCheck(file, bob.keys).terms).toEqual(file.hands.map(({ handNo }) => handNo));
    expect(keysVerdict(ownKeysCheck(file, bob.keys)).ok).toBe(false);
    expect(keysVerdict(ownKeysCheck(file, owner.keys)).ok).toBe(true);
  }, 60_000);

  it('another straddle than announced, or none announced: red as soon as the hand is dealt', async () => {
    for (const announced of [(seat: number) => (seat === 1 ? 2 : 1), () => null]) {
      const tamper = (view: TableView): TableView => {
        const changed = copyOf(view);
        if (changed.attempt?.straddle != null) changed.attempt.straddle = announced(changed.attempt.straddle);
        return changed;
      };
      const dealt = new Map<number, string | undefined>();
      const { file, owner, bob } = await play([1, 2, 3], 6, {
        tamper,
        settings: { straddle: true },
        ready: (clients) => {
          for (const client of clients) client.behaviour.straddle = true;
        },
      });
      for (const [handNo, mark] of bob.marks) dealt.set(handNo, mark);
      expect(dealt.get(1)).toBe('altered');
      const straddled = Object.values(bob.keys).filter((entry) => entry.seen?.wrong?.includes('straddle'));
      expect(straddled.length).toBeGreaterThanOrEqual(3);
      expect(keysVerdict(ownKeysCheck(file, bob.keys)).ok).toBe(true);
      expect(seenVerdict(seenCheck(file, bob.keys)).lines[0]).toBe('Раздача 1: на экране были другие карты, чем в файле (страддл)');
      expect(seenVerdict(seenCheck(file, owner.keys)).ok).toBe(true);
      await running?.app.close();
      running = undefined;
    }
  }, 60_000);

  it('an honest game of 200 hands of every game finds nothing', async () => {
    // What the game must have had, by what the owner's device saw: two boards, thrown cards, second runs, rabbits, bomb
    // pots by the draw, hands shown in part and late. It is played on until it has, however the cards fall.
    const had = (client: ProgramClient) => {
      const seen = Object.values(client.keys).flatMap((entry) => (entry.seen === undefined ? [] : [{ ...entry.seen, seat: entry.seat, ruled: entry.bombRule === true }]));
      return {
        twoBoards: seen.filter((hand) => hand.boards.length === 2).length,
        secondRuns: seen.filter((hand) => hand.secondRun !== undefined).length,
        rabbits: seen.filter((hand) => hand.rabbit !== undefined).length,
        bombs: seen.filter((hand) => hand.bomb === true && !hand.ruled).length,
        inPart: seen.filter((hand) => Object.entries(hand.cards).some(([seat, cards]) => Number(seat) !== hand.seat && cards.length === 1)).length,
        // Shown while the next hand was being set up: kept with the hand they were dealt in (stage D9).
        late: client.seenLate.size,
      };
    };
    const enough = (client: ProgramClient) => Object.values(had(client)).every((count) => count >= 3);
    const { file, clients } = await play([1, 2, 3, 4], 200, {
      games: ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'],
      settings: { straddle: true, bombPot: { enabled: true, bigBlinds: 3, chance: 30 } },
      // Time for the cards and the rabbit to be asked for after a hand.
      pauseMs: 30,
      until: ([owner]) => enough(owner as ProgramClient),
      ready: (all) => {
        for (const client of all) client.behaviour = { ...client.behaviour, straddle: true, allIn: 0.08, show: 0.5, showLate: 0.3, rabbit: 0.3 };
      },
    });
    for (const client of clients) {
      const found = seenCheck(file, client.keys, client.shown);
      expect(found.wrong).toEqual([]);
      expect(found.unseen).toEqual([]);
      // Every hand he was dealt in, with his key in it or not.
      expect(found.hands).toBe(file.hands.filter((hand) => hand.seats.includes(client.view?.you?.seat as number)).length);
      expect(keysVerdict(ownKeysCheck(file, client.keys)).ok).toBe(true);
      expect([...client.marks.values()].every((mark) => mark === 'included')).toBe(true);
    }
    expect(enough(clients[0] as ProgramClient)).toBe(true);
    expect(file.hands.some((hand) => hand.discarded !== undefined)).toBe(true);
  }, 400_000);
});
