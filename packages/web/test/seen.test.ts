/**
 * What the device was shown of a hand against the published file (stage D8): the views add up with the key of the
 * attempt, a card that became another one and a straddle nobody announced are wrong at once, and every card seen must
 * be the card of the file at the same place.
 */
import { describe, expect, it } from 'vitest';
import type { KeyEntry, KeyRing } from '../src/table/protocol.js';
import { handKeyMark } from '../src/table/protocol.js';
import { handWrong, seenCheck, seenEntry, seenKeyless, seenLine, seenNow, seenVerdict, type SeenPart, type ShownHands } from '../src/table/seen.js';
import { ownKeysCheck } from '../src/table/state.js';
import type { HandView, SeatView, TableView } from '../src/table/types.js';
import { hand, view } from './fixtures.js';

const C = 'c'.repeat(64);
const mine = (over: Partial<KeyEntry> = {}): KeyEntry => ({
  handNo: 3, attemptNo: 1, seat: 1, key: 'a'.repeat(64), commitment: 'b'.repeat(64), serverCommitment: C, revealed: true, bombChance: 0, straddle: null, bombRule: false, ...over,
});
const seats = (cards: Record<number, string[] | null>): SeatView[] => hand().seats.map((seat) => ({ ...seat, cards: cards[seat.seat] ?? null }));
const ANN = ['As', 'Td'];
const FLOP = ['Kd', 'Kh', '7c'];
const RIVER = [...FLOP, '4s', '2d'];

/** The views of a hand as this device got them, one after another. */
function watch(hands: Array<Partial<HandView>>, entry: KeyEntry = mine(), over: Partial<TableView> = {}): KeyRing {
  const ring: KeyRing = { [`3:${entry.attemptNo}`]: entry };
  for (const one of hands) {
    const kept = seenEntry(view({ ...over, hand: hand({ seats: seats({ 1: ANN }), ...one }) }), ring);
    if (kept !== null) ring[kept.id] = kept.entry;
  }
  return ring;
}
const file = (over: Record<string, unknown> = {}) => ({
  hands: [{ handNo: 3, variant: 'texas', serverCommitment: C, hole: { '1': ANN, '4': ['7d', '7h'], '6': ['2c', '3c'] }, boards: [RIVER], ...over }],
});
const parts = (ring: KeyRing, published: unknown): SeenPart[] => seenCheck(published, ring).wrong[0]?.parts ?? [];

describe('what is kept', () => {
  it('my cards as dealt, the cards turned up, the board by place; the same view again adds nothing', () => {
    const ring = watch([{}, { boards: [FLOP] }, { boards: [RIVER], phase: 'complete', seats: seats({ 1: ANN, 4: ['7d', '7h'] }) }]);
    expect(ring['3:1']?.seen).toEqual({ from: C, cards: { '1': ANN, '4': ['7d', '7h'] }, own: true, boards: [RIVER], bomb: false });
    expect(seenEntry(view({ hand: hand({ boards: [FLOP] }) }), ring)).toBeNull();
    expect(seenEntry(view({ hand: null }), ring)).toBeNull();
    expect(seenEntry(view({ hand: hand({ handNo: 4 }) }), ring)).toBeNull();
  });

  it('cards shown while the next hand is being set up go to the hand they were dealt in, not to the new attempt (27.12.2026)', () => {
    const over = { boards: [FLOP], phase: 'complete' as const };
    const next = mine({ handNo: 4, serverCommitment: 'd'.repeat(64), commitment: 'e'.repeat(64) });
    const ring: KeyRing = { ...watch([over]), '4:1': next };
    const attempt: TableView['attempt'] = {
      handNo: 4, attemptNo: 1, variant: 'texas', seats: [1, 4, 6], serverCommitment: next.serverCommitment, phase: 'reveal', deadline: 0,
      committed: [1, 4, 6], commitments: { '1': next.commitment }, revealed: [], bombChance: 0, straddle: 6,
    };
    const late = view({ hand: hand({ ...over, seats: seats({ 1: ANN, 4: ['7d', '7h'] }) }), attempt });
    const kept = seenEntry(late, ring);
    expect(kept?.id).toBe('3:1');
    expect(kept?.entry.seen).toMatchObject({ from: C, cards: { '1': ANN, '4': ['7d', '7h'] } });
    expect(kept?.entry.seen?.wrong).toBeUndefined();
    ring['3:1'] = kept?.entry as KeyEntry;
    expect(ring['4:1']).toEqual(next);
    expect(handWrong(late, ring)).toBeNull();
    expect(seenCheck(file({ boards: [FLOP] }), ring)).toEqual({ hands: 1, wrong: [], unseen: [] });
    // And they are held to the file like any other: other cards there are red, on that hand.
    expect(seenCheck(file({ boards: [FLOP], hole: { '1': ANN, '4': ['7d', '7s'], '6': ['2c', '3c'] } }), ring).wrong).toEqual([{ handNo: 3, parts: ['seat-4'] }]);
  });

  it('an entry of an older page, without the terms, is left as it is', () => {
    const { straddle: _none, ...older } = mine();
    expect(watch([{ boards: [FLOP] }], older)['3:1']).toEqual(older);
    expect(seenCheck(file({ boards: [['2h', '3h', '4h']] }), { '3:1': older })).toEqual({ hands: 0, wrong: [], unseen: [] });
  });
});

