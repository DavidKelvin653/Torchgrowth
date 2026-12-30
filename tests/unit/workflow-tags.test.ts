import { expect, it } from "vitest";
import { fill, refsIn, type Scope } from "@/workflows/definition";

it("keeps the name tags of a message template and fills in everything else", () => {
  const missing: string[] = [], scope: Scope = { trigger: { text: "gown" }, steps: { a: { text: "x" } }, today: "2026-12-30" };
  expect(fill("Hello {{first_name|there}} from {{ brand }}: {{trigger.text}}", scope, missing)).toBe("Hello {{first_name|there}} from {{ brand }}: gown"); expect(fill("{{brand}}", scope, missing)).toBe("{{brand}}"); expect(missing).toEqual([]);
  expect(fill("{{steps.a}}", scope, missing)).toEqual({ text: "x" }); expect(refsIn("{{first_name}} {{name|you}} {{steps.name}} {{names}}")).toEqual(["steps.name", "names"]);
});
