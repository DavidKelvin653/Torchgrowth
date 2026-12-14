import { describe, expect, it } from "vitest";
import { composeCommentary, composePlain, escapeLittleText, hashtagTemplate } from "@/providers/linkedin/text";
import { checkCaption, normalizeCaption, normalizeHashtags, similarity } from "@/content/validate";
import { templateContent } from "@/content/templates";
import { ANGLES, GeneratedContent, type ProductFacts } from "@/content/types";
import { AppError } from "@/lib/errors";
import { sniff } from "@/media/sniff";
import { validatePurchaseUrl } from "@/lib/urls";
import { derivePermalink, assertLinkedInUploadUrl } from "@/providers/linkedin/adapter";

const product: ProductFacts = {
  id: "p", name: "Money Mechanics", kind: "book", approvedDescription: "A practical guide to how money moves through a small business.",
  approvedFacts: ["Explains cash flow with worked examples", "Shows how to price services for profit"], purchaseUrl: "https://example.com/b", urlConfirmed: true,
  price: null, currency: null, hasCover: true, factsVersion: 1,
};

describe("LinkedIn little-text formatting", () => {
  it("escapes reserved characters", () => {
    expect(escapeLittleText("Save (now) #1 @you [x] {y} <z> *a* _b_ ~c~ | \\")).toBe("Save \\(now\\) \\#1 \\@you \\[x\\] \\{y\\} \\<z\\> \\*a\\* \\_b\\_ \\~c\\~ \\| \\\\");
  });
  it("builds hashtag templates and appends url once", () => {
    expect(hashtagTemplate("#Business-Education")).toBe("{hashtag|\\#|BusinessEducation}");
    const c = composeCommentary("Hello", ["Finance"], "https://x.com/a_b");
    expect(c).toBe("Hello\n\nhttps://x.com/a\\_b\n\n{hashtag|\\#|Finance}");
    expect(composePlain("See https://x.com/a", [], "https://x.com/a")).toBe("See https://x.com/a");
  });
});

describe("content validation (T13, T25 guards)", () => {
  it("normalizes captions and hashtags", () => {
    expect(normalizeCaption("a<script>x</script>\r\n\n\n\nb  \n")).toBe("ax\n\nb");
    expect(normalizeHashtags(["#a", "Finance", "finance", "#Money!", "x1", "y2", "z3", "w4"])).toEqual(["Finance", "Money", "x1", "y2", "z3"]);
  });
  it("rejects restricted claims, overlong posts and duplicate urls", () => {
    expect(checkCaption("Guaranteed results!", [], null).ok).toBe(false);
    expect(checkCaption("x".repeat(3100), [], null).errors[0]).toMatch(/3000/);
    expect(checkCaption("https://a.com https://a.com", [], null).ok).toBe(false);
    expect(checkCaption("Our brand promise", [], null, ["brand promise"]).ok).toBe(false);
    expect(checkCaption("A calm, factual post.", ["Finance"], "https://a.com").ok).toBe(true);
  });
  it("detects near-duplicates", () => {
    expect(similarity("the quick brown fox jumps over", "the quick brown fox jumps over")).toBe(1);
    expect(similarity("the quick brown fox jumps over", "completely different words in this one")).toBe(0);
  });
});

describe("deterministic templates (T13, T23: no model needed)", () => {
  it("produces valid structured content for every angle using only approved facts", () => {
    for (const angle of ANGLES) {
      const c = templateContent(product, { brandName: "MM" }, angle, 0);
      expect(GeneratedContent.safeParse(c).success).toBe(true);
      expect(c.caption).not.toMatch(/guarantee|testimonial|\$\d|₦\d/i);
      expect(checkCaption(c.caption, c.hashtags, product.purchaseUrl).ok).toBe(true);
    }
  });
  it("never invents a price; shows one only when approved", () => {
    expect(templateContent(product, { brandName: "MM" }, "factual-offer").caption).not.toMatch(/Price/);
    expect(templateContent({ ...product, price: "15000.00", currency: "NGN" }, { brandName: "MM" }, "factual-offer").caption).toMatch(/Price: NGN 15000.00/);
  });
  it("stops for review when facts are missing", () => {
    expect(() => templateContent({ ...product, approvedFacts: [], approvedDescription: "" }, { brandName: "MM" }, "product-benefit")).toThrow(AppError);
  });
  it("rotates approved facts by variant", () => {
    const a = templateContent(product, { brandName: "MM" }, "educational-insight", 0).caption;
    const b = templateContent(product, { brandName: "MM" }, "educational-insight", 1).caption;
    expect(a).not.toBe(b);
  });
});

describe("upload sniffing and URL safety (T14)", () => {
  it("identifies by magic bytes, not names", () => {
    expect(sniff(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
    expect(sniff(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))?.mime).toBe("image/png");
    expect(sniff(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(8)]))?.mime).toBe("video/mp4");
  });
  it("accepts only public https purchase links", () => {
    expect(validatePurchaseUrl("https://selar.co/abc")).toBe("https://selar.co/abc");
    for (const bad of ["http://selar.co/x", "https://localhost/x", "https://127.0.0.1/x", "https://user:pw@selar.co", "javascript:alert(1)", "https://intranet/x", "https://box.local/x"])
      expect(() => validatePurchaseUrl(bad)).toThrow();
  });
  it("derives permalinks only from well-formed URNs and guards upload hosts", () => {
    expect(derivePermalink("urn:li:share:123")).toBe("https://www.linkedin.com/feed/update/urn:li:share:123/");
    expect(derivePermalink("urn:li:share:12 3")).toBeUndefined();
    expect(() => assertLinkedInUploadUrl("https://evil.example.com/up", "https://api.linkedin.com")).toThrow();
    expect(() => assertLinkedInUploadUrl("https://www.linkedin.com/dms-uploads/x", "https://api.linkedin.com")).not.toThrow();
  });
});
