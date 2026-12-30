import { asSchema } from "ai";
import { expect, it } from "vitest";
import "@/agents/run";
import { TOOLS } from "@/agents/tools";

it("describes no tool in a way that a model provider refuses", async () => {
  // One tuple in one tool makes Gemini refuse every request of every agent that has the tool (found with a real key, 30 Dec 2026).
  const bad: string[] = [], walk = (o: unknown, at: string) => { if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { if ((k === "items" && Array.isArray(v)) || k === "prefixItems" || k === "$ref") bad.push(`${at}.${k}`); walk(v, `${at}.${k}`); } };
  expect(Object.keys(TOOLS).length).toBeGreaterThan(100);
  for (const [id, t] of Object.entries(TOOLS)) walk(await asSchema(t.input as never).jsonSchema, id);
  expect(bad).toEqual([]);
});
