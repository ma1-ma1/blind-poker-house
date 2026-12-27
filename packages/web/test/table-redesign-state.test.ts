import { describe, expect, it } from 'vitest';
import { bestHandFor, cardFromString, cardToString } from '../../engine/src/index.js';
import { bestFive, categoryWord, handTag, handWords } from '../src/table/hands.js';
import {
  autoRunItTwice,
  bottomZone,
  chatPreview,
  chips,
  crossedWarning,
  headerTitle,
  nextHandSeconds,
  parsePrefs,
  prefsText,
  plateLine,
  seatModels,
  showdownMarks,
  soundsFor,
  tableSounds,
  tableSpots,
  turnShare,
} from '../src/table/state.js';
import { handLines, lineText, resultRows } from '../src/table/showdown.js';
import type { HandView, TableView } from '../src/table/types.js';
import { PLAYERS, done, hand, player, view } from './fixtures.js';

const seatOf = (h: HandView, seat: number) => h.seats.find((s) => s.seat === seat) as HandView['seats'][number];
/** My hand's names, as I read them on my cards. */
const myHandTags = (v: TableView): string[] => handLines(v, v.you?.seat ?? 0, null).map(lineText);
const withSeat = (h: HandView, seat: number, over: Partial<HandView['seats'][number]>): HandView => ({
  ...h,
  seats: h.seats.map((s) => (s.seat === seat ? { ...s, ...over } : s)),
});

describe('the words and numbers of the felt', () => {
  it('chips with a space between thousands and a real minus', () => {
    expect(chips(0)).toBe('0');
    expect(chips(999)).toBe('999');
    expect(chips(2879)).toBe('2 879');
    expect(chips(1234567)).toBe('1 234 567');
    expect(chips(-98)).toBe('−98');
    expect(chips(-1090)).toBe('−1 090');
  });

  it('the header: the game and the blinds, a bomb pot with its ante, the next game when it is known', () => {
    expect(headerTitle(view()).title).toBe('Texas · 1/2');
    // The header's big words (stage D3): the game, the blinds, a bomb for a bomb pot, two bars for two boards.
    expect(headerTitle(view())).toMatchObject({ game: 'Texas', blinds: '1/2', bomb: null, double: false });
    expect(headerTitle(view({ hand: hand({ variant: 'omaha-5-double', bombPot: 30 }) }))).toMatchObject({ game: '5-2', blinds: '1/2', bomb: 30, double: true });
    expect(headerTitle(view({ hand: hand({ variant: 'omaha-4-double', bombPot: null }) }))).toMatchObject({ game: '4-2', bomb: null, double: true });
    expect(headerTitle(view({ hand: hand({ variant: 'omaha-5-double', bombPot: 30 }) })).title).toBe('5-2 · Bomb Pot 30');
    expect(headerTitle(view({ hand: null })).title).toBe('Texas · 1/2');
    const many = view({ hand: null });
    many.config = { ...many.config, schedule: { mode: 'sequence', games: ['texas', 'omaha-4'], change: { every: 'hand' } } };
    expect(headerTitle(many).title).toBe('Блайнды 1/2');
    expect(headerTitle(many).game).toBeNull();
    const seq = view();
    seq.config = { ...seq.config, schedule: { mode: 'sequence', games: ['texas', 'omaha-5-double', 'pineapple'], change: { every: 'hand' } } };
    expect(headerTitle(seq).next).toBe('дальше 5-2 · Bomb Pot');
    expect(headerTitle({ ...seq, hand: hand({ variant: 'pineapple' }) }).next).toBe('дальше Texas');
    expect(headerTitle({ ...seq, config: { ...seq.config, bombPot: { enabled: false, bigBlinds: 3 } } }).next).toBe('дальше 5-2');
    const choice = view();
    choice.config = { ...choice.config, schedule: { mode: 'dealers-choice', games: ['texas', 'omaha-4'], change: { every: 'hand' } } };
    expect(headerTitle(choice).next).toBe('дальше выбор баттона');
    expect(headerTitle(view()).next).toBeNull(); // one game only
    const round = view();
    round.config = { ...round.config, schedule: { mode: 'sequence', games: ['texas', 'omaha-4'], change: { every: 'round' } } };
    expect(headerTitle(round).next).toBe('до конца круга · дальше Omaha 4');
    // Dealing the next one: its game, whatever the schedule.
    const attempt = { variant: 'omaha-4', handNo: 4, attemptNo: 1, seats: [1, 4, 6], serverCommitment: 'c', phase: 'commit' as const, deadline: 0, committed: [], commitments: null, revealed: [] };
    expect(headerTitle(view({ hand: done(), attempt })).next).toBe('дальше Omaha 4');
    expect(headerTitle(view({ closed: { at: 1, reason: 'host' } })).next).toBeNull();
  });

  it('a plate says Fold or Away after the nick', () => {
    const seats = seatModels(view({ players: PLAYERS.map((p) => (p.playerId === 'cat' ? { ...p, away: true } : p)), hand: withSeat(hand(), 4, { folded: true }) }));
    expect(plateLine(seats.find((s) => s.seat === 1)!)).toBe('Аня');
    expect(plateLine(seats.find((s) => s.seat === 4)!)).toBe('Боб · Fold');
    expect(plateLine(seats.find((s) => s.seat === 6)!)).toBe('Кэт · Away');
  });

  it('the bar of the turn: the share of the time left, bought time included', () => {
    // 25 s of 25 at first, then 12.5 of 25.
    expect(turnShare(view(), 0)).toBe(1);
    expect(turnShare(view(), 12_500)).toBe(0.5);
    expect(turnShare(view(), 40_000)).toBe(0);
    const bought = view({ hand: hand({ timeBought: 1, turnDeadline: 46_000 }) });
    expect(turnShare(bought, 0)).toBe(1);
    expect(turnShare(bought, 22_500)).toBe(0.5);
    expect(turnShare(view({ hand: hand({ turnDeadline: null }) }), 0)).toBeNull();
    expect(turnShare(view({ hand: done() }), 0)).toBeNull();
  });

  it('the countdown to the next hand, by the pause of the table', () => {
    expect(nextHandSeconds(view(), 0)).toBe(6);
    expect(nextHandSeconds(view(), 1500)).toBe(5);
    expect(nextHandSeconds(view(), 6000)).toBeNull();
  });
});

