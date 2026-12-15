import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const webRoot = fileURLToPath(new URL('../../web/dist', import.meta.url));
// On Railway /app/data is the service's volume; packages/server/dist/../../../data is /app/data.
const dbPath = process.env.BPH_DB_PATH ?? fileURLToPath(new URL('../../../data/bph.db', import.meta.url));
const port = Number(process.env.PORT ?? 3000);

const app = await buildApp({ webRoot, dbPath, ownerCode: process.env.BPH_OWNER_CODE || undefined, logger: true });

try {
  await app.listen({ port, host: '0.0.0.0' });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
