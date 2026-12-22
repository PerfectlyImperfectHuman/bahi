import { describe, expect, it } from "vitest";
import { matchNames, nameKey, parseVoice, wordsToNumber } from "@/lib/voice/parse";

describe("voice: numbers", () => {
  it.each([
    [["500"], 500],
    [["paanch", "sau"], 500],
    [["dhai", "hazar"], 2500],
    [["dedh", "sau"], 150],
    [["sawa", "sau"], 125],
    [["paune", "do", "sau"], 175],
    [["do", "lakh", "pachas", "hazar"], 250000],
    [["ڈیڑھ", "ہزار"], 1500],
    [["پانچ", "سو"], 500],
    [["بارہ", "سو"], 1200],
    [["one", "thousand", "two", "hundred"], 1200],
    [["ek", "hazar", "paanch", "sau"], 1500],
  ])("%j → %d", (w, n) => expect(wordsToNumber(w)).toBe(n));
});

describe("voice: sentences", () => {
  it.each([
    ["Ali ko 500 udhar", "ali", 500, "credit"],
    ["ali ko 500 rupay diye", "ali", 500, "credit"],
    ["Ali ne 500 jama karaye", "ali", 500, "payment"],
    ["Ali ne 500 diye", "ali", 500, "payment"],
    ["علی کو 500 ادھار", "علی", 500, "credit"],
    ["علی کو پانچ سو روپے ادھار دیے", "علی", 500, "credit"],
    ["علی نے ۱۲۰۰ روپے جمع کرائے", "علی", 1200, "payment"],
    ["Bilal paid 1,200", "bilal", 1200, "payment"],
    ["aslam ko dhai hazar diye", "aslam", 2500, "credit"],
    ["Muhammad Aslam 300 udhar", "muhammad aslam", 300, "credit"],
    ["Rehman Sahab se 2000 mile", "rehman sahab", 2000, "payment"],
  ])("%s", (text, name, amount, kind) => {
    const r = parseVoice(text);
    expect(r.name).toBe(name);
    expect(r.amount).toBe(amount);
    expect(r.kind).toBe(kind);
  });
  it("no amount when none was said", () => expect(parseVoice("Ali ko udhar").amount).toBe(0));
});

describe("voice: finding the customer", () => {
  const people = [{ name: "Ali Khan" }, { name: "Aleem" }, { name: "Bilal" }, { name: "علی رضا" }, { name: "Aslam" }];
  it("matches across Urdu and English spelling", () => {
    expect(nameKey("علی")).toBe(nameKey("Ali"));
    expect(matchNames("علی", people)[0].person.name).toMatch(/Ali Khan|علی رضا/);
    expect(matchNames("bilaal", people)[0].person.name).toBe("Bilal");
    expect(matchNames("aslam", people)[0].person.name).toBe("Aslam");
    expect(matchNames("zzz", people)).toEqual([]);
  });
});

it("does not offer unrelated names", () => {
  expect(matchNames("علی", [{ name: "Bilal" }, { name: "Ali Khan" }]).map((m) => m.person.name)).toEqual(["Ali Khan"]);
});