describe('the showdown', () => {
  it('the winner: his gain, his hand, his cards that played raised', () => {
    const marks = showdownMarks(view({ hand: done() }));
    expect(marks[4]).toEqual({ gain: 402, lit: ['7d', '7h'] });
    expect(marks[1]).toEqual({ gain: 0, lit: [] });
    expect(marks[6]).toBeUndefined();
    expect(showdownMarks(view())).toEqual({});
  });

  it('two boards: a hand and a mark on each, the board each one won', () => {
    const two = done({
      variant: 'omaha-4-double',
      boards: [
        ['Kd', 'Kh', '7c', '4s', '2d'],
        ['Qs', 'Js', 'Tc', '3h', '2c'],
      ],
      seats: [
        { ...seatOf(done(), 4), cards: ['7d', '7h', '9c', '8c'] },
        seatOf(done(), 6),
        { ...seatOf(done(), 1), cards: ['As', 'Kc', '5d', '6h'] },
      ],
      result: {
        wonByFold: false,
        returned: null,
        pots: [{ amount: 402, winners: [4, 1], shares: [{ seat: 4, amount: 201 }, { seat: 1, amount: 201 }], results: [[4], [1]] }],
        shown: [1, 4],
        hands: [
          {
            seat: 4,
            category: 'full-house',
            cards: [],
            results: [
              { category: 'full-house', cards: ['7d', '7h', '7c', 'Kd', 'Kh'] },
              { category: 'high-card', cards: ['9c', '8c', 'Qs', 'Js', '3h'] },
            ],
          },
          {
            seat: 1,
            category: 'straight',
            cards: [],
            results: [
              { category: 'three-of-a-kind', cards: ['Kc', 'Kd', 'Kh', 'As', '7c'] },
              { category: 'straight', cards: ['As', 'Kc', 'Qs', 'Js', 'Tc'] },
            ],
          },
        ],
        net: [],
      },
    });
    const marks = showdownMarks(view({ hand: two }));
    expect(handLines(view({ hand: two }), 4, null).map((line) => [lineText(line), line.state])).toEqual([['1 · FULL HOUSE (7, K)', 'won'], ['2 · HIGH CARD (Q)', 'lost']]);
    expect(handLines(view({ hand: two }), 1, null).map((line) => line.state)).toEqual(['lost', 'won']);
    expect(marks[1]?.lit).toEqual(['As', 'Kc']);
    expect(resultRows(view({ hand: two }))).toEqual([
      { board: '1', nick: 'Боб', words: 'Full House (7, K)', amount: 201 },
      { board: '2', nick: 'Аня', words: 'Straight (A)', amount: 201 },
    ]);
  });

  it('the result in the zone: who, with what, how much; a pot won by folds says so', () => {
    expect(resultRows(view({ hand: done() }))).toEqual([{ board: null, nick: 'Боб', words: 'Full House (7, K)', amount: 402 }]);
    const fold = hand({
      phase: 'complete',
      toAct: null,
      legal: null,
      result: { wonByFold: true, returned: null, pots: [{ amount: 5, winners: [6], shares: [{ seat: 6, amount: 5 }], results: [[6]] }], shown: [], hands: [], net: [] },
    });
    expect(resultRows(view({ hand: fold }))).toEqual([{ board: null, nick: 'Кэт', words: 'остальные спасовали', amount: 5 }]);
    expect(resultRows(view())).toEqual([]);
  });

  it('a main pot and a side pot add up for the one who takes both', () => {
    const side = done({
      result: {
        ...done().result!,
        pots: [
          { amount: 300, winners: [4], shares: [{ seat: 4, amount: 300 }], results: [[4]] },
          { amount: 102, winners: [4], shares: [{ seat: 4, amount: 102 }], results: [[4]] },
        ],
      },
    });
    expect(showdownMarks(view({ hand: side }))[4]?.gain).toBe(402);
    expect(resultRows(view({ hand: side }))[0]?.amount).toBe(402);
  });
});

