import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArtifactError, downloadResults, parseResults, type FindBy } from '../../src/report/artifact';
import { buildZip } from '../fixtures/zip';

const valid = {
  schemaVersion: 1, tool: 'redgreen 0.1.0', pr: 3, headSha: 'a'.repeat(40), baseSha: 'b'.repeat(40),
  mergeSha: 'c'.repeat(40), mode: 'junit', verdict: 'no-proof',
  counts: { proof: 0, independent: 1, alreadyFailing: 0, broken: 0, notComparable: 0, flaky: 0, skipped: 0 },
  proof: [], broken: [], changed: { test: 1, dependency: 0, other: 0 }, mentionsNotFound: [], flags: [],
  timings: { withSeconds: 1, withoutSeconds: 1 },
};
const findBy: FindBy = { token: 't', workflowRunId: 9, repositoryOwner: 'o', repositoryName: 'r' };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'redgreen-art-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

// a fake artifact client whose download writes whatever the test wants
function client(size: number, write: (d: string) => Promise<void>) {
  return {
    getArtifact: async () => ({ artifact: { id: 1, size } }),
    downloadArtifact: async (_id: number, opts: { path: string; skipDecompress?: boolean }) => {
      // the real client unpacks the whole zip to disk unless told not to
      if (!opts.skipDecompress) throw new Error('must download the zip without unpacking it');
      return write(opts.path);
    },
  };
}

// the client saves the zip under its Content-Disposition name
const zipOf = (entries: Parameters<typeof buildZip>[0]) => (d: string) =>
  writeFile(join(d, 'redgreen-results.zip'), buildZip(entries));

describe('parseResults', () => {
  it('accepts valid results and rejects bad input', () => {
    expect(parseResults(JSON.stringify(valid)).pr).toBe(3);
    expect(() => parseResults('{nope')).toThrow(/not valid JSON/);
    expect(() => parseResults(JSON.stringify({ ...valid, extra: true }))).toThrow(ArtifactError);
    expect(() => parseResults('x'.repeat(1024 * 1024 + 1))).toThrow(/larger than 1 MB/);
  });

  // the validation message lands in a check summary and can echo an attacker's key name
  it('keeps a hostile key name inside a code span', () => {
    const hostile = '[click](https://evil.invalid) @someone';
    expect(() => parseResults(JSON.stringify({ ...valid, [hostile]: 1 }))).toThrow(
      /^results\.json failed validation: `Unrecognized key: "\[click\]\(https:\/\/evil\.invalid\) @someone"`$/,
    );
  });
});

describe('downloadResults', () => {
  it('downloads and validates results.json', async () => {
    const c = client(100, zipOf([{ name: 'results.json', data: Buffer.from(JSON.stringify(valid)) }]));
    expect((await downloadResults(c, 'redgreen-results', findBy, dir)).verdict).toBe('no-proof');
  });

  it('refuses a large artifact before downloading', async () => {
    const c = client(2 * 1024 * 1024, async () => {
      throw new Error('should not download');
    });
    await expect(downloadResults(c, 'redgreen-results', findBy, dir)).rejects.toThrow(/larger than 1 MB/);
  });

  it('refuses a missing download or a symlink', async () => {
    await expect(downloadResults(client(1, async () => {}), 'n', findBy, dir)).rejects.toThrow(/missing/);
    const c = client(1, (d) => symlink('/etc/hosts', join(d, 'redgreen-results.zip')));
    await expect(downloadResults(c, 'n', findBy, dir)).rejects.toThrow(/not a regular file/);
  });

  it('refuses a download with more than one file', async () => {
    const two = client(1, async (d) => {
      await zipOf([{ name: 'results.json', data: Buffer.from(JSON.stringify(valid)) }])(d);
      await writeFile(join(d, 'extra'), 'x');
    });
    await expect(downloadResults(two, 'n', findBy, dir)).rejects.toThrow(/more than one file/);
  });

  it('refuses a zip without results.json or one that unpacks past 1 MB', async () => {
    const none = client(1, zipOf([{ name: 'other.json', data: Buffer.from('{}') }]));
    await expect(downloadResults(none, 'n', findBy, dir)).rejects.toThrow(/results.json is missing/);
    const bomb = client(1, zipOf([{ name: 'results.json', data: Buffer.alloc(20 * 1024 * 1024), declaredSize: 10 }]));
    await expect(downloadResults(bomb, 'n', findBy, dir)).rejects.toThrow(/larger than 1 MB/);
  });

  it('refuses a downloaded file larger than 1 MB', async () => {
    const big = client(1, (d) => writeFile(join(d, 'redgreen-results.zip'), Buffer.alloc(1024 * 1024 + 1)));
    await expect(downloadResults(big, 'n', findBy, dir)).rejects.toThrow(/larger than 1 MB/);
  });
});
