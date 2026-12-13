import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { DECK_PROTOCOL, VARIANT_IDS } from '@bph/engine';

export interface AppOptions {
  /** Folder with the built web client. When it is missing, only the API is served. */
  webRoot?: string;
  logger?: boolean;
}

export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false });

  app.get('/health', async () => ({
    ok: true,
    deckProtocol: DECK_PROTOCOL,
    variants: VARIANT_IDS.length,
  }));

  if (options.webRoot && existsSync(options.webRoot)) {
    await app.register(fastifyStatic, { root: options.webRoot });
  }

  return app;
}
