import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { verifyReveal } from '@bph/verifier';
import { EXAMPLE_NAME, EXAMPLE_TEXT } from '../src/verify/example';
import {
  cardView,
  checkText,
  plural,
  screenOf,
  sentence,
  type HandView,
  type Screen,
} from '../src/verify/screen';

/** A server secret of its own for a voided attempt, with its commitment: every attempt has another one. */
const secretOf = (n: string) => ({ serverSecret: n.repeat(64), serverCommitment: createHash('sha256').update(Buffer.from(n.repeat(64), 'hex')).digest('hex') });

const examplePath = fileURLToPath(
  new URL('../../verifier/examples/reveal-example.json', import.meta.url),
);
const exampleText = readFileSync(examplePath, 'utf8');

interface RawHand {
  handNo: number;
  variant: string;
  button: number;
  seats: number[];
  serverCommitment: string;
  serverSecret: string;
  commitments: Record<string, string>;
  keys: Record<string, string>;
  hole: Record<string, string[]>;
  boards: string[][];
  secondRun?: { from: string; cards: string[] };
  voided?: Array<{ serverCommitment: string; serverSecret: string; commitments: Record<string, string>; keys: Record<string, string> }>;
}
interface RawFile {
  format: string;
  tableId: string;
  hands: RawHand[];
}

const example = (): RawFile => JSON.parse(exampleText) as RawFile;
const hand = (file: RawFile, handNo: number): RawHand =>
  file.hands.find((entry) => entry.handNo === handNo) as RawHand;
const check = (file: unknown): Promise<Screen> => checkText(JSON.stringify(file));

function report(screen: Screen): Extract<Screen, { kind: 'report' }> {
  expect(screen.kind).toBe('report');
  return screen as Extract<Screen, { kind: 'report' }>;
}
function error(screen: Screen): Extract<Screen, { kind: 'error' }> {
  expect(screen.kind).toBe('error');
  return screen as Extract<Screen, { kind: 'error' }>;
}
const texts = (cards: Array<{ text: string }>): string[] => cards.map((card) => card.text);

describe('the example built into the page', () => {
  it('is the example file of the verifier, byte for byte', () => {
    expect(EXAMPLE_TEXT).toBe(exampleText);
    expect(EXAMPLE_NAME).toBe('reveal-example.json');
  });
});