describe('my hand during play', () => {
  it('from the flop, by board, by the rules of the game', () => {
    expect(myHandTags(view())).toEqual([]); // before the flop
    expect(myHandTags(view({ hand: hand({ boards: [['Ad', '7c', '2h']], street: 'flop' }) }))).toEqual(['PAIR (A)']);
    const omaha = hand({ variant: 'omaha-4-double', boards: [['Ad', 'Ac', '2h'], ['Ts', '9s', '8s']], street: 'flop' });
    const mine = withSeat(omaha, 1, { cards: ['As', 'Td', 'Kh', '3c'] });
    // Omaha plays exactly two: no trips of aces with one ace, but two pair on the second board.
    expect(myHandTags(view({ hand: mine }))).toEqual(['1 · THREE OF A KIND (A)', '2 · PAIR (10)']);
    // After a fold the names stay, in grey: what the hand would have made (stage D11, 5; before it there were none).
    const folded = handLines(view({ hand: withSeat(hand({ boards: [['Ad', '7c', '2h']] }), 1, { folded: true }) }), 1, null);
    expect(folded.map((line) => [lineText(line), line.state])).toEqual([['PAIR (A)', 'out']]);
  });

  it('pineapple: nothing until I have thrown a card, then the two I kept', () => {
    const pine = hand({ variant: 'pineapple', boards: [['Ad', '7c', '2h']], street: 'flop', phase: 'discard', pending: [1] });
    const three = withSeat(pine, 1, { cards: ['As', 'Td', '7h'], thrown: null });
    expect(myHandTags(view({ hand: three }))).toEqual([]);
    const thrown = withSeat({ ...pine, phase: 'betting', pending: [] }, 1, { cards: ['As', 'Td', '7h'], thrown: 'As' });
    expect(myHandTags(view({ hand: thrown }))).toEqual(['PAIR (7)']);
  });

  it('at the showdown the tags of my shown hand', () => {
    expect(myHandTags(view({ hand: done() }))).toEqual(['PAIR (K)']);
  });
});

