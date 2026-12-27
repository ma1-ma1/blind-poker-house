/** Stage D6: cards v2 — the rows and fans of a hand, and the corner of every card left open. */
import { describe, expect, it } from 'vitest';
import { CARD_LIFT, CARD_RATIO, cardCorners, handLayout, handScale, type CardPlace } from '../src/table/state.js';

/** From card-local W units to the hand's, the card turned about its centre. */
const toHand = (place: CardPlace, [u, v]: [number, number]): [number, number] => {
  const turn = (place.rotate * Math.PI) / 180;
  const dx = u - 0.5;
  const dy = v - CARD_RATIO / 2;
  return [place.x + 0.5 + dx * Math.cos(turn) - dy * Math.sin(turn), place.y + CARD_RATIO / 2 + dx * Math.sin(turn) + dy * Math.cos(turn)];
};

/** Is a point of the hand on a card (inside its turned box)? */
const onCard = (place: CardPlace, [x, y]: [number, number]): boolean => {
  const turn = (-place.rotate * Math.PI) / 180;
  const dx = x - place.x - 0.5;
  const dy = y - place.y - CARD_RATIO / 2;
  const u = 0.5 + dx * Math.cos(turn) - dy * Math.sin(turn);
  const v = CARD_RATIO / 2 + dx * Math.sin(turn) + dy * Math.cos(turn);
  return u >= 0 && u <= 1 && v >= 0 && v <= CARD_RATIO;
};

/** A raised card moves CARD_LIFT up along its own axis. */
const lifted = (place: CardPlace): CardPlace => {
  const turn = (place.rotate * Math.PI) / 180;
  return { ...place, x: place.x + CARD_LIFT * Math.sin(turn), y: place.y - CARD_LIFT * Math.cos(turn) };
};

/**
 * The ink of the corner, in W, as the CSS of the card draws it: the "10" (Manrope 800, 0.39 W, letter-spacing −0.07 em,
 * line-height 0.76, left 0.04 em and top 0.06 em of its own size), its "1" a bar and its "0" an oval by the glyph
 * boxes of the font file (advance 0.454, ink 0.06–0.334 and 0.07–0.604, height 0.72 and 0.75 above and below the
 * baseline, which lies 0.763 em down the line), and the small suit, an oval in its ink box (the path spans 4–20 and
 * 2.5–21.5 of 24, in a square of 0.30 W at 0.045 W from the left and 0.40 W from the top).
 */
function cornerInk(): Array<[number, number]> {
  const size = 0.39;
  const left = 0.04 * size;
  const baseline = 0.06 * size + 0.763 * size;
  const points: Array<[number, number]> = [];
  const bar = { x0: left + 0.06 * size, x1: left + 0.334 * size, y0: baseline - 0.72 * size, y1: baseline };
  for (let i = 0; i <= 12; i += 1) for (let j = 0; j <= 12; j += 1) points.push([bar.x0 + ((bar.x1 - bar.x0) * i) / 12, bar.y0 + ((bar.y1 - bar.y0) * j) / 12]);
  const oval = (x0: number, x1: number, y0: number, y1: number) => {
    for (let i = 0; i <= 24; i += 1) {
      for (let j = 0; j <= 24; j += 1) {
        const a = -1 + (2 * i) / 24;
        const b = -1 + (2 * j) / 24;
        if (a * a + b * b <= 1) points.push([(x0 + x1) / 2 + (a * (x1 - x0)) / 2, (y0 + y1) / 2 + (b * (y1 - y0)) / 2]);
      }
    }
  };
  const zero = left + (0.454 - 0.07) * size;
  oval(zero + 0.07 * size, zero + 0.604 * size, baseline - 0.735 * size, baseline + 0.015 * size);
  oval(0.045 + (0.3 * 4) / 24, 0.045 + (0.3 * 20) / 24, 0.4 + (0.3 * 2.5) / 24, 0.4 + (0.3 * 21.5) / 24);
  return points;
}