describe('every hand of the example', () => {
  it('passes, with the summary on top', async () => {
    const screen = report(await checkText(EXAMPLE_TEXT));
    expect(screen.ok).toBe(true);
    expect(screen.headline).toBe('Проверено 6 из 6 раздач');
    expect(screen.lines).toEqual([
      'Стол demo-table-1. Расхождений нет.',
      '1 аннулированная попытка: раздача 4.',
      'Ключ не раскрыт: место 5 — 1 раз.',
    ]);
    expect(screen.hands.map((row) => [row.title, row.game, row.ok, row.status, row.reasons, row.voided])).toEqual([
      ['Раздача 1', 'Техас', true, 'проверено', [], null],
      ['Раздача 2', '5-2', true, 'проверено', [], null],
      ['Раздача 3', 'Пайнэппл', true, 'проверено', [], null],
      ['Раздача 4', 'Техас', true, 'проверено', [], '1 аннулированная попытка'],
      ['Раздача 5', 'Техас', true, 'проверено', [], null],
      ['Раздача 6', 'Омаха 4', true, 'проверено', [], null],
    ]);
  });

  it('shows the cards of every seat in deal order, as published', async () => {
    const file = example();
    const screen = report(await checkText(EXAMPLE_TEXT));
    const order: Record<number, number[]> = {
      1: [5, 8, 9, 2],
      2: [8, 9, 2, 5],
      3: [9, 2, 5, 8],
      4: [2, 8, 9],
      5: [5, 8, 9, 2],
      6: [8, 9, 2, 5],
    };
    for (const [index, row] of screen.hands.entries()) {
      const raw = file.hands[index] as RawHand;
      const details = row.details as NonNullable<HandView['details']>;
      expect(details.seats.map((seat) => seat.seat)).toEqual(order[raw.handNo]);
      for (const seat of details.seats) {
        expect(texts(seat.cards)).toEqual(raw.hole[String(seat.seat)]);
        expect(seat.title).toBe(seat.seat === raw.button ? `Место ${seat.seat} · баттон` : `Место ${seat.seat}`);
        expect(seat.key).toBe(seat.seat in raw.commitments ? 'ключ в наборе' : 'ключа нет в наборе');
      }
      expect(details.boards.map((board) => texts(board.cards))).toEqual(raw.boards);
      expect(details.deck).toHaveLength(52);
      expect(new Set(texts(details.deck ?? [])).size).toBe(52);
    }
  });

  it('lists the facts of a hand, including a seat dealt without its key', async () => {
    const screen = report(await checkText(EXAMPLE_TEXT));
    expect(screen.hands[0]?.details?.facts).toEqual([
      'Баттон: место 2',
      'Порядок сдачи: места 5, 8, 9, 2',
      'Ключи в колоде: места 2, 5, 8, 9',
    ]);
    expect(screen.hands[4]?.details?.facts).toEqual([
      'Баттон: место 2',
      'Порядок сдачи: места 5, 8, 9, 2',
      'Ключи в колоде: места 2, 5, 9',
      'Без ключа: место 8',
    ]);
  });

  it('says that a pineapple seat shows its discarded card too', async () => {
    const screen = report(await checkText(EXAMPLE_TEXT));
    expect(screen.hands.map((row) => row.details?.seatsNote ?? null)).toEqual([
      null,
      null,
      'У каждого все три сданные карты, включая сброшенную: какую карту игрок сбросил, файл не говорит.',
      null,
      null,
      null,
    ]);
  });

  it('names one board or two', async () => {
    const screen = report(await checkText(EXAMPLE_TEXT));
    expect(screen.hands[0]?.details?.boards.map((board) => [board.title, board.note])).toEqual([['Борд', null]]);
    expect(screen.hands[1]?.details?.boards.map((board) => board.title)).toEqual(['Борд 1', 'Борд 2']);
    expect(screen.hands[5]?.details?.boards).toEqual([{ title: 'Борд', note: 'карты не выходили', cards: [] }]);
  });

  it('shows the second run only where there was one', async () => {
    const screen = report(await checkText(EXAMPLE_TEXT));
    expect(screen.hands.map((row) => row.details?.secondRun === null)).toEqual([true, true, true, true, false, true]);
    const run = screen.hands[4]?.details?.secondRun;
    expect(run?.title).toBe('Второй прогон');
    expect(run?.note).toBe('олл-ин на флопе: новые тёрн и ривер');
    expect(texts(run?.cards ?? [])).toEqual(['4s', 'Jd']);
  });

  it('shows the hashes and keys of a hand', async () => {
    const raw = hand(example(), 5);
    const hashes = report(await checkText(EXAMPLE_TEXT)).hands[4]?.details?.hashes;
    expect(hashes).toEqual([
      { label: 'Обязательство сервера', value: raw.serverCommitment },
      { label: 'Секрет сервера', value: raw.serverSecret },
      ...[2, 5, 9].flatMap((seat) => [
        { label: `Место ${seat}: обязательство`, value: raw.commitments[String(seat)] },
        { label: `Место ${seat}: ключ`, value: raw.keys[String(seat)] },
      ]),
    ]);
  });

  it('shows the voided attempt of hand 4 and why it was cancelled', async () => {
    const raw = hand(example(), 4);
    const attempt = raw.voided?.[0];
    const voided = report(await checkText(EXAMPLE_TEXT)).hands[3]?.details?.voided;
    expect(voided).toHaveLength(1);
    expect(voided?.[0]?.title).toBe('Аннулированная попытка 1');
    expect(voided?.[0]?.note).toBe('не раскрыт ключ: место 5');
    expect(voided?.[0]?.rows.slice(0, 2)).toEqual([
      { label: 'Обязательство сервера', value: attempt?.serverCommitment },
      { label: 'Секрет сервера', value: attempt?.serverSecret },
    ]);
    expect(voided?.[0]?.rows).toContainEqual({ label: 'Место 5: ключ', value: 'не раскрыт' });
    expect(voided?.[0]?.rows).toHaveLength(2 + 2 * 4);
    for (const row of report(await checkText(EXAMPLE_TEXT)).hands) {
      if (row.title !== 'Раздача 4') expect(row.details?.voided).toEqual([]);
    }
  });

  it('accepts the file with a byte order mark', async () => {
    expect(report(await checkText(`\uFEFF${EXAMPLE_TEXT}`)).ok).toBe(true);
  });
});

