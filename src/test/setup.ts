import "fake-indexeddb/auto";
import { beforeEach } from "vitest";
import { db } from "@/data/schema";

// Fresh, empty database for every test.
beforeEach(async () => {
  db.close();
  await db.delete();
  await db.open();
});
