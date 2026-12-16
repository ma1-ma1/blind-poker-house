import type { CSSProperties } from 'react';
import { cardFace } from './state';

/**
 * One playing card: white, the rank and the suit in opposite corners ("Крупно по углам", the default since stage D3),
 * or the rank above a big suit (Jumbo, a player's setting). The look and the colours come from classes on the room,
 * so changing them is one place.
 */
export type CardSize = 'board' | 'board2' | 'hand' | 'fan' | 'mini' | 'pick' | 'big';

export function Card({ card, size, className, style }: { card: string; size: CardSize; className?: string; style?: CSSProperties }) {
  const face = cardFace(card);
  const classes = ['card', `card-${size}`, `suit-${face.suitName}`, className].filter(Boolean).join(' ');
  return (
    <span className={classes} role="img" aria-label={face.label} data-card={card} style={style}>
      <span className="card-rank">{face.rank}</span>
      <svg className="card-suit" viewBox="0 0 24 24" aria-hidden="true">
        <use href={`#suit-${face.suitName}`} />
      </svg>
    </span>
  );
}

export function CardBack({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={['back', className].filter(Boolean).join(' ')} aria-hidden="true" style={style} />;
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
