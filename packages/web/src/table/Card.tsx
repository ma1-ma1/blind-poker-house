import { cardFace } from './state';

/** A playing card: serif corner index, four-colour suits. */
export function Card({ card, size = 'md' }: { card: string; size?: 'sm' | 'md' | 'lg' }) {
  const face = cardFace(card);
  return (
    <span className={`card card-${size} suit-${face.suitName}`} role="img" aria-label={face.label} data-card={card}>
      <span className="card-rank">{face.rank}</span>
      <span className="card-suit" aria-hidden="true">
        {face.suit}
      </span>
    </span>
  );
}

export function CardBack({ size = 'sm' }: { size?: 'sm' | 'md' | 'lg' }) {
  return <span className={`card card-${size} card-back`} aria-hidden="true" />;
}
