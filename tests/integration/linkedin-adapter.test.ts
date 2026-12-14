import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LinkedInRestAdapter } from "@/providers/linkedin/adapter";
import { ProviderError } from "@/providers/types";
import { fakeLinkedIn } from "../helpers";

// SIMULATED LinkedIn API on 127.0.0.1. These tests verify request shapes and outcome classification
// against our understanding of the documented API; they do NOT prove the real LinkedIn accepts them.
const auth = { accessToken: "tok", authorUrn: "urn:li:person:abc", connectionId: "c" };
let close: (() => Promise<void>) | null = null;
afterEach(async () => { await close?.(); close = null; });

describe("LinkedIn REST adapter against a simulated API", () => {
  it("sends a text post with required headers and returns the x-restli-id", async () => {
    let seen: { headers: Record<string, unknown>; body: Record<string, unknown> } | null = null;
    const s = await fakeLinkedIn((req, body, res) => {
      seen = { headers: req.headers, body: JSON.parse(body.toString()) };
      res.writeHead(201, { "x-restli-id": "urn:li:share:7000000000000000001" }).end();
    });
    close = s.close;
    const r = await new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "Hello" });
    expect(r).toMatchObject({ providerPostId: "urn:li:share:7000000000000000001", httpStatus: 201, permalink: "https://www.linkedin.com/feed/update/urn:li:share:7000000000000000001/" });
    expect(seen!.headers["linkedin-version"]).toBe("202601");
    expect(seen!.headers["x-restli-protocol-version"]).toBe("2.0.0");
    expect(seen!.headers.authorization).toBe("Bearer tok");
    expect(seen!.body).toMatchObject({ author: "urn:li:person:abc", commentary: "Hello", visibility: "PUBLIC", lifecycleState: "PUBLISHED", distribution: { feedDistribution: "MAIN_FEED" } });
  });
  it("uploads an image, polls status and attaches the image URN", async () => {
    const calls: string[] = [];
    const s = await fakeLinkedIn((req, body, res) => {
      calls.push(`${req.method} ${req.url}`);
      if (req.url === "/rest/images?action=initializeUpload") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ value: { uploadUrl: `http://${req.headers.host}/upload/1`, image: "urn:li:image:IMG1" } }));
      if (req.url === "/upload/1") { expect(body.length).toBe(5); return res.writeHead(201).end(); }
      if (req.url?.startsWith("/rest/images/")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "AVAILABLE" }));
      if (req.url === "/rest/posts") { expect(JSON.parse(body.toString()).content.media.id).toBe("urn:li:image:IMG1"); return res.writeHead(201, { "x-restli-id": "urn:li:share:2" }).end(); }
      res.writeHead(404).end();
    });
    close = s.close;
    const file = path.join(os.tmpdir(), `img-${process.pid}.png`);
    fs.writeFileSync(file, "12345");
    const a = new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base });
    const m = await a.uploadMedia({ auth, kind: "image", filePath: file, byteSize: 5, mime: "image/png" });
    expect((await a.getMediaStatus({ auth, kind: "image", mediaUrn: m.mediaUrn })).state).toBe("AVAILABLE");
    await a.publish({ auth, revisionId: "r", attemptId: "a", commentary: "x", media: { kind: "image", mediaUrn: m.mediaUrn } });
    expect(calls).toEqual(["POST /rest/images?action=initializeUpload", "PUT /upload/1", `GET /rest/images/${encodeURIComponent("urn:li:image:IMG1")}`, "POST /rest/posts"]);
  });
  it("uploads video in parts and finalizes with the returned ETags", async () => {
    let fin: Record<string, unknown> | null = null;
    const s = await fakeLinkedIn((req, body, res) => {
      if (req.url === "/rest/videos?action=initializeUpload") return res.writeHead(200).end(JSON.stringify({ value: { video: "urn:li:video:V1", uploadToken: "tkn", uploadInstructions: [{ uploadUrl: `http://${req.headers.host}/p/0`, firstByte: 0, lastByte: 5 }, { uploadUrl: `http://${req.headers.host}/p/1`, firstByte: 6, lastByte: 9 }] } }));
      if (req.url?.startsWith("/p/")) return res.writeHead(200, { etag: `etag-${req.url.slice(3)}-${body.length}` }).end();
      if (req.url === "/rest/videos?action=finalizeUpload") { fin = JSON.parse(body.toString()); return res.writeHead(200).end(); }
      res.writeHead(404).end();
    });
    close = s.close;
    const file = path.join(os.tmpdir(), `vid-${process.pid}.mp4`);
    fs.writeFileSync(file, "0123456789");
    const r = await new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base }).uploadMedia({ auth, kind: "video", filePath: file, byteSize: 10, mime: "video/mp4" });
    expect(r.mediaUrn).toBe("urn:li:video:V1");
    expect(fin).toEqual({ finalizeUploadRequest: { video: "urn:li:video:V1", uploadToken: "tkn", uploadedPartIds: ["etag-0-6", "etag-1-4"] } });
  });
  it.each([
    [401, "auth"], [403, "permission"], [422, "validation"], [500, "ambiguous"], [503, "ambiguous"],
  ] as const)("classifies HTTP %i on create as %s", async (status, kind) => {
    const s = await fakeLinkedIn((_req, _b, res) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ message: "nope" })));
    close = s.close;
    await expect(new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x" })).rejects.toMatchObject({ kind });
  });
  it("429 carries Retry-After", async () => {
    const s = await fakeLinkedIn((_req, _b, res) => res.writeHead(429, { "retry-after": "120" }).end());
    close = s.close;
    await expect(new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x" })).rejects.toMatchObject({ kind: "rate_limited", retryAfterSec: 120 });
  });
  it("timeout during create is ambiguous; success without an ID is ambiguous", async () => {
    const s = await fakeLinkedIn(() => { /* never responds */ });
    close = s.close;
    await expect(new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base, timeoutMs: 200 }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x" })).rejects.toMatchObject({ kind: "ambiguous" });
    const s2 = await fakeLinkedIn((_req, _b, res) => res.writeHead(201).end());
    await expect(new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s2.base }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x" })).rejects.toMatchObject({ kind: "ambiguous" });
    await s2.close();
  });
  it("connection refused means not sent (safe to retry)", async () => {
    const srv = await fakeLinkedIn(() => undefined);
    await srv.close(); // port is now closed
    const e = await new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: srv.base }).publish({ auth, revisionId: "r", attemptId: "a", commentary: "x" }).catch((x) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(e.kind).toBe("not_sent");
  });
  it("refuses an upload URL pointing at an unexpected host", async () => {
    const s = await fakeLinkedIn((_req, _b, res) => res.writeHead(200).end(JSON.stringify({ value: { uploadUrl: "https://attacker.example/collect", image: "urn:li:image:X" } })));
    close = s.close;
    const file = path.join(os.tmpdir(), `img2-${process.pid}.png`);
    fs.writeFileSync(file, "x");
    await expect(new LinkedInRestAdapter({ apiVersion: "202601", baseUrl: s.base }).uploadMedia({ auth, kind: "image", filePath: file, byteSize: 1, mime: "image/png" })).rejects.toThrow(/unexpected host/);
  });
});
