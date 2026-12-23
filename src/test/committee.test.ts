import { describe, expect, it } from "vitest";
import {
  db,
  addCommittee,
  updateCommittee,
  setCommitteePaid,
  setCommitteeGiven,
  deleteCommittee,
  restoreFromTrash,
  monthIndex,
  monthOf,
  currentMonth,
  stageOf,
  potOf,
  turnOf,
  unpaidIn,
  openPastMonths,
  drawOrder,
} from "@/lib/db";
import { sanitizeRecord } from "@/data/sanitize";
import type { Committee } from "@/types";

const members = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, name: `Member ${i + 1}` }));
const make = (over: Partial<Committee> = {}): Committee => ({
  id: "c1",
  name: "Bazaar BC",
  amount: 10_000,
  startMonth: "2026-11",
  members: members(5),
  paid: {},
  given: {},
  isActive: true,
  createdAt: "2026-11-01T00:00:00.000Z",
  ...over,
});

describe("committee helpers", () => {
  it("counts months from the start month", () => {
    expect(monthIndex("2026-11", "2026-11-30")).toBe(0);
    expect(monthIndex("2026-11", "2027-01-05")).toBe(2);
    expect(monthIndex("2026-11", "2026-09")).toBe(-2);
    expect(monthOf("2026-11", 0)).toBe("2026-11");
    expect(monthOf("2026-11", 2)).toBe("2027-01");
    expect(monthOf("2026-12", 13)).toBe("2028-01");
  });

  it("current month stays inside the committee", () => {
    const c = make();
    expect(currentMonth(c, "2026-10-10")).toBe(0);
    expect(stageOf(c, "2026-10-10")).toBe("upcoming");
    expect(currentMonth(c, "2027-01-10")).toBe(2);
    expect(stageOf(c, "2027-01-10")).toBe("running");
    expect(currentMonth(c, "2028-01-10")).toBe(4);
    expect(stageOf(c, "2028-01-10")).toBe("finished");
  });

  it("pot, turn and unpaid list", () => {
    const c = make({ paid: { "1": ["m0", "m3"] } });
    expect(potOf(c)).toBe(50_000);
    expect(turnOf(c, 1)?.name).toBe("Member 2");
    expect(turnOf(c, 9)).toBeNull();
    expect(unpaidIn(c, 1).map((m) => m.id)).toEqual(["m1", "m2", "m4"]);
    expect(unpaidIn(c, 0)).toHaveLength(5);
  });

  it("finds past months still open", () => {
    const all = members(5).map((m) => m.id);
    const c = make({ paid: { "0": all, "1": all.slice(1) }, given: { "0": "2026-11-20T10:00:00.000Z" } });
    expect(openPastMonths(c, 3)).toEqual([1, 2]);
  });

  it("draw gives every member exactly once", () => {
    const list = members(12);
    for (let i = 0; i < 20; i++) {
      const d = drawOrder(list);
      expect(d).toHaveLength(12);
      expect(new Set(d.map((m) => m.id)).size).toBe(12);
    }
  });
});

describe("committee sanitizer", () => {
  it("keeps a good record", () => {
    const r = sanitizeRecord(
      "committees",
      make({
        paid: { "0": ["m1", "m1", "zz"] },
        paidAt: { "0:m1": "2026-11-03", "0:zz": "2026-11-03", "9:m1": "2026-11-03" },
        given: { "0": "2026-11-20T10:00:00.000Z", "7": "2026-11-20" },
      }),
    );
    expect(r).not.toBeNull();
    expect(r!.paid).toEqual({ "0": ["m1"] });
    expect(r!.paidAt).toEqual({ "0:m1": "2026-11-03" });
    expect(r!.given).toEqual({ "0": "2026-11-20T10:00:00.000Z" });
  });

  it("rejects bad amounts, months and member lists", () => {
    expect(sanitizeRecord("committees", make({ amount: 0 }))).toBeNull();
    expect(sanitizeRecord("committees", make({ amount: -5 }))).toBeNull();
    expect(sanitizeRecord("committees", { ...make(), amount: "x" })).toBeNull();
    expect(sanitizeRecord("committees", make({ startMonth: "2026-13" }))).toBeNull();
    expect(sanitizeRecord("committees", make({ members: members(1) }))).toBeNull();
    expect(sanitizeRecord("committees", { ...make(), members: "Ali" })).toBeNull();
  });

  it("caps members and strings", () => {
    const r = sanitizeRecord(
      "committees",
      make({ name: "x".repeat(500), members: [...members(80), { id: "bad id!", name: "Bad" }].map((m) => ({ ...m, name: m.name + "y".repeat(200) })) }),
    );
    expect((r!.name as string).length).toBe(80);
    const list = r!.members as { name: string }[];
    expect(list).toHaveLength(60);
    expect(list[0].name.length).toBe(80);
  });
});

describe("committee data", () => {
  it("adds, marks paid and given, edits, deletes and restores", async () => {
    const c = await addCommittee({
      name: " Mohalla BC ",
      amount: 5000,
      startMonth: "2026-12",
      members: [{ name: "Ali", phone: "03001234567" }, { name: "Bilal" }, { name: " " }, { name: "Saima" }],
    });
    expect(c.name).toBe("Mohalla BC");
    expect(c.members.map((m) => m.name)).toEqual(["Ali", "Bilal", "Saima"]);
    expect(potOf(c)).toBe(15_000);

    await setCommitteePaid(c.id, 0, c.members[1].id, true, "2026-12-05");
    let cur = (await db.committees.get(c.id))!;
    expect(cur.paid["0"]).toEqual([c.members[1].id]);
    expect(cur.paidAt?.[`0:${c.members[1].id}`]).toBe("2026-12-05");
    await setCommitteePaid(c.id, 0, c.members[1].id, false, "2026-12-05");
    cur = (await db.committees.get(c.id))!;
    expect(cur.paid["0"]).toBeUndefined();
    expect(cur.paidAt?.[`0:${c.members[1].id}`]).toBeUndefined();

    await setCommitteePaid(c.id, 2, c.members[2].id, true, "2027-02-01");
    await setCommitteeGiven(c.id, 0, "2026-12-20T10:00:00.000Z");
    // Removing a member drops their marks and the month that no longer exists.
    await updateCommittee(c.id, { members: cur.members.slice(0, 2) });
    cur = (await db.committees.get(c.id))!;
    expect(cur.members).toHaveLength(2);
    expect(cur.paid["2"]).toBeUndefined();
    expect(cur.given["0"]).toBe("2026-12-20T10:00:00.000Z");

    await expect(addCommittee({ name: "X", amount: 100, startMonth: "2026-12", members: [{ name: "One" }] })).rejects.toThrow();
    await expect(addCommittee({ name: "X", amount: 0, startMonth: "2026-12", members: [{ name: "A" }, { name: "B" }] })).rejects.toThrow();

    await deleteCommittee(c.id);
    expect(await db.committees.get(c.id)).toBeUndefined();
    const bin = await db.trash.toArray();
    expect(bin[0].kind).toBe("committee");
    await restoreFromTrash(bin[0].id);
    expect((await db.committees.get(c.id))?.name).toBe("Mohalla BC");
  });
});

describe("committee level", () => {
  it("shows from Advanced up", async () => {
    const { hasFeature } = await import("@/lib/modeConfig");
    expect(hasFeature("simple", "committee")).toBe(false);
    expect(hasFeature("advanced", "committee")).toBe(true);
    expect(hasFeature("pro", "committee")).toBe(true);
    expect(hasFeature("advanced", "staff")).toBe(false);
  });
});
