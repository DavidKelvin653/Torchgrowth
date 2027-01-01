import { describe, expect, it } from "vitest";
import { readPeople } from "@/lib/intake";
import { isMonthDay, monthDayText, readBirthdays } from "@/lib/month-day";
import { startOf } from "@/workflows/convert";
import { dateOnText, isDateOn } from "@/workflows/definition";

describe("birthdays in lists", () => {
  it("reads the usual ways to write a day, and keeps no year", () => expect(readBirthdays(["1990-05-03", "--05-03", "19900503", "--0503", "1990-05-03T00:00:00Z", "3 May", "3rd of May 1990", "May 3, 1990", "3-May-90", "32996", "29 Feb", "31 April", "soon", ""])).toEqual(["05-03", "05-03", "05-03", "05-03", "05-03", "05-03", "05-03", "05-03", "05-03", "05-03", "02-29", null, null, null]));
  it("learns from the whole list which number is the day, and never guesses", () => {
    expect(readBirthdays(["3/5/1990", "25/12/1988"])).toEqual(["05-03", "12-25"]); expect(readBirthdays(["3/5/1990", "12/25/1988"])).toEqual(["03-05", "12-25"]);
    expect(readBirthdays(["3/5/1990", "4/4"])).toEqual([null, "04-04"]); expect(readBirthdays(["3/5", "25/12", "12/25"])).toEqual([null, null, null]);
  });
  it("comes along from phone contacts and a table", () => {
    expect(readPeople("BEGIN:VCARD\nFN:Ada\nTEL:08030000001\nBDAY;VALUE=date:1990-05-03\nEND:VCARD", "NGN")).toMatchObject([{ name: "Ada", birthday: "05-03" }]);
    const l = readPeople("Name,Phone,Date of birth\nAda,08030000001,25/12/1990\nBisi,08030000002,", "NGN"); expect(l[0]).toMatchObject({ birthday: "12-25", check: null }); expect(l[1]).not.toHaveProperty("birthday");
  });
});
describe("a day a workflow starts on", () => {
  it("must exist", () => { for (const s of ["31", "01-01", "02-29", "2027-01-01", "2028-02-29"]) expect(isDateOn(s), s).toBe(true); for (const s of ["32", "0", "02-30", "2027-02-29", "2027-13-01", "1-1", ""]) expect(isDateOn(s), s).toBe(false); expect(isMonthDay("13-01")).toBe(false); });
  it("is told in words, and read from a model's answer or refused", () => {
    expect([dateOnText("01"), dateOnText("12-25"), dateOnText("2027-01-01"), monthDayText("02-09")]).toEqual(["Every month on day 1", "Every year on 25 December", "Once, on 1 January 2027", "9 February"]);
    const f = { kind: "date", time: "09:00", days: [], hours: 0, event: "", date: "01-01" }; expect(startOf(f)).toEqual({ kind: "date", time: "09:00", on: "01-01" }); expect(startOf({ ...f, kind: "schedule" })).toEqual({ kind: "date", time: "09:00", on: "01-01" }); expect(() => startOf({ ...f, date: "Easter" })).toThrow(/not a day/);
  });
});
