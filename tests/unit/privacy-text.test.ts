import { expect, it } from "vitest";
import { businessDraft, sections, torchDraft } from "@/lib/privacy-text";

const f = { whatsapp: true, email: false, paystack: true, website: false, ai: ["OpenAI"], rules: { on: true, files: 12, chats: 24, people: 36 } };
it("says only what is really in use and how long things stay", () => {
  const a = businessDraft("Ada Stores", "0803 000 0000", f); for (const t of ["WhatsApp (Meta)", "Paystack", "OpenAI", "send us: 1 year", "Chats: 2 years", "never bought from us: 3 years", "30 days", "Ada Stores, 0803 000 0000"]) expect(a).toContain(t); expect(a).not.toMatch(/email service|website|\[|undefined|false/);
  const b = businessDraft("Ada Stores", "x", { ...f, whatsapp: false, paystack: false, ai: [], rules: { ...f.rules, on: false } }); expect(b).not.toMatch(/Meta|Paystack|OpenAI|2 years/); expect(b).toContain("until you ask us to delete");
  expect(torchDraft({ company: "TorchCo", contact: "a@b.test", hosting: "Railway, United States" })).toMatch(/TorchCo runs it[\s\S]*Railway, United States[\s\S]*TorchCo, a@b\.test/);
});
it("reads headings and points, and nothing else", () => {
  expect(sections("Hello\n\n# One\r\n- a\n- b\nText <b>x</b>\n# Two")).toEqual([{ title: null, lines: [{ text: "Hello", point: false }] }, { title: "One", lines: [{ text: "a", point: true }, { text: "b", point: true }, { text: "Text <b>x</b>", point: false }] }, { title: "Two", lines: [] }]);
});
