import { describe, expect, it } from 'vitest';
import { readZipEntry, ZipError } from '../../src/report/zip';
import { buildZip } from '../fixtures/zip';

const MB = 1024 * 1024;
const json = Buffer.from('{"ok":true}');

describe('readZipEntry', () => {
  it('reads a deflated or stored entry by exact name', () => {
    expect(readZipEntry(buildZip([{ name: 'results.json', data: json }]), 'results.json', MB).toString()).toBe('{"ok":true}');
    const zip = buildZip([
      { name: 'other.txt', data: Buffer.from('x') },
      { name: 'results.json', data: json, method: 0 },
    ]);
    expect(readZipEntry(zip, 'results.json', MB).toString()).toBe('{"ok":true}');
  });

  it('refuses a missing or duplicate entry', () => {
    expect(() => readZipEntry(buildZip([{ name: 'dir/results.json', data: json }]), 'results.json', MB)).toThrow(/missing/);
    const twice = buildZip([{ name: 'results.json', data: json }, { name: 'results.json', data: Buffer.from('{}') }]);
    expect(() => readZipEntry(twice, 'results.json', MB)).toThrow(/more than once/);
  });

  it('refuses an entry declared larger than the cap', () => {
    const big = Buffer.alloc(MB + 1, 0x20);
    expect(() => readZipEntry(buildZip([{ name: 'results.json', data: big }]), 'results.json', MB)).toThrow(/larger than/);
  });

  // a zip bomb that lies about its size must stop at the cap, not fill the disk or memory
  it('stops inflating at the cap when the declared size lies', () => {
    const bomb = buildZip([{ name: 'results.json', data: Buffer.alloc(50 * MB), declaredSize: 10 }]);
    expect(bomb.length).toBeLessThan(MB);
    expect(() => readZipEntry(bomb, 'results.json', MB)).toThrow(/larger than/);
  });

  it('refuses a size or checksum that does not match the declared one', () => {
    const shorter = buildZip([{ name: 'results.json', data: json, declaredSize: json.length + 5 }]);
    expect(() => readZipEntry(shorter, 'results.json', MB)).toThrow(/size/);
    const zip = buildZip([{ name: 'results.json', data: json, method: 0 }]);
    const at = 30 + 'results.json'.length;
    zip.writeUInt8(zip.readUInt8(at) ^ 1, at);
    expect(() => readZipEntry(zip, 'results.json', MB)).toThrow(/checksum/);
  });

  it('refuses encrypted entries, unknown methods and garbage', () => {
    expect(() => readZipEntry(buildZip([{ name: 'results.json', data: json, flags: 1 }]), 'results.json', MB)).toThrow(/encrypted/);
    const zip = buildZip([{ name: 'results.json', data: json, method: 0 }]);
    zip.writeUInt16LE(12, zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 10);
    expect(() => readZipEntry(zip, 'results.json', MB)).toThrow(/compression method/);
    expect(() => readZipEntry(Buffer.from('not a zip'), 'results.json', MB)).toThrow(ZipError);
    expect(() => readZipEntry(Buffer.alloc(0), 'results.json', MB)).toThrow(ZipError);
    expect(() => readZipEntry(buildZip([{ name: 'results.json', data: json }]).subarray(0, 40), 'results.json', MB)).toThrow(ZipError);
  });
});
