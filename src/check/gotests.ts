import { git } from './git';

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
const TOP_LEVEL = /^(func|type|var|const|import|package)\b/;
// benchmarks are left out: plain `go test` does not run them
const TEST_FUNC = /^func\s+((?:Test|Fuzz|Example)[\p{L}\p{N}_]*)\s*\(/u;
// testify suite methods run as TestSuite/TestX under a runner the diff may not touch
const TEST_METHOD = /^func\s*\([^)]*\)\s*Test/;

/** Marks a changed test method that cannot be tied to a reported name; all tests then count. */
export const SUITE_METHOD = '*';

/** New-side line numbers touched by a `git diff -U0` patch; a pure deletion counts as the line before it. */
export function changedLines(diff: string): number[] {
  const lines: number[] = [];
  for (const line of diff.split('\n')) {
    const m = HUNK.exec(line);
    if (!m) continue;
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (count === 0) {
      if (start > 0) lines.push(start);
    } else for (let i = 0; i < count; i += 1) lines.push(start + i);
  }
  return lines;
}

/** Go test, fuzz and example functions whose bodies hold one of the given 1-based lines. */
export function testsAt(source: string, lines: number[]): string[] {
  const src = source.split(/\r?\n/);
  const names: string[] = [];
  for (const n of lines) {
    const text = (src[n - 1] ?? '').trim();
    // blank and comment lines between functions belong to no function
    if (text === '' || text.startsWith('//')) continue;
    let i = n - 1;
    while (i >= 0 && !TOP_LEVEL.test(src[i] ?? '')) i -= 1;
    const decl = src[i] ?? '';
    const name = TEST_METHOD.test(decl) ? SUITE_METHOD : TEST_FUNC.exec(decl)?.[1];
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

const dirOf = (path: string) => {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
};

/** Test names the pr added or changed, by directory, read from its changed _test.go files. */
export async function changedGoTests(cwd: string, base: string, head: string, testFiles: string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  for (const file of testFiles.filter((f) => f.endsWith('_test.go'))) {
    const spec = `:(literal)${file}`;
    const lines = changedLines(await git(cwd, ['diff', '-U0', '--no-color', '--no-ext-diff', base, head, '--', spec]));
    if (lines.length === 0) continue;
    // a deleted file has no head version and names nothing
    const source = await git(cwd, ['show', `${head}:${file}`]).catch(() => '');
    const names = testsAt(source, lines);
    if (names.length === 0) continue;
    const dir = dirOf(file);
    const set = out.get(dir) ?? new Set<string>();
    for (const name of names) set.add(name);
    out.set(dir, set);
  }
  return out;
}
