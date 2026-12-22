import { describe, expect, it } from "vitest";
import { fold, latin, nameSimilarity, phoneHit, searchList, searchScore, soundKey } from "@/lib/textMatch";

describe("text: one form for many spellings", () => {
  it("folds digits, diacritics and Arabic letter forms", () => {
    expect(fold("۱۲۰۰")).toBe("1200");
    expect(fold("عَلِیّ")).toBe("علی");
    expect(fold("علي")).toBe("علی");
    expect(fold("Café")).toBe("cafe");
  });
  it("writes Urdu in Latin letters", () => {
    expect(latin("علی")).toBe("ali");
    expect(latin("وسیم")).toBe("wsim");
    expect(latin("عائشہ")).toBe("aaisha");
  });
  it.each([
    ["محمد", "Muhammad", "Mohammed"],
    ["وسیم", "Waseem", "Wasim"],
    ["یاسر", "Yasir", "Yaser"],
    ["عمران", "Imran", "Imraan"],
    ["عثمان", "Usman", "Osman"],
    ["رحمان", "Rehman", "Rahman"],
    ["خالد", "Khalid", "Khaled"],
    ["چوہدری", "Chaudhry", "Chaudhary"],
  ])("%s = %s = %s by sound", (a, b, c) => {
    expect(soundKey(a)).toBe(soundKey(b));
    expect(soundKey(b)).toBe(soundKey(c));
  });
});

describe("text: names", () => {
  it("first name alone matches, a different surname does not tie", () => {
    expect(nameSimilarity("Ali", "Ali Khan")).toBeGreaterThan(0.9);
    expect(nameSimilarity("Ali Khan", "Ali Raza")).toBeLessThan(nameSimilarity("Ali Khan", "Ali Khan"));
    expect(nameSimilarity("Ali", "Ali Khan")).toBeGreaterThan(nameSimilarity("Ali", "Aleem"));
  });
  it("respect words and short forms do not matter", () => {
    expect(nameSimilarity("Ali bhai", "Ali")).toBe(1);
    expect(nameSimilarity("Mohd Aslam", "Muhammad Aslam")).toBe(1);
    expect(nameSimilarity("شاہد صاحب", "Shahid")).toBeGreaterThan(0.9);
  });
  it("unrelated names score low", () => {
    expect(nameSimilarity("zzz", "Aslam")).toBeLessThan(0.5);
  });
});

describe("text: search boxes", () => {
  const items = ["Surf Excel 1kg", "Sugar 1kg", "چینی", "Tapal Danedar", "Daal Chana", "Super Biscuit", "Lipton Tea"];
  const find = (q: string) => searchList(items, q, (x) => x);
  it("ranks start > word > inside", () => {
    expect(find("su")).toEqual(["Surf Excel 1kg", "Sugar 1kg", "Super Biscuit"]);
    expect(find("tea")[0]).toBe("Lipton Tea");
  });
  it("forgives spelling slips", () => {
    expect(find("sugr")[0]).toBe("Sugar 1kg");
    expect(find("exel")[0]).toBe("Surf Excel 1kg");
    expect(find("dal")[0]).toBe("Daal Chana");
  });
  it("finds across Urdu and Roman", () => {
    expect(find("cheeni")).toContain("چینی");
    expect(searchScore("علی", "Ali Khan")).toBeGreaterThan(0);
    expect(searchScore("ali", "علی رضا")).toBeGreaterThan(0);
  });
  it("does not invent matches", () => {
    expect(find("xyz")).toEqual([]);
    expect(find("zinc")).toEqual([]);
  });
  it("finds phone numbers by their digits", () => {
    expect(phoneHit("0300-1234567", "1234")).toBe(true);
    expect(phoneHit("0300-1234567", "12")).toBe(false);
    expect(phoneHit("0300-1234567", "۱۲۳۴")).toBe(true);
  });
});
