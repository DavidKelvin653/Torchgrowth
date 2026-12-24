/** Resized public images kept in memory, so a popular page does not resize the same picture for every visitor. */
const LIMIT = 48 * 1024 * 1024;
const kept = new Map<string, Buffer>();
let size = 0;
export async function cachedImage(key: string, make: () => Promise<Buffer>) {
  const hit = kept.get(key);
  if (hit) { kept.delete(key); kept.set(key, hit); return hit; }
  const img = await make();
  if (img.length < LIMIT / 8 && !kept.has(key)) { kept.set(key, img); size += img.length; for (const [k, v] of kept) { if (size <= LIMIT) break; kept.delete(k); size -= v.length; } }
  return img;
}
