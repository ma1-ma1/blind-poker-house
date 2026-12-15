import { describe, expect, it } from 'vitest';
import { crowdedNames, type Box, type NameBox } from '../src/table/state.js';

const box = (left: number, top: number, width: number, height = 20): Box => ({ left, top, right: left + width, bottom: top + height });
const name = (key: string, rank: number, b: Box): NameBox => ({ key, rank, ...b });
const TABLE = box(0, 0, 390, 600);
const hide = (names: NameBox[], fixed: Box[] = [], table = TABLE) => [...crowdedNames(names, fixed, table)].sort();

describe('hand names on a crowded table', () => {
  it('a name with room stays', () => {
    expect(hide([name('a', 2, box(120, 435, 100))], [box(5, 433, 110, 44)])).toEqual([]);
  });

  it('two names meeting in the middle: the second in screen order gives way', () => {
    expect(hide([name('left', 2, box(121, 435, 110)), name('right', 2, box(150, 435, 109))])).toEqual(['right']);
  });

  it('a board won goes before a hand that won nothing, whatever the screen order', () => {
    expect(hide([name('lost', 2, box(121, 435, 110)), name('won', 1, box(150, 435, 109))])).toEqual(['lost']);
  });

  it('a name on cards, a plate or the board gives way; one that gave way blocks nothing', () => {
    expect(hide([name('a', 2, box(100, 100, 100)), name('b', 2, box(150, 100, 100))], [box(90, 105, 20, 10)])).toEqual(['a']);
  });

  it('a name sticking out of the table gives way', () => {
    expect(hide([name('a', 2, box(380, 100, 60))])).toEqual(['a']);
    expect(hide([name('b', 2, box(100, 590, 60))])).toEqual(['b']);
    expect(hide([name('c', 2, box(0, 0, 390, 600))])).toEqual([]);
  });

  it('my own name always stays, even on top of something or out of the table; others give way to it', () => {
    expect(hide([name('other', 1, box(150, 500, 100)), name('mine', 0, box(140, 500, 110))], [box(130, 505, 120, 60)])).toEqual(['other']);
    expect(hide([name('mine', 0, box(370, 100, 60))])).toEqual([]);
  });

  it('touching, or 3 px into each other, does not count as covering; 4 px does', () => {
    expect(hide([name('a', 2, box(100, 100, 50)), name('b', 2, box(150, 100, 50)), name('c', 2, box(100, 117, 50))], [box(197, 100, 10)])).toEqual([]);
    expect(hide([name('a', 2, box(100, 100, 50)), name('c', 2, box(100, 116, 50))])).toEqual(['c']);
    expect(hide([name('a', 2, box(100, 100, 50))], [box(146, 100, 10)])).toEqual(['a']);
  });
});
