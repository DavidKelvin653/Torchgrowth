import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { preset, PRESETS, readBusiness } from "@/sales/presets";
import { asksToBook, namesItem, readPick, readWhen, readWish, unread } from "@/sales/read";
import { SettingsInput } from "@/sales/setup";
import { matchItems, nextQuestion, type Item } from "@/sales/match";
import { threeTimes } from "@/sales/bookings";

const home = preset("real_estate")!.settings, cars = preset("cars")!.settings, areas = { area: ["Lekki Phase 1", "Victoria Island", "Banana Island"] };
const wish = (t: string, s = home, v: Record<string, string[]> = areas) => readWish(t, s, v);

describe("what the business does", () => {
  it("is read from one sentence, and never guessed", () => {
    for (const [t, id] of [["I run a car dealership in Abuja", "cars"], ["We sell houses and land in Lagos", "real_estate"], ["Barbing salon in Yaba", "beauty"], ["I repair generators", "repairs"], ["Building materials supplier", "manufacturing"], ["a dental clinic", "health"], ["Law firm", "services"], ["I make cakes", "food"], ["Training academy for nurses", "education"], ["we do xylophones", "other"]] as const) expect([t, readBusiness(t).id]).toEqual([t, id]);
  });
  it("has valid defaults for every business, and matches nothing where advice is regulated", () => {
    for (const p of PRESETS) expect(() => SettingsInput.parse(p.settings), p.id).not.toThrow();
    expect(PRESETS.filter((p) => !p.settings.matching).map((p) => p.id)).toEqual(["health", "finance"]);
  });
});

describe("what a customer is looking for", () => {
  it("reads budget, numbers, choices and places", () => {
    expect(wish("I need a 3 bedroom flat in Lekki, max 5m")).toEqual({ max: 500_000_000, currency: null, want: { type: ["Flat"], bedrooms: [3], area: ["lekki"] } });
    expect(wish("2 or 3 bedroom duplex for rent, budget ₦4,500,000")).toEqual({ max: 450_000_000, currency: "NGN", want: { deal: ["For rent"], type: ["Duplex"], bedrooms: [2, 3] } });
    expect(wish("between 2m and 3m on Victoria Island")).toMatchObject({ max: 300_000_000, want: { area: ["victoria island"] } });
    expect(wish("not more than 800k")).toMatchObject({ max: 80_000_000 });
    expect(wish("Automatic Toyota Camry 2015 under 6 million", cars, { make: ["Toyota Camry", "Toyota Corolla", "Honda Accord"] })).toEqual({ max: 600_000_000, currency: null, want: { make: ["toyota camry"], year: [2015], gear: ["Automatic"] } });
  });
  it("never takes a phone number, a date or a count for a price", () => {
    for (const t of ["call 08031234567", "3 bedroom", "I will come at 3pm", "on 5 January", "flat 12"]) expect([t, wish(t)?.max]).toEqual([t, null]);
    expect(wish("above 5m")!.max).toBeNull();
  });
  it("remembers a place that is not saved, and leaves what is NOT wanted to a person", () => {
    expect(wish("2 bedroom in Yaba")!.want).toEqual({ bedrooms: [2], area: ["yaba"] });
    expect(wish("in cash")!.want).toEqual({}); expect(wish("in January")!.want).toEqual({});
    for (const t of ["3 bedroom but not in Lekki", "anything except a duplex", "without a gate"]) expect(wish(t)).toBeNull();
  });
  it("says which words it did not understand", () => {
    expect(unread("I want a Honda SUV under 5m", cars, {})).toEqual(["honda"]); expect(unread("I need a 3 bedroom flat in Lekki", home, areas)).toEqual([]);
    expect(namesItem("I am looking for a car", cars)).toBe(true); expect(namesItem("I am looking for a Honda car", cars)).toBe(false);
  });
});

