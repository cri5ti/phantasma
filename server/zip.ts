// A small zip reader (no dependency): list the entries of a .zip file on disk and extract one entry to a file, streamed.
// Stored and deflated entries only (what every zip tool writes); encrypted and zip64 archives are refused with a message.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';

export interface ZipEntry {
  /** the path inside the archive, '/'-separated */
  name: string;
  size: number;
  packed: number;
  method: number;
  /** where its local header starts */
  at: number;
}

const readAt = (fd: number, pos: number, len: number) => {
  const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, pos);
  return n === len ? b : b.subarray(0, n);
};

/** every file in the archive (folders left out) */
export function listZip(file: string): ZipEntry[] {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    // the end-of-central-directory record is in the last 22 + 65535 bytes (a comment may follow it)
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = readAt(fd, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('not a zip file (no directory at its end)');
    const count = tail.readUInt16LE(eocd + 10);
    const dirSize = tail.readUInt32LE(eocd + 12);
    const dirAt = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || dirSize === 0xffffffff || dirAt === 0xffffffff) throw new Error('zip64 archives (over 4 GB) are not supported — unpack it and drop the files instead');
    const dir = readAt(fd, dirAt, dirSize);
    const out: ZipEntry[] = [];
    let p = 0;
    while (p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50) {
      const flags = dir.readUInt16LE(p + 8);
      const method = dir.readUInt16LE(p + 10);
      const packed = dir.readUInt32LE(p + 20);
      const unpacked = dir.readUInt32LE(p + 24);
      const nameLen = dir.readUInt16LE(p + 28), extraLen = dir.readUInt16LE(p + 30), noteLen = dir.readUInt16LE(p + 32);
      const at = dir.readUInt32LE(p + 42);
      const raw = dir.subarray(p + 46, p + 46 + nameLen);
      const name = raw.toString('utf8').replace(/\\/g, '/');
      p += 46 + nameLen + extraLen + noteLen;
      if (name.endsWith('/')) continue;
      if (flags & 1) throw new Error('the zip is password-protected');
      out.push({ name, size: unpacked, packed, method, at });
    }
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

/** write one entry's bytes to `dest` (a file path); the caller picks a safe name */
export async function extractZipEntry(file: string, e: ZipEntry, dest: string): Promise<void> {
  if (e.method !== 0 && e.method !== 8) throw new Error(`${e.name}: compression method ${e.method} is not supported`);
  const fd = fs.openSync(file, 'r');
  let start: number;
  try {
    const head = readAt(fd, e.at, 30);
    if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50) throw new Error(`${e.name}: damaged zip entry`);
    start = e.at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  } finally {
    fs.closeSync(fd);
  }
  const src = fs.createReadStream(file, { start, end: start + Math.max(e.packed, 1) - 1 });
  const out = fs.createWriteStream(dest);
  if (e.packed === 0) { out.end(); await new Promise<void>((ok) => out.on('close', () => ok())); return; }
  await (e.method === 8 ? pipeline(src, zlib.createInflateRaw(), out) : pipeline(src, out));
}