describe('an honest hand passes, however much of it the device saw', () => {
  it('two boards by the table rule, a second run, the rabbit, cards shown one by one', () => {
    expect(seenCheck(file(), watch([{}, { boards: [RIVER] }]))).toEqual({ hands: 1, wrong: [], unseen: [] });
    // Away from the flop on: the file goes further than the screen.
    expect(parts(watch([{ boards: [FLOP] }]), file())).toEqual([]);
    const two = [RIVER, ['3h', '4h', '5h', '6h', '7s']];
    expect(parts(watch([{ variant: 'omaha-4-double', boards: two, bombPot: 6 }], mine({ bombRule: true })), file({ boards: two }))).toEqual([]);
    const run = watch([{ boards: [FLOP] }, { boards: [RIVER], secondRun: [...FLOP, '9c', '9d'] }]);
    expect(parts(run, file({ secondRun: { from: 'flop', cards: ['9c', '9d'] } }))).toEqual([]);
    const rabbit = watch([{ boards: [FLOP] }, { boards: [FLOP], rabbit: { seat: 4, boards: [['4s', '2d']] } }]);
    expect(parts(rabbit, file({ boards: [FLOP], rabbit: [['4s', '2d']] }))).toEqual([]);
    expect(parts(watch([{ seats: seats({ 1: ANN, 4: ['7h'] }) }, { seats: seats({ 1: ANN, 4: ['7h', '7d'] }) }]), file())).toEqual([]);
  });

  it('Pineapple: my three cards, the two another seat kept; then the closed table shows the thrown one', () => {
    const hole = { '1': ['As', 'Td', '9c'], '4': ['7d', '7h', '2s'], '6': ['2c', '3c', '4c'] };
    const kept = { variant: 'pineapple', seats: seats({ 1: hole['1'], 4: ['7d', '7h'] }) };
    const ring = watch([{ variant: 'pineapple', seats: seats({ 1: hole['1'] }) }, kept, { ...kept, seats: seats({ 1: hole['1'], 4: hole['4'], 6: hole['6'] }) }]);
    expect(parts(ring, file({ hole }))).toEqual([]);
  });

  it('a hand dealt while this device was away belongs to no key of it: seen with my last attempt, held to the file alone', () => {
    const other = 'd'.repeat(64);
    const voided = mine({ straddle: 4, serverCommitment: 'e'.repeat(64) });
    const ring = watch([{ serverCommitment: other, boards: [FLOP], bombPot: 6 }], voided);
    expect(handWrong(view({ hand: hand({ serverCommitment: other }) }), ring)).toBeNull();
    expect(parts(ring, file({ serverCommitment: other, bomb: { chance: 20, played: true } }))).toEqual([]);
    // The host may have made the game a bomb pot by the rule between the two attempts: this device cannot tell.
    expect(parts(ring, file({ serverCommitment: other }))).toEqual([]);
  });

  it('the same browser signed in as another player: a part of the cards is not another hand', () => {
    const ring = watch([{}]);
    const bob = view({ hand: hand({ phase: 'complete', seats: seats({ 1: ['As'], 4: ['7d', '7h'] }) }) }, 'bob');
    const kept = seenEntry(bob, ring) as { id: string; entry: KeyEntry };
    expect(parts({ [kept.id]: kept.entry }, file())).toEqual([]);
    // Signed in before the deal: my seat's cards were only ever another player's, shown in part.
    const only = seenEntry(bob, { '3:1': mine() }) as { id: string; entry: KeyEntry };
    expect(parts({ [only.id]: only.entry }, file())).toEqual([]);
  });
});

