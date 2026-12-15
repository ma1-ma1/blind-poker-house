/**
 * The luck of one played hand: what each player should have won by the odds
 * against what he won.
 *
 * The odds are taken at the moment nobody can bet any more while cards are
 * still to come: every hand still in is known from then on, and only the
 * cards decide. In pineapple all in before the flop that moment is after the
 * discard, when everyone holds the two cards he plays. Each pot is taken with
 * its own contenders: its chips times each contender's equity is what he
 * should get, and the chips the hand paid him from that pot, both runs of a
 * run-it-twice included, are what he got. The uncalled part of a bet is in no
 * pot and does not count. Over a hand the luck of all players adds up to zero.
 */

import type { Card } from './cards.js';
import type { AllInStreet } from './deal.js';
import { equity, type EquityMethod, type EquityOptions } from './equity.js';
import { act, startHand, type HandAction, type HandSetup, type HandState, type Street } from './hand.js';

/** Board cards out on the street where the betting closed. */
const BOARD_AT: Readonly<Record<AllInStreet, number>> = { preflop: 0, flop: 3, turn: 4 };

export interface PotLuckSeat {
  seat: number;
  /** Equity in this pot, 0 to 1. */
  share: number;
  /** Chips of this pot by the odds: amount times share. */
  expected: number;
  /** Chips this pot paid him. */
  actual: number;
}

export interface PotLuck {
  amount: number;
  /** In deal order. */
  contenders: number[];
  /** How the odds were found; a pot with one contender is his without any. */
  method: EquityMethod;
  seats: PotLuckSeat[];
}

export interface SeatLuck {
  seat: number;
  expected: number;
  actual: number;
  /** actual - expected. */
  luck: number;
}

export interface HandLuck {
  /** The street on which the betting closed: the board as it stood then is what was known. */
  from: AllInStreet;
  /** Main pot first, as the hand paid them. */
  pots: PotLuck[];
  /** Every player still in at the end, in deal order, over all pots. */
  seats: SeatLuck[];
}

/**
 * The luck of a hand played from `setup` with `actions`, or null when no
 * cards came after the betting closed: won by a fold, or every bet settled on
 * the river. Throws if an action is refused or the hand is not over.
 */
export function handLuck(setup: HandSetup, actions: readonly HandAction[], options: EquityOptions): HandLuck | null {
  let state = startHand(setup);
  // The street of the hand's last step; a bomb pot starts on the flop. If it was before the river
  // and the hand went to a showdown, the rest of the board came with nobody left to bet: two
  // players able to bet always act on a street. The last step can be the last answer to run it
  // twice, or in pineapple all in before the flop the last discard, on the flop.
  let last: Street = setup.bombPot === undefined ? 'preflop' : 'flop';
  for (const [index, action] of actions.entries()) {
    const step = act(state, action);
    if (!step.ok) throw new Error(`action ${index + 1} (${JSON.stringify(action)}) refused: ${step.error.message}`);
    last = state.street;
    state = step.state;
  }
  const result = state.result;
  if (state.phase !== 'complete' || result === null) throw new RangeError('the hand is not over');
  if (result.wonByFold || last === 'river') return null;
  const from: AllInStreet = last;

  const live = state.seats.filter((seat) => !seat.folded);
  const cardsOf = (seat: number): Card[] => {
    const entry = live.find((candidate) => candidate.seat === seat);
    if (entry === undefined) throw new Error(`internal error: seat ${seat} is not in the hand`);
    return entry.hole.filter((card) => card !== entry.discarded);
  };
  const known = BOARD_AT[from];
  const boards = state.boards.map((board) => board.slice(0, known));

  const pots: PotLuck[] = result.pots.map((pot) => {
    const paid = (seat: number): number => pot.shares.find((share) => share.seat === seat)?.amount ?? 0;
    if (pot.contenders.length === 1) {
      const seat = pot.contenders[0] as number;
      return {
        amount: pot.amount,
        contenders: [seat],
        method: 'exact',
        seats: [{ seat, share: 1, expected: pot.amount, actual: paid(seat) }],
      };
    }
    // Hands still in that cannot win this pot are known all the same: out of the deck.
    const dead = live.filter(({ seat }) => !pot.contenders.includes(seat)).flatMap(({ seat }) => cardsOf(seat));
    const odds = equity(
      {
        variant: setup.variant,
        players: pot.contenders.map((seat) => ({ seat, hole: cardsOf(seat) })),
        boards,
        dead,
      },
      options,
    );
    return {
      amount: pot.amount,
      contenders: [...pot.contenders],
      method: odds.method,
      seats: odds.shares.map(({ seat, share }) => ({ seat, share, expected: pot.amount * share, actual: paid(seat) })),
    };
  });

  const seats: SeatLuck[] = live.map(({ seat }) => {
    let expected = 0;
    let actual = 0;
    for (const pot of pots) {
      const entry = pot.seats.find((candidate) => candidate.seat === seat);
      if (entry === undefined) continue;
      expected += entry.expected;
      actual += entry.actual;
    }
    return { seat, expected, actual, luck: actual - expected };
  });

  return { from, pots, seats };
}
