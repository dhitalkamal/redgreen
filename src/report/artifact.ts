import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ResultsSchema, type Results } from '../shared/schema';
import { inlineCode } from './escape';
import { readZipEntry, ZipError } from './zip';

export const MAX_ARTIFACT_BYTES = 1024 * 1024;

export class ArtifactError extends Error {}

export interface FindBy {
  token: string;
  workflowRunId: number;
  repositoryOwner: string;
  repositoryName: string;
}

export interface ArtifactSource {
  getArtifact(name: string, opts: { findBy: FindBy }): Promise<{ artifact: { id: number; size: number } }>;
  downloadArtifact(id: number, opts: { path: string; findBy: FindBy; skipDecompress: boolean }): Promise<unknown>;
}

export function parseResults(raw: string): Results {
  if (Buffer.byteLength(raw, 'utf8') > MAX_ARTIFACT_BYTES) throw new ArtifactError('results.json is larger than 1 MB');
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new ArtifactError('results.json is not valid JSON');
  }
  const parsed = ResultsSchema.safeParse(data);
  if (!parsed.success) {
    // zod echoes key names from the artifact, so the message is untrusted text
    throw new ArtifactError(`results.json failed validation: ${inlineCode(parsed.error.issues[0]?.message ?? 'unknown issue')}`);
  }
  return parsed.data;
}

export async function downloadResults(client: ArtifactSource, name: string, findBy: FindBy, dir: string): Promise<Results> {
  const { artifact } = await client.getArtifact(name, { findBy });
  if (artifact.size > MAX_ARTIFACT_BYTES) throw new ArtifactError('results artifact is larger than 1 MB');
  // keep the zip packed: unpacking it all would let a 1 MB artifact write gigabytes to disk
  await client.downloadArtifact(artifact.id, { path: dir, findBy, skipDecompress: true });
  const names = await readdir(dir);
  if (names.length === 0) throw new ArtifactError('the artifact download is missing');
  if (names.length > 1) throw new ArtifactError('the artifact download has more than one file');
  const file = join(dir, names[0]!);
  const info = await lstat(file);
  if (!info.isFile()) throw new ArtifactError('the artifact download is not a regular file');
  if (info.size > MAX_ARTIFACT_BYTES) throw new ArtifactError('results artifact is larger than 1 MB');
  let raw: Buffer;
  try {
    raw = readZipEntry(await readFile(file), 'results.json', MAX_ARTIFACT_BYTES);
  } catch (error) {
    if (error instanceof ZipError) throw new ArtifactError(error.message);
    throw error;
  }
  return parseResults(raw.toString('utf8'));
}