describe('a tampered file', () => {
  it('names the hand and the reason: cards of a seat', async () => {
    const file = example();
    hand(file, 2).hole['2']?.reverse();
    const screen = report(await check(file));
    expect(screen.ok).toBe(false);
    expect(screen.headline).toBe('Расхождения в 1 из 6 раздач');
    expect(screen.lines[0]).toBe('Проверено 5 из 6 раздач. Стол demo-table-1.');
    const row = screen.hands[1] as HandView;
    expect([row.title, row.game, row.ok, row.status]).toEqual(['Раздача 2', '5-2', false, 'расхождение']);
    expect(row.reasons).toEqual(['Место 2: в файле Ac 3d 9c Th Tc, по колоде Tc Th 9c 3d Ac']);
    expect(screen.hands.filter((other) => other.ok)).toHaveLength(5);
  });

  it('names the hand and the reason: a board card and the server secret', async () => {
    const file = example();
    (hand(file, 1).boards[0] as string[])[4] = '2c';
    const secret = hand(file, 3).serverSecret;
    hand(file, 3).serverSecret = (secret.startsWith('0') ? '1' : '0') + secret.slice(1);
    const screen = report(await check(file));
    expect(screen.headline).toBe('Расхождения в 2 из 6 раздач');
    expect(screen.hands[0]?.reasons).toEqual(['Борд: в файле 3d 9c Ac Js 2c, по колоде 3d 9c Ac Js 8s']);
    expect(screen.hands[2]?.reasons[0]).toBe(
      'SHA-256 от секрета сервера не совпадает с обязательством, объявленным до раздачи',
    );
  });

  it('names the hand and the reason: second run and a key', async () => {
    const file = example();
    hand(file, 5).secondRun = { from: 'flop', cards: ['Jd', '4s'] };
    hand(file, 6).keys['9'] = '0'.repeat(64);
    const screen = report(await check(file));
    expect(screen.hands[4]?.reasons).toEqual(['Второй прогон: в файле Jd 4s, по колоде 4s Jd']);
    // Another key is another deck, so every seat's cards stop matching too.
    expect(screen.hands[5]?.reasons[0]).toBe('Место 9: SHA-256 от ключа не совпадает с обязательством');
    expect(screen.hands[5]?.reasons.slice(1)).toEqual([8, 9, 2, 5].map((seat) => expect.stringMatching(
      new RegExp(`^Место ${seat}: в файле .+, по колоде .+$`),
    )));
  });

  it('flags a voided attempt that had no reason to be cancelled', async () => {
    const file = example();
    const own = hand(file, 4);
    own.voided = [
      {
        ...secretOf('1'),
        commitments: own.commitments,
        keys: own.keys,
      },
    ];
    const row = report(await check(file)).hands[3] as HandView;
    expect(row.ok).toBe(false);
    expect(row.voided).toBe('1 аннулированная попытка');
    expect(row.reasons).toEqual([
      'Аннулированная попытка 1: все ключи набора раскрыты и сходятся — причины аннулировать раздачу не было',
    ]);
    expect(row.details?.voided[0]?.note).toBe('все ключи набора раскрыты');
  });

  it('explains voided attempts with no commitment and with a key that did not match', async () => {
    const file = example();
    const own = hand(file, 4);
    const first = own.voided?.[0] as NonNullable<RawHand['voided']>[number];
    own.voided = [
      { ...first, commitments: {}, keys: {} },
      { ...secretOf('1'), commitments: own.commitments, keys: { ...own.keys, '8': own.keys['2'] as string } },
    ];
    const screen = report(await check(file));
    const row = screen.hands[3] as HandView;
    expect(row.ok).toBe(true);
    expect(row.voided).toBe('2 аннулированные попытки');
    expect(row.details?.voided.map((attempt) => attempt.note)).toEqual([
      'ни одно обязательство не пришло вовремя',
      'ключ не сошёлся с обязательством',
    ]);
    expect(screen.lines).toContain('2 аннулированные попытки: раздача 4.');
  });

  it('the file as a whole: attempts after the last hand, a missing hand, the keys held back (list for Opus, point 3)', async () => {
    const file = example() as ReturnType<typeof example> & { voided?: unknown[] };
    file.voided = [{ handNo: 7, ...(hand(file, 4).voided?.[0] as object), ...secretOf('1') }];
    file.hands = file.hands.filter((entry) => entry.handNo !== 3);
    const screen = report(await check(file));
    expect(screen.ok).toBe(false);
    expect(screen.headline).toBe('Расхождения в файле');
    expect(screen.lines).toEqual([
      'Проверено 5 из 5 раздач. Стол demo-table-1.',
      '1 аннулированная попытка: раздача 4.',
      'После последней раздачи: 1 аннулированная попытка раздачи 7.',
      'В файле нет раздачи 3: номера раздач идут с пропуском.',
      'Ключ не раскрыт: место 5 — 2 раза.',
    ]);
    file.voided = [{ handNo: 2, ...(hand(file, 4).voided?.[0] as object) }];
    expect(report(await check(file)).lines).toContain('Попытка 1 после последней раздачи: она для раздачи 2, а после последней раздачи идёт 7');
  });

  it('an attempt written into the file twice: the hand and the file say so, the key held back is counted once (stage D8)', async () => {
    const file = example() as ReturnType<typeof example> & { voided?: unknown[] };
    const attempt = hand(file, 4).voided?.[0] as object;
    hand(file, 4).voided = [attempt, attempt] as RawHand['voided'];
    file.voided = [{ handNo: 7, ...attempt }];
    const screen = report(await check(file));
    expect(screen.ok).toBe(false);
    expect(screen.headline).toBe('Расхождения в 1 из 6 раздач');
    expect(screen.hands[3]?.reasons).toEqual(['Аннулированная попытка 2: повтор — попытка с этим обязательством сервера в файле уже есть']);
    expect(screen.lines).toContain('Попытка 1 после последней раздачи: повтор — попытка с этим обязательством сервера в файле уже есть');
    expect(screen.lines).toContain('Ключ не раскрыт: место 5 — 1 раз.');
  });

  it('counts voided attempts over several hands', async () => {
    const file = example();
    hand(file, 6).voided = hand(file, 4).voided;
    const screen = report(await check(file));
    expect(screen.lines).toContain('2 аннулированные попытки: раздачи 4, 6.');
  });

  it('shows a hand that is not an object and a hand with a broken card', async () => {
    const file = example() as unknown as { hands: unknown[] };
    (file.hands[0] as RawHand).hole['5'] = ['As', 'Xx'];
    file.hands.push(42);
    const screen = report(await check(file));
    expect(screen.headline).toBe('Расхождения в 2 из 7 раздач');
    const broken = screen.hands[0] as HandView;
    expect(broken.reasons).toEqual(['hole: нужен объект «место → список карт»']);
    expect(broken.details?.seats.map((seat) => seat.seat)).toEqual([2, 5, 8, 9]);
    expect(broken.details?.seats[1]?.cards.map((card) => [card.rank, card.suit])).toEqual([
      ['A', '♠'],
      ['Xx', ''],
    ]);
    expect(broken.details?.deck).toBeNull();
    const notAHand = screen.hands[6] as HandView;
    expect([notAHand.title, notAHand.game, notAHand.reasons, notAHand.details]).toEqual([
      'Раздача —',
      'игра не указана',
      ['Раздача должна быть объектом'],
      null,
    ]);
  });

  it('shows a repeated hand number and an unknown game', async () => {
    const file = example();
    file.hands.push({ ...hand(file, 1) });
    hand(file, 3).variant = 'stud';
    const screen = report(await check(file));
    expect(screen.hands[2]?.game).toBe('stud');
    expect(screen.hands[2]?.reasons).toEqual(['Неизвестная игра: stud']);
    expect(screen.hands[6]?.reasons).toEqual(['Раздача с номером 1 встречается в файле дважды']);
  });

  it('shows a published key that has no commitment in the set', async () => {
    const file = example();
    hand(file, 5).keys['8'] = hand(file, 1).keys['8'] as string;
    const row = report(await check(file)).hands[4] as HandView;
    expect(row.reasons).toEqual(['Место 8: ключ опубликован, но обязательства этого места в наборе нет']);
    expect(row.details?.hashes).toContainEqual({ label: 'Место 8: обязательство', value: 'нет в наборе' });
    expect(row.details?.hashes).toContainEqual({ label: 'Место 8: ключ', value: hand(file, 1).keys['8'] });
    expect(row.details?.seats.find((seat) => seat.seat === 8)?.key).toBe('ключа нет в наборе');
  });

  it('shows a commitment of the set whose key was not revealed', async () => {
    const file = example();
    delete hand(file, 6).keys['9'];
    const row = report(await check(file)).hands[5] as HandView;
    expect(row.reasons[0]).toMatch(/^Место 9: обязательство в наборе есть, а ключ не раскрыт/);
    expect(row.details?.seats.find((seat) => seat.seat === 9)?.key).toBe('ключ в наборе');
    expect(row.details?.hashes).toContainEqual({ label: 'Место 9: ключ', value: 'не раскрыт' });
    expect(row.details?.deck).toBeNull();
  });

  it('shows the cards of a seat that is not in the hand, and a missing button', async () => {
    const file = example();
    hand(file, 1).hole['7'] = ['2d', '3d'];
    delete (hand(file, 3) as Partial<RawHand>).button;
    const screen = report(await check(file));
    const first = screen.hands[0] as HandView;
    expect(first.reasons).toEqual(['Место 7: карты в файле есть, а места нет в раздаче']);
    expect(first.details?.seats.map((seat) => seat.seat)).toEqual([5, 8, 9, 2, 7]);
    expect(texts(first.details?.seats[4]?.cards ?? [])).toEqual(['2d', '3d']);
    const third = screen.hands[2] as HandView;
    expect(third.reasons).toEqual(['button: нужен номер места']);
    expect(third.details?.facts).toEqual(['Баттон: не указан']);
    expect(third.details?.seats.map((seat) => seat.seat)).toEqual([2, 5, 8, 9]);
  });

  it('skips entries whose seat is not a seat number', async () => {
    const file = example();
    hand(file, 1).hole['x'] = ['2d', '3d'];
    hand(file, 1).commitments['01'] = hand(file, 1).commitments['2'] as string;
    const row = report(await check(file)).hands[0] as HandView;
    expect(row.ok).toBe(false);
    expect(row.details?.seats.map((seat) => seat.seat)).toEqual([2, 5, 8, 9]);
    expect(row.details?.hashes.map((entry) => entry.label)).not.toContain('Место 1: обязательство');
    expect(row.details?.hashes).toHaveLength(2 + 2 * 4);
  });

  it('does not guess why an attempt was voided when the hand itself was not read', async () => {
    const file = example();
    const own = hand(file, 4);
    own.voided = [
      { serverCommitment: own.serverCommitment, serverSecret: own.serverSecret, commitments: own.commitments, keys: own.keys },
    ];
    own.boards = 'none' as unknown as string[][];
    const row = report(await check(file)).hands[3] as HandView;
    expect(row.reasons).toEqual(['boards: нужен список бордов, каждый — список карт']);
    expect(row.details?.voided[0]?.note).toBe('все ключи набора раскрыты');
  });

  it('is not JSON when it is cut short', async () => {
    const screen = error(await checkText(EXAMPLE_TEXT.slice(0, 500)));
    expect(screen.title).toBe('Это не JSON');
    expect(screen.reasons[0]).toContain('bph-reveal-v1');
  });
});

