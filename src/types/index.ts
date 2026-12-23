export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  notes: string;
  isActive: boolean;
  creditLimit: number;
  cnic: string;
  email: string;
  /** Day (YYYY-MM-DD) the customer promised to pay back. "" / missing = none. */
  promiseDate?: string;
  /** When a payment reminder was last sent (ISO). */
  remindedAt?: string;
  /** Pro: this customer buys at wholesale rates (the bill switches to them). */
  priceList?: "wholesale";
  /** Pro: random key of their read-only balance link ("" / missing = no link). */
  shareToken?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
  address: string;
  notes: string;
  isActive: boolean;
  openingBalance: number;
  /** Day (YYYY-MM-DD) the shop said it would pay this supplier. "" / missing = none. */
  promiseDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  name: string;
  category: string;
  sku: string;
  price: number;
  costPrice: number;
  /**
   * Current stock. NOTE: on stored records this is legacy/compat only — the
   * real current stock is COMPUTED (see src/data/inventory.ts). Objects
   * returned by getProductsWithStock()/useProducts() have it filled in.
   */
  stock: number;
  /** Stock when the product was added (or when stock tracking was migrated). */
  openingStock?: number;
  unit: string;
  minStock: number;
  isActive: boolean;
  /** Product photo from an open product database (https link), when known. */
  imageUrl?: string;
  /** Pro: price for wholesale customers (0 / missing = same as `price`). */
  wholesalePrice?: number;
  /** Pro FBR: the item's PCT (tariff) code, like "2106.9090". */
  pct?: string;
  /** Pro: bigger packs it is also sold in ("Carton" = 12 pcs at Rs 1,400). */
  packs?: Pack[];
  /** Pro: follow batches with expiry dates (medicines) or one code per piece (IMEI). */
  track?: "expiry" | "serial";
  /** Pro: the supplier it is usually bought from (reorder list). */
  supplierId?: string;
  /** Pro: when it was last put on an order to the supplier (ISO). */
  orderedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** A bigger pack of a product: `qty` base units for `price` (and its own barcode). */
export interface Pack {
  name: string;
  qty: number;
  price: number;
  sku?: string;
}

/**
 * Pro: one delivery of a medicine (or any dated item): its batch number,
 * expiry and how many came. What is left of each batch is worked out from
 * the item's stock, oldest expiry sold first (see data/batches.ts).
 */
export interface Batch {
  id: string;
  productId: string;
  batchNo: string;
  /** YYYY-MM-DD */
  expiry: string;
  qty: number;
  /** Removed from the shelf as expired/damaged (its stock was taken out). */
  writtenOff?: boolean;
  createdAt: string;
  updatedAt?: string;
}

/** Pro: one piece with its own code — a phone's IMEI, a serial number. */
export interface Serial {
  id: string;
  productId: string;
  code: string;
  note: string;
  createdAt: string;
  updatedAt?: string;
}

export type TransactionType =
  | "credit"
  | "payment"
  | "sale"
  | "purchase"
  | "supplier_payment"
  /** Goods a customer brought back: stock returns; money goes back in cash/wallet/bank, or off their khata. */
  | "return";

/**
 * One product line on a sale / udhar / purchase.
 * Name and prices are copied at the time of the entry so receipts and profit
 * reports stay correct even if the product is later edited or deleted.
 */
export interface TxnItem {
  productId: string;
  name: string;
  qty: number;
  unitPrice: number;
  /** Cost price per unit at time of sale (for profit). 0 if unknown. */
  costPrice: number;
  unit?: string;
  /** Pro: sold as a pack — `qty` counts packs of `perPack` base units each. */
  pack?: string;
  perPack?: number;
  /** Pro: the IMEI / serial codes of the pieces on this line. */
  serials?: string[];
  /** Pro: batch number and expiry (YYYY-MM-DD) of what was sold (medicines). */
  batch?: string;
  exp?: string;
}

