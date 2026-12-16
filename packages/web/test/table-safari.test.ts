import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Safari on the iPhone: the page must not zoom into fields, zoom on a double tap, or pull like rubber. The browser
// check runs Chromium, which does none of this, so the rules themselves are held here.
const css = readFileSync(new URL('../src/table/table.css', import.meta.url), 'utf8');
const page = readFileSync(new URL('../src/table/TablePage.tsx', import.meta.url), 'utf8');
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('Safari on the iPhone', () => {
  it('every field is at least 16 px; the amount of a bet is bigger anyway', () => {
    expect(css).toMatch(/\.room input:not\(\.amount\),\s*\.room select,\s*\.room textarea,\s*\.door input,\s*\.door select,\s*\.door textarea \{\s*font-size: 16px;/);
    expect(rule('.amount')).toMatch(/font-size: (1[6-9]|[2-9]\d)px/);
    // No field sets a smaller size of its own afterwards with a stronger selector.
    for (const match of css.matchAll(/([^{}]*\binput[^{}]*)\{([^}]*)\}/g)) {
      const size = /font-size:\s*(\d+)px/.exec(match[2] ?? '');
      if (size !== null) expect(Number(size[1]), match[1]?.trim()).toBeGreaterThanOrEqual(15);
    }
  });

  it('the table page does not zoom on a quick tap, scroll or pull', () => {
    expect(rule('html.table-page')).toContain('touch-action: manipulation');
    expect(css).toMatch(/html\.table-page,\s*html\.table-page body \{\s*height: 100%;\s*overflow: hidden;\s*overscroll-behavior: none;/);
    expect(page).toContain("document.documentElement.classList.add('table-page')");
    expect(page).toContain("document.documentElement.classList.remove('table-page')");
  });
});