describe('the bottom zone', () => {
  it('one panel at a time, in order', () => {
    expect(bottomZone(view())).toBe('turn');
    expect(bottomZone(view({ hand: hand({ toAct: 4, legal: null }) }))).toBe('wait');
    expect(bottomZone(view({ hand: hand({ phase: 'discard', variant: 'pineapple', pending: [1], legal: null, toAct: null }) }))).toBe('discard');
    expect(bottomZone(view({ hand: hand({ phase: 'run-it-twice', pending: [1], legal: null, toAct: null, runItTwice: { from: 'flop', agreed: [] } }) }))).toBe('rit');
    expect(bottomZone(view({ hand: null, choosing: { chooser: 1, options: ['texas'], fallback: 'texas', deadline: 9000 } }))).toBe('choice');
    expect(bottomZone(view({ hand: null, choosing: { chooser: 4, options: ['texas'], fallback: 'texas', deadline: 9000 } }))).toBe('wait');
    const broke = PLAYERS.map((p) => (p.playerId === 'ann' ? { ...p, stack: 0, rebuyUntil: 5000 } : p));
    expect(bottomZone(view({ players: broke, hand: done() }))).toBe('rebuy');
    const asked = PLAYERS.map((p) => (p.playerId === 'ann' ? { ...p, stack: 0, rebuyRequest: 300 } : p));
    expect(bottomZone(view({ players: asked, hand: done() }))).not.toBe('rebuy');
    const seatAsk = [...PLAYERS, player({ playerId: 'eve', nick: 'Ева', request: { seat: 2, buyIn: 300 } })];
    expect(bottomZone(view({ players: seatAsk, hand: hand({ toAct: 4, legal: null }) }))).toBe('requests');
    expect(bottomZone(view({ players: seatAsk }))).toBe('turn');
    const chipsAsk = PLAYERS.map((p) => (p.playerId === 'bob' ? { ...p, rebuyRequest: 500 } : p));
    expect(bottomZone(view({ players: chipsAsk, hand: hand({ toAct: 4, legal: null }) }))).toBe('requests');
    expect(bottomZone(view({ players: chipsAsk, hand: hand({ toAct: 4, legal: null }) }, 'cat'))).toBe('wait');
    // After the hand: show my cards if nobody saw them, else the result.
    const folded = done({
      seats: [seatOf(done(), 4), { ...seatOf(done(), 6), playerId: 'cat' }, { ...seatOf(done(), 1), folded: true }],
      result: { ...done().result!, shown: [4], hands: [done().result!.hands[0]!] },
    });
    expect(bottomZone(view({ hand: folded }))).toBe('show');
    expect(bottomZone(view({ hand: done() }))).toBe('result');
    expect(bottomZone(view({ closed: { at: 1, reason: 'host' } }))).toBe('closed');
    expect(bottomZone(view({ hand: null, running: false }))).toBe('wait');
  });
});

describe('where the seats sit', () => {
  it('mine first and at the bottom; on a phone in the middle and every spot inside the box, none twice', () => {
    for (const layout of ['phone', 'laptop', 'side'] as const) {
      for (let count = 2; count <= 9; count += 1) {
        const spots = tableSpots(count, layout);
        expect(spots).toHaveLength(count);
        expect(spots[0]).toMatchObject({ side: 'me', name: 'me' });
        expect(spots[0]!.y).toBeGreaterThan(85);
        expect(new Set(spots.map((s) => s.name)).size).toBe(count);
        // The laptop's plates stand outside the felt (stage D11): table-laptop-seats.test.ts.
        if (layout === 'laptop') continue;
        expect(spots[0]!.x).toBe(50);
        for (const spot of spots) {
          expect(spot.x).toBeGreaterThanOrEqual(0);
          expect(spot.x).toBeLessThanOrEqual(100);
          expect(spot.y).toBeGreaterThanOrEqual(0);
          expect(spot.y).toBeLessThanOrEqual(100);
        }
      }
    }
  });

  it('the phone of the mock-up: nine seats, clockwise from the bottom, no side seat level with the board', () => {
    const nine = tableSpots(9, 'phone').map((s) => s.name);
    expect(nine).toEqual(['me', 'LL', 'L2', 'LH', 'TL', 'TR', 'RH', 'R2', 'RL']);
    expect(tableSpots(7, 'phone').map((s) => s.name)).toEqual(['me', 'LL', 'LH', 'TL', 'TR', 'RH', 'R2']);
    for (const spot of tableSpots(9, 'phone')) if (spot.side === 'left' || spot.side === 'right') expect(spot.y < 30 || spot.y > 60).toBe(true);
    // Clockwise: the left side goes up, the right side comes down.
    const ys = tableSpots(9, 'phone').map((s) => s.y);
    expect(ys[1]! > ys[2]! && ys[2]! > ys[3]!).toBe(true);
    expect(ys[6]! < ys[7]! && ys[7]! < ys[8]!).toBe(true);
    expect(tableSpots(9, true)).toEqual(tableSpots(9, 'laptop'));
  });
});