describe('a file of another kind', () => {
  it('has no format at all', async () => {
    expect(await check({ hello: 'world' })).toEqual({
      kind: 'error',
      title: 'Файл не того формата',
      reasons: ['Страница проверяет файлы формата bph-reveal-v1, а в этом файле формат не указан.'],
    });
  });

  it('has another format', async () => {
    const file = { ...example(), format: 'bph-reveal-v2' };
    expect(error(await check(file)).reasons).toEqual([
      'Страница проверяет файлы формата bph-reveal-v1, а в этом файле — bph-reveal-v2.',
    ]);
  });

  it('is JSON but not an object', async () => {
    for (const value of [[1, 2], 'text', 7, null]) {
      expect(await check(value)).toEqual({
        kind: 'error',
        title: 'Это не файл раскрытия',
        reasons: ['Файл должен быть объектом JSON'],
      });
    }
  });

  it('is a picture or plain text', async () => {
    expect(error(await checkText('\u0089PNG\r\n\u001a\n')).title).toBe('Это не JSON');
    expect(error(await checkText('просто текст')).title).toBe('Это не JSON');
  });

  it('has the right format but a broken table', async () => {
    const screen = error(await check({ format: 'bph-reveal-v1', tableId: 'стол', hands: {} }));
    expect(screen.title).toBe('Файл не разобран');
    expect(screen.reasons).toEqual([
      'tableId: допустимы латинские буквы, цифры, «_» и «-», до 64 символов',
      'hands: нужен список раздач',
    ]);
  });
});