describe('a hand with no key of mine under its number', () => {
  const bobs = { 1: ANN, 4: ['7d', '7h'] };
  /** The views of a hand, one after another, on a device with these keys. */
  const show = (views: TableView[], ring: KeyRing = {}): ShownHands => {
    const shown: ShownHands = {};
    for (const one of views) {
      const kept = seenKeyless(one, ring, shown);
      if (kept !== null) shown[kept.id] = kept.hand;
    }
    return shown;
  };
  const on = (over: Partial<HandView>, you: string | null = 'ann') => view({ hand: hand({ seats: seats({ 1: ANN }), ...over }) }, you);

  it('is kept by its number and commitment, and adds up as any other', () => {
    const shown = show([on({}), on({ boards: [FLOP] }), on({ boards: [RIVER], seats: seats(bobs) })]);
    expect(shown).toEqual({ [`3:${C}`]: { handNo: 3, seat: 1, seen: { from: C, cards: { '1': ANN, '4': ['7d', '7h'] }, own: true, boards: [RIVER], bomb: false } } });
    expect(seenKeyless(on({ boards: [FLOP] }), {}, shown)).toBeNull();
    // Under another commitment it is another hand.
    expect(Object.keys(show([on({}), on({ serverCommitment: 'd'.repeat(64) })]))).toHaveLength(2);
  });

  it('only with cards of mine: at my seat as the screen draws them, or dealt to me; not where I have a key', () => {
    expect(show([on({ seats: seats({}) })])).toEqual({});
    expect(show([on({ seats: seats({ 4: ['7d', '7h'] }) })])).toEqual({});
    expect(show([on({}, null)])).toEqual({});
    expect(show([view({ hand: null })])).toEqual({});
    expect(show([on({})], { '3:1': mine() })).toEqual({});
    // An older page's key has the number too: read as before.
    const { straddle: _none, ...older } = mine();
    expect(show([on({})], { '3:1': older })).toEqual({});
    // A server that says my seat's cards are somebody else's shows them to me all the same.
    const strange = seats({ 1: ANN }).map((seat) => ({ ...seat, playerId: 'nobody' }));
    expect(show([on({ seats: strange })])[`3:${C}`]).toMatchObject({ seat: 1, seen: { cards: { '1': ANN } } });
    // I left my seat after the hand: the cards were dealt to me.
    const left = view({ hand: hand({ seats: seats({ 1: ANN }) }) });
    expect(show([{ ...left, you: { ...(left.you as NonNullable<typeof left.you>), seat: null } }])[`3:${C}`]).toMatchObject({ seat: 1, seen: { own: true } });
  });

  it('in the file under that number and commitment its cards are checked as the others\'; not there, it is a hand of no file', () => {
    const shown = show([on({ boards: [RIVER], seats: seats(bobs) })]);
    expect(seenCheck(file(), {}, shown)).toEqual({ hands: 1, wrong: [], unseen: [] });
    expect(seenCheck(file({ boards: [['Kd', 'Kh', '7s', '4s', '2d']] }), {}, shown).wrong).toEqual([{ handNo: 3, parts: ['board'] }]);
    expect(seenCheck(file({ hole: { '1': [...ANN, '9c'], '4': ['7d', '7h'] } }), {}, shown).wrong).toEqual([{ handNo: 3, parts: ['own'] }]);
    expect(seenCheck(file({ bomb: { chance: 20, played: true } }), {}, shown).wrong).toEqual([{ handNo: 3, parts: ['bomb'] }]);
    for (const other of [file({ serverCommitment: 'd'.repeat(64) }), file({ handNo: 4 }), { hands: [] }, null]) {
      expect(seenCheck(other, {}, shown)).toEqual({ hands: 0, wrong: [{ handNo: 3, parts: ['hand'] }], unseen: [] });
    }
    expect(seenLine(3, ['hand'])).toBe('Раздача 3: на экране была раздача, которой в файле нет');
    expect(seenLine(3, ['own', 'hand'])).toBe('Раздача 3: на экране была раздача, которой в файле нет');
  });

  it('a bomb pot in it is not held against the file: this device was not told whether the rule makes it one', () => {
    expect(seenCheck(file(), {}, show([on({ bombPot: 6, boards: [RIVER] })])).wrong).toEqual([]);
  });

  it('the hand of my key by that number was never seen: the line says the hand shown is not in the file, once', () => {
    const shown = show([on({ handNo: 3, serverCommitment: 'd'.repeat(64) })]);
    expect(seenCheck(file(), { '3:1': mine() }, shown)).toEqual({ hands: 0, wrong: [{ handNo: 3, parts: ['hand'] }], unseen: [] });
  });

  it('a card that became another one is wrong at once', () => {
    const shown = show([on({ boards: [FLOP] }), on({ boards: [['Kd', 'Ks', '7c']] })]);
    expect(shown[`3:${C}`]?.seen.wrong).toEqual(['board']);
    expect(handWrong(on({}), {}, shown)).toBe('Раздача 3: по ходу раздачи на экране стало другим: борд');
    expect(handWrong(on({}), {})).toBeNull();
    expect(seenCheck(file({ boards: [RIVER] }), {}, shown).wrong).toEqual([{ handNo: 3, parts: ['board'] }]);
  });
});