export type PaymentMethod = "cash" | "cheque" | "bank" | "wallet";

export interface Transaction {
  id: string;
  /** Customer id for credit/payment (and optionally sale). "" when none. */
  customerId: string;
  supplierId?: string;
  partyType?: "customer" | "supplier";
  type: TransactionType;
  /** Final amount (after discount and tax). Always > 0. */
  amount: number;
  description: string;
  /** When the entry happened (ISO timestamp, user-chosen day). */
  date: string;
  /** Product lines. Stock is moved per item and reversed on delete. */
  items?: TxnItem[];
  discount?: number;
  tax?: number;
  receiptNo?: string;
  /**
   * How money moved. Missing = cash (drawer). Cheque/bank/wallet payments
   * change balances but are not counted as cash in the daily close.
   */
  method?: PaymentMethod;
  /**
   * Old dues written when a customer was added. Counts in the balance but is
   * not "udhar given" on the day it was typed in (Roznamcha, reports).
   */
  opening?: boolean;
  /** Return only: the refund was taken off the customer's khata instead of paid out. */
  toKhata?: boolean;
  /** Return only: receipt number of the bill the goods came from. */
  returnOf?: string;
  /** Legacy single-product fields (pre-v7 data). Still honoured for stock reversal. */
  productId?: string;
  quantity?: number;
  /** Set when the shop changed the entry after writing it (amount, note, day or method). */
  editedAt?: string;
  /** Pro FBR: the fiscal invoice number FBR gave this bill. */
  fbrNo?: string;
  /** Staff id of who wrote it (missing = the owner). */
  by?: string;
  /** Pro branches: the branch it happened at (none = main branch). */
  branchId?: string;
  createdAt: string;
  updatedAt?: string;
}

/**
 * Pro: another branch (outlet) of the same shop. The first shop is the main
 * branch and has no record; entries without `branchId` belong to it.
 */
