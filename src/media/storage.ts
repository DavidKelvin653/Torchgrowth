import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";

/** Private local storage. Keys are random; user filenames never become paths. */
export function assetRoot() {
  return path.resolve(env().ASSET_ROOT);
}

export function newStorageKey(ext: string) {
  const id = randomUUID();
  return `${id.slice(0, 2)}/${id}.${ext.replace(/[^a-z0-9]/gi, "").slice(0, 5)}`;
}

export function assetPath(storageKey: string) {
  if (!/^[0-9a-f]{2}\/[0-9a-f-]{36}\.[a-z0-9]{1,5}$/.test(storageKey)) throw new Error("Invalid storage key");
  const root = assetRoot();
  const p = path.resolve(root, storageKey);
  if (!p.startsWith(root + path.sep)) throw new Error("Path traversal blocked");
  return p;
}

export async function writeAsset(storageKey: string, data: Buffer) {
  const p = assetPath(storageKey);
  await fs.promises.mkdir(path.dirname(p), { recursive: true, mode: 0o700 });
  await fs.promises.writeFile(p, data, { mode: 0o600, flag: "wx" });
  return p;
}

export async function tmpDir() {
  const d = path.join(assetRoot(), "..", "tmp", randomUUID());
  await fs.promises.mkdir(d, { recursive: true, mode: 0o700 });
  return d;
}

export function sanitizeFilename(name: string) {
  return name.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 120) || "upload";
}