describe('the hands: a fan on the plate (stage D11)', () => {
  const steps = (hand: ReturnType<typeof handLayout>) => hand.cards.slice(1).map((card, k) => Math.round((card.x - (hand.cards[k]?.x ?? 0)) * 1000) / 1000);
  const drops = (hand: ReturnType<typeof handLayout>) => {
    const top = Math.min(...hand.cards.map((card) => card.y));
    return hand.cards.map((card) => Math.round((card.y - top) * 1000) / 1000);
  };

  it('a phone: five cards open from −16° to +16°, the middle one highest, a step of half a card', () => {
    const five = handLayout(5, 'wide');
    expect(five.cards.map((card) => card.rotate)).toEqual([-16, -8, 0, 8, 16]);
    expect(steps(five)).toEqual([0.5, 0.5, 0.5, 0.5]);
    expect(drops(five)).toEqual([0.14, 0.04, 0, 0.04, 0.14]);
    expect(handLayout(5)).toEqual(five);
  });

  it('a phone: the fan of four or five is about as wide as the plate — 122 px at W = 36, and mine 164 px at W = 52', () => {
    for (const count of [4, 5]) {
      const { width } = handLayout(count, 'wide');
      expect(width * 36, `${count} at 36`).toBeGreaterThan(108);
      expect(width * 36, `${count} at 36`).toBeLessThanOrEqual(122);
      expect(width * 52, `${count} at 52`).toBeGreaterThan(156);
      expect(width * 52, `${count} at 52`).toBeLessThan(178);
    }
  });

  it('two and three cards are a fan too, turned less', () => {
    expect(handLayout(2, 'wide').cards.map((card) => card.rotate)).toEqual([-6, 6]);
    expect(handLayout(3, 'wide').cards.map((card) => card.rotate)).toEqual([-10, 0, 10]);
    expect(drops(handLayout(3, 'wide'))).toEqual([0.05, 0, 0.05]);
    // Pineapple: each of my three cards keeps a strip a finger finds, 43 px at W = 60.
    expect(steps(handLayout(3, 'wide'))).toEqual([0.72, 0.72]);
    for (const form of ['wide', 'tight'] as const) {
      const turn = (count: number) => Math.max(...handLayout(count, form).cards.map((card) => Math.abs(card.rotate)));
      expect(turn(2)).toBeLessThan(turn(3));
      expect(turn(3)).toBeLessThan(turn(4));
      expect(turn(4)).toBeLessThanOrEqual(turn(5));
    }
  });

  it('a laptop: the fan stands in the left part of the plate — tighter, five cards within 128 px at W = 46', () => {
    const five = handLayout(5, 'tight');
    expect(five.cards.map((card) => card.rotate)).toEqual([-16, -8, 0, 8, 16]);
    expect(five.width * 46).toBeLessThanOrEqual(128);
    for (const count of [2, 3, 4, 5]) expect(handLayout(count, 'tight').width, `${count}`).toBeLessThan(handLayout(count, 'wide').width);
    // My own five at 76: the fan and the nick with the stack beside it stay within the lower side of the table.
    expect(five.width * 76 + 136).toBeLessThan(350);
  });

  it('the middle of a fan is its highest card, and the fan is the same on both sides of it', () => {
    for (const form of ['wide', 'tight'] as const) {
      for (const count of [2, 3, 4, 5]) {
        const hand = handLayout(count, form);
        const dropped = drops(hand);
        expect(dropped, `${form} ${count}`).toEqual([...dropped].reverse());
        expect(hand.cards.map((card) => card.rotate), `${form} ${count}`).toEqual(hand.cards.map((card) => -card.rotate + 0).reverse());
        for (let k = 0; k < Math.floor(count / 2); k += 1) expect(dropped[k]!).toBeGreaterThanOrEqual(dropped[k + 1]!);
      }
    }
  });

  it('the box holds every turned card, from 0', () => {
    for (const form of ['wide', 'tight'] as const) {
      for (const count of [1, 2, 3, 4, 5]) {
        const hand = handLayout(count, form);
        const corners = hand.cards.flatMap(cardCorners);
        expect(Math.min(...corners.map(([x]) => x))).toBeCloseTo(0, 2);
        expect(Math.min(...corners.map(([, y]) => y))).toBeCloseTo(0, 2);
        expect(Math.max(...corners.map(([x]) => x))).toBeCloseTo(hand.width, 2);
        expect(Math.max(...corners.map(([, y]) => y))).toBeCloseTo(hand.height, 2);
      }
      expect(handLayout(1, form)).toEqual({ width: 1, height: 1.22, cards: [{ x: 0, y: 0, rotate: 0 }] });
    }
  });

  it('no card covers the rank and the small suit of the card under it — a "10", raised or not', () => {
    const ink = cornerInk();
    for (const form of ['wide', 'tight'] as const) {
      for (const count of [2, 3, 4, 5]) {
        const { cards } = handLayout(count, form);
        for (const [name, placeOf] of [
          ['flat', (place: CardPlace) => place],
          ['raised', lifted],
        ] as const) {
          for (let k = 0; k < cards.length - 1; k += 1) {
            // The card itself flat or raised, each card on top of it flat or raised: every mix of the showdown.
            for (const self of [cards[k] as CardPlace, placeOf(cards[k] as CardPlace)]) {
              const above = cards.slice(k + 1).map(placeOf);
              const covered = ink.filter((point) => above.some((card) => onCard(card, toHand(self, point))));
              expect({ form, count, card: k, name, covered: covered.length }).toEqual({ form, count, card: k, name, covered: 0 });
            }
          }
        }
      }
    }
  });

  it('the corner test can fail: a fan twice as tight covers it', () => {
    const tight = handLayout(5, 'tight').cards.map((card, k) => ({ ...card, x: card.x - 0.2 * k }));
    const ink = cornerInk();
    expect(ink.some((point) => onCard(tight[1] as CardPlace, toHand(tight[0] as CardPlace, point)))).toBe(true);
  });
});

describe('the size of a hand on a phone, against the board', () => {
  it('my cards: Texas 64 at a board of 60, Pineapple 60, Omaha 52 — bigger than anybody else\'s', () => {
    expect(Math.round(60 * handScale(2, true))).toBe(64);
    expect(Math.round(60 * handScale(3, true))).toBe(60);
    expect(Math.round(60 * handScale(4, true))).toBe(52);
    expect(Math.round(60 * handScale(5, true))).toBe(52);
    for (const count of [2, 3, 4, 5]) expect(handScale(count, true)).toBeGreaterThan(handScale(count, false));
  });

  it('six players and more: a plate stands on either side of my cards, and my fan of four or five is 46 — between them', () => {
    expect(Math.round(60 * handScale(4, true, true))).toBe(46);
    expect(Math.round(60 * handScale(5, true, true))).toBe(46);
    expect(handScale(2, true, true)).toBe(handScale(2, true));
    expect(handScale(3, true, true)).toBe(handScale(3, true));
    // 390 px wide: 138 px between the two plates, the fan no more than 8 px over the end of either.
    expect(handLayout(5, 'wide').width * 46).toBeLessThan(138 + 16);
    expect(handScale(5, true, true)).toBeGreaterThan(handScale(5, false));
  });

  it("another player's open hand and backs: 0.6 of the board (36 at 60), Texas 40", () => {
    expect(Math.round(60 * handScale(2, false))).toBe(40);
    for (const count of [3, 4, 5]) expect(handScale(count, false)).toBe(0.6);
  });
});