export interface Branch {
  id: string;
  name: string;
  address?: string;
  phone?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

/** One person in a committee (BC). */
export interface CommitteeMember {
  id: string;
  name: string;
  phone?: string;
}

/**
 * A committee (BC): every member pays `amount` each month and one member, in
 * `members` order, gets the whole pot that month. Month 0 is `startMonth`.
 */
export interface Committee {
  id: string;
  name: string;
  /** Each member pays this every month. */
  amount: number;
  /** "YYYY-MM": the month of the first turn. */
  startMonth: string;
  /** In turn order. */
  members: CommitteeMember[];
  /** Month index ("0", "1", …) → ids of members who have paid that month. */
  paid: Record<string, string[]>;
  /** "monthIndex:memberId" → the day it was paid (YYYY-MM-DD). */
  paidAt?: Record<string, string>;
  /** Month index → when the pot was handed over. */
  given: Record<string, string>;
  notes?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

/** Pro: a person who works in the shop, with a role and their own PIN. */
export interface Staff {
  id: string;
  name: string;
  /** cashier: sells and writes khata entries only. manager: everything except settings, staff and backups. */
  role: "cashier" | "manager";
  /** PBKDF2-SHA256 of the 4-digit PIN with pinSalt (hex). The PIN itself is never stored. */
  pinHash: string;
  pinSalt: string;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface Expense {
  id: string;
  date: string;
  category: string;
  amount: number;
  note: string;
  /** How it was paid. Missing = cash from the galla; wallet/bank never touch the galla. */
  method?: "cash" | "bank" | "wallet";
  /** Staff id of who wrote it (missing = the owner). */
  by?: string;
  branchId?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface FbrConfig {
  enabled: boolean;
  /** "sandbox" while testing with FBR, "live" once FBR has approved the POS. */
  env: "sandbox" | "live";
  /** How bills reach FBR: straight to FBR's server, or the IMS fiscal component on a computer. */
  via: "cloud" | "local";
  /** POS ID that FBR issued for this counter. */
  posId: string;
  /** Security token FBR gave with the POS ID (kept on this phone only). */
  token: string;
  /** PCT code for items that have none of their own. */
  pct: string;
  /** Sales tax already inside the prices (%), used when no tax is added on the bill. */
  inclusiveRate: number;
}

export interface Settings {
  id: string;
  currency: string;
  shopName: string;
  ownerName: string;
  phone: string;
  address: string;
  autoBackup: boolean;
  darkMode: boolean;
  language: "en" | "ur";
  taxRate: number;
  receiptFooter: string;
  /**
   * Persisted mode value.
   * "kiryana" is kept in the union for IndexedDB backward compatibility —
   * existing rows written by v1 will have "kiryana" stored. At runtime,
   * normaliseMode() in modeConfig.ts converts it to "simple" before use.
   * New writes always use "simple" | "pro" | "advanced".
   */
  shopType: "simple" | "pro" | "advanced" | "kiryana" | "";
  printerWidth: "58mm" | "80mm";
  pinEnabled: boolean;
  pinCode: string;
  /** ISO time of the last backup file export (used for backup reminders). */
  lastExportAt?: string;
  /** Daily backup file in Documents/Bahi (Android app). Off only when false. */
  fileBackup?: boolean;
  /**
   * Meaning of shopType. Missing/1 = old order (simple < pro < advanced);
   * 2 = current order (simple < advanced < pro). See migrateModeScheme().
   */
  modeScheme?: number;
  /**
   * How customers can pay the shop (JazzCash / Easypaisa / Raast / bank
   * account). Added to payment reminders and receipts.
   */
  paymentInfo?: string;
  /** ISO time the shop's shared details (PROFILE_KEYS) last changed on this phone or came from the cloud. */
  profileAt?: string;
  /** ISO time a "forgot app-lock PIN" reset was requested (see LOCK_RESET_DELAY_MS). */
  lockResetRequestedAt?: string;
  /**
   * Shared product list (signed-in shops only). What this shop calls a
   * barcode is shared unless turned off; its sale and purchase prices only
   * if turned on. Nothing else about the shop is shared.
   */
  shareNames?: boolean;
  sharePrices?: boolean;
  shareCosts?: boolean;
  /**
   * Labels printed by the shop's weighing scale (EAN-13 starting with 2):
   * the 5-digit value is the weight in grams, or the price in rupees.
   */
  scaleLabels?: "off" | "weight" | "price" | "price2";
  /** Pro: phone reminders for cheques (default on). */
  chequeReminders?: boolean;
  /** Pro: how many days before a cheque's date to remind (0–7, default 1). */
  chequeRemindDays?: number;
  /** Pro: send every bill to FBR's POS system for a fiscal invoice number (this phone only). */
  fbr?: FbrConfig;
  /** Pro, this phone only: staff sign in with their own PIN and get only what their role allows. */
  staffMode?: boolean;
  /** Advanced/Pro: the shop's logo for bills, a small black-and-white PNG (data URL). */
  logo?: string;
  /** Pro: tax numbers printed on bills. */
  ntn?: string;
  strn?: string;
  /** Pro branches: the branch this phone works at (none = main). This phone only. */
  branchId?: string;
  /** Hour of the day reminders ring (5–22, default 9). */
  remindHour?: number;
}

export type KistFrequency = "weekly" | "biweekly" | "monthly";
export type KistStatus = "active" | "completed" | "cancelled";

export interface KistPlan {
  id: string;
  customerId: string;
  totalAmount: number;
  installmentAmount: number;
  totalInstallments: number;
  paidInstallments: number;
  frequency: KistFrequency;
  startDate: string;
  description: string;
  status: KistStatus;
  createdAt: string;
  updatedAt?: string;
}

export interface KistInstallment {
  id: string;
  kistPlanId: string;
  customerId: string;
  installmentNumber: number;
  dueDate: string;
  amount: number;
  isPaid: boolean;
  paidDate?: string;
  transactionId?: string;
  createdAt: string;
  updatedAt?: string;
}

export type ChequeStatus =
  | "pending"
  | "deposited"
  | "cleared"
  | "bounced"
  | "cancelled";
export type ChequeType = "received" | "issued";

export interface Cheque {
  id: string;
  type: ChequeType;
  partyName: string;
  partyId?: string;
  partyType?: "customer" | "supplier" | "other";
  amount: number;
  chequeNo: string;
  bankName: string;
  chequeDate: string;
  status: ChequeStatus;
  notes: string;
  clearedTransactionId?: string;
  /** When the cheque was marked cleared. */
  clearedAt?: string;
  /** How many times it bounced, and when last. */
  bounces?: number;
  bouncedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DailySummary {
  date: string;
  cashSales: number;
  creditGiven: number;
  paymentsReceived: number;
  purchases: number;
  supplierPayments: number;
  /** Part of sales + payments received by cheque/bank/wallet — never in the drawer. */
  nonCashReceived: number;
  /** Part of supplier payments made by cheque/bank/wallet — never left the drawer. */
  nonCashPaid: number;
  /** Part of cashSales paid by wallet/bank/cheque (shown apart from cash sales). */
  nonCashSales: number;
  /** Refunds for returned goods paid out of the drawer. */
  cashReturns: number;
  /** All returns of the day (cash, wallet/bank and taken off khata). */
  returnsTotal: number;
  returnCount: number;
  expenses: number;
  salesCount: number;
  creditCount: number;
  paymentCount: number;
  purchaseCount: number;
  supplierPaymentCount: number;
  expenseCount: number;
  /** Part of expenses paid by wallet/bank (not from the galla). */
  nonCashExpenses: number;
}

/** A deleted item kept in the Recycle Bin so it can be restored. */
export interface TrashEntry {
  id: string;
  kind: "customer" | "supplier" | "product" | "transaction" | "expense" | "cheque" | "kist" | "cash" | "batch" | "serial" | "staff" | "branch" | "committee";
  label: string;
  deletedAt: string;
  /** Every record removed by the delete, so restore puts all of them back. */
  records: { table: string; data: Record<string, unknown> }[];
}

/**
 * The galla on one day: the cash it started with and, once counted, what was
 * really in it. `id` is the local date (YYYY-MM-DD); another branch's galla
 * has its id after it ("YYYY-MM-DD__branchId").
 */
export interface DayCash {
  id: string;
  opening?: number;
  counted?: number;
  /** What the galla should have held when it was counted (so later entries don't change the short/over). */
  countedExpected?: number;
  countedAt?: string;
  /** The notes counted, e.g. "5000x2,1000x3,coins=120". */
  countNotes?: string;
  createdAt: string;
  updatedAt?: string;
}

/**
 * Cash put into or taken out of the galla that is not a sale or an expense:
 * taken home, deposited in the bank, change brought from home.
 */
export interface CashMove {
  id: string;
  date: string;
  direction: "in" | "out";
  amount: number;
  note: string;
  branchId?: string;
  createdAt: string;
  updatedAt?: string;
}

/** Manual stock change (count correction, damage, received without a bill…). */
export interface StockAdjustment {
  id: string;
  productId: string;
  /** + adds stock, − removes stock */
  delta: number;
  /**
   * Set by a stock count: the exact quantity counted at `date`. Stock is then
   * this number plus whatever moved after it, so two phones counting the same
   * shelf can't add their differences twice. `delta` is still stored for
   * older app versions.
   */
  setTo?: number;
  reason: string;
  date: string;
  /** Pro branches: the branch whose stock changed (none = main). */
  branchId?: string;
  /** Pro branches: both halves of a stock transfer share this id. */
  transferId?: string;
  createdAt: string;
  updatedAt?: string;
}
