/**
 * The pot limit counts the chips paid for time (stage D9, 6). A player said on 27.12.2026 that ¾ Pot and Pot were the
 * same: somebody had bought time, the screen had the 10 in the pot, as POT on the felt does, and the engine's limit did
 * not. ¾ of the bigger pot went over the limit of the smaller one, and there was no Pot at all.
 */
import { describe, expect, it } from 'vitest';
import { Harness, CONFIG } from '../../engine/test/table-harness.js';
import { VARIANTS, type VariantId } from '../../engine/src/index.js';
import { actionPanel, betPresets, potAmount, raiseLabel } from '../src/table/state.js';
import type { TableView } from '../src/table/types.js';

const table = (games: VariantId[], over: Partial<typeof CONFIG> = {}): Harness => {
  const one = new Harness({ ...CONFIG, smallBlind: 5, bigBlind: 5, buyIn: 500, schedule: { mode: 'sequence', games, change: { every: 'hand' } }, ...over });
  for (const [k, id] of ['host', 'bob', 'cat'].entries()) one.seat(id, k + 1, 500);
  one.run({ type: 'start', playerId: 'host' });
  one.deal();
  return one;
};
const toAct = (one: Harness): string => one.state.players.find((p) => p.seat === one.state.hand?.state.toAct)?.playerId as string;
const screen = (one: Harness): TableView => one.view(toAct(one)) as unknown as TableView;
const sizes = (one: Harness) => betPresets(screen(one)).map(({ label, to }) => `${label} ${to}`);

describe('the sizes of a bet in a pot-limit game when somebody bought time', () => {
  it('the first turn before the flop, 5/5, three players: the example of 27.12.2026', () => {
    const one = table(['omaha-4']);
    expect(sizes(one)).toEqual(['Min 10', '½ Pot 12', '¾ Pot 16', 'Pot 20']);
    one.run({ type: 'buy-time', playerId: toAct(one) });
    expect(potAmount(screen(one).hand as NonNullable<TableView['hand']>)).toBe(20);
    // A pot of 20 and a call of 5: 5 to match and 25 more.
    expect(sizes(one)).toEqual(['Min 10', '½ Pot 17', '¾ Pot 23', 'Pot 30']);
    expect(screen(one).hand?.legal?.raise).toEqual({ min: 10, max: 30 });
    // And the table takes that bet, not a chip more; the button calls it Pot.
    expect(raiseLabel(actionPanel(screen(one))?.raise as never, 30)).toBe('Pot 30');
    expect(one.attempt({ type: 'act', playerId: toAct(one), action: { type: 'raise', to: 31 } })).toMatchObject({ ok: false });
    expect(one.run({ type: 'act', playerId: toAct(one), action: { type: 'raise', to: 30 } })).toHaveLength(1);
  });

  it('on every turn of every pot-limit game Pot is the top of the limit, ¾ less; the limit is to match and the pot after a call', () => {
    let seen = 0;
    let bought = 0;
    let random = 7;
    const rand = () => (random = (random * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (const game of (Object.keys(VARIANTS) as VariantId[]).filter((id) => VARIANTS[id].limit === 'pot-limit')) {
      for (let round = 0; round < 12; round += 1) {
        const one = table([game], { tableId: `limit-${game}-${round}`, buyIn: 5000, timeBank: { ms: 20_000, price: 1 + Math.floor(rand() * 40) } });
        for (let guard = 0; guard < 60 && one.state.hand?.state.phase === 'betting'; guard += 1) {
          const id = toAct(one);
          if (rand() < 0.4 && one.attempt({ type: 'buy-time', playerId: id }).ok) one.run({ type: 'buy-time', playerId: id });
          const view = screen(one);
          const hand = view.hand as NonNullable<TableView['hand']>;
          const legal = hand.legal as NonNullable<typeof hand.legal>;
          const presets = betPresets(view);
          if (legal.raise !== null) {
            const level = Math.max(...hand.seats.map((seat) => seat.bet));
            const mine = hand.seats.find((seat) => seat.seat === legal.seat) as (typeof hand.seats)[number];
            const pot = level + potAmount(hand) + legal.call;
            expect(legal.raise.max).toBe(Math.min(mine.bet + mine.stack, Math.max(pot, legal.raise.min)));
            if (pot < mine.bet + mine.stack && pot > legal.raise.min) {
              seen += 1;
              if (hand.dead > 0) bought += 1;
              expect(presets.find((size) => size.label === 'Pot')?.to).toBe(legal.raise.max);
              const three = presets.find((size) => size.label === '¾ Pot');
              if (three !== undefined) expect(three.to).toBeLessThan(legal.raise.max);
            }
          }
          const roll = rand();
          const action =
            legal.raise !== null && roll < 0.35 ? { type: 'raise' as const, to: legal.raise.min + Math.floor(rand() * (legal.raise.max - legal.raise.min + 1)) }
            : legal.canCheck ? { type: 'check' as const }
            : roll < 0.45 ? { type: 'fold' as const } : { type: 'call' as const };
          one.run({ type: 'act', playerId: id, action });
        }
      }
    }
    expect(seen).toBeGreaterThan(100);
    expect(bought).toBeGreaterThan(50);
  });

  it('a no-limit game has no such top: time changes nothing there but the stack', () => {
    const one = table(['texas']);
    const before = screen(one).hand?.legal?.raise;
    one.run({ type: 'buy-time', playerId: toAct(one) });
    expect(screen(one).hand?.legal?.raise).toEqual({ min: before?.min, max: (before?.max as number) - 10 });
  });
});
