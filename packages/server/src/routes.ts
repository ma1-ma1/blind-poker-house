/**
 * HTTP and WebSocket routes of the table.
 *
 *   POST /api/tables                    create a table (owner code); the creator is its host
 *   GET  /api/tables/:tableId           what the login screen shows of a table
 *   POST /api/tables/:tableId/join      nick and pin: a new player, or the same one on another device
 *   GET  /api/tables/:tableId/ws        the table's socket; the first message is {type: 'hello', token}
 *
 *   GET  /api/tables/:tableId/reveal    the reveal file, once the table is closed
 *
 * Over the socket the server sends six kinds of frames and no other: {type: 'view'} (made by the engine's viewFor
 * for that player), {type: 'log'} (tableLog for that player, on request), {type: 'equity'} (the shares of an
 * all-in, after the hand, from hands the showdown turned up), {type: 'reaction'}, {type: 'error'} and
 * {type: 'notice'}. test/network-frames.test.ts holds every one of them against the journal.
 */

import type { FastifyInstance } from 'fastify';
import { isVariantId, revealFile, type PlayerAction, type TableCommand, type TableSettings } from '@bph/engine';
import { HubError, type Peer, type TableHub } from './hub.js';

const HELLO_MS = 5000;

function isAction(value: unknown): value is PlayerAction {
  if (typeof value !== 'object' || value === null) return false;
  const { type, to } = value as Record<string, unknown>;
  if (type === 'fold' || type === 'check' || type === 'call') return true;
  if (type === 'discard') return typeof (value as Record<string, unknown>).card === 'string';
  if (type === 'run-it-twice') return typeof (value as Record<string, unknown>).agree === 'boolean';
  return type === 'raise' && typeof to === 'number';
}

/** The kinds of message a table takes: a refusal is logged by its kind, and any other word a client sends is not. */
const COMMANDS: ReadonlySet<unknown> = new Set([
  'request-seat', 'approve', 'decline', 'start', 'away', 'back', 'resume', 'commit', 'reveal', 'act', 'choose-game', 'set-config', 'buy-time',
  'leave-seat', 'take-host', 'close-table', 'chat', 'rabbit', 'set-straddle', 'show-cards', 'rebuy', 'approve-rebuy', 'decline-rebuy', 'reset-pin',
  'transfer-host', 'unseat', 'vote-host', 'react',
]);

/** A message from a player as a table command, or null if it is not one. */
export function toCommand(playerId: string, message: Record<string, unknown>): TableCommand | null {
  const int = (value: unknown): number | null => (Number.isSafeInteger(value) ? (value as number) : null);
  switch (message.type) {
    case 'request-seat': {
      const seat = int(message.seat);
      const buyIn = typeof message.buyIn === 'number' ? message.buyIn : null;
      return seat === null || buyIn === null ? null : { type: 'request-seat', playerId, seat, buyIn };
    }
    case 'approve':
    case 'decline':
      return typeof message.playerId === 'string' ? { type: message.type, playerId, target: message.playerId } : null;
    case 'start':
    case 'away':
    case 'back':
    case 'resume':
      return { type: message.type, playerId };
    case 'commit':
    case 'reveal': {
      const handNo = int(message.handNo);
      const attemptNo = int(message.attemptNo);
      if (handNo === null || attemptNo === null) return null;
      if (message.type === 'commit') {
        return typeof message.commitment === 'string' ? { type: 'commit', playerId, handNo, attemptNo, commitment: message.commitment } : null;
      }
      return typeof message.key === 'string' ? { type: 'reveal', playerId, handNo, attemptNo, key: message.key } : null;
    }
    case 'act':
      return isAction(message.action) ? { type: 'act', playerId, action: message.action } : null;
    case 'choose-game':
      return typeof message.game === 'string' && isVariantId(message.game) ? { type: 'choose-game', playerId, game: message.game } : null;
    case 'set-config':
      return typeof message.changes === 'object' && message.changes !== null && !Array.isArray(message.changes)
        ? { type: 'set-config', playerId, changes: message.changes as TableSettings }
        : null;
    case 'buy-time':
    case 'leave-seat':
    case 'take-host':
    case 'close-table':
      return { type: message.type, playerId };
    case 'chat':
      return typeof message.text === 'string' ? { type: 'chat', playerId, text: message.text } : null;
    case 'rabbit':
      return { type: 'rabbit', playerId };
    case 'set-straddle':
      return typeof message.on === 'boolean' ? { type: 'set-straddle', playerId, on: message.on } : null;
    case 'show-cards':
      return Array.isArray(message.cards) && message.cards.every((card) => typeof card === 'string')
        ? { type: 'show-cards', playerId, cards: message.cards as string[] }
        : null;
    case 'rebuy': {
      const amount = int(message.amount);
      return amount === null ? null : { type: 'rebuy', playerId, amount };
    }
    case 'approve-rebuy':
    case 'decline-rebuy':
    case 'reset-pin':
    case 'transfer-host':
    case 'unseat':
      return typeof message.playerId === 'string' ? { type: message.type, playerId, target: message.playerId } : null;
    case 'vote-host':
      // Who is in touch is filled in by the hub.
      return typeof message.playerId === 'string' ? { type: 'vote-host', playerId, candidate: message.playerId, connected: [] } : null;
    default:
      return null;
  }
}

