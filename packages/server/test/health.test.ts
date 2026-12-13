import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('server scaffold', () => {
  it('answers the health check', async () => {
    app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, deckProtocol: 'bpt-deck-v1', variants: 7 });
  });

  it('starts without a built web client', async () => {
    app = await buildApp({ webRoot: '/definitely/not/here' });
    const response = await app.inject({ method: 'GET', url: '/' });

    expect(response.statusCode).toBe(404);
  });
});
