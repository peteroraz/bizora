import { inflateRawSync } from "node:zlib";

/**
 * Reads entries from a ZIP (Word and Excel files are ZIPs, ADR-140). Only what is needed: stored or deflated entries,
 * found through the central directory. Guarded against hostile files: a limit on entries, on each entry's unpacked
 * size and on the total, so a small "zip bomb" can't fill the server's memory.
 */
const MAX_ENTRIES = 2_000;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;

export type ZipEntry = { name: string; method: number; compressedSize: number; size: number; offset: number };

export class ZipError extends Error {}

/** The entries listed in the ZIP's central directory; throws ZipError when it isn't a ZIP it can read. */
export function zipEntries(bytes: Buffer): ZipEntry[] {
  // The end-of-central-directory record is in the last 64 KiB + 22 bytes.
  const from = Math.max(0, bytes.length - 65_557);
  let end = -1;
  for (let i = bytes.length - 22; i >= from; i -= 1) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError("No ZIP directory");
  const count = bytes.readUInt16LE(end + 10);
  const directoryOffset = bytes.readUInt32LE(end + 16);
  if (count > MAX_ENTRIES) throw new ZipError("Too many entries");
  const entries: ZipEntry[] = [];
  let at = directoryOffset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== 0x02014b50) throw new ZipError("Bad directory entry");
    const method = bytes.readUInt16LE(at + 10);
    const compressedSize = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const offset = bytes.readUInt32LE(at + 42);
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
    entries.push({ name, method, compressedSize, size, offset });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** One entry's bytes, unpacked, within the limits. `budget` tracks the total unpacked across calls for one file. */
export function zipRead(bytes: Buffer, entry: ZipEntry, budget: { left: number } = { left: MAX_TOTAL_BYTES }): Buffer {
  if (entry.size > MAX_ENTRY_BYTES || entry.size > budget.left) throw new ZipError("Entry too large");
  const at = entry.offset;
  if (at + 30 > bytes.length || bytes.readUInt32LE(at) !== 0x04034b50) throw new ZipError("Bad entry header");
  const start = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
  const packed = bytes.subarray(start, start + entry.compressedSize);
  let out: Buffer;
  if (entry.method === 0) out = Buffer.from(packed);
  else if (entry.method === 8) out = inflateRawSync(packed, { maxOutputLength: Math.min(MAX_ENTRY_BYTES, budget.left) });
  else throw new ZipError("Unsupported compression");
  budget.left -= out.length;
  return out;
}

/** The ZIP's entry names, or null when the bytes aren't a readable ZIP. */
export function zipNames(bytes: Buffer): string[] | null {
  try {
    return zipEntries(bytes).map((entry) => entry.name);
  } catch {
    return null;
  }
}
