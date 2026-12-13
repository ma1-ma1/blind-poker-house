import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = fileURLToPath(new URL('../src', import.meta.url));

describe('the engine is pure logic', () => {
  it('has no randomness, clocks, timers, network or files of its own', () => {
    const forbidden =
      /Math\.random|Date\.now|new Date|performance\.now|setTimeout|setInterval|randomBytes|randomInt|randomUUID|getRandomValues|fetch\(|from\s+['"]node:(fs|net|http|https|dgram|tls|child_process|timers)/;
    for (const file of readdirSync(srcDir).filter((name) => name.endsWith('.ts'))) {
      const source = readFileSync(join(srcDir, file), 'utf8');
      expect(forbidden.exec(source)?.[0] ?? null, file).toBeNull();
    }
  });
});
