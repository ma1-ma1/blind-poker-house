import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, run } from '../src/run.js';

const examplePath = fileURLToPath(new URL('../examples/reveal-example.json', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'bph-verifier-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const runWith = async (...args: string[]): Promise<{ code: number; text: string }> => {
  const lines: string[] = [];
  const code = await run(args, (line) => lines.push(line), scratch);
  return { code, text: lines.join('\n') };
};

describe('verifier script', () => {
  it('verifies the example file', async () => {
    const { code, text } = await runWith(examplePath);
    expect(code).toBe(EXIT_OK);
    expect(text).toContain('Стол: demo-table-1 · раздач: 6');
    expect(text).toContain('Итог: проверено 6 из 6. Расхождений нет.');
    expect(text.match(/^✓/gm)).toHaveLength(6);
    expect(text).not.toContain('колода:');
  });

  it('reproduces every deck on request', async () => {
    const { code, text } = await runWith(examplePath, '--decks');
    expect(code).toBe(EXIT_OK);
    const decks = text.split('\n').filter((line) => line.includes('колода:'));
    expect(decks).toHaveLength(6);
    for (const line of decks) {
      const cards = line.replace(/^.*колода: /, '').split(' ');
      expect(new Set(cards).size).toBe(52);
    }
  });

  it('shows which hand failed and why', async () => {
    const file = JSON.parse(readFileSync(examplePath, 'utf8')) as {
      hands: Array<{ hole: Record<string, string[]> }>;
    };
    (file.hands[1] as { hole: Record<string, string[]> }).hole['2']?.reverse();
    const tampered = join(scratch, 'tampered.json');
    writeFileSync(tampered, JSON.stringify(file));

    const { code, text } = await runWith('tampered.json');
    expect(code).toBe(EXIT_FAILED);
    expect(text).toMatch(/^✗ Раздача 2 · 5-2/m);
    expect(text).toContain('место 2: в файле');
    expect(text).toContain('Итог: проверено 5 из 6. Не прошли проверку: 1.');
  });

  it('says whose key was not revealed, which hand numbers are missing, and checks the attempts after the last hand', async () => {
    const file = JSON.parse(readFileSync(examplePath, 'utf8')) as Record<string, unknown> & { hands: Array<Record<string, unknown>> };
    const { code, text } = await runWith(examplePath);
    expect(code).toBe(EXIT_OK);
    expect(text).toContain('Ключ не раскрыт: место 5 — 1 раз.');
    const attempt = (file.hands[3]?.voided as unknown[])[0] as Record<string, unknown>;
    const another = (n: string) => ({ handNo: 7, ...attempt, serverSecret: n.repeat(64), serverCommitment: createHash('sha256').update(Buffer.from(n.repeat(64), 'hex')).digest('hex') });
    file.voided = [another('1'), another('2')];
    file.hands = file.hands.filter((hand) => hand.handNo !== 2);
    const changed = join(scratch, 'gap.json');
    writeFileSync(changed, JSON.stringify(file));
    const second = await runWith('gap.json');
    expect(second.code).toBe(EXIT_FAILED);
    expect(second.text).toContain('✓ После последней раздачи: 2 аннулированные попытки раздачи 7');
    expect(second.text).toContain('Ключ не раскрыт: место 5 — 3 раза.');
    expect(second.text).toContain('✗ В файле нет раздачи 2: номера раздач идут с пропуском');
    expect(second.text).toContain('Итог: проверено 5 из 5, но в файле не хватает раздач: 2.');

    // The same attempt again (stage D8): a problem of the file, and the key held back is not counted twice.
    file.voided = [another('1'), another('1')];
    writeFileSync(changed, JSON.stringify(file));
    const third = await runWith('gap.json');
    expect(third.code).toBe(EXIT_FAILED);
    expect(third.text).toContain('✗ После последней раздачи: 2 аннулированные попытки раздачи 7');
    expect(third.text).toContain('    попытка 2 после последней раздачи: повтор — попытка с этим обязательством сервера в файле уже есть');
    expect(third.text).toContain('Ключ не раскрыт: место 5 — 2 раза.');
    expect(third.text).toContain('попытки после последней раздачи не прошли проверку');
  });

  it('resolves a relative path against the directory it was started from', async () => {
    const code = await run([basename(examplePath)], () => {}, dirname(examplePath));
    expect(code).toBe(EXIT_OK);
  });

  it('explains itself when called without a file', async () => {
    const { code, text } = await runWith();
    expect(code).toBe(EXIT_USAGE);
    expect(text).toContain('npm run verify');
  });

  it('refuses unknown flags', async () => {
    expect((await runWith(examplePath, '--fast')).code).toBe(EXIT_USAGE);
  });

  it('reports a file that is missing or is not JSON', async () => {
    expect((await runWith('nothing-here.json')).code).toBe(EXIT_USAGE);
    writeFileSync(join(scratch, 'broken.json'), '{ not json');
    const { code, text } = await runWith('broken.json');
    expect(code).toBe(EXIT_USAGE);
    expect(text).toContain('это не JSON');
  });

  it('fails a JSON file that is not a reveal file', async () => {
    writeFileSync(join(scratch, 'other.json'), '{"hello":"world"}');
    const { code, text } = await runWith('other.json');
    expect(code).toBe(EXIT_FAILED);
    expect(text).toContain('Файл не разобран');
  });

  it('does not call an empty file verified', async () => {
    writeFileSync(join(scratch, 'empty.json'), '{"format":"bph-reveal-v1","tableId":"t","hands":[]}');
    expect((await runWith('empty.json')).code).toBe(EXIT_FAILED);
  });
});
