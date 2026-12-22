import { describe, expect, it, vi } from "vitest";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false, getPlatform: () => "web" }, registerPlugin: () => ({}) }));

import { pickWriteTarget } from "@/lib/print/bt";

describe("finding the printer's channel", () => {
  it("skips the phone's own name and info services", () => {
    const list = [
      { service: "00001800-0000-1000-8000-00805f9b34fb", char: "00002a00-0000-1000-8000-00805f9b34fb" },
      { service: "0000180a-0000-1000-8000-00805f9b34fb", char: "00002a29-0000-1000-8000-00805f9b34fb" },
      { service: "0000ff00-0000-1000-8000-00805f9b34fb", char: "0000ff02-0000-1000-8000-00805f9b34fb" },
    ];
    expect(pickWriteTarget(list)?.char).toBe("0000ff02-0000-1000-8000-00805f9b34fb");
  });
  it("prefers a known printer channel over an unknown one listed first", () => {
    const list = [
      { service: "12345678-0000-1000-8000-00805f9b34fb", char: "aaaa0001-0000-1000-8000-00805f9b34fb" },
      { service: "000018f0-0000-1000-8000-00805f9b34fb", char: "00002af1-0000-1000-8000-00805f9b34fb" },
    ];
    expect(pickWriteTarget(list)?.char).toBe("00002af1-0000-1000-8000-00805f9b34fb");
  });
  it("still uses an unknown channel when it is the only one", () => {
    const one = [{ service: "12345678-0000-1000-8000-00805f9b34fb", char: "aaaa0001-0000-1000-8000-00805f9b34fb" }];
    expect(pickWriteTarget(one)).toBe(one[0]);
    expect(pickWriteTarget([])).toBeUndefined();
  });
});
