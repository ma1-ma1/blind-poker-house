/**
 * The command-line face of the verifier: reads a reveal file, prints a report
 * in Russian and returns an exit code. Kept apart from `cli.ts` so that tests
 * can call it without starting a process.
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { SUPPORTED_DECK_PROTOCOL, verifyReveal, type HandReport, type RevealReport } from './index.js';

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;

const GAME_NAMES: Readonly<Record<string, string>> = {
  texas: 'Техас',
  'super-texas': 'Супертехас',
  pineapple: 'Пайнэппл',
  'omaha-4': 'Омаха 4',
  'omaha-5': 'Омаха 5',
  'omaha-4-double': '4-2',
  'omaha-5-double': '5-2',
};

const USAGE = [
  'Проверка колод Blind Poker House.',
  '',
  'Запуск:  npm run verify -- <файл.json> [--decks]',
  '',
  '  <файл.json>  файл раскрытия, который стол публикует при закрытии',
  '  --decks      напечатать пересчитанную колоду каждой раздачи',
].join('\n');

function gameName(variant: string | null): string {
  if (variant === null) return 'игра не указана';
  return Object.hasOwn(GAME_NAMES, variant) ? (GAME_NAMES[variant] as string) : variant;
}

/** Russian plural: 1 раз, 2 раза, 5 раз. */
function plural(n: number, one: string, few: string, many: string): string {
  const tens = n % 100;
  const units = n % 10;
  if (tens >= 11 && tens <= 14) return many;
  if (units === 1) return one;
  if (units >= 2 && units <= 4) return few;
  return many;
}

/** The file as a whole: the attempts after the last hand, missing hand numbers, whose key was not revealed. */
export function fileLines(report: RevealReport): string[] {
  const lines: string[] = [];
  const { after } = report;
  if (after !== null) {
    const attempts = `${after.attempts} ${plural(after.attempts, 'аннулированная попытка', 'аннулированные попытки', 'аннулированных попыток')}`;
    lines.push(`${after.problems.length === 0 ? '✓' : '✗'} После последней раздачи: ${attempts} раздачи ${after.handNo}`);
    for (const problem of after.problems) lines.push(`    ${problem.message}`);
  }
  if (report.missingHands.length > 0) {
    const numbers = report.missingHands.join(', ');
    lines.push(`✗ В файле нет ${report.missingHands.length === 1 ? 'раздачи' : 'раздач'} ${numbers}: номера раздач идут с пропуском`);
  }
  if (report.withheld.length > 0) {
    const seats = report.withheld.map(({ seat, times }) => `место ${seat} — ${times} ${plural(times, 'раз', 'раза', 'раз')}`);
    lines.push(`Ключ не раскрыт: ${seats.join(', ')}.`);
  }
  return lines;
}

function handLines(hand: HandReport, withDecks: boolean): string[] {
  const parts = [`Раздача ${hand.handNo ?? '?'}`, gameName(hand.variant)];
  if (hand.dealOrder.length > 0) parts.push(`сдача по местам: ${hand.dealOrder.join(', ')}`);
  parts.push(hand.keySeats.length > 0 ? `ключи мест: ${hand.keySeats.join(', ')}` : 'ключей игроков нет');
  if (hand.seatsWithoutKey.length > 0) parts.push(`без ключа: ${hand.seatsWithoutKey.join(', ')}`);
  if (hand.voidedAttempts > 0) parts.push(`аннулированных попыток: ${hand.voidedAttempts}`);

  const lines = [`${hand.ok ? '✓' : '✗'} ${parts.join(' · ')}`];
  for (const problem of hand.problems) lines.push(`    ${problem.message}`);
  if (withDecks && hand.deck !== null) lines.push(`    колода: ${hand.deck.join(' ')}`);
  return lines;
}

/**
 * Runs the verifier for the given command-line arguments.
 * `baseDir` is the directory relative paths are resolved against.
 */
export async function run(
  args: readonly string[],
  print: (line: string) => void,
  baseDir: string = process.env.INIT_CWD ?? process.cwd(),
): Promise<number> {
  const flags = args.filter((arg) => arg.startsWith('--'));
  const files = args.filter((arg) => !arg.startsWith('--'));
  if (files.length !== 1 || flags.some((flag) => flag !== '--decks')) {
    print(USAGE);
    return EXIT_USAGE;
  }
  const withDecks = flags.includes('--decks');
  const path = resolve(baseDir, files[0] as string);

  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    const reason = error instanceof SyntaxError ? 'это не JSON' : 'файл не читается';
    print(`Не удалось открыть ${path}: ${reason}.`);
    return EXIT_USAGE;
  }

  const report = await verifyReveal(parsed);
  print(`Blind Poker House: проверка колод (${SUPPORTED_DECK_PROTOCOL})`);
  print(`Файл: ${path}`);

  if (report.problems.length > 0) {
    print('');
    print('Файл не разобран:');
    for (const problem of report.problems) print(`    ${problem.message}`);
    return EXIT_FAILED;
  }

  print(`Стол: ${report.tableId} · раздач: ${report.hands.length}`);
  print('');
  for (const hand of report.hands) {
    for (const line of handLines(hand, withDecks)) print(line);
  }
  const whole = fileLines(report);
  if (whole.length > 0) print('');
  for (const line of whole) print(line);

  const passed = report.hands.filter((hand) => hand.ok).length;
  const total = report.hands.length;
  print('');
  if (total === 0) {
    print('Итог: в файле нет раздач, проверять нечего.');
    return EXIT_FAILED;
  }
  if (report.ok) {
    print(`Итог: проверено ${passed} из ${total}. Расхождений нет.`);
    return EXIT_OK;
  }
  const missing = report.missingHands.length > 0 ? `в файле не хватает раздач: ${report.missingHands.join(', ')}` : null;
  const afterBad = (report.after?.problems.length ?? 0) > 0 ? 'попытки после последней раздачи не прошли проверку' : null;
  const also = [missing, afterBad].filter((part) => part !== null).join('; ');
  if (passed === total) {
    print(`Итог: проверено ${passed} из ${total}, но ${also}.`);
  } else {
    print(`Итог: проверено ${passed} из ${total}. Не прошли проверку: ${total - passed}.${also === '' ? '' : ` Кроме того, ${also}.`}`);
  }
  return EXIT_FAILED;
}