describe('the player settings', () => {
  it('defaults, the known values, nothing else', () => {
    expect(parsePrefs(null)).toEqual({ felt: 'emerald', deck: 'two', face: 'classic', sound: 'all', rit: 'ask', units: 'chips' });
    expect(parsePrefs('{')).toEqual(parsePrefs(null));
    expect(parsePrefs(JSON.stringify({ felt: 'midnight', deck: 'four', face: 'classic', sound: 'important', rit: 'never' }))).toEqual({
      felt: 'midnight',
      deck: 'four',
      face: 'classic',
      sound: 'important',
      rit: 'never',
      units: 'chips',
    });
    expect(parsePrefs(JSON.stringify({ felt: 'graphite', sound: 'quiet', rit: 'always' }))).toMatchObject({ felt: 'graphite', sound: 'quiet', rit: 'always' });
    // The green with gold (16.12.2026).
    expect(parsePrefs(JSON.stringify({ felt: 'emerald-gold' })).felt).toBe('emerald-gold');
    expect(parsePrefs(JSON.stringify({ felt: 'roulette' })).felt).toBe('roulette');
    expect(parsePrefs(JSON.stringify({ felt: 'roulette-wheel' })).felt).toBe('roulette-wheel');
    expect(parsePrefs(JSON.stringify({ felt: 'pink', deck: 3, sound: 'loud', rit: 'yes', face: 'big' }))).toEqual(parsePrefs(null));
    expect(parsePrefs(JSON.stringify({ sound: 'off' })).sound).toBe('off');
  });

  it('"Классика" is the default card; Jumbo is kept only when chosen since it stopped being the default', () => {
    // Stored before stage D3, when Jumbo was the default and was saved with any other choice.
    expect(parsePrefs(JSON.stringify({ felt: 'midnight', face: 'jumbo' }))).toMatchObject({ felt: 'midnight', face: 'classic' });
    const chosen = { felt: 'emerald', deck: 'four', face: 'jumbo', sound: 'quiet', rit: 'never', units: 'bb' } as const;
    expect(JSON.parse(prefsText(chosen))).toEqual({ ...chosen, v: 2 });
    expect(parsePrefs(prefsText(chosen))).toEqual(chosen);
    expect(parsePrefs(prefsText({ ...chosen, face: 'classic' })).face).toBe('classic');
    expect(parsePrefs(JSON.stringify({ face: 'jumbo', v: 1 })).face).toBe('classic');
  });

  it('a saved "Крупно по углам" (stages D3–D5) reads as "Классика", the card that took its place (stage D6)', () => {
    expect(parsePrefs(JSON.stringify({ felt: 'graphite', deck: 'four', face: 'corners', sound: 'quiet', rit: 'never', v: 2 }))).toEqual({
      felt: 'graphite',
      deck: 'four',
      face: 'classic',
      sound: 'quiet',
      rit: 'never',
      units: 'chips',
    });
  });

  it('Run it twice by itself: only when asked, and as the setting says', () => {
    const rit = view({ hand: hand({ phase: 'run-it-twice', pending: [1], legal: null, toAct: null, runItTwice: { from: 'flop', agreed: [] } }) });
    expect(autoRunItTwice(rit, 'always')).toBe(true);
    expect(autoRunItTwice(rit, 'never')).toBe(false);
    expect(autoRunItTwice(rit, 'ask')).toBeNull();
    expect(autoRunItTwice(view(), 'always')).toBeNull();
    expect(autoRunItTwice({ ...rit, hand: { ...rit.hand!, pending: [4] } }, 'never')).toBeNull();
  });
});

describe('the chat line of the phone', () => {
  it('the two last messages, mine as Вы, the older one dim', () => {
    const chat = [
      { seq: 1, at: 0, playerId: 'bob', nick: 'Боб', text: 'раз' },
      { seq: 2, at: 0, playerId: 'ann', nick: 'Аня', text: 'два' },
      { seq: 3, at: 0, playerId: 'cat', nick: 'Кэт', text: 'три' },
    ];
    expect(chatPreview(view({ chat }))).toEqual([
      { key: 2, nick: 'Вы', text: 'два', old: true },
      { key: 3, nick: 'Кэт', text: 'три', old: false },
    ]);
    expect(chatPreview(view({ chat: chat.slice(0, 1) }))).toEqual([{ key: 1, nick: 'Боб', text: 'раз', old: false }]);
    expect(chatPreview(view())).toEqual([]);
  });
});

