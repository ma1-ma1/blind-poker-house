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

describe('cards v2: the hands', () => {
  it('two cards: overlapping 0.3 W, turned −3° and +3°', () => {
    const hand = handLayout(2);
    expect(hand.cards.map((card) => card.rotate)).toEqual([-3, 3]);
    expect((hand.cards[1]?.x ?? 0) - (hand.cards[0]?.x ?? 0)).toBeCloseTo(0.7, 6);
    expect(hand.cards[0]?.y).toBe(hand.cards[1]?.y);
  });

  it('three cards (Pineapple before the throw): a straight row overlapping 0.07 W', () => {
    const hand = handLayout(3);
    expect(hand.cards).toEqual([
      { x: 0, y: 0, rotate: 0 },
      { x: 0.93, y: 0, rotate: 0 },
      { x: 1.86, y: 0, rotate: 0 },
    ]);
    expect([hand.width, hand.height]).toEqual([2.86, 1.22]);
  });

  it('four and five cards: a fan, a step of 0.3 W, turned 16° a card, the outer cards lower', () => {
    const four = handLayout(4);
    expect(four.cards.map((card) => card.rotate)).toEqual([-24, -8, 8, 24]);
    const five = handLayout(5);
    expect(five.cards.map((card) => card.rotate)).toEqual([-32, -16, 0, 16, 32]);
    const steps = (hand: ReturnType<typeof handLayout>) => hand.cards.slice(1).map((card, k) => Math.round((card.x - (hand.cards[k]?.x ?? 0)) * 1000) / 1000);
    expect(steps(four)).toEqual([0.3, 0.3, 0.3]);
    expect(steps(five)).toEqual([0.3, 0.3, 0.3, 0.3]);
    const drops = (hand: ReturnType<typeof handLayout>) => {
      const top = Math.min(...hand.cards.map((card) => card.y));
      return hand.cards.map((card) => Math.round((card.y - top) * 1000) / 1000);
    };
    expect(drops(four)).toEqual([0.085, 0, 0, 0.085]);
    expect(drops(five)).toEqual([0.148, 0.055, 0, 0.055, 0.148]);
    // The fan of five fits the width of my plate at W = 56: about 150 px.
    expect(five.width * 56).toBeGreaterThan(140);
    expect(five.width * 56).toBeLessThan(164);
  });

  it('the box holds every turned card, from 0', () => {
    for (const count of [1, 2, 3, 4, 5]) {
      const hand = handLayout(count);
      const corners = hand.cards.flatMap(cardCorners);
      expect(Math.min(...corners.map(([x]) => x))).toBeCloseTo(0, 2);
      expect(Math.min(...corners.map(([, y]) => y))).toBeCloseTo(0, 2);
      expect(Math.max(...corners.map(([x]) => x))).toBeCloseTo(hand.width, 2);
      expect(Math.max(...corners.map(([, y]) => y))).toBeCloseTo(hand.height, 2);
    }
    expect(handLayout(1)).toEqual({ width: 1, height: 1.22, cards: [{ x: 0, y: 0, rotate: 0 }] });
  });

  it('no card covers the rank and the small suit of the card under it — a "10", raised or not', () => {
    const ink = cornerInk();
    for (const count of [2, 3, 4, 5]) {
      const { cards } = handLayout(count);
      for (const [name, placeOf] of [
        ['flat', (place: CardPlace) => place],
        ['raised', lifted],
      ] as const) {
        for (let k = 0; k < cards.length - 1; k += 1) {
          // The card itself flat or raised, each card on top of it flat or raised: every mix of the showdown.
          for (const self of [cards[k] as CardPlace, placeOf(cards[k] as CardPlace)]) {
            const above = cards.slice(k + 1).map(placeOf);
            const covered = ink.filter((point) => above.some((card) => onCard(card, toHand(self, point))));
            expect({ count, card: k, name, covered: covered.length }).toEqual({ count, card: k, name, covered: 0 });
          }
        }
      }
    }
  });

  it('the corner test can fail: a fan twice as tight covers it', () => {
    const tight = handLayout(5).cards.map((card, k) => ({ ...card, x: card.x - 0.15 * k }));
    const ink = cornerInk();
    expect(ink.some((point) => onCard(tight[1] as CardPlace, toHand(tight[0] as CardPlace, point)))).toBe(true);
  });
});

describe('cards v2: the size of a hand, against the board', () => {
  it('my cards: Texas 64 at a board of 60, Pineapple 60, Omaha 56', () => {
    expect(Math.round(60 * handScale(2, true))).toBe(64);
    expect(Math.round(60 * handScale(3, true))).toBe(60);
    expect(Math.round(60 * handScale(4, true))).toBe(56);
    expect(Math.round(60 * handScale(5, true))).toBe(56);
  });

  it("another player's open hand and backs: 0.6 of the board (36 at 60), Texas 40", () => {
    expect(Math.round(60 * handScale(2, false))).toBe(40);
    for (const count of [3, 4, 5]) expect(handScale(count, false)).toBe(0.6);
  });
});
