import { crc32, inflateRawSync } from 'node:zlib';

// reads one file out of an untrusted zip without unpacking the rest: a small artifact
// can expand to gigabytes, so the output is capped while inflating, not after

export class ZipError extends Error {}

const END_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const END_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;

interface Entry {
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

function limit(bytes: number): string {
  const mb = 1024 * 1024;
  return bytes % mb === 0 ? `${bytes / mb} MB` : `${bytes} bytes`;
}

function u16(buf: Buffer, at: number): number {
  if (at + 2 > buf.length) throw new ZipError('zip is truncated');
  return buf.readUInt16LE(at);
}

function u32(buf: Buffer, at: number): number {
  if (at + 4 > buf.length) throw new ZipError('zip is truncated');
  return buf.readUInt32LE(at);
}

function findEnd(zip: Buffer): number {
  const stop = Math.max(0, zip.length - END_SIZE - MAX_COMMENT);
  for (let at = zip.length - END_SIZE; at >= stop; at--) {
    if (zip.readUInt32LE(at) === END_SIG) return at;
  }
  throw new ZipError('not a zip file');
}

function findEntries(zip: Buffer, name: string): Entry[] {
  const end = findEnd(zip);
  const count = u16(zip, end + 10);
  let at = u32(zip, end + 16);
  const found: Entry[] = [];
  for (let i = 0; i < count; i++) {
    if (u32(zip, at) !== CENTRAL_SIG) throw new ZipError('zip central directory is damaged');
    const nameLength = u16(zip, at + 28);
    const skip = nameLength + u16(zip, at + 30) + u16(zip, at + 32);
    if (at + CENTRAL_SIZE + nameLength > zip.length) throw new ZipError('zip is truncated');
    if (zip.toString('utf8', at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameLength) === name) {
      found.push({
        flags: u16(zip, at + 8),
        method: u16(zip, at + 10),
        crc: u32(zip, at + 16),
        compressedSize: u32(zip, at + 20),
        size: u32(zip, at + 24),
        localOffset: u32(zip, at + 42),
      });
    }
    at += CENTRAL_SIZE + skip;
  }
  return found;
}

/** Returns the bytes of the entry called `name`; refuses a missing, duplicate or oversized entry. */
export function readZipEntry(zip: Buffer, name: string, maxBytes: number): Buffer {
  if (zip.length < END_SIZE) throw new ZipError('not a zip file');
  const entries = findEntries(zip, name);
  if (entries.length === 0) throw new ZipError(`${name} is missing from the artifact`);
  if (entries.length > 1) throw new ZipError(`${name} appears more than once in the artifact`);
  const entry = entries[0]!;
  if (entry.flags & 1) throw new ZipError(`${name} is encrypted`);
  // zip64 marks sizes as 0xffffffff, far past any cap this reader is used with
  if (entry.size > maxBytes) throw new ZipError(`${name} is larger than ${limit(maxBytes)}`);

  const local = entry.localOffset;
  if (u32(zip, local) !== LOCAL_SIG) throw new ZipError('zip local header is damaged');
  const start = local + LOCAL_SIZE + u16(zip, local + 26) + u16(zip, local + 28);
  const stop = start + entry.compressedSize;
  if (stop > zip.length) throw new ZipError('zip is truncated');
  const body = zip.subarray(start, stop);

  let data: Buffer;
  if (entry.method === 0) {
    data = body;
  } else if (entry.method === 8) {
    try {
      data = inflateRawSync(body, { maxOutputLength: maxBytes });
    } catch (error) {
      if (error instanceof RangeError) throw new ZipError(`${name} is larger than ${limit(maxBytes)}`);
      throw new ZipError(`${name} could not be decompressed`);
    }
  } else {
    throw new ZipError(`${name} uses an unsupported compression method (${entry.method})`);
  }
  if (data.length !== entry.size) throw new ZipError(`${name} does not match its declared size`);
  if (crc32(data) !== entry.crc) throw new ZipError(`${name} fails its checksum`);
  return data;
}
