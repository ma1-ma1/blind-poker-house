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

describe('under the table of a phone held upright (stage D11, 11)', () => {
  const PHONE = '@media (max-width: 899px) and (orientation: portrait)';

  it('one row and the strip of the state over it: 112 px, kept always', () => {
    expect(rule('.room', PHONE)).toMatch(/grid-template-rows: auto minmax\(0, 1fr\) calc\(112px \+ env\(safe-area-inset-bottom\)\);/);
    const zone = rule('.zone', PHONE);
    expect(zone).toMatch(/--act-h: 56px;/);
    expect(zone).toMatch(/--status-h: 32px;/);
    expect(zone).toMatch(/height: calc\(112px \+ env\(safe-area-inset-bottom\)\);/);
  });

  it('what the zone asks of me stands in the row with the chat as an icon at its left: 44 px and the rest', () => {
    expect(rule('.zone:has(> .acts:not(.acts-empty))', PHONE)).toMatch(/grid-template-columns: 44px minmax\(0, 1fr\);/);
    // The words of the chat, Away and the reactions wait for the row to be free (the selector holds commas: joined back).
    const hidden = all.find((one) => one.query === PHONE && one.selectors.join(', ') === '.zone:has(> .acts:not(.acts-empty)) :is(.chat-peek, .zone-away, .react-box)');
    expect(hidden?.body).toMatch(/display: none;/);
  });

  it('a tall panel comes up over the lower edge of the table, which keeps its size; my seat stands over the panel', () => {
    expect(rule('.zone-whole', PHONE)).toMatch(/position: absolute;/);
    expect(rule('.room:has(.zone-whole) .table > .seat-me', PHONE)).toMatch(/translate: 0 -88px;/);
  });
});

describe('the names of a hand on a phone held upright are one block (stage D11, 12)', () => {
  const PHONE = '@media (max-width: 899px) and (orientation: portrait)';

  it('a rectangle with corners of 5 px at the right edge of its plate, its rows of 13 px touching', () => {
    const block = rule('.table > .seat > .tags', PHONE);
    expect(block).toMatch(/border-radius: 5px;/);
    expect(block).toMatch(/right: calc\(var\(--plate-w\) \/ -2\);/);
    // Of another player: over the upper edge of the plate, never on it.
    expect(block).toMatch(/bottom: calc\(var\(--plate-h\) \/ 2\);/);
    const row = rule('.table > .seat > .tags .tag', PHONE);
    expect(row).toMatch(/height: 13px;/);
    expect(row).toMatch(/border-radius: 0;/);
    expect(row).toMatch(/background: #23262e;/);
    expect(row).toMatch(/font-size: clamp\(8px, .*, 9px\);/);
    expect(rule('.table > .seat > .tags .tag + .tag', PHONE)).toMatch(/background: #15171c;/);
  });

  it('mine lies on my plate, 8 px over its upper edge, and takes three quarters of its width at most', () => {
    const mine = rule('.table > .seat-me > .tags', PHONE);
    expect(mine).toMatch(/top: calc\(var\(--plate-h\) \/ -2 - 8px\);/);
    expect(mine).toMatch(/--tags-max: calc\(var\(--plate-w\) \* 0\.75\);/);
    // The nick ends before the block.
    expect(rule('.table > .seat-me:has(> .tags > .tag + .tag) .plate b', PHONE)).toMatch(/max-width: calc\(100% - /);
  });

  it('the board is a label at the left of its row: "1 · " is not written there; a board won is filled with its colour', () => {
    expect(rule('.tags .tag-sep', PHONE)).toMatch(/display: none;/);
    expect(rule('.table > .seat > .tags .tag-b0', PHONE)).toMatch(/background: var\(--board1\);/);
    expect(rule('.table > .seat > .tags .tag-b1', PHONE)).toMatch(/background: var\(--board2\);/);
    // A laptop keeps "1 · PAIR (A)": the separator is hidden on a phone alone.
    expect(rule('.tags .tag-sep')).toBe('');
  });
});

describe('the line of the winner in the place of the pot', () => {
  it('takes the whole width of its row inside the wrapper of the pot', () => {
    expect(rule('.pot-slot > .plaque-slot')).toMatch(/flex: 1 1 auto;/);
  });
});
