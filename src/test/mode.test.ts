import { describe, it, expect } from "vitest";
import { isRouteAllowed, modeIncludes, normaliseMode } from "@/lib/modeConfig";

describe("tier order: Simple < Advanced < Pro", () => {
  it("ranks Pro as the top tier", () => {
    expect(modeIncludes("pro", "advanced")).toBe(true);
    expect(modeIncludes("advanced", "pro")).toBe(false);
    expect(modeIncludes("simple", "advanced")).toBe(false);
  });

  it("gates routes by tier", () => {
    for (const r of ["/items", "/bill", "/items/abc"]) {
      expect(isRouteAllowed(r, "simple")).toBe(false);
      expect(isRouteAllowed(r, "advanced")).toBe(true);
      expect(isRouteAllowed(r, "pro")).toBe(true);
    }
    for (const r of ["/reports", "/cheques"]) {
      expect(isRouteAllowed(r, "advanced")).toBe(false);
      expect(isRouteAllowed(r, "pro")).toBe(true);
    }
    for (const r of ["/", "/day", "/more", "/khata/c/x", "/khata/s/x"]) {
      expect(isRouteAllowed(r, "simple")).toBe(true);
    }
  });

  it("normalises legacy values", () => {
    expect(normaliseMode("kiryana")).toBe("simple");
    expect(normaliseMode("")).toBe("simple");
  });
});