describe('the screen showed what the file does not have', () => {
  it('my cards, the board, another seat, the second run, the rabbit: each is named', () => {
    const on = (one: Partial<HandView>) => parts(watch([one]), file({ boards: [FLOP], secondRun: undefined }));
    expect(on({ seats: seats({ 1: ['Ah', 'Td'] }) })).toEqual(['own']);
    // A card kept from me: what I was dealt is the whole of it.
    expect(on({ seats: seats({ 1: ['As'] }) })).toEqual(['own']);
    expect(on({ boards: [['Kd', 'Kh', '7s']] })).toEqual(['board']);
    // The same cards on other places, and a card more than the file has.
    expect(on({ boards: [['Kh', 'Kd', '7c']] })).toEqual(['board']);
    expect(on({ boards: [[...FLOP, '4s']] })).toEqual(['board']);
    expect(on({ seats: seats({ 1: ANN, 4: ['7d', '7s'], 6: ['2c'] }) })).toEqual(['seat-4']);
    expect(on({ secondRun: [...FLOP, '9c', '9d'] })).toEqual(['second-run']);
    expect(on({ rabbit: { seat: 4, boards: [['4s', '2d']] } })).toEqual(['rabbit']);
    const run = watch([{ boards: [RIVER], secondRun: [...FLOP, '9c', '9s'] }]);
    expect(parts(run, file({ secondRun: { from: 'flop', cards: ['9c', '9d'] } }))).toEqual(['second-run']);
  });

  it('a bomb pot against the draw, both ways; by the table rule there is no draw', () => {
    const bombed = (bombPot: number | null, over: Partial<KeyEntry> = {}) => watch([{ bombPot }], mine({ bombChance: 50, ...over }));
    expect(parts(bombed(6), file({ bomb: { chance: 50, played: false } }))).toEqual(['bomb']);
    expect(parts(bombed(null), file({ bomb: { chance: 50, played: true } }))).toEqual(['bomb']);
    expect(parts(bombed(6), file())).toEqual(['bomb']);
    expect(parts(bombed(6), file({ bomb: { chance: 50, played: true } }))).toEqual([]);
    expect(parts(bombed(null), file({ bomb: { chance: 50, played: false } }))).toEqual([]);
    expect(parts(bombed(6, { bombRule: true, bombChance: 0 }), file())).toEqual([]);
  });

  it('another attempt than the file says: the commitment on the screen', () => {
    expect(parts(watch([{ serverCommitment: 'd'.repeat(64) }]), file())).toEqual(['commitment']);
  });

  it('a hand the file leaves out was seen: the check of the keys says so, though it was shown under another commitment', () => {
    const ring = watch([{ serverCommitment: 'd'.repeat(64) }]);
    expect(ownKeysCheck({ hands: [] }, ring).hidden).toEqual([3]);
    expect(seenCheck({ hands: [] }, ring)).toEqual({ hands: 0, wrong: [], unseen: [] });
  });
});

