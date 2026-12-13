import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run against sources, so no build is needed before `npm test`.
    alias: {
      '@bph/engine': fromRoot('./packages/engine/src/index.ts'),
      '@bph/verifier': fromRoot('./packages/verifier/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts'],
  },
});
