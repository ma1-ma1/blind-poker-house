/**
 * On a phone nothing lies under my cards or on them (stage D9). Where everything stands is in table.css and is held in
 * Chrome, two to nine players in every game on five phones; here are the parts of it that are plain numbers and words.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { betSize, tableSpots } from '../src/table/state.js';

const css = readFileSync(new URL('../src/table/table.css', import.meta.url), 'utf8');

describe('the seats of a phone on its side', () => {
  it('at any number of players no plate lies on another, on the smallest table (740×360: 426 by 304 px)', () => {
    const plate = Number(/--plate-w: (110)px;\s*--plate-h: 38px;/.exec(css)?.[1]);
    expect(plate).toBe(110);
    const size = (name: string | undefined) => (name === 'me' ? [120, 40] : [plate, 38]) as [number, number];
    for (let count = 2; count <= 9; count += 1) {
      const spots = tableSpots(count, 'side');
      expect(spots).toHaveLength(count);
      for (const [k, a] of spots.entries()) {
        for (const b of spots.slice(k + 1)) {
          const apart = Math.abs(a.x - b.x) * 4.26 >= (size(a.name)[0] + size(b.name)[0]) / 2 || Math.abs(a.y - b.y) * 3.04 >= (size(a.name)[1] + size(b.name)[1]) / 2;
          expect(apart, `${count}: ${a.name} and ${b.name}`).toBe(true);
        }
      }
    }
  });
});

describe('the bets', () => {
  it('a longer sum is set smaller, so that two bets between two plates stay whole', () => {
    expect(['20', '1\u00a0250', '40\u00a0BB'].map(betSize)).toEqual(['', '', '']);
    expect(betSize('12\u00a0500')).toBe('bet-m');
    expect(['100\u00a0000', '47,5\u00a0BB', '125,5\u00a0BB'].map(betSize)).toEqual(['bet-l', 'bet-l', 'bet-l']);
    expect(['1\u00a0250,5\u00a0BB', 'Straddle\u00a040'].map(betSize)).toEqual(['bet-xl', 'bet-xl']);
  });
});

describe('the laptop', () => {
  it('none of the rules of this stage is for it: each stands in a query a wide window does not match', () => {
    const from = css.indexOf('Stage D9: on a phone nothing lies under my cards');
    const block = css.slice(css.indexOf('*/', from) + 2, css.lastIndexOf('/*', css.indexOf('Stage D10: who won, a board at a time'))).replace(/\/\*[\s\S]*?\*\//g, '');
    // Everything that starts at the left margin: the queries themselves, and any rule left outside of one.
    const heads = [...block.matchAll(/^([^\s}/][^{}]*)\{/gm)].map((match) => (match[1] ?? '').trim());
    expect(heads.length).toBeGreaterThanOrEqual(5);
    const phones = [
      '@media not all and (min-width: 900px) and (min-height: 560px)',
      '@media (max-width: 899px) and (orientation: portrait)',
      '@media (max-width: 380px) and (orientation: portrait)',
      // Upright and lower than 740 px is narrower than 900.
      '@media (max-height: 740px) and (orientation: portrait)',
      '@media (max-height: 740px) and (max-width: 380px) and (orientation: portrait)',
      '@media (max-height: 512px) and (orientation: landscape)',
    ];
    for (const head of heads) expect(phones).toContain(head);
  });
});
