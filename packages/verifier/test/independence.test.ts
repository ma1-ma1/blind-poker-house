import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DECK_PROTOCOL } from '@bph/engine';
import { SUPPORTED_DECK_PROTOCOL } from '../src/index.js';

const srcDir = fileURLToPath(new URL('../src', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

describe('verifier scaffold', () => {
  it('speaks the same deck protocol as the engine', () => {
    expect(SUPPORTED_DECK_PROTOCOL).toBe(DECK_PROTOCOL);
  });

  it('never imports the engine', () => {
    const importsEngine = /from\s+['"][^'"]*engine[^'"]*['"]|require\(\s*['"][^'"]*engine/;
    for (const file of sourceFiles(srcDir)) {
      expect(importsEngine.test(readFileSync(file, 'utf8')), file).toBe(false);
    }
  });
});