describe('the sounds', () => {
  const quiet = { chatOpen: false, awayByTable: false };
  const play = (before: TableView, after: TableView, context = quiet) => tableSounds(before, after, context);
  const turnOf = (seat: number) => hand({ toAct: seat, legal: seat === 1 ? { seat: 1, canCheck: false, call: 2, raise: { min: 4, max: 200 } } : null });

  it('a new hand deals; actions knock, clink and swish; streets; the pot', () => {
    const before = view({ hand: done() });
    expect(play(before, view({ hand: hand({ handNo: 4 }) }))).toEqual(['deal', 'turn']);
    const base = view({ hand: turnOf(4) });
    const acted = (type: string) => view({ hand: { ...turnOf(6), history: [...turnOf(4).history, { street: 'preflop', seat: 4, type, amount: 2, to: 2, allIn: false }] } });
    expect(play(base, acted('check'))).toEqual(['check']);
    expect(play(base, acted('call'))).toEqual(['chips']);
    expect(play(base, acted('raise'))).toEqual(['chips']);
    expect(play(base, acted('bet'))).toEqual(['chips']);
    expect(play(base, acted('fold'))).toEqual(['fold']);
    expect(play(base, view({ hand: { ...turnOf(6), boards: [['2h', '3h', '4h']] } }))).toEqual(['street']);
    // A hand that ends on the river: the pot sounds at once; after an all-in run-out the screen plays it at the end of the show.
    const onRiver = done({ history: [...done().history, { street: 'river', seat: 4, type: 'check', amount: 0, to: 0, allIn: false }] });
    expect(play(view({ hand: { ...onRiver, phase: 'betting', result: null } }), view({ hand: onRiver }))).toEqual(['win']);
    expect(play(view({ hand: { ...done(), phase: 'betting', result: null } }), view({ hand: done() }))).toEqual([]);
    expect(play(view({ hand: done() }), view({ hand: done() }))).toEqual([]);
    expect(tableSounds(null, view(), quiet)).toEqual([]);
  });

  it('the questions to me, the rebuy window, Away by the table, the host\'s requests', () => {
    const before = view({ hand: turnOf(4) });
    const rit = view({ hand: hand({ phase: 'run-it-twice', pending: [1], legal: null, toAct: null, runItTwice: { from: 'flop', agreed: [] } }) });
    expect(play(before, rit)).toContain('rit');
    const pine = view({ hand: hand({ phase: 'discard', variant: 'pineapple', pending: [1], legal: null, toAct: null }) });
    expect(play(before, pine)).toContain('discard');
    const choice = view({ hand: done(), choosing: { chooser: 1, options: ['texas'], fallback: 'texas', deadline: 9000 } });
    expect(play(view({ hand: done() }), choice)).toEqual(['choice']);
    const broke = PLAYERS.map((p) => (p.playerId === 'ann' ? { ...p, stack: 0, rebuyUntil: 5000 } : p));
    expect(play(view({ hand: done() }), view({ hand: done(), players: broke }))).toEqual(['rebuy']);
    const away = PLAYERS.map((p) => (p.playerId === 'ann' ? { ...p, away: true } : p));
    expect(play(view({ hand: done() }), view({ hand: done(), players: away }), { chatOpen: false, awayByTable: true })).toEqual(['away']);
    expect(play(view({ hand: done() }), view({ hand: done(), players: away }))).toEqual([]);
    const ask = [...PLAYERS, player({ playerId: 'eve', nick: 'Ева', request: { seat: 2, buyIn: 300 } })];
    expect(play(view({ hand: done() }), view({ hand: done(), players: ask }))).toEqual(['request']);
    expect(play(view({ hand: done() }, 'bob'), view({ hand: done(), players: ask }, 'bob'))).toEqual([]);
  });

  it('a message of another player when the chat is shut; not mine, not with the chat open', () => {
    const one = [{ seq: 1, at: 0, playerId: 'bob', nick: 'Боб', text: 'раз' }];
    expect(play(view({ hand: done() }), view({ hand: done(), chat: one }))).toEqual(['chat']);
    expect(play(view({ hand: done() }), view({ hand: done(), chat: one }), { chatOpen: true, awayByTable: false })).toEqual([]);
    expect(play(view({ hand: done() }), view({ hand: done(), chat: [{ ...one[0]!, playerId: 'ann' }] }))).toEqual([]);
  });

  it('the ten seconds: once, when the clock passes them', () => {
    expect(crossedWarning(11, 10)).toBe(true);
    expect(crossedWarning(null, 9)).toBe(true);
    expect(crossedWarning(10, 9)).toBe(false);
    expect(crossedWarning(12, 11)).toBe(false);
    expect(crossedWarning(11, 0)).toBe(false);
    expect(crossedWarning(11, null)).toBe(false);
  });

  it('the modes: all, a third as loud, only the important ones, none', () => {
    const names = ['deal', 'turn', 'warn', 'rit', 'chips', 'request'] as const;
    expect(soundsFor(names, 'all').map((s) => s.name)).toEqual([...names]);
    expect(soundsFor(names, 'all').every((s) => s.volume === 1)).toBe(true);
    expect(soundsFor(names, 'quiet').every((s) => s.volume === 0.33)).toBe(true);
    // No sound for the start of my turn in "important": only the ten seconds.
    expect(soundsFor(names, 'important')).toEqual([
      { name: 'warn', volume: 1 },
      { name: 'rit', volume: 1 },
      { name: 'request', volume: 1 },
    ]);
    expect(soundsFor(['discard', 'choice', 'rebuy', 'away', 'chat', 'win', 'street', 'fold', 'check'], 'important').map((s) => s.name)).toEqual([
      'discard',
      'choice',
      'rebuy',
      'away',
    ]);
    expect(soundsFor(names, 'off')).toEqual([]);
  });
});

