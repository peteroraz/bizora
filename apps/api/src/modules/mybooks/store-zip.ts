import { crc32 } from "node:zlib";

/**
 * A ZIP file written as it goes, files stored as they are (ADR-123): receipts are photos and PDFs, already
 * compressed, and must come out byte for byte. Each file is written whole once its bytes are known, so only the
 * list of names is kept until the end. Names are UTF-8. No ZIP64: callers keep a ZIP under 4 GB and 65,535 files.
 */
export class StoreZip {
  private offset = 0;
  private readonly entries: { name: Buffer; crc: number; size: number; offset: number; time: number; date: number }[] = [];

  constructor(private readonly write: (chunk: Buffer) => void) {}

  add(name: string, bytes: Buffer, when = new Date()) {
    const encoded = Buffer.from(name, "utf8");
    const crc = crc32(bytes) >>> 0;
    // DOS time and date, as ZIP keeps them, in local parts of the given time.
    const time = (when.getUTCHours() << 11) | (when.getUTCMinutes() << 5) | Math.floor(when.getUTCSeconds() / 2);
    const date = ((Math.max(1980, when.getUTCFullYear()) - 1980) << 9) | ((when.getUTCMonth() + 1) << 5) | when.getUTCDate();
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(0, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(encoded.length, 26);
    header.writeUInt16LE(0, 28);
    this.entries.push({ name: encoded, crc, size: bytes.length, offset: this.offset, time, date });
    this.emit(header);
    this.emit(encoded);
    this.emit(bytes);
  }

  finish() {
    const start = this.offset;
    for (const entry of this.entries) {
      const header = Buffer.alloc(46);
      header.writeUInt32LE(0x02014b50, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(20, 6);
      header.writeUInt16LE(0x0800, 8);
      header.writeUInt16LE(0, 10);
      header.writeUInt16LE(entry.time, 12);
      header.writeUInt16LE(entry.date, 14);
      header.writeUInt32LE(entry.crc, 16);
      header.writeUInt32LE(entry.size, 20);
      header.writeUInt32LE(entry.size, 24);
      header.writeUInt16LE(entry.name.length, 28);
      header.writeUInt32LE(entry.offset, 42);
      this.emit(header);
      this.emit(entry.name);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(this.offset - start, 12);
    end.writeUInt32LE(start, 16);
    this.emit(end);
  }

  private emit(chunk: Buffer) {
    this.offset += chunk.length;
    this.write(chunk);
  }
}