describe('an empty file', () => {
  it('has no bytes, only spaces or only a byte order mark', async () => {
    for (const text of ['', '  \n\t', '\uFEFF']) {
      const screen = error(await checkText(text));
      expect(screen.title).toBe('Файл пустой');
    }
  });

  it('has no hands', async () => {
    expect(await check({ format: 'bph-reveal-v1', tableId: 'demo-table-1', hands: [] })).toEqual({
      kind: 'error',
      title: 'В файле нет раздач',
      reasons: ['Стол demo-table-1: проверять нечего.'],
    });
  });
});

describe('words on the screen', () => {
  it('agree with the number', () => {
    const forms = (n: number): string => plural(n, 'раздача', 'раздачи', 'раздач');
    expect([1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111, 112].map(forms)).toEqual([
      'раздача', 'раздачи', 'раздачи', 'раздач', 'раздач', 'раздач', 'раздач',
      'раздача', 'раздачи', 'раздач', 'раздача', 'раздач', 'раздач',
    ]);
  });

  it('say «из 21 раздачи» but «из 6 раздач»', async () => {
    const file = example();
    const many = Array.from({ length: 21 }, (_, index) => ({ ...hand(file, 1), handNo: index + 1 }));
    const ok = { ...file, hands: many.map((entry, index) => (index === 0 ? hand(file, 1) : entry)) };
    // Only hand 1 keeps its real number, so its deck matches; the others fail on their cards.
    const screen = report(await check(ok));
    expect(screen.headline).toBe('Расхождения в 20 из 21 раздачи');
    expect(screen.lines[0]).toBe('Проверено 1 из 21 раздачи. Стол demo-table-1.');
  });

  it('start a sentence with a capital only where the verifier wrote Russian', () => {
    expect(sentence('место 2: ключ')).toBe('Место 2: ключ');
    expect(sentence('ёлка')).toBe('Ёлка');
    expect(sentence('format: ожидается')).toBe('format: ожидается');
    expect(sentence('SHA-256 от ключа')).toBe('SHA-256 от ключа');
    expect(sentence('')).toBe('');
  });

  it('show cards with suit symbols', () => {
    expect(cardView('Th')).toEqual({ text: 'Th', rank: '10', suit: '♥', red: true });
    expect(cardView('As')).toEqual({ text: 'As', rank: 'A', suit: '♠', red: false });
    expect(cardView('2c')).toEqual({ text: '2c', rank: '2', suit: '♣', red: false });
    expect(cardView('Kd')).toEqual({ text: 'Kd', rank: 'K', suit: '♦', red: true });
    expect(cardView('1x')).toEqual({ text: '1x', rank: '1x', suit: '', red: false });
    expect(cardView(7)).toEqual({ text: '7', rank: '7', suit: '', red: false });
  });
});

