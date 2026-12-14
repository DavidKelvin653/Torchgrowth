import { describe, expect, it } from "vitest";
import { ProductBase, ProductInput } from "@/app/api/products/route";
import { CampaignBase } from "@/app/api/campaigns/route";

// Regression: zod's .partial() keeps .default() values, which made PATCH requests overwrite unsent fields.
describe("PATCH schemas never inject defaults", () => {
  it("product PATCH with only confirmUrl leaves facts untouched", () => {
    expect(ProductBase.partial().parse({})).toEqual({});
    expect(ProductInput.parse({ name: "X" })).toMatchObject({ approvedFacts: [], approvedDescription: "", kind: "book" });
  });
  it("campaign PATCH with only a name does not reset policy fields", () => {
    expect(CampaignBase.partial().parse({ name: "Renamed" })).toEqual({ name: "Renamed" });
  });
});
