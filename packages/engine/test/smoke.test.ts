import { describe, expect, it } from 'vitest';
import { DECK_PROTOCOL, VARIANT_IDS } from '../src/index.js';

describe('engine scaffold', () => {
  it('exposes the deck protocol label', () => {
    expect(DECK_PROTOCOL).toBe('bpt-deck-v1');
  });

  it('lists seven distinct variants', () => {
    expect(VARIANT_IDS).toHaveLength(7);
    expect(new Set(VARIANT_IDS).size).toBe(7);
  });
});
