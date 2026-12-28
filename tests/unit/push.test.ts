import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DeviceInput, seal, vapid } from "@/ops/push";
import { signature } from "@/ops/s3";
import { scrub } from "@/ops/errors";
import { share } from "@/ops/health";

const un = (s: string) => Buffer.from(s, "base64url");
describe("alerts to a phone", () => {
  it("are encrypted exactly as in the example of RFC 8291", () => {
    const out = seal({ p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" }, "When I grow up, I want to be a watermelon", { salt: un("DGv6ra1nlYgDCS1FRnbzlw"), privateKey: un("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw") });
    expect(out.toString("base64url")).toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  });
  it("can be read by the phone, with letters of any language", () => {
    const phone = createECDH("prime256v1"); phone.generateKeys(); const auth = Buffer.alloc(16, 5), msg = seal({ p256dh: phone.getPublicKey("base64url"), auth: auth.toString("base64url") }, "Ẹ káàárọ̀ ₦500");
    const h = (k: Buffer, d: Buffer) => createHmac("sha256", k).update(d).digest(), salt = msg.subarray(0, 16), from = msg.subarray(21, 86), prk = h(salt, h(h(auth, phone.computeSecret(from)), Buffer.concat([Buffer.from("WebPush: info\0"), phone.getPublicKey(), from, Buffer.from([1])])));
    const d = createDecipheriv("aes-128-gcm", h(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), h(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12)); d.setAuthTag(msg.subarray(-16));
    expect(Buffer.concat([d.update(msg.subarray(86, -16)), d.final()]).toString()).toBe("Ẹ káàárọ̀ ₦500\x02");
  });
  it("are signed by this installation and name no person", () => {
    const e = createECDH("prime256v1"); e.generateKeys(); const pub = e.getPublicKey(), v = vapid("https://fcm.googleapis.com/fcm/send/abc", { public: pub.toString("base64url"), private: e.getPrivateKey().toString("base64url") }, "https://torch.test");
    const [head, body, sig] = /t=([^,]+), k=/.exec(v)![1]!.split(".") as [string, string, string], key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" }, un(sig))).toBe(true); expect(JSON.parse(un(body).toString())).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "https://torch.test" });
  });
  it("go only to the services of the browsers", () => {
    const ok = (endpoint: string) => DeviceInput.shape.endpoint.safeParse(endpoint).success;
    for (const u of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/Qx", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"]) expect(ok(u), u).toBe(true);
    for (const u of ["http://fcm.googleapis.com/x", "https://169.254.169.254/latest", "https://localhost/x", "https://fcm.googleapis.com.evil.test/x", "https://fcm.googleapis.com:8443/x", "https://a@fcm.googleapis.com/x", "https://evil.test/fcm.googleapis.com"]) expect(ok(u), u).toBe(false);
  });
});
it("signs requests to storage exactly as in Amazon's published example", () => {
  const empty = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  expect(signature({ region: "us-east-1", keyId: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" }, "GET", "/test.txt", { host: "examplebucket.s3.amazonaws.com", range: "bytes=0-9", "x-amz-content-sha256": empty, "x-amz-date": "20130524T000000Z" }, empty, "20130524T000000Z"))
    .toBe("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
});
it("keeps a problem without the person it happened to", () => {
  const t = scrub(`duplicate key: Key (phone)=(+234 803 555 0064) for "Ada Obi" at ada@shop.test, see https://torch.test/i/9f8e7d?x=1 for 0f8fad5b-d9cb-469f-a165-70867728950e\nsecond line`);
  expect(t).not.toMatch(/803|Ada|shop\.test|9f8e7d|0f8fad5b|second/); expect(t).toContain("duplicate key"); expect(scrub("")).toBe("No details");
});
it("counts a check that never happened as a problem", () => {
  expect(share([{ day: "2026-12-01", ok: 288, bad: 0, missing: 0 }])).toBe(100); expect(share([{ day: "2026-12-01", ok: 144, bad: 0, missing: 144 }])).toBe(50); expect(share([{ day: "a", ok: 2879, bad: 1, missing: 0 }])).toBe(99.9); expect(share([])).toBeNull();
});
