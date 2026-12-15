import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { DECK_PROTOCOL, VARIANT_IDS } from '@bph/engine';
import { TableHub, type Timing } from './hub.js';
import { tableRoutes } from './routes.js';
import { Store } from './store.js';

export interface AppOptions {
  /** Folder with the built web client. When it is missing, only the API is served. */
  webRoot?: string;
  logger?: boolean;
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
  }

  return app;
}
