import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase", () => ({ firestore: {} }));
vi.mock("firebase/firestore", () => ({ doc: vi.fn(), getDoc: vi.fn(), setDoc: vi.fn() }));

const { decideProfile } = await import("@/lib/shopProfile");

const T1 = "2026-12-20T10:00:00.000Z";
const T2 = "2026-12-22T10:00:00.000Z";

describe("whose shop details win: this phone or the account", () => {
  it("nothing in the account yet: upload only details someone actually set", () => {
    expect(decideProfile({ shopName: "My Shop", shopType: "" }, null)).toBe("none");
    expect(decideProfile({ shopName: "Madina Store", shopType: "" }, null)).toBe("push");
    expect(decideProfile({ shopName: "My Shop", shopType: "pro" }, null)).toBe("push");
    expect(decideProfile({ shopName: "My Shop", shopType: "", profileAt: T1 }, null)).toBe("push");
  });

  it("a phone getting a shop back takes the account's details", () => {
    expect(decideProfile({ shopName: "My Shop", shopType: "" }, { at: T1 })).toBe("pull");
  });

  it("a NEW phone joining an existing shop never overwrites it, even with newer typing", () => {
    // Typed a name a minute ago (newer than the account's), then signed in.
    expect(decideProfile({ shopName: "Test", shopType: "simple", profileAt: T2 }, { at: T1 }, false)).toBe("pull");
  });

  it("phones already in step: the newer change wins", () => {
    expect(decideProfile({ shopName: "A", shopType: "pro", profileAt: T2 }, { at: T1 }, true)).toBe("push");
    expect(decideProfile({ shopName: "A", shopType: "pro", profileAt: T1 }, { at: T2 }, true)).toBe("pull");
    expect(decideProfile({ shopName: "A", shopType: "pro", profileAt: T1 }, { at: T1 }, true)).toBe("none");
  });
});
