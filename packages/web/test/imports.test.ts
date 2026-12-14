import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const webDir = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

describe('the web client', () => {
  it('imports the verifier and never the engine', () => {
    const importsEngine = /from\s+['"][^'"]*engine[^'"]*['"]|import\(\s*['"][^'"]*engine/;
    const files = sourceFiles(join(webDir, 'src'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(importsEngine.test(readFileSync(file, 'utf8')), file).toBe(false);
    }
    const manifest = JSON.parse(readFileSync(join(webDir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = { ...manifest.dependencies, ...manifest.devDependencies };
    expect(Object.keys(deps)).toContain('@bph/verifier');
    expect(Object.keys(deps)).not.toContain('@bph/engine');
  });
});
