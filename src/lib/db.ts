/**
 * Public data API. Pages import everything from "@/lib/db"; the
 * implementation lives in src/data/* (one module per domain):
 *
 *   schema.ts        IndexedDB schema + migrations
 *   core.ts          atomic write primitives + cloud outbox + validation
 *   settings.ts      device settings
 *   ledger.ts        balances, profit, day summaries (pure functions)
 *   parties.ts       customers & suppliers
 *   inventory.ts     products & event-sourced stock
 *   transactions.ts  udhar / payments / sales / purchases / expenses
 *   kists.ts         installment plans
 *   cheques.ts       cheques
 *   trash.ts         Recycle Bin
 *   backup.ts        export / import / snapshots / delete-all
 */
export * from "@/data/schema";
export {
  ValidationError,
  onLocalChange,
  writeTx,
  stripUndefined,
  getLinkedUid,
  getMeta,
  setMeta,
} from "@/data/core";
export * from "@/data/settings";
export * from "@/data/ledger";
export * from "@/data/parties";
export * from "@/data/inventory";
export * from "@/data/transactions";
export * from "@/data/kists";
export * from "@/data/cheques";
export * from "@/data/trash";
export * from "@/data/backup";
export * from "@/data/daycash";
export * from "@/data/bills";
export * from "@/data/batches";
export * from "@/data/reorder";
export * from "@/data/share";
export * from "@/data/actor";
export * from "@/data/staff";
export * from "@/data/branches";
export * from "@/data/committees";
export * from "@/data/branchState";
export * from "@/data/khata";
export * from "@/data/galla";
export * from "@/data/remote";
