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

describe('the link of a table', () => {
  it('opens the table client at /t/<table>, with or without a trailing slash', async () => {
    app = await buildApp({ webRoot });
    for (const url of ['/t/a6ajq314sh', '/t/a6ajq314sh/', '/t/a6ajq314sh?from=telegram']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers['content-type'], url).toContain('text/html');
      expect(response.body, url).toBe('<title>table</title>');
    }
    expect((await app.inject({ method: 'GET', url: '/t/bad%20id' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/verify' })).body).toBe('<title>verify</title>');
  });

  it('is not invented when there is no built web client', async () => {
    app = await buildApp({ webRoot: '/definitely/not/here' });
    expect((await app.inject({ method: 'GET', url: '/t/a6ajq314sh' })).statusCode).toBe(404);
  });
});