const item = (id: string, price: number | null, details: Item["details"], x: Partial<Item> = {}): Item => ({ id, name: id, price, currency: "NGN", details, availability: "available", free: null, photos: [], added: new Date(0), changed: new Date(0), ...x });
describe("matching", () => {
  const items = [item("a", 400_000_000, { bedrooms: 3, area: "Lekki Phase 1" }), item("b", 600_000_000, { bedrooms: 3, area: "Lekki" }), item("c", 300_000_000, { bedrooms: 3, area: "Yaba" }), item("d", 200_000_000, { area: "Lekki" }), item("e", 100, { bedrooms: 3, area: "Lekki" }, { availability: "sold" }), item("f", 100, { bedrooms: 3, area: "Lekki" }, { free: 0 }), item("g", null, { bedrooms: 3, area: "Lekki" })];
  it("offers only what fits completely, and names the one thing that differs in the rest", () => {
    const m = matchItems(items, wish("3 bedroom in Lekki under 5m")!, home.fields);
    expect(m.exact.map((i) => i.id)).toEqual(["a"]);
    // A missing detail or price is not known, so it is never a fit; what is sold or out of stock is never shown.
    expect(m.near.map((x) => [x.item.id, x.miss[0]]).sort()).toEqual([["b", "price"], ["c", "area"], ["d", "bedrooms"], ["g", "price"]]);
  });
  it("does not mix currencies, and treats at least and at most as such", () => {
    expect(matchItems(items, { max: 900_000_000, currency: "USD", want: {} }, home.fields).exact).toEqual([]);
    const rooms = preset("hospitality")!.settings.fields, l = [item("two", 1, { sleeps: 2 }), item("four", 1, { sleeps: 4 })]; expect(matchItems(l, { max: null, currency: null, want: { sleeps: [3] } }, rooms).exact.map((i) => i.id)).toEqual(["four"]);
    expect(nextQuestion(home.fields, wish("to rent")!)).toBe("How many bedrooms do you need?");
  });
});

describe("times", () => {
  const now = DateTime.fromISO("2027-01-06T10:00", { zone: "Africa/Lagos" }), when = (t: string) => readWhen(t, now, home.hours); // a Wednesday
  it("reads days and hours, and says when it is not sure", () => {
    expect(when("tomorrow at 3pm")).toEqual({ date: "2027-01-07", minutes: 900, part: null, unsure: false });
    expect(when("Saturday by 11")).toMatchObject({ date: "2027-01-09", minutes: 660, unsure: false }); expect(when("Friday at 3")).toMatchObject({ date: "2027-01-08", minutes: 900 });
    expect(when("5th of February, 14:30")).toMatchObject({ date: "2027-02-05", minutes: 870 }); expect(when("2 January")).toMatchObject({ date: "2028-01-02" });
    expect(when("Good morning, Monday afternoon")).toMatchObject({ date: "2027-01-11", part: "afternoon", minutes: null });
    for (const t of ["next Friday 10am", "Monday or Tuesday", "12/01 at 10am", "10am or 2pm"]) expect([t, when(t).unsure]).toEqual([t, true]);
    expect(when("3 bedroom under 5m")).toEqual({ date: null, minutes: null, part: null, unsure: false });
  });
  it("reads a choice only when every word is known", () => {
    expect(["1", "the second one", "option 3", "I like the first one please", "number two", "the last one", "one"].map((t) => readPick(t, 3))).toEqual([0, 1, 2, 0, 1, 2, 0]);
    for (const t of ["4", "1 or 2", "the red one", "not the first", "yes", ""]) expect([t, readPick(t, 3)]).toEqual([t, null]);
    expect(asksToBook("Can I come and see it?", home)).toBe(true); expect(asksToBook("I want a test drive", cars)).toBe(true); expect(asksToBook("How much is it", home)).toBe(false);
  });
  it("offers three times that leave a choice", () => {
    const d = (s: string) => DateTime.fromISO(s, { zone: "Africa/Lagos" }).toJSDate(), all = ["2027-01-07T09:00", "2027-01-07T10:00", "2027-01-07T14:00", "2027-01-08T09:00", "2027-01-08T14:00"].map(d);
    expect(threeTimes(all, "Africa/Lagos").map(Number)).toEqual([0, 2, 3].map((i) => +all[i]!)); expect(threeTimes(all, "Africa/Lagos", { date: "2027-01-08" }).map(Number)).toEqual([3, 4].map((i) => +all[i]!)); expect(threeTimes(all, "Africa/Lagos", { date: "2027-02-01" })).toEqual([]);
  });
});