export function tableRoutes(app: FastifyInstance, hub: TableHub): void {
  const reply = (error: unknown) => {
    if (error instanceof HubError) return { status: error.status, body: { error: error.code, message: error.message, ...error.extra } };
    hub.log('request failed', error);
    return { status: 500, body: { error: 'server-error', message: 'ошибка сервера' } };
  };

  app.post('/api/tables', async (request, response) => {
    try {
      const created = await hub.createTable((request.body ?? {}) as Record<string, unknown>);
      return response.code(201).send({ ...created, link: `/t/${created.tableId}` });
    } catch (error) {
      const { status, body } = reply(error);
      return response.code(status).send(body);
    }
  });

  app.get<{ Params: { tableId: string } }>('/api/tables/:tableId', async (request, response) => {
    const info = hub.info(request.params.tableId);
    if (info === undefined) return response.code(404).send({ error: 'no-table', message: 'такого стола нет' });
    return info;
  });

  // The secrets of every hand, once the table is closed.
  app.get<{ Params: { tableId: string } }>('/api/tables/:tableId/reveal', async (request, response) => {
    const state = hub.stateOf(request.params.tableId);
    if (state === undefined) return response.code(404).send({ error: 'no-table', message: 'такого стола нет' });
    if (state.closed === null) return response.code(403).send({ error: 'not-closed', message: 'файл раскрытия будет, когда стол закроется' });
    return response
      .header('content-disposition', `attachment; filename="bph-${request.params.tableId}-reveal.json"`)
      .send(revealFile(state));
  });

  app.post<{ Params: { tableId: string } }>('/api/tables/:tableId/join', async (request, response) => {
    try {
      return await hub.join(request.params.tableId, (request.body ?? {}) as Record<string, unknown>);
    } catch (error) {
      const { status, body } = reply(error);
      return response.code(status).send(body);
    }
  });

  app.get<{ Params: { tableId: string } }>('/api/tables/:tableId/ws', { websocket: true }, (socket, request) => {
    const { tableId } = request.params;
    let playerId: string | null = null;
    // Let go by the table (another device signed in, the server is stopping): nothing more is taken from this socket.
    // Closing it is only a request: a changed client may keep sending until the server gives up on the connection.
    let gone = false;
    const peer: Peer = {
      send: (text) => {
        if (socket.readyState === socket.OPEN) socket.send(text);
      },
      close: (code, reason) => {
        gone = true;
        socket.close(code, reason);
      },
    };
    const hello = setTimeout(() => socket.close(4401, 'нет входа'), HELLO_MS);
    // A refusal goes to the player and, since 27.12.2026, leaves a line in the server's log: the table, the nick, the kind
    // of command and the code. Nothing of what the command held: a card, a key, a sum, the words of a message.
    const refuse = (kind: unknown, code: string, message: string): void => {
      const nick = hub.stateOf(tableId)?.players.find((player) => player.playerId === playerId)?.nick;
      // Nobody signed in yet: there is no player whose command it is, and no table that is known to be one.
      if (nick !== undefined) app.log.info({ table: tableId, nick, command: COMMANDS.has(kind) ? kind : 'unknown', code }, 'command refused');
      peer.send(JSON.stringify({ type: 'error', code, message }));
    };

    socket.on('message', (data: Buffer) => {
      if (gone) return;
      let message: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(data.toString('utf8'));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
        message = parsed as Record<string, unknown>;
      } catch {
        refuse(null, 'bad-message', 'сообщение не прочитано');
        return;
      }
      if (playerId === null) {
        clearTimeout(hello);
        playerId = message.type === 'hello' ? hub.authenticate(tableId, message.token) : null;
        if (playerId === null) {
          socket.close(4401, 'нет входа');
          return;
        }
        hub.attach(tableId, playerId, peer);
        return;
      }
      // The log is read, not played: it goes back to this player alone.
      if (message.type === 'get-log') {
        peer.send(JSON.stringify({ type: 'log', entries: hub.logFor(tableId, playerId) }));
        return;
      }
      // A reaction pops up and is gone: it is not a table event.
      if (message.type === 'react') {
        const failed = hub.react(tableId, playerId, message.emoji);
        if (failed !== null) refuse(message.type, failed.code, failed.message);
        return;
      }
      const command = toCommand(playerId, message);
      if (command === null) {
        refuse(message.type, 'bad-message', 'неизвестное сообщение');
        return;
      }
      const failed = hub.command(tableId, command);
      if (failed !== null) refuse(message.type, failed.code, failed.message);
    });
    socket.on('close', () => {
      clearTimeout(hello);
      if (playerId !== null) hub.detach(tableId, playerId, peer);
    });
  });
}
