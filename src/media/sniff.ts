/** Detects real file type from magic bytes. Extension/Content-Type headers are not trusted. */
export type Sniffed = { mime: "image/png" | "image/jpeg" | "image/webp" | "video/mp4" | "video/quicktime"; kind: "image" | "video"; ext: string } | null;

export function sniff(buf: Buffer): Sniffed {
  if (buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", kind: "image", ext: "png" };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", kind: "image", ext: "jpg" };
  if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return { mime: "image/webp", kind: "image", ext: "webp" };
  if (buf.subarray(4, 8).toString("latin1") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("latin1");
    if (brand === "qt  ") return { mime: "video/quicktime", kind: "video", ext: "mov" };
    if (/^(isom|iso2|iso4|iso5|iso6|mp41|mp42|avc1|M4V |dash|MSNV)/.test(brand)) return { mime: "video/mp4", kind: "video", ext: "mp4" };
  }
  return null;
}
