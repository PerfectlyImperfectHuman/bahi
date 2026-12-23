/**
 * schema.ts — IndexedDB schema (Dexie) and table registry.
 *
 * NEVER remove or edit an old this.version(n) block: existing installs upgrade
 * through them. To change the schema add a NEW version at the bottom.
 */
import Dexie, { type Table } from "dexie";
import type {
  Customer,
  Supplier,
  Transaction,
  Settings,
  Product,
  Expense,
  KistPlan,
  KistInstallment,
  Cheque,
  TrashEntry,
  StockAdjustment,
  DayCash,
  CashMove,
  Batch,
  Serial,
  Staff, Branch, Committee } from "@/types";

/** A bill on its way to FBR (local to this phone). */
export interface FbrQueued {
  /** The bill's receipt number (FBR's USIN). */
  id: string;
  payload: Record<string, unknown>;
  status: "pending" | "done" | "failed";
  fbrNo?: string;
  tries: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

/** Tables whose records are synced to the cloud and included in backups. */
export const SYNC_TABLES = [
  "customers",
  "suppliers",
  "transactions",
  "products",
  "expenses",
  "kists",
  "kistInstallments",
  "cheques",
  "stockAdjustments",
  "dayCash",
  "cashMoves",
  "batches",
  "serials",
  "staff",
  "branches",
  "committees",
] as const;

export type SyncableTable = (typeof SYNC_TABLES)[number];

export interface SyncQueueItem {
  id: string; // "{table}__{recordId}"
  table: string;
  recordId: string;
  data: Record<string, unknown>;
  op: "put" | "delete";
  timestamp: number;
  retries: number;
  lastError?: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export interface Snapshot {
  id: string;
  createdAt: string;
  reason: string;
  json: string;
}

/** A saved answer from the product databases, so a barcode is looked up once. */
export interface LookupCacheRow {
  code: string;
  /** When it was fetched (ms). */
  at: number;
  /** The merged result, or null when nobody knew the code. */
  result: unknown;
}

export type AnyRecord = Record<string, unknown> & { id: string };

class ShopDatabase extends Dexie {
  customers!: Table<Customer, string>;
  suppliers!: Table<Supplier, string>;
  transactions!: Table<Transaction, string>;
  settings!: Table<Settings, string>;
  products!: Table<Product, string>;
  expenses!: Table<Expense, string>;
  kists!: Table<KistPlan, string>;
  kistInstallments!: Table<KistInstallment, string>;
  cheques!: Table<Cheque, string>;
  stockAdjustments!: Table<StockAdjustment, string>;
  dayCash!: Table<DayCash, string>;
  cashMoves!: Table<CashMove, string>;
  batches!: Table<Batch, string>;
  serials!: Table<Serial, string>;
  staff!: Table<Staff, string>;
  branches!: Table<Branch, string>;
  committees!: Table<Committee, string>;
  fbrQueue!: Table<FbrQueued, string>;
  syncQueue!: Table<SyncQueueItem, string>;
  trash!: Table<TrashEntry, string>;
  meta!: Table<MetaRow, string>;
  snapshots!: Table<Snapshot, string>;
  lookupCache!: Table<LookupCacheRow, string>;

  constructor(name = "ShopManagementDB") {
    super(name);
    // Old versions MUST stay declared so existing installs upgrade cleanly.
    this.version(2).stores({
      customers: "id, name, phone, isActive, createdAt, cnic",
      transactions: "id, customerId, type, date, createdAt, productId",
      settings: "id",
      products: "id, name, category, sku, isActive",
    });
    this.version(3)
      .stores({
        customers: "id, name, phone, isActive, createdAt, cnic",
        suppliers: "id, name, phone, isActive, createdAt",
        transactions:
          "id, customerId, supplierId, partyType, type, date, createdAt, productId",
        settings: "id",
        products: "id, name, category, sku, isActive",
        expenses: "id, date, category, createdAt",
      })
      .upgrade(async (tx) => {
        await tx
          .table("transactions")
          .toCollection()
          .modify((t) => {
            if (!t.partyType) t.partyType = "customer";
          });
      });
    this.version(4).stores({
      kists: "id, customerId, status, createdAt",
      kistInstallments: "id, kistPlanId, customerId, dueDate, isPaid",
    });
    this.version(5).stores({
      cheques: "id, type, partyId, status, chequeDate, createdAt",
    });
    this.version(6).stores({
      syncQueue: "id, table, timestamp",
    });
    // v7 — recycle bin, key/value meta (sync cursors, linked account), safety snapshots
    this.version(7).stores({
      trash: "id, kind, deletedAt",
      meta: "key",
      snapshots: "id, createdAt",
    });
    // v8 — event-sourced stock. Current stock becomes the opening stock and
    // from now on stock = opening − sold + bought + adjustments.
    this.version(8)
      .stores({
        stockAdjustments: "id, productId, date, createdAt",
      })
      .upgrade(async (tx) => {
        await tx
          .table("products")
          .toCollection()
          .modify((p) => {
            if (p.openingStock === undefined) p.openingStock = Number(p.stock) || 0;
          });
      });
    // v9 — the galla's opening and counted cash per day (was device-only localStorage)
    this.version(9).stores({
      dayCash: "id",
    });
    // v10 — what product databases said about a barcode (this phone only, never synced)
    this.version(10).stores({
      lookupCache: "code, at",
    });
    // v11 — cash put into / taken out of the galla (home, bank)
    this.version(11).stores({
      cashMoves: "id, date, createdAt",
    });
    // v12 — Pro: medicine batches with expiry, IMEI / serial numbers
    this.version(12).stores({
      batches: "id, productId, expiry",
      serials: "id, productId, code",
    });
    // v13 (Pro): staff with roles and their own PINs.
    this.version(13).stores({
      staff: "id",
    });
    // v14 (Pro FBR): bills waiting to be sent to FBR. This phone only, never synced.
    this.version(14).stores({
      fbrQueue: "id, status, createdAt",
      transactions: "id, customerId, supplierId, partyType, type, date, createdAt, productId, receiptNo",
    });
    // v15 (Pro branches): the shop's other branches.
    this.version(15).stores({
      branches: "id",
    });
    // v16: committees (BC) the shopkeeper runs.
    this.version(16).stores({
      committees: "id",
    });
  }
}

export const db = new ShopDatabase();
export type { ShopDatabase };