describe('wrong at once, without the file', () => {
  const wrongNow = (hands: Array<Partial<HandView>>, entry?: KeyEntry) => watch(hands, entry)['3:1']?.seen?.wrong;

  it('a card that became another one between two views', () => {
    expect(wrongNow([{ boards: [FLOP] }, { boards: [['Kd', 'Ks', '7c', '4s']] }])).toEqual(['board']);
    expect(wrongNow([{}, { seats: seats({ 1: ['As', 'Tc'] }) }])).toEqual(['own']);
    expect(wrongNow([{ seats: seats({ 1: ANN, 4: ['7d'] }) }, { seats: seats({ 1: ANN, 4: ['7h'] }) }])).toEqual(['seat-4']);
    expect(wrongNow([{ secondRun: RIVER }, { secondRun: [...FLOP, '4s', '2h'] }])).toEqual(['second-run']);
    expect(wrongNow([{ rabbit: { seat: 4, boards: [['4s']] } }, { rabbit: { seat: 4, boards: [['5s']] } }])).toEqual(['rabbit']);
    expect(wrongNow([{ bombPot: 6 }, { bombPot: null }])).toEqual(['bomb']);
    expect(wrongNow([{}, { serverCommitment: 'd'.repeat(64) }])).toEqual(['commitment']);
    expect(wrongNow([{}, { boards: [FLOP] }, { boards: [RIVER] }])).toBeUndefined();
    // It stays wrong at the end, whatever the file says.
    expect(parts(watch([{ boards: [FLOP] }, { boards: [['Kd', 'Ks', '7c']] }]), file())).toEqual(['board']);
  });

  it('a straddle that was not announced, another seat\'s, or none where one was; a bomb pot has none', () => {
    const posted = (seat: number) => ({ history: [...hand().history, { street: 'preflop' as const, seat, type: 'straddle', amount: 4, to: 4, allIn: false }] });
    expect(wrongNow([posted(4)], mine({ straddle: 4 }))).toBeUndefined();
    expect(wrongNow([posted(4)])).toEqual(['straddle']);
    expect(wrongNow([posted(6)], mine({ straddle: 4 }))).toEqual(['straddle']);
    expect(wrongNow([{}], mine({ straddle: 4 }))).toEqual(['straddle']);
    expect(wrongNow([{ bombPot: 6 }], mine({ straddle: 4 }))).toBeUndefined();
    expect(wrongNow([{ bombPot: 6, ...posted(4) }], mine({ straddle: 4 }))).toEqual(['straddle']);
  });

  it('a hand with blinds where the table\'s rule makes the game a bomb pot', () => {
    const ruled = mine({ bombRule: true });
    const dealt = watch([{ variant: 'omaha-4-double', bombPot: null }], ruled);
    expect(dealt['3:1']?.seen?.wrong).toEqual(['bomb']);
    expect(handKeyMark(view({ hand: hand({ commitments: { '1': 'b'.repeat(64) } }) }), dealt)).toBe('altered');
    expect(handWrong(view(), dealt)).toBe('Раздача 3: по правилу стола это бомб-пот, а сдана обычная раздача');
    // At the end too, whatever the file says: there is no draw in it to tell.
    expect(parts(dealt, file())).toEqual(['bomb']);
    expect(wrongNow([{ bombPot: 6 }], ruled)).toBeUndefined();
    expect(wrongNow([{ bombPot: null }])).toBeUndefined();
    // The rule was announced with my attempt: a hand of another one may have been dealt after the host changed it.
    expect(wrongNow([{ serverCommitment: 'd'.repeat(64), bombPot: null }], ruled)).toBeUndefined();
    // A server that leaves the word out of the hand says that it is none.
    expect(wrongNow([{ bombPot: undefined as unknown as null }], ruled)).toEqual(['bomb']);
    expect(parts(watch([{ bombPot: undefined as unknown as null }], mine({ bombChance: 50 })), file({ bomb: { chance: 50, played: true } }))).toEqual(['bomb']);
    // One view a bomb pot and another not, either way round: that is another trouble than the rule.
    expect(handWrong(view(), watch([{ bombPot: null }, { bombPot: 6 }]))).toBe('Раздача 3: по ходу раздачи на экране стало другим: бомб-пот');
    expect(handWrong(view(), watch([{ bombPot: 6 }, { bombPot: null }], ruled))).toBe('Раздача 3: по ходу раздачи на экране стало другим: бомб-пот');
    expect(seenNow(7, ['bomb', 'straddle'], true)).toBe('Раздача 7: страддл не тот, что был объявлен до раскрытия вашего ключа; по правилу стола это бомб-пот, а сдана обычная раздача');
    expect(seenNow(7, ['own', 'bomb'], true)).toBe('Раздача 7: по правилу стола это бомб-пот, а сдана обычная раздача; по ходу раздачи на экране стало другим: свои карты');
  });

  it('the shield goes red and the line says what', () => {
    const mark = (ring: KeyRing, commitments: Record<string, string> = { '1': 'b'.repeat(64) }) => handKeyMark(view({ hand: hand({ commitments }) }), ring);
    const bad = watch([{ boards: [FLOP] }, { boards: [['Kd', 'Ks', '7c']] }]);
    expect(mark(watch([{ boards: [FLOP] }]))).toBe('included');
    expect(mark(bad)).toBe('altered');
    expect(mark(bad, {})).toBe('altered');
    expect(mark(bad, { '1': 'f'.repeat(64) })).toBe('replaced');
    expect(handWrong(view(), bad)).toBe('Раздача 3: по ходу раздачи на экране стало другим: борд');
    expect(seenNow(7, ['straddle'])).toBe('Раздача 7: страддл не тот, что был объявлен до раскрытия вашего ключа');
    expect(seenNow(7, ['own', 'straddle'])).toBe('Раздача 7: страддл не тот, что был объявлен до раскрытия вашего ключа; по ходу раздачи на экране стало другим: свои карты');
    expect(seenNow(7, [])).toBeNull();
  });
});

