import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';

const webRoot = mkdtempSync(join(tmpdir(), 'bph-web-'));
mkdirSync(join(webRoot, 'verify'));
writeFileSync(join(webRoot, 'index.html'), '<title>table</title>');
writeFileSync(join(webRoot, 'verify', 'index.html'), '<title>verify</title>');
afterAll(() => rmSync(webRoot, { recursive: true, force: true }));

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

// The server has no route of its own for /verify: @fastify/static serves the
// folder's index.html for /verify and /verify/ alike. These tests pin that, so
// that a change of its options (for example `redirect: true`) cannot break the link.
describe('the verification page', () => {
  it('is served at its direct address, with or without a trailing slash', async () => {
    app = await buildApp({ webRoot });
    for (const url of ['/verify', '/verify/', '/verify?from=telegram']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers['content-type'], url).toContain('text/html');
      expect(response.body, url).toBe('<title>verify</title>');
    }
    expect((await app.inject({ method: 'GET', url: '/' })).body).toBe('<title>table</title>');
  });

  it('is not invented when there is no built web client', async () => {
    app = await buildApp({ webRoot: '/definitely/not/here' });
    expect((await app.inject({ method: 'GET', url: '/verify' })).statusCode).toBe(404);
  });
});
