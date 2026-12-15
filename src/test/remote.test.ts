import { describe, it, expect } from "vitest";
import {
  db,
  addCustomer,
  updateCustomer,
  applyRemoteDocs,
  linkDevice,
  AccountMismatchError,
  listTrash,
  getCursor,
  setCursor,
} from "@/lib/db";

const newCustomer = (name: string) =>
  addCustomer({ name, phone: "", address: "", notes: "", isActive: true, creditLimit: 0, cnic: "", email: "" });

describe("applying cloud changes", () => {
  it("never overwrites a record with a pending local change", async () => {
    await linkDevice("u1");
    const c = await newCustomer("Local edit");
    const res = await applyRemoteDocs(
      "customers",
      [{ id: c.id, deleted: false, data: { ...c, name: "Remote edit", updatedAt: "2999-01-01" } }],
      "incremental",
    );
    expect(res.skippedPending).toEqual([c.id]);
    expect((await db.customers.get(c.id))?.name).toBe("Local edit");
  });

  it("applies remote edits and deletes in incremental mode", async () => {
    const c = await newCustomer("Old"); // not linked → no pending outbox row
    await applyRemoteDocs("customers", [{ id: c.id, deleted: false, data: { ...c, name: "New" } }], "incremental");
    expect((await db.customers.get(c.id))?.name).toBe("New");
    await applyRemoteDocs("customers", [{ id: c.id, deleted: true, data: {} }], "incremental");
    expect(await db.customers.get(c.id)).toBeUndefined();
  });

  it("full reconcile: newer side wins, local-only records are uploaded, remote deletes go to the bin", async () => {
    const keep = await newCustomer("Newer locally");
    await updateCustomer(keep.id, { notes: "edited" });
    const localOnly = await newCustomer("Only on this phone");
    const deletedElsewhere = await newCustomer("Deleted on other phone");
    await linkDevice("u1");

    const res = await applyRemoteDocs(
      "customers",
      [
        { id: keep.id, deleted: false, data: { ...keep, name: "Older remote", updatedAt: "2000-01-01T00:00:00Z" } },
        { id: deletedElsewhere.id, deleted: true, data: {} },
        { id: "remote-only", deleted: false, data: { id: "remote-only", name: "From cloud", isActive: true, updatedAt: "2024-01-01" } },
      ],
      "full",
    );

    expect((await db.customers.get(keep.id))?.name).toBe("Newer locally");
    expect((await db.customers.get("remote-only"))?.name).toBe("From cloud");
    expect(await db.customers.get(deletedElsewhere.id)).toBeUndefined();
    expect((await listTrash()).map((t) => t.label)[0]).toContain("Deleted on other phone");
    expect(res.queuedForUpload).toBe(2); // keep (newer) + localOnly
    const queued = (await db.syncQueue.toArray()).map((q) => q.recordId).sort();
    expect(queued).toEqual([keep.id, localOnly.id].sort());
  });
});

describe("account linking", () => {
  it("refuses to merge two different accounts' data", async () => {
    await linkDevice("account-A");
    await newCustomer("A's customer");
    await expect(linkDevice("account-B")).rejects.toBeInstanceOf(AccountMismatchError);
    expect(await linkDevice("account-A")).toBe("already");
  });

  it("lets an empty device switch accounts and resets sync cursors", async () => {
    await linkDevice("account-A");
    await setCursor("account-B", "customers", 123);
    expect(await linkDevice("account-B")).toBe("linked");
    expect(await getCursor("account-B", "customers")).toBeNull();
  });

  it("cursors only move forward", async () => {
    await setCursor("u", "customers", 100);
    await setCursor("u", "customers", 50);
    expect(await getCursor("u", "customers")).toBe(100);
  });
});
