import { crc32, createDeflateRaw } from "node:zlib";

export type ZipEntry = { name: string; data: AsyncIterable<Buffer | string> | Iterable<Buffer | string> };
const MAX = 0xfffffff0;
/** A compressed ZIP written piece by piece, so a large export never has to fit in memory. Up to 4 GB. */
export async function* zipStream(entries: AsyncIterable<ZipEntry>): AsyncGenerator<Buffer> {
  const dir: Buffer[] = []; let at = 0, count = 0;
  for await (const f of entries) {
    if (!/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/i.test(f.name)) throw new Error(`Unsafe file name in ZIP: ${f.name}`);
    const name = Buffer.from(f.name), start = at, h = Buffer.alloc(30);
    // Bit 3: size and checksum follow the data. Bit 11: names are UTF-8.
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0808, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(0x21, 12); h.writeUInt16LE(name.length, 26);
    yield h; yield name; at += 30 + name.length;
    let crc = 0, size = 0, packed = 0;
    const z = createDeflateRaw({ level: 3 });
    const feed = (async () => {
      try { for await (const part of f.data) { const b = Buffer.isBuffer(part) ? part : Buffer.from(part); crc = crc32(b, crc); size += b.length; if (!z.write(b)) await new Promise<void>((r) => { const done = () => { z.off("drain", done); z.off("close", done); r(); }; z.on("drain", done); z.on("close", done); }); if (z.destroyed) return; } z.end(); }
      catch (e) { z.destroy(e as Error); }
    })();
    try { for await (const b of z) { packed += (b as Buffer).length; yield b as Buffer; } } finally { z.destroy(); await feed; }
    at += packed; if (at > MAX || size > MAX) throw new Error("The export is larger than 4 GB");
    const d = Buffer.alloc(16); d.writeUInt32LE(0x08074b50, 0); d.writeUInt32LE(crc, 4); d.writeUInt32LE(packed, 8); d.writeUInt32LE(size, 12); yield d; at += 16;
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0808, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(start, 42);
    dir.push(c, name); count++;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  yield d; yield end;
}