describe('screenOf is pure', () => {
  it('gives the same screen for the same file and report, and leaves them unchanged', async () => {
    const file = example();
    const verdict = await verifyReveal(file);
    const before = JSON.stringify([file, verdict]);
    expect(screenOf(file, verdict)).toEqual(screenOf(file, verdict));
    expect(JSON.stringify([file, verdict])).toBe(before);
  });
});

describe('a file that says what was thrown (stage 7b)', () => {
  it('marks the thrown card at the seat; a thrown card the seat never had is a discrepancy', async () => {
    const file = JSON.parse(EXAMPLE_TEXT);
    const index = file.hands.findIndex((h: Record<string, unknown>) => h.variant === 'pineapple');
    const hand = file.hands[index];
    const seat = Object.keys(hand.hole)[0] as string;
    hand.discarded = { [seat]: hand.hole[seat][2] };
    const screen = report(await checkText(JSON.stringify(file)));
    const row = screen.hands[index] as HandView;
    expect(row.ok).toBe(true);
    expect(row.details?.seatsNote).toBe('У каждого все три сданные карты; сброшенная отмечена у места.');
    expect(row.details?.seats.find((s) => String(s.seat) === seat)?.key).toMatch(/, сброшена /);
    hand.discarded = { [seat]: hand.hole[seat].includes('2c') ? '3d' : '2c' };
    const bad = report(await checkText(JSON.stringify(file)));
    expect((bad.hands[index] as HandView).ok).toBe(false);
  });
});

