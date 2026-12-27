import type { CSSProperties } from 'react';
import { cardFace, handLayout, handScale, type HandForm } from './state';

/**
 * One playing card, cards v2 (stage D6, Cards.dc.html): W wide and 1.22 W high, every size in em of W. "Классика", the
 * default: the rank and a small suit in the top left corner, a big suit at the bottom right. Jumbo, a player's setting:
 * the rank in the middle at the top, the suit under it — only where a card lies open (the board, a hand of two or three);
 * in a fan and in other players' hands the open corner must carry the rank, so they stay classic.
 *
 * W comes from the size class or from the hand the card lies in (CSS `--w`). The look and the colours come from classes
 * on the room, so changing them is one place.
 */
export type CardSize = 'board' | 'board2' | 'hand' | 'pick' | 'sample';

export function Card({ card, size, className, style }: { card: string; size: CardSize; className?: string; style?: CSSProperties }) {
  const face = cardFace(card);
  const classes = ['card', `card-${size}`, `suit-${face.suitName}`, className].filter(Boolean).join(' ');
  return (
    <span className={classes} role="img" aria-label={face.label} data-card={card} style={style}>
      <span className={`card-rank ${face.rank.length > 1 ? 'card-ten' : ''}`}>{face.rank}</span>
      <svg className="card-pip" viewBox="0 0 24 24" aria-hidden="true">
        <use href={`#suit-${face.suitName}`} />
      </svg>
      <svg className="card-suit" viewBox="0 0 24 24" aria-hidden="true">
        <use href={`#suit-${face.suitName}`} />
      </svg>
    </span>
  );
}

export function CardBack({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={['back', className].filter(Boolean).join(' ')} aria-hidden="true" style={style} />;
}

/**
 * A hand at its plate (stages D6 and D11): the box its cards fill, in em of their W, and --rows, its height in W. On a
 * phone W is the board's times handScale; a laptop sets it in table.css. The form is the fan of the screen: wide on the
 * edge of a phone's plate, tight in the left part of a laptop's.
 */
export function handStyle(count: number, mine: boolean, form: HandForm = 'wide', beside = false): CSSProperties {
  const box = handLayout(count, form);
  return { '--k': handScale(count, mine, beside), '--rows': box.height, '--cols': box.width, width: `${box.width}em`, height: `${box.height}em` } as CSSProperties;
}

/** For the names of a hand, ribbons on the lower edge of its cards (stage D9): how wide and high it is, in W. */
export function ribbonStyle(count: number, mine: boolean, form: HandForm = 'wide', beside = false): CSSProperties {
  const box = handLayout(count, form);
  return { '--k': handScale(count, mine, beside), '--hand-w': box.width, '--hand-h': box.height } as CSSProperties;
}

/** Where the k-th card of a hand lies: turned about its centre, so a raised card goes up along its own axis. */
export function atStyle(count: number, k: number, form: HandForm = 'wide'): CSSProperties {
  const place = handLayout(count, form).cards[k] ?? { x: 0, y: 0, rotate: 0 };
  return { left: `${place.x}em`, top: `${place.y}em`, transform: place.rotate === 0 ? undefined : `rotate(${place.rotate}deg)` };
}

/** The four suit shapes, once per page; cards refer to them. */
export function SuitShapes() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        <symbol id="suit-spades" viewBox="0 0 24 24">
          <path d="M12 2.5c2.9 3.2 8 6.6 8 11a4.2 4.2 0 0 1-7.1 3c.2 1.8.9 3.4 2.1 5H9c1.2-1.6 1.9-3.2 2.1-5A4.2 4.2 0 0 1 4 13.5c0-4.4 5.1-7.8 8-11z" />
        </symbol>
        <symbol id="suit-hearts" viewBox="0 0 24 24">
          <path d="M12 21C7.5 17.5 4 14.2 4 9.9A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 8 2.6c0 4.3-3.5 7.6-8 11.1z" />
        </symbol>
        <symbol id="suit-diamonds" viewBox="0 0 24 24">
          <path d="M12 2.5l7 9.5-7 9.5-7-9.5z" />
        </symbol>
        <symbol id="suit-clubs" viewBox="0 0 24 24">
          <path d="M12 3a4 4 0 0 1 3.4 6.1A4 4 0 1 1 13 16.2c.2 1.9.9 3.6 2.1 5.3H8.9c1.2-1.7 1.9-3.4 2.1-5.3a4 4 0 1 1-2.4-7.1A4 4 0 0 1 12 3z" />
        </symbol>
      </defs>
    </svg>
  );
}