describe('the words at the end of the game', () => {
  it('all the same: how many hands; what was never on this device is a note, not an alarm', () => {
    const said = (hands: number) => seenVerdict({ hands, wrong: [], unseen: [] });
    expect(said(4)).toEqual({ ok: true, lines: ['Карты, которые вы видели, — те же, что в файле: 4 раздачи.'], notes: [] });
    expect([1, 5, 11, 12, 21, 102, 112].map((n) => said(n).lines[0]?.split(': ')[1])).toEqual(['1 раздача.', '5 раздач.', '11 раздач.', '12 раздач.', '21 раздача.', '102 раздачи.', '112 раздач.']);
    expect(said(0).lines).toEqual([]);
    // My key went into the hand and the device never saw it dealt.
    expect(seenCheck(file(), { '3:1': mine() })).toEqual({ hands: 0, wrong: [], unseen: [3] });
    expect(seenCheck(file(), { '3:1': mine({ revealed: false }) }).unseen).toEqual([]);
    expect(seenVerdict({ hands: 1, wrong: [], unseen: [3, 9] }).notes).toEqual(['Карт этих раздач это устройство не видело, сверять не с чем: 3, 9']);
  });

  it('a hand that differs has a line that names everything; past ten the hands are listed', () => {
    expect(seenLine(7, ['board'])).toBe('Раздача 7: на экране были другие карты, чем в файле (борд)');
    expect(seenLine(7, ['own', 'board', 'seat-4', 'second-run', 'rabbit', 'bomb', 'straddle', 'commitment'])).toBe(
      'Раздача 7: на экране были другие карты, чем в файле (свои карты, борд, карты места 4, второй прогон, rabbit, бомб-пот, страддл, обязательство сервера)',
    );
    const wrong = Array.from({ length: 12 }, (_, k) => ({ handNo: k + 1, parts: ['own' as const] }));
    const verdict = seenVerdict({ hands: 5, wrong, unseen: [] });
    expect(verdict.ok).toBe(false);
    expect(verdict.lines).toHaveLength(11);
    expect(verdict.lines[10]).toBe('Другие карты были на экране ещё в раздачах: 11, 12');
  });

  it('a file of another shape breaks nothing', () => {
    const ring = watch([{ boards: [FLOP], secondRun: RIVER, rabbit: { seat: 4, boards: [['4s']] } }]);
    for (const odd of [null, 7, {}, { hands: 'x' }, { hands: [null] }]) expect(seenCheck(odd, ring)).toEqual({ hands: 0, wrong: [], unseen: [] });
    expect(parts(ring, { hands: [{ handNo: 3 }] })).toEqual(['own', 'board', 'second-run', 'rabbit', 'commitment']);
  });
});
