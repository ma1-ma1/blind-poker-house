/**
 * Stage D11, points 4 and 7: the shape of the table and what stands round it on a laptop. How it looks is table.css;
 * here is what must not come apart there without a test noticing. Where the seats stand is table-laptop-seats.test.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/table/table.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const LAPTOP = '@media (min-width: 900px) and (min-height: 560px)';

type Rule = { selectors: string[]; body: string; query: string | null };

/** Every rule of the sheet in its order, with the query it stands in (null outside any). */
function rules(): Rule[] {
  const out: Rule[] = [];
  let query: string | null = null;
  let depth = 0;
  let start = 0;
  for (let k = 0; k < css.length; k += 1) {
    if (css[k] === '{') {
      const head = css.slice(start, k).trim();
      depth += 1;
      if (depth === 1 && head.startsWith('@media')) query = head;
      else if (depth === 1 && head.startsWith('@')) query = '@other';
      if (depth === 1 && query === null) out.push({ selectors: head.split(',').map((part) => part.trim()), body: '', query: null });
      if (depth === 2 && query !== null && query !== '@other') out.push({ selectors: head.split(',').map((part) => part.trim()), body: '', query });
      start = k + 1;
    } else if (css[k] === '}') {
      const open = out.at(-1);
      if (open !== undefined && open.body === '' && ((depth === 1 && query === null) || (depth === 2 && open.query === query))) open.body = css.slice(start, k);
      depth -= 1;
      if (depth === 0) query = null;
      start = k + 1;
    }
  }
  return out;
}

const all = rules();
/** The last rule for exactly this selector in this query: later rules win. */
const rule = (selector: string, query: string | null = null): string => all.filter((one) => one.query === query && one.selectors.includes(selector)).at(-1)?.body ?? '';

describe('the shape of the table', () => {
  it('a phone: a rectangle with rounded corners — 12 % of its width — not a capsule', () => {
    expect(rule('.felt')).toMatch(/border-radius: 12cqw;/);
    expect(rule('.rail')).toMatch(/border-radius: calc\(12cqw \+ 9px\);/);
    // The betting line follows it, inside.
    expect(rule('.felt::before')).toMatch(/border-radius: 5cqw;/);
  });

  it('a laptop: an ellipse — the rail, the felt and the betting line', () => {
    const shape = all.filter((one) => one.query === LAPTOP && one.selectors.includes('.felt')).at(-1)!;
    expect(shape.selectors).toEqual(['.rail', '.felt', '.felt::before']);
    expect(shape.body).toMatch(/border-radius: 50%;/);
  });

  it('a laptop: the table is 770 to 438 with its rail of 12 px — the felt 1.8 to 1 — and 59.9 % of the window wide', () => {
    expect(rule('.table', LAPTOP)).toMatch(/aspect-ratio: 770 \/ 438;/);
    expect(rule('.table', LAPTOP)).toMatch(/width: var\(--tw\);/);
    expect(rule('.room', LAPTOP)).toMatch(/--tw: min\(59\.9vw, calc\(\(100dvh - 136px\) \* 1\.3276\)\);/);
    expect(rule('.room', LAPTOP)).toMatch(/--u: calc\(var\(--tw\) \/ 770\);/);
    // 4 px, the upper plates (86), the table (438), the lower plates (56), my buttons (132): 580 px of the table's 770.
    expect(770 / (86 + 438 + 56)).toBeCloseTo(1.3276, 3);
  });

  it('a laptop: the middle of the table is at 42 % of the window where its height allows', () => {
    expect(rule('.room', LAPTOP)).toContain('calc(42dvh - 219 * var(--u))');
  });
});

describe('round the table of a laptop', () => {
  it('no column of buttons at the right: the key and the sound are two buttons of 44 px in a row beside the name of the game', () => {
    const corner = rule('.top-right', LAPTOP);
    expect(corner).toMatch(/position: static;/);
    expect(corner).toMatch(/flex-direction: row;/);
    expect(rule('.top-right .rb', LAPTOP)).toMatch(/width: 44px;\s+height: 44px;/);
  });

  it('the log is a button over the chat', () => {
    expect(rule('.log-btn', LAPTOP)).toMatch(/bottom: calc\(100% \+ 8px\);/);
  });

  it('the row of reactions is not in the lower right corner: they wait under one button in the chat', () => {
    expect(rule('.zone .reacts-zone', LAPTOP)).toMatch(/display: none;/);
    expect(rule('.react-side', LAPTOP)).toMatch(/position: absolute;/);
  });
});

describe('the line of the winner in the place of the pot', () => {
  it('takes the whole width of its row inside the wrapper of the pot', () => {
    expect(rule('.pot-slot > .plaque-slot')).toMatch(/flex: 1 1 auto;/);
  });
});
