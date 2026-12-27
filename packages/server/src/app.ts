import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { DECK_PROTOCOL, VARIANT_IDS } from '@bph/engine';
import { TableHub, type Timing } from './hub.js';
import { tableRoutes } from './routes.js';
import { Store } from './store.js';

export interface AppOptions {
  /** Folder with the built web client. When it is missing, only the API is served. */
  webRoot?: string;
  /** The server's log: on, off, or, for the tests, where its lines go. */
  logger?: boolean | { level: string; stream: { write(line: string): void } };
  /** The SQLite file; ':memory:' keeps nothing. */
  dbPath?: string;
  /** Opens table creation (BPH_OWNER_CODE); closed without it. */
  ownerCode?: string | undefined;
  timing?: Partial<Timing>;
  now?: () => number;
}

declare module 'fastify' {
  interface FastifyInstance {
    tables: TableHub;
  }
}

export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 16 * 1024 });
  const store = new Store(options.dbPath ?? ':memory:');
  const hub = new TableHub({
    store,
    ownerCode: options.ownerCode,
    ...(options.timing === undefined ? {} : { timing: options.timing }),
    ...(options.now === undefined ? {} : { now: options.now }),
    log: (message, error) => app.log.error({ err: error }, message),
  });
  hub.restore();
  app.decorate('tables', hub);
  app.addHook('onClose', async () => {
    hub.close();
    store.close();
  });

  app.get('/health', async () => ({
    ok: true,
    deckProtocol: DECK_PROTOCOL,
    variants: VARIANT_IDS.length,
  }));

  await app.register(fastifyWebsocket, { options: { maxPayload: 16 * 1024 } });
  tableRoutes(app, hub);

  if (options.webRoot && existsSync(options.webRoot)) {
    await app.register(fastifyStatic, { root: options.webRoot });
    // The link of a table opens the table client; the client reads the table from the address.
    const tablePage = (request: FastifyRequest<{ Params: { tableId: string } }>, reply: FastifyReply) => {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(request.params.tableId)) return reply.code(404).send({ error: 'no-table' });
      return reply.type('text/html; charset=utf-8').sendFile('index.html');
    };
    app.get('/t/:tableId', tablePage);
    app.get('/t/:tableId/', tablePage);
  }

  return app;
}
