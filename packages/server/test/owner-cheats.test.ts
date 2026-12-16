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
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { cardToString, dealLayout, dealOrder, deriveDeck, fromHex, type VariantId } from '@bph/engine';
import { verifyReveal } from '@bph/verifier';
import { keysVerdict, ownKeysCheck } from '../../web/src/table/state.js';
import { ProgramClient, post } from './client.js';
import { OWNER, startServer, type Running } from './helpers.js';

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
