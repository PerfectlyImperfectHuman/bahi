import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetPicks, noteResults, pickKey, rememberPick, withPicks } from "@/lib/searchMemory";
import { searchList } from "@/lib/textMatch";

const items = [
  { id: "a", name: "Hydryllin Syp 120ml" },
  { id: "b", name: "Calpol 120mg Syp" },
  { id: "c", name: "Panadol Tablet" },
];
const find = (q: string) =>
  withPicks(
    searchList(items, q, (x) => x.name),
    q,
    items,
    (x) => x.id,
  ).map((x) => x.id);

describe("search learns the shop's own words", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
    forgetPicks();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("puts the item picked before first, even one the words did not find", () => {
    expect(find("laal wali shishi")).toEqual([]);
    rememberPick("laal wali shishi", "a");
    expect(find("laal wali shishi")[0]).toBe("a");
    expect(find("  Laal  wali SHISHI ")[0]).toBe("a"); // spacing and case do not matter
  });

  it("the most picked wins, and other searches are untouched", () => {
    rememberPick("syp", "b");
    rememberPick("syp", "a");
    rememberPick("syp", "a");
    expect(find("syp").slice(0, 2)).toEqual(["a", "b"]);
    expect(find("panadol")[0]).toBe("c");
  });

  it("words that found nothing learn the item picked right after with other words", () => {
    noteResults("bachon ki dawai laal", 0);
    noteResults("bachon ki dawai", 0); // deleting: shorter words do not replace it
    noteResults("hydryllin", 1);
    rememberPick("hydryllin", "a");
    expect(find("bachon ki dawai laal")[0]).toBe("a");
  });

  it("ignores items that were deleted", () => {
    rememberPick("x item", "gone");
    expect(withPicks([], "x item", items, (x) => x.id)).toEqual([]);
  });

  it("folds Urdu letter forms", () => {
    expect(pickKey("كھانسی")).toBe(pickKey("کھانسی"));
  });
});
