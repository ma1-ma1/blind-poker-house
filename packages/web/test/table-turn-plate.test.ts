/**
 * Stage D10, point 9: whose turn it is, the plate says whole — white and shining, the time running out along its lower
 * edge. How it looks is table.css; here is what must not come apart there without a test noticing.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/table/table.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every rule outside any query, in the order of the sheet: its selectors and its declarations. */
function rules(): Array<{ selectors: string[]; body: string; at: number }> {
  const out: Array<{ selectors: string[]; body: string; at: number }> = [];
  let depth = 0;
  let start = 0;
  let head = '';
  for (let k = 0; k < css.length; k += 1) {
    if (css[k] === '{') {
      if (depth === 0) head = css.slice(start, k).trim();
      depth += 1;
      if (depth === 1) start = k + 1;
    } else if (css[k] === '}') {
      depth -= 1;
      if (depth === 0) {
        if (!head.startsWith('@')) out.push({ selectors: head.split(',').map((part) => part.trim()), body: css.slice(start, k), at: start });
        start = k + 1;
      }
    }
  }
  return out;
}

/** The last rule for exactly this selector: later rules win. */
const last = (selector: string) => rules().filter((one) => one.selectors.includes(selector)).at(-1);
const rule = (selector: string): string => last(selector)?.body ?? '';

describe('the plate of the player to act', () => {
  it('is white, not the brass frame it had; the winner stays cream with gold', () => {
    expect(rule('.plate-turn')).toMatch(/background: #f4f5f7;/);
    expect(rule('.plate-turn')).toMatch(/outline: 0;/);
    expect(rule('.plate-win')).toMatch(/background: #fdf3cf;/);
    expect(rule('.seat .plate-turn i')).toMatch(/color: #17181b;/);
  });

  it('the time runs along the whole lower edge, 5 px high, green', () => {
    const bar = rule('.timebar');
    for (const part of ['left: 0;', 'right: 0;', 'bottom: 0;', 'height: 5px;']) expect(bar).toContain(part);
    expect(rule('.timebar span')).toMatch(/background: #2f9e5f;/);
  });

  it('the last ten seconds are red: that rule stands after the green one', () => {
    expect(rule('.timebar-urgent span')).toMatch(/background: var\(--red\);/);
    expect(last('.timebar-urgent span')!.at).toBeGreaterThan(last('.timebar span')!.at);
  });

  it('what was added to the turn is amber, left of the green; in the last ten seconds it is red too (stage D11, 5)', () => {
    expect(rule('.timebar .time-added')).toMatch(/background: #e39a2d;/);
    // The two parts stand in a row, the added one first.
    expect(rule('.timebar')).toMatch(/display: flex;/);
    const red = last('.timebar-urgent .time-added')!;
    expect(red.body).toMatch(/background: var\(--red\);/);
    expect(red.at).toBeGreaterThan(last('.timebar .time-added')!.at);
  });
});
