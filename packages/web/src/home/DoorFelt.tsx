import type { CSSProperties, ReactNode } from 'react';
import { Card, CardBack, SuitShapes } from '../table/Card';

/**
 * The front door's piece of the table: the same black rail and green felt with the «blind 110» print, and a board of five
 * cards v2 on it. On the home page the board turns face up once, card by card, as the table deals it; on a table's
 * door the cards stay face down until you sit.
 */
export function DoorFelt({ cards, children }: { cards: string[] | null; children?: ReactNode }) {
  return (
    <div className="door-felt" aria-hidden="true">
      <SuitShapes />
      <span className="door-imprint">blind 110</span>
      <div className="door-board">
        {cards === null
          ? [0, 1, 2, 3, 4].map((k) => <CardBack key={k} className="door-card" />)
          : cards.map((card, k) => <Card key={card} card={card} size="hand" className="door-card door-flip" style={{ '--k': k } as CSSProperties} />)}
      </div>
      {children}
    </div>
  );
}