describe('the hand names against the engine', () => {
  // A small generator, so the deals are the same each run.
  let seed = 20261216;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const deck = () => {
    const cards = [...'23456789TJQKA'].flatMap((r) => [...'cdhs'].map((s) => r + s));
    for (let k = cards.length - 1; k > 0; k -= 1) {
      const j = Math.floor(next() * (k + 1));
      [cards[k], cards[j]] = [cards[j] as string, cards[k] as string];
    }
    return cards;
  };
  const GAMES: Array<[string, number]> = [
    ['texas', 2],
    ['super-texas', 3],
    ['pineapple', 2],
    ['omaha-4', 4],
    ['omaha-5', 5],
    ['omaha-4-double', 4],
    ['omaha-5-double', 5],
  ];

  it('the same category and the same top card as the engine, 3000 random hands of every game', () => {
    let wheels = 0;
    for (const [game, size] of GAMES) {
      for (let k = 0; k < 3000; k += 1) {
        const cards = deck();
        const hole = cards.slice(0, size);
        const board = cards.slice(size, size + 3 + (k % 3));
        const mine = bestFive(game, hole, board);
        const engine = bestHandFor(game as never, hole.map(cardFromString), board.map(cardFromString));
        expect(mine, `${game} ${hole} ${board}`).not.toBeNull();
        expect(handWords(mine!.five), `${game} ${hole} | ${board}`).toBe(handWords(engine.cards.map(cardToString)));
        expect(categoryWord(engine.category)).toBe(handWords(mine!.five).split(' (')[0]);
        if (handWords(mine!.five) === 'Straight (5)') wheels += 1;
      }
    }
    expect(wheels).toBeGreaterThan(0);
  });

  it('the wheel is five-high, a broadway ace-high, a full house names both ranks', () => {
    expect(handTag(['As', '2d', '3c', '4h', '5s'])).toBe('STRAIGHT (5)');
    expect(handTag(['As', 'Kd', 'Qc', 'Jh', 'Ts'])).toBe('STRAIGHT (A)');
    expect(handTag(['7d', '7h', '7c', 'Kd', 'Kh'])).toBe('FULL HOUSE (7, K)');
    expect(handTag(['2h', '5h', '9h', 'Jh', 'Kh'])).toBe('FLUSH (K)');
    expect(handTag(['Ah', '2h', '3h', '4h', '5h'])).toBe('STRAIGHT FLUSH (5)');
    expect(handTag(['9c', '9d', '9h', '9s', '2d'])).toBe('FOUR OF A KIND (9)');
    expect(handTag(['Ac', 'Kd', '9h', '7s', '2d'])).toBe('HIGH CARD (A)');
    expect(categoryWord('two-pair')).toBe('Two Pair');
    expect(categoryWord('nothing')).toBe('nothing');
    expect(bestFive('texas', ['As', 'Kd'], ['2c', '3d'])).toBeNull();
  });
});
