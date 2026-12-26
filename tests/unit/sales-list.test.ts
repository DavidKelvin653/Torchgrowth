import { describe, expect, it } from "vitest";
import { cellOf, exampleList, readList, statusOf } from "@/sales/list";
import { preset, PRESETS } from "@/sales/presets";

const of = (id: string) => preset(id)!.settings, short = (r: ReturnType<typeof readList>) => r.rows.map((x) => [x.name, x.price && x.price / 100, x.details, x.availability, x.notes.length]);
describe("a table with column names", () => {
  it("matches property columns under a title, reads what is clear and says what is not", () => {
    const r = readList('My listings 2026,,,,,,,\nProperty,Asking price,Beds,Location,Type,Rent or sale,Status,Agent phone\nAdmiralty flat,"₦4,500,000",3 bedrooms,Lekki Phase 1,Apartment,for rent,Available,0803 000 0000\nYaba flat,2.5m,two,Yaba,Penthouse,rent,Rented out,\nLand,ask,,Epe,plot,sale,maybe,', of("real_estate"));
    expect(short(r)).toEqual([["Admiralty flat", 4_500_000, { bedrooms: "3", area: "Lekki Phase 1", type: "Flat", deal: "For rent" }, "available", 0], ["Yaba flat", 2_500_000, { bedrooms: "2", area: "Yaba", deal: "For rent" }, "sold", 1], ["Land", null, { area: "Epe", type: "Land", deal: "For sale" }, null, 2]]);
    expect(r.rows[1]!.notes[0]).toBe("Type: “Penthouse” is not one of your choices"); expect(r.unknown).toEqual([{ at: 7, head: "Agent phone", sample: "0803 000 0000", numbers: false }]);
  });
  it("joins make and model, makes a name when there is none, and uses a column the owner explained", () => {
    const t = "Make\tModel\tYear\tTransmission\tKm\tPrice (NGN)\nToyota\tCamry\t2015\tautomatic\t85,000\t6,500,000\nHonda\tCRV\t15\tauto\t10-20k\t9m";
    const a = readList(t, of("cars")); expect(short(a)).toEqual([["Toyota Camry, 2015, 85000 km", 6_500_000, { make: "Toyota Camry", year: "2015", mileage: "85000" }, null, 0], ["Honda CRV", 9_000_000, { make: "Honda CRV" }, null, 2]]); expect(a.unknown.map((c) => c.head)).toEqual(["Transmission"]); expect(a.rows[0]!.currency).toBe("NGN");
    const b = readList(t, of("cars"), { 3: "gear" }); expect(b.rows[0]!.details.gear).toBe("Automatic"); expect(b.unknown).toEqual([]); expect(readList(t, of("cars"), { 3: "" }).unknown).toEqual([]);
  });
  it("keeps sizes of one item together where people order in the chat, and as details where nothing repeats", () => {
    expect(readList("Item,Colour,Size,Price,Qty\nGown,Red,M,45000,3\nGown,Blue,L,45000,2", of("fashion")).rows).toMatchObject([{ name: "Gown", option: "Red, M", quantity: 3, details: {} }, { option: "Blue, L", quantity: 2 }]);
    expect(readList("Item,Colour,Size,Price\nGown,Red,M,45000\nCap,Blue,L,5000", of("fashion")).rows[0]).toMatchObject({ option: "", details: { colour: "Red", size: "M" } });
  });
  it("notices another currency and a price that looks too low", () => { const r = readList("Name,Price,Bedrooms\nA,₦4.5m,3\nB,$3000,2\nC,4.5,1", of("real_estate")).rows; expect(r.map((x) => x.currency)).toEqual(["NGN", "USD", null]); expect(r[2]!.notes).toEqual(["This price looks very low"]); });
  it("reads its own empty list for every kind of business", () => { for (const p of PRESETS) { const head = exampleList(p.settings).trim(), n = p.settings.fields.length + 3 + (p.settings.orders ? 1 : 0), r = readList(`${head}\nThing,5000${",".repeat(n - 2)}`, p.settings); expect(r.rows, p.id).toMatchObject([{ name: "Thing", price: 500_000, notes: [] }]);
    const full = readList(`${head}\n${["Thing", "5000", ...p.settings.fields.map((f) => (f.type === "choice" ? f.options[0]!.v : f.type === "year" ? "2015" : f.type === "number" ? "4" : "abc")), ...(p.settings.orders ? ["7"] : []), "sold"].join(",")}`, p.settings); expect(full.unknown, p.id).toEqual([]); expect(Object.keys(full.rows[0]!.details).sort(), p.id).toEqual(p.settings.fields.map((f) => f.key).sort()); expect(full.rows[0]!.availability, p.id).toBe("sold"); } });
});
describe("plain lines", () => {
  it.each([
    ["real_estate", "3 bedroom flat for rent in Lekki Phase 1, ₦4.5 million", "3 bedroom flat for rent in Lekki Phase 1", 4_500_000, { bedrooms: "3", area: "Lekki Phase 1", type: "Flat", deal: "For rent" }],
    ["real_estate", "2 bedroom bungalow in Yaba 2,500,000", "2 bedroom bungalow in Yaba", 2_500_000, { bedrooms: "2", area: "Yaba", type: "Bungalow" }],
    ["cars", "Toyota Camry 2015 tokunbo 6,500,000", "Toyota Camry 2015 tokunbo", 6_500_000, { year: "2015", condition: "Foreign used" }],
    ["cars", "Honda Accord 2012", "Honda Accord 2012", null, { year: "2012" }],
    ["events", "Gold package 500 guests 250,000", "Gold package 500 guests", 250_000, { guests: "500" }],
  ] as const)("%s: %s", (id, line, name, price, details) => { const [r] = readList(line, of(id)).rows; expect([r!.name, r!.price && r!.price / 100, r!.details]).toEqual([name, price, details]); });
});
it("reads single cells and states", () => {
  const f = (id: string, key: string) => of(id).fields.find((x) => x.key === key)!;
  expect(cellOf(f("cars", "mileage"), "45k km").v).toBe("45000"); expect(cellOf(f("cars", "year"), "85").note).toContain("not a year"); expect(cellOf(f("cars", "mileage"), "n/a")).toEqual({ v: "" }); expect(cellOf(f("cars", "condition"), "New or tokunbo").note).toBeTruthy();
  expect(["Sold", "under offer", "To let", "not available", "Not sold", "hmm", ""].map(statusOf)).toEqual(["sold", "reserved", "available", "sold", "available", null, null]);
});
