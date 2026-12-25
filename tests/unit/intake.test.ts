import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { itemOf, phoneOf, readItems, readPeople, readXlsx } from "@/lib/intake";

describe("a price list as people write it", () => {
  const read = (l: string) => { const i = itemOf(l); return i && [i.name, i.price === null ? null : i.price / 100, i.quantity]; };
  it.each([
    ["Ankara gown 45,000", ["Ankara gown", 45000, null]], ["1. Senator wear - ₦60k", ["Senator wear", 60000, null]], ["• Aso ebi blouse: N28,000", ["Aso ebi blouse", 28000, null]],
    ["Fila cap = 7500 naira (5 pcs)", ["Fila cap", 7500, 5]], ["Agbada set 1.5m", ["Agbada set", 1500000, null]], ["₦12,500 Head tie", ["Head tie", 12500, null]],
    ["Lace 5 yards 35000", ["Lace 5 yards", 35000, null]], ["Perfume 100ml ₦9,000", ["Perfume 100ml", 9000, null]], ["Gown size 14, 18,500", ["Gown size 14", 18500, null]], ["Bag 12000 x3", ["Bag", 12000, 3]], ["Shirt #4,500/=", ["Shirt", 4500, null]],
  ])("reads %s", (line, want) => expect(read(line)).toEqual(want));
  it.each(["Gown 20k-25k", "Gown 20-25k", "Gown 20,000 or 25,000 with lining", "Custom suit, ask for price"])("never guesses the price in %s", (l) => { const i = itemOf(l)!; expect(i.price).toBeNull(); expect(i.check).toBeTruthy(); expect(i.line).toBe(l); });
  it("leaves out headings, empty lines and phone numbers", () => expect(readItems("PRICE LIST:\n\nGown 45,000\nCall 08030000000\n---").map((i) => [i.name, i.price])).toEqual([["Gown", 4_500_000], ["Call 08030000000", null]]));
  it("reads CSV with quotes and Excel with sizes and colours", async () => {
    expect(readItems('Product,Price,Stock\n"Gown, long","45,000",4\nCap,₦2.5k,\nBelt,ask,two')).toMatchObject([{ name: "Gown, long", price: 4_500_000, quantity: 4, check: null }, { name: "Cap", price: 250_000, quantity: null }, { name: "Belt", price: null, check: "No clear price" }]);
    const f = fs.readFileSync("tests/fixtures/prices.xlsx"), text = await readXlsx(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer);
    expect(readItems(text)).toMatchObject([{ name: "Ankara gown", option: "Red & gold, M", price: 4_500_000, quantity: 3 }, { name: "Fila cap", price: 750_050 }, { name: "Lace", price: null }]);
    await expect(readXlsx(new TextEncoder().encode("this is not a spreadsheet at all").buffer as ArrayBuffer)).rejects.toThrow(/could not be read/);
  });
});
describe("customers", () => {
  it.each([["0803 000 0001", "NGN", "+2348030000001"], ["8030000001", "NGN", "+2348030000001"], ["+234 (0) 803-000-0001", "NGN", "+2348030000001"], ["2348030000001", "NGN", "+2348030000001"], ["00447700900123", "NGN", "+447700900123"], ["024 123 4567", "GHS", "+233241234567"], ["0803 000", "NGN", null], ["12345", "NGN", null]])("%s in %s", (raw, cur, want) => expect(phoneOf(raw, cur)).toBe(want));
  it("reads lines, Google contacts and phone contact files, and drops repeats", () => {
    expect(readPeople("Kemi Ojo 0803 000 0001\nKemi again, 08030000001\nTunde - tunde@x.com\nNobody 0803", "NGN").map((p) => [p.name, p.phone, p.email, Boolean(p.check)])).toEqual([["Kemi Ojo", "+2348030000001", null, false], ["Tunde", null, "tunde@x.com", false], ["Nobody 0803", null, null, true]]);
    expect(readPeople("First Name,Last Name,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value\nAda,Obi,,Mobile,0805 111 2222 ::: 0807 000 0000", "NGN")).toMatchObject([{ name: "Ada Obi", phone: "+2348051112222" }]);
    expect(readPeople("BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ad=C3=A9;Bola;;;\r\nTEL;CELL:+234 803 000 0009\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Chi\\, Tailor\r\nitem1.TEL;type=CELL:08030000010\r\nEND:VCARD", "NGN")).toMatchObject([{ name: "Bola Adé", phone: "+2348030000009" }, { name: "Chi, Tailor", phone: "+2348030000010" }]);
  });
});