describe('a file with rabbit hunting (stage D5)', () => {
  it('shows the cards that would have come; cards off the deck are a discrepancy', async () => {
    const file = example();
    const first = hand(file, 1);
    const full = [...(first.boards[0] as string[])];
    // The hand ended on the flop; the turn and the river are its rabbit.
    first.boards = [full.slice(0, 3)];
    (first as RawHand & { rabbit?: string[][] }).rabbit = [full.slice(3)];
    const good = report(await check(file));
    expect(good.hands[0]?.ok).toBe(true);
    expect(good.hands[0]?.details?.rabbit).toEqual([
      { title: 'Rabbit', note: 'карты, которые вышли бы дальше; на раздачу не влияли', cards: full.slice(3).map((card) => expect.objectContaining({ text: card })) },
    ]);
    expect(good.hands[1]?.details?.rabbit).toEqual([]);
    (first as RawHand & { rabbit?: string[][] }).rabbit = [[...full.slice(3)].reverse()];
    const bad = report(await check(file));
    expect(bad.hands[0]?.ok).toBe(false);
    expect(bad.hands[0]?.reasons).toEqual([`Rabbit, борд: в файле ${[...full.slice(3)].reverse().join(' ')}, по колоде ${full.slice(3).join(' ')}`]);
    // Two boards are two rows, each with its number.
    (first as RawHand & { rabbit?: string[][] }).rabbit = [full.slice(3), full.slice(3)];
    expect(report(await check(file)).hands[0]?.details?.rabbit.map((row) => row.title)).toEqual(['Rabbit, борд 1', 'Rabbit, борд 2']);
  });
});
