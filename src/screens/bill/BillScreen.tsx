import { preloadLogo } from "@/lib/logo";
import { phoneHit, searchList } from "@/lib/textMatch";
import { getPrintPrefs } from "@/lib/print/bt";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCan } from "@/hooks/useActor";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { useMode } from "@/contexts/ModeContext";
import { modeIncludes } from "@/lib/modeConfig";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Minus,
  PenLine,
  Plus,
  Printer,
  ScanLine,
  Search,
  ShoppingBasket,
  Trash2,
  X,
  MessageCircle,
  PackagePlus,
  PauseCircle,
  ReceiptText,
  MoreVertical,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { useTr } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useCustomersWithBalance, useProducts, useSettings } from "@/hooks/useData";
import { useBusy } from "@/hooks/useBusy";
import { beep, gtinKeys, innerGtin, parseGs1, useHardwareScanner } from "@/lib/scan";
import { amountOf } from "@/lib/calc";
import { deleteBill, updateSettings } from "@/lib/db";
import { cn, digitsOnly, formatCurrency, parseNonNegative, roundMoney, shareOnWhatsApp, todayLocal } from "@/lib/utils";
import { TopBar, IconButton } from "@/ui/TopBar";
import { Button } from "@/ui/Button";
import { Money } from "@/ui/Money";
import { Sheet } from "@/ui/Sheet";
import { Scanner, type ScanFeedback } from "@/ui/Scanner";
import { AmountField } from "@/ui/AmountField";
import { inputClass } from "@/ui/Field";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ItemSheet, isOutOfStock, stockText, tracksStock, unitLabel } from "../items/ItemSheet";
import { CustomerPicker } from "./CustomerPicker";
import { PaySheet } from "./PaySheet";
import { ReceiptDoc, receiptText, type ReceiptData } from "./Receipt";
import { BillDetailSheet, BillOptionsSheet, HeldSheet, RecentBillsSheet, ReturnPickSheet } from "./BillSheets";
import { noteResults, rememberPick, withPicks } from "@/lib/searchMemory";
import { addLine, clearDraft, customLine, isCustom, lineFromProduct, loadDraft, loadHeld, readScaleLabel, roundQty, saveDraft, saveHeld, scaleProduct, scaleQty, splitQty, totals, useCustomerUsual, useTopSellers, type CartLine, type HeldBill, type ScaleMode, lineFromPack, lineQtyLabel, priceFor, repriceCart, lineAmount } from "./cart";
import { SerialPickSheet, useSerialsInShop } from "./ProBill";
import { useFeature } from "@/contexts/ModeContext";
import { baseQty, batchesLeft, cleanSerial, db, splitSale } from "@/lib/db";
import { useLiveQuery } from "dexie-react-hooks";
import { Chips } from "@/ui/Segmented";
import type { Batch, Pack, Product, Transaction } from "@/types";

/** Match a scanned code to an item. EAN-13 "0…" and UPC-A are the same code. */
/**
 * Barcodes → items, built once per list. Exact text first; then every
 * spelling of the same GTIN (UPC-A ⇄ EAN-13, UPC-E on small cans, EAN-8,
 * GTIN-14), so a can saved one way is found when read another way.
 */
interface CodeIndex {
  exact: Map<string, Product>;
  lower: Map<string, Product>;
  gtin: Map<string, Product>;
  packs: Map<string, { p: Product; pack: Pack }>;
}
function codeIndex(products: Product[]): CodeIndex {
  const idx: CodeIndex = { exact: new Map(), lower: new Map(), gtin: new Map(), packs: new Map() };
  for (const p of products) {
    if (p.sku) {
      if (!idx.exact.has(p.sku)) idx.exact.set(p.sku, p);
      if (!idx.lower.has(p.sku.toLowerCase())) idx.lower.set(p.sku.toLowerCase(), p);
      for (const k of gtinKeys(p.sku)) if (!idx.gtin.has(k)) idx.gtin.set(k, p);
    }
    for (const pack of p.packs ?? [])
      if (pack.sku) {
        if (!idx.packs.has(pack.sku)) idx.packs.set(pack.sku, { p, pack });
        for (const k of gtinKeys(pack.sku)) if (!idx.packs.has(k)) idx.packs.set(k, { p, pack });
      }
  }
  return idx;
}
/** Units a weighing scale can print a weight for. */
const isWeighed = (unit: string) => unit === "kg" || unit === "g" || unit === "litre" || unit === "ml";

function findByCode(idx: CodeIndex, code: string): Product | undefined {
  const c = code.trim();
  if (!c) return undefined;
  const hit = idx.exact.get(c) ?? idx.lower.get(c.toLowerCase());
  if (hit) return hit;
  for (const k of gtinKeys(c)) {
    const p = idx.gtin.get(k);
    if (p) return p;
  }
  return undefined;
}

/** Pro: a carton's own barcode. */
function findPackByCode(idx: CodeIndex, code: string): { p: Product; pack: Pack } | undefined {
  const c = code.trim();
  if (!c) return undefined;
  return idx.packs.get(c) ?? gtinKeys(c).map((k) => idx.packs.get(k)).find(Boolean);
}

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");

/**
 * Bill / POS. Pick items (tap, search, camera, USB scanner or a weighing
 * scale's sticker), check the cart, then Pay: cash with change, online, or
 * udhar on a khata. Bills can be put on hold, reprinted, repeated, returned
 * or undone. A bill in progress is kept if the app closes.
 */
export default function BillScreen() {
  const tr = useTr();
  const { lang, printerWidth } = useLanguage();
  const { mode } = useMode();
  const [params, setParams] = useSearchParams();
  const productsRaw = useProducts();
  const customers = useCustomersWithBalance();
  const settings = useSettings();
  const top = useTopSellers(12);
  const products = useMemo(() => (productsRaw ?? []).filter((p) => p.isActive !== false), [productsRaw]);
  const advanced = modeIncludes(mode, "advanced");
  const [, run] = useBusy();

  const draft = useRef(loadDraft());
  const [cart, setCart] = useState<CartLine[]>(draft.current?.cart ?? []);
  const [customerId, setCustomerId] = useState(params.get("c") ?? draft.current?.customerId ?? "");
  // Opened from "Udhar diya" on a khata: the bill should go on udhar by default.
  const [startUdhar, setStartUdhar] = useState(params.get("pay") === "udhar");
  const [discount, setDiscount] = useState(draft.current?.discount ?? "");
  const [returning, setReturning] = useState(!!draft.current?.returning);
  const [returnOf, setReturnOf] = useState<string | undefined>(draft.current?.returnOf);
  const canDelete = useCan("delete");
  const pro = useFeature("wholesale");
  const btOn = useFeature("btPrint");
  const fbrOn = useFeature("fbr");
  const [wholesale, setWholesale] = useState(!!draft.current?.wholesale);
  const [serialFor, setSerialFor] = useState<Product | null>(null);
  const serialCodes = useSerialsInShop(pro);
  // Pro: medicine batches, so a sale carries the batch and expiry it came from.
  const batches = useLiveQuery(() => (pro ? db.batches.toArray() : Promise.resolve([] as Batch[])), [pro]);
  const [held, setHeld] = useState<HeldBill[]>(() => loadHeld());
  const [query, setQuery] = useState("");
  const [paying, setPaying] = useState(false);
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [editLine, setEditLine] = useState<CartLine | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [newItem, setNewItem] = useState<{ sku?: string; name?: string } | null>(null);
  const [unknown, setUnknown] = useState<string[]>([]);
  const [done, setDone] = useState<ReceiptData | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [viewBill, setViewBill] = useState<Transaction | null>(null);
  const [returnBill, setReturnBill] = useState<Transaction | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [printDoc, setPrintDoc] = useState<ReceiptData | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // ?c=<id> from a customer page pre-selects them once.
  useEffect(() => {
    if (params.get("c")) setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!done) saveDraft({ cart, customerId, discount, returning: returning || undefined, returnOf, wholesale: wholesale || undefined });
  }, [cart, customerId, discount, done, returning, returnOf, wholesale]);

  // Pro: a wholesale customer switches the bill to wholesale rates (and back).
  const lastCustomer = useRef(customerId);
  useEffect(() => {
    if (!pro || lastCustomer.current === customerId) return;
    lastCustomer.current = customerId;
    const c = customers?.find((x) => x.id === customerId);
    const want = c?.priceList === "wholesale";
    if (want !== wholesale) toggleWholesale(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId, customers, pro]);

  useEffect(() => {
    const clear = () => setPrintDoc(null);
    window.addEventListener("afterprint", clear);
    return () => window.removeEventListener("afterprint", clear);
  }, []);

  const customer = customers?.find((c) => c.id === customerId) ?? null;
  // Sales tax is a Pro setting: below Pro it is never added, even if a rate was saved.
  // A return's prices already carry the bill's discount and tax.
  const taxRate = !returning && modeIncludes(mode, "pro") ? Number(settings?.taxRate) || 0 : 0;
  const t = totals(cart, returning ? 0 : discount, taxRate);
  const qtyInCart = (id: string) => roundQty(cart.filter((l) => l.productId === id).reduce((n, l) => n + baseQty(l), 0));
  const scale: ScaleMode = advanced ? settings?.scaleLabels ?? "off" : "off";

  function flashItem(id: string) {
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? null : f)), 600);
  }
  function toggleWholesale(on = !wholesale) {
    setWholesale(on);
    setCart((c) => repriceCart(c, products, on));
    toast(tr(on ? "wholesale_on" : "wholesale_off"));
  }
  /** Pro: batch + expiry of the stock a sale takes now; warns when it has expired. */
  /**
   * Pro medicines: the sale is taken from batches earliest-expiry first, one bill
   * line per batch (so the bill names the right batch for each strip), and an
   * expired batch is never sold: it is skipped with a note to write it off.
   */
  function byBatch(p: Product, line: CartLine, cart: CartLine[]): CartLine[] {
    if (!pro || p.track !== "expiry" || returning) return [line];
    const mine = (batches ?? []).filter((x) => x.productId === p.id);
    if (!mine.length) return [line];
    const per = line.perPack && line.pack ? line.perPack : 1;
    const taken = new Map<string, number>();
    const left = batchesLeft(p.stock, mine).list;
    for (const l of cart)
      if (l.productId === p.id && l.batch !== undefined) {
        const b = left.find((x) => (x.batchNo || undefined) === l.batch && x.expiry === l.exp);
        if (b) taken.set(b.id, (taken.get(b.id) ?? 0) + baseQty(l));
      }
    const { parts, rest, skippedExpired } = splitSale(p.stock, mine, roundQty(line.qty * per), todayLocal(), taken);
    if (skippedExpired.length)
      toast.error(tr("batch_expired_sale", { name: p.name, batch: skippedExpired.map((b) => b.batchNo || "—").join(", ") }), { id: `exp-${p.id}` });
    if (!parts.length) return [line];
    const out: CartLine[] = parts.map(({ batch, qty }) => ({
      ...line,
      key: `${line.key}~${batch.batchNo || batch.expiry}`,
      qty: per > 1 ? roundQty(qty / per) : qty,
      batch: batch.batchNo || undefined,
      exp: batch.expiry,
    }));
    if (rest > 0) out.push({ ...line, qty: per > 1 ? roundQty(rest / per) : rest });
    return out.filter((l) => l.qty > 0);
  }
  function addLines(p: Product, line: CartLine) {
    setCart((c) => byBatch(p, line, c).reduce(addLine, c));
    flashItem(p.id);
  }
  function add(p: Product, qty = 1) {
    // Pro: a phone is sold by its IMEI — pick which one.
    if (pro && p.track === "serial" && !returning) {
      setSerialFor(p);
      return;
    }
    addLines(p, lineFromProduct(p, qty, pro && wholesale));
  }
  function addPack(p: Product, pack: Pack, qty = 1) {
    addLines(p, lineFromPack(p, pack, qty));
  }
  function addSerials(p: Product, codes: string[]) {
    setCart((c) => {
      const i = c.findIndex((l) => l.key === p.id);
      if (i < 0) return [...c, { ...lineFromProduct(p, codes.length, pro && wholesale), serials: codes }];
      const next = [...c];
      const serials = [...new Set([...(next[i].serials ?? []), ...codes])];
      next[i] = { ...next[i], serials, qty: serials.length };
      return next;
    });
    flashItem(p.id);
  }
  function setQty(key: string, qty: number) {
    const cur = cart.find((l) => l.key === key);
    // An IMEI line grows by picking another phone, and shrinks by dropping the last one.
    if (cur?.serials?.length && qty > 0) {
      if (qty > cur.qty) {
        const p = products.find((x) => x.id === cur.productId);
        if (p) setSerialFor(p);
        return;
      }
      setCart((c) => c.map((l) => (l.key === key ? { ...l, serials: l.serials!.slice(0, qty), qty } : l)));
      return;
    }
    if (qty > 0) {
      setCart((c) => c.map((l) => (l.key === key ? { ...l, qty: roundQty(qty) } : l)));
      return;
    }
    // Removing a line is one mis-tap away on a small screen: offer Undo.
    const at = cart.findIndex((l) => l.key === key);
    const line = cart[at];
    setCart((c) => c.filter((l) => l.key !== key));
    if (line)
      toast(tr("line_removed", { name: line.name }), {
        action: {
          label: tr("undo"),
          onClick: () => setCart((c) => (c.some((l) => l.key === line.key) ? c : [...c.slice(0, at), line, ...c.slice(at)])),
        },
      });
  }

  const codes = useMemo(() => codeIndex(products), [products]);
  // Pro medicines: the same pack (its 2D code's serial) can't go on one bill twice.
  const packSerials = useRef(new Set<string>());
  useEffect(() => {
    if (!cart.length) packSerials.current.clear();
  }, [cart.length]);

  function onCode(raw: string, qty = 1): ScanFeedback {
    let code = raw.trim();
    // A medicine's GS1 2D code: product number, expiry, batch and pack serial in one.
    const gs1 = /^\]|^\u001d|^\(01\)|^01\d{14}/.test(code) ? parseGs1(code) : null;
    if (gs1?.gtin) code = gs1.gtin;

    // 1. The code exactly as saved (or the same GTIN spelt another way): a carton, an IMEI, an item.
    if (pro) {
      const hit = findPackByCode(codes, code);
      if (hit) {
        addPack(hit.p, hit.pack, qty);
        return { ok: true, text: `${hit.p.name} · ${hit.pack.name}` };
      }
      // A phone's IMEI scanned straight onto the bill.
      const owner = serialCodes?.get(cleanSerial(code));
      const sp = owner ? products.find((x) => x.id === owner) : undefined;
      if (sp && !returning) {
        if (cart.some((l) => l.serials?.includes(cleanSerial(code)))) return { ok: false, text: tr("imei_on_bill", { code: cleanSerial(code) }) };
        addSerials(sp, [cleanSerial(code)]);
        return { ok: true, text: `${sp.name} · ${cleanSerial(code)}` };
      }
    }
    const p = findByCode(codes, code);
    if (p) {
      if (gs1 && pro && p.track === "expiry" && !returning) {
        if (gs1.exp && gs1.exp < todayLocal()) return { ok: false, text: tr("batch_expired_sale", { name: p.name, batch: gs1.batch || "—" }) };
        if (gs1.serial) {
          const key = `${p.id}|${gs1.serial}`;
          if (packSerials.current.has(key)) return { ok: false, text: tr("pack_scanned_twice") };
          packSerials.current.add(key);
        }
        // The pack in hand says its own batch and expiry: use them.
        if (gs1.batch || gs1.exp) {
          const line = { ...lineFromProduct(p, qty, pro && wholesale), batch: gs1.batch, exp: gs1.exp };
          line.key = `${p.id}~${gs1.batch || gs1.exp}`;
          setCart((c) => addLine(c, line));
          flashItem(p.id);
          return { ok: true, text: `${p.name}${gs1.batch ? ` · ${gs1.batch}` : ""}` };
        }
      }
      add(p, qty);
      const n = roundQty(qtyInCart(p.id) + qty);
      return { ok: true, text: n > 1 ? `${p.name} ×${n}` : p.name };
    }

    // 2. A weighing-scale sticker: item number + weight (or price) in one code.
    const label = readScaleLabel(code, scale);
    if (label) {
      const sp = scaleProduct(products, label.itemCode);
      if (sp && scale === "weight" && !isWeighed(sp.unit)) return { ok: false, text: tr("scale_not_weighed", { name: sp.name }) };
      const q = sp ? scaleQty(label.value, scale, sp) : 0;
      if (sp && q > 0) {
        const line = lineFromProduct(sp, q);
        if (scale !== "weight") {
          // The sticker's price is what the customer pays; keep each sticker its own line.
          line.key = `${sp.id}@${code}`;
          line.unitPrice = roundMoney(label.value / q);
        }
        setCart((c) => addLine(c, line));
        flashItem(sp.id);
        return { ok: true, text: `${sp.name} ${roundQty(q)} ${unitLabel(sp.unit)}` };
      }
      return { ok: false, text: tr("scale_unknown", { code: label.itemCode }) };
    }

    // 3. Pro: a carton's GTIN-14 (1 + the item's number) for an item with one pack size.
    const inner = pro ? innerGtin(code) : null;
    const ip = inner ? codes.gtin.get(inner) : undefined;
    if (ip && ip.packs?.length === 1) {
      addPack(ip, ip.packs[0], qty);
      return { ok: true, text: `${ip.name} · ${ip.packs[0].name}` };
    }

    setUnknown((u) => (u.includes(code) ? u : [...u, code]));
    return { ok: false, text: tr("not_found_code", { code }) };
  }
  const anySheet =
    paying || picking || scanning || !!editLine || customOpen || !!newItem || !!done || optionsOpen || recentOpen || heldOpen || !!viewBill || !!returnBill || clearing || undoing || !!serialFor;
  useHardwareScanner((code) => {
    const r = onCode(code);
    beep(r.ok);
    if (!r.ok) toast.error(r.text);
  }, !anySheet);

  const typed = splitQty(query);
  const results = useMemo(() => {
    const q = typed.rest.trim();
    if (!q) return [];
    // A code typed in full comes first; then names, best match first (Urdu ⇄ Roman, spelling slips).
    const code = products.filter((p) => p.sku && p.sku === q);
    const named = withPicks(
      searchList(products, q, (p) => p.name, (p, s) => s.length >= 3 && !!p.sku && p.sku.includes(s)),
      q,
      products,
      (p) => p.id,
    );
    return [...code, ...named.filter((p) => !code.includes(p))].slice(0, 40);
  }, [products, typed.rest]);
  useEffect(() => noteResults(typed.rest, results.length), [typed.rest, results.length]);

  const quick = useMemo(() => {
    const byId = new Map(products.map((p) => [p.id, p]));
    const fromSales = (top ?? []).map((id) => byId.get(id)).filter((p): p is Product => !!p);
    if (fromSales.length >= 8) return fromSales;
    const rest = products.filter((p) => !fromSales.includes(p)).sort((a, b) => a.name.localeCompare(b.name));
    return [...fromSales, ...rest].slice(0, 12);
  }, [products, top]);

  const usualIds = useCustomerUsual(returning ? "" : customerId);
  const usual = useMemo(() => {
    const byId = new Map(products.map((p) => [p.id, p]));
    return (usualIds ?? []).map((id) => byId.get(id)).filter((p): p is Product => !!p);
  }, [products, usualIds]);

  function reset() {
    setWholesale(false);
    lastCustomer.current = "";
    setCart([]);
    setCustomerId("");
    setDiscount("");
    setUnknown([]);
    setReturning(false);
    setReturnOf(undefined);
    setStartUdhar(false);
  }
  function startNew() {
    reset();
    setDone(null);
    clearDraft();
  }

  // ── held bills ─────────────────────────────────────────────────────────
  function currentAsHeld(): HeldBill | null {
    if (!cart.length) return null;
    return { id: crypto.randomUUID(), at: new Date().toISOString(), cart, customerId, discount, returning: returning || undefined, returnOf, wholesale: wholesale || undefined };
  }
  function putHeld(list: HeldBill[]) {
    setHeld(list);
    saveHeld(list);
  }
  function holdBill() {
    const h = currentAsHeld();
    if (!h) return;
    putHeld([h, ...held]);
    reset();
    toast.success(tr("bill_held"));
  }
  function resume(id: string) {
    const h = held.find((x) => x.id === id);
    if (!h) return;
    const cur = currentAsHeld();
    putHeld([...(cur ? [cur] : []), ...held.filter((x) => x.id !== id)]);
    setCart(h.cart);
    setCustomerId(h.customerId);
    setDiscount(h.discount);
    setReturning(!!h.returning);
    setReturnOf(h.returnOf);
    // Keep the held bill's rates: new lines at wholesale if it was a wholesale bill.
    lastCustomer.current = h.customerId;
    setWholesale(!!h.wholesale);
    setUnknown([]);
    setHeldOpen(false);
    if (cur) toast(tr("bill_held"));
  }

  // ── from a saved bill ──────────────────────────────────────────────────
  function loadLines(lines: CartLine[], opts: { customerId: string; returning: boolean; returnOf?: string; udhar?: boolean; wholesale?: boolean }) {
    const cur = currentAsHeld();
    if (cur) {
      putHeld([cur, ...held]);
      toast(tr("bill_held"));
    }
    setCart(lines);
    setCustomerId(opts.customerId);
    setDiscount("");
    setUnknown([]);
    setReturning(opts.returning);
    setReturnOf(opts.returnOf);
    lastCustomer.current = opts.customerId;
    setWholesale(!!opts.wholesale);
    setStartUdhar(!!opts.udhar);
    setViewBill(null);
    setReturnBill(null);
    setRecentOpen(false);
  }
  function repeat(lines: CartLine[], cid: string) {
    // Today's prices, not the old bill's.
    const byId = new Map(products.map((p) => [p.id, p]));
    const ws = pro && customers?.find((x) => x.id === cid)?.priceList === "wholesale";
    const fresh = lines.map((l) => {
      const p = byId.get(l.productId);
      return p ? lineFromProduct(p, l.qty, ws) : l;
    });
    loadLines(fresh, { customerId: cid, returning: false, wholesale: ws });
    toast.success(tr("repeat_loaded"));
  }
  /** The phone's print screen (any printer, PDF). */
  function printOnScreen(r: ReceiptData) {
    setPrintDoc(r);
    setTimeout(() => window.print(), 80);
  }
  /** Pro with a Bluetooth printer chosen: straight to it; otherwise the print screen. */
  async function printReceipt(r: ReceiptData, opts: { drawer?: boolean } = {}) {
    const prefs = getPrintPrefs();
    if (!btOn || !prefs.printer) return printOnScreen(r);
    const id = toast.loading(tr("bt_printing", { name: prefs.printer.name }));
    try {
      const { drawReceipt } = await import("@/lib/print/drawReceipt");
      const { printCanvas } = await import("@/lib/print/bt");
      await preloadLogo(r.logo);
      await printCanvas(drawReceipt(r, printerWidth || "58mm", lang), prefs.printer, { cut: prefs.cut, drawer: opts.drawer && prefs.drawer });
      toast.success(tr("bt_printed"), { id });
    } catch (e) {
      const { printErrorKey } = await import("@/screens/more/PrinterPage");
      toast.error(tr(printErrorKey(e)), { id, duration: 10_000, action: { label: tr("bt_print_other"), onClick: () => printOnScreen(r) } });
    }
  }
  function toggleReturning() {
    setReturning((r) => !r);
    setReturnOf(undefined);
    setStartUdhar(false);
  }

  // Desktop keys: F2 or / search, F4 or Ctrl+Enter pay, F8 hold.
  const keys = useRef({ hold: holdBill, canPay: cart.length > 0, blocked: anySheet });
  keys.current = { hold: holdBill, canPay: cart.length > 0, blocked: anySheet };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (k.blocked) return;
      if (e.key === "F2" || (e.key === "/" && !typing(e.target))) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F4" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        if (k.canPay) setPaying(true);
      } else if (e.key === "F8") {
        e.preventDefault();
        k.hold();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const printing = printDoc ?? done;
  const printPortal = printing
    ? createPortal(
        <div className="receipt-print-area hidden print:block">
          <ReceiptDoc r={printing} width={printerWidth || "58mm"} lang={lang} />
        </div>,
        document.body,
      )
    : null;

  // ── Bill saved ────────────────────────────────────────────────────────
  if (done) {
    const via = done.method === "bank" ? tr("online_bank") : tr("method_wallet");
    return (
      <>
        <TopBar title={done.returning ? tr("return_saved") : tr("bill_saved")} back="/day" />
        <div className="mx-auto w-full max-w-md px-4 pb-10 pt-6">
          <div className="rounded-3xl border border-border bg-card p-6 text-center">
            <CheckCircle2 className={cn("mx-auto h-14 w-14", done.returning ? "text-warning" : "text-success")} />
            <p className="mt-3 text-sm text-muted-foreground">
              {done.receiptNo}
              {done.returnOf && ` · ${tr("return_of_bill", { no: done.returnOf })}`}
            </p>
            <Money value={done.totals.total} className="mt-1 block text-4xl font-bold" />
            {!done.returning && done.mode === "cash" && done.change > 0 && (
              <p className="mt-3 rounded-xl bg-success/10 px-4 py-2 text-lg font-semibold text-success">
                {tr("change_return")} <span className="num" dir="ltr">{formatCurrency(done.change)}</span>
              </p>
            )}
            {done.mode === "online" && (
              <p className="mt-3 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
                {done.returning ? `${tr("refund_total")} · ${via}` : tr("paid_online_via", { method: via })}
              </p>
            )}
            {done.returning && done.mode === "cash" && <p className="mt-3 rounded-xl bg-warning/10 px-4 py-2 text-sm font-medium text-warning">{tr("refunded_cash")}</p>}
            {done.mode === "udhar" && (
              <p className="mt-3 rounded-xl bg-muted px-4 py-2 text-sm">
                {tr("khata_of", { name: done.customerName })}{" "}
                <span className={cn("num font-semibold", done.balanceAfter > 0 ? "text-destructive" : "text-success")} dir="ltr">
                  {formatCurrency(Math.abs(done.balanceAfter))}
                  {done.balanceAfter < 0 ? ` ${tr("advance")}` : ""}
                </span>
              </p>
            )}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Button size="lg" variant="secondary" icon={<Printer className="h-5 w-5" />} onClick={() => done && void printReceipt(done)}>
              {tr("print")}
            </Button>
            <Button size="lg" variant="secondary" icon={<MessageCircle className="h-5 w-5" />} onClick={() => shareOnWhatsApp(receiptText(done, lang), done.customerPhone || undefined)}>
              {tr("whatsapp")}
            </Button>
          </div>
          <Button size="lg" block className="mt-3" icon={<Plus className="h-5 w-5" />} onClick={startNew} autoFocus>
            {tr("new_bill")}
          </Button>
          {canDelete && (
            <Button variant="ghost" block className="mt-2 text-muted-foreground" icon={<Undo2 className="h-4 w-4" />} onClick={() => setUndoing(true)}>
              {tr("undo_and_edit")}
            </Button>
          )}
        </div>
        <ConfirmDialog
          open={undoing}
          onOpenChange={setUndoing}
          title={tr("undo_bill_q")}
          description={tr("undo_bill_body")}
          confirmLabel={tr("undo_bill")}
          cancelLabel={tr("cancel")}
          onConfirm={async () => {
            const r = done;
            const ok = await run(() => deleteBill(r.receiptNo));
            setUndoing(false);
            if (!ok) return;
            setCart(r.lines);
            setCustomerId(r.customerId ?? "");
            setDiscount(r.totals.discount > 0 ? String(r.totals.discount) : "");
            setReturning(!!r.returning);
            setReturnOf(r.returnOf);
            // Back at the rates it was billed at.
            lastCustomer.current = r.customerId ?? "";
            setWholesale(
              pro &&
                r.lines.some((l) => {
                  const p = products.find((x) => x.id === l.productId);
                  return !!p?.wholesalePrice && p.wholesalePrice !== p.price && l.unitPrice === p.wholesalePrice;
                }),
            );
            setStartUdhar(r.mode === "udhar");
            setDone(null);
            toast.success(tr("bill_undone"));
          }}
        />
        {printPortal}
      </>
    );
  }

  const cartPanel = (
    <CartList
      cart={cart}
      products={products}
      onQty={setQty}
      onEdit={setEditLine}
      unknown={unknown}
      onAddUnknown={(sku) => setNewItem({ sku })}
      onDismissUnknown={(sku) => setUnknown((u) => u.filter((x) => x !== sku))}
      returning={returning}
    />
  );
  const chargeLabel = cart.length ? tr(returning ? "refund_amount" : "charge", { amount: formatCurrency(t.total) }) : tr("cart_empty");

  return (
    <>
      <TopBar
        title={returning ? tr("return_mode") : tr("new_bill")}
        subtitle={customer ? customer.name : undefined}
        back
        actions={
          <>
            <IconButton label={tr("recent_bills")} onClick={() => setRecentOpen(true)}>
              <ReceiptText className="h-5 w-5" />
            </IconButton>
            <IconButton label={tr("bill_options")} onClick={() => setOptionsOpen(true)}>
              <MoreVertical className="h-5 w-5" />
            </IconButton>
          </>
        }
      />

      <div className="mx-auto w-full max-w-6xl px-4 pb-40 pt-3 lg:grid lg:grid-cols-[1fr_24rem] lg:gap-6 lg:px-6 lg:pb-10">
        {/* ── Pick items ─────────────────────────────────────────── */}
        <div className="min-w-0 space-y-3">
          {returning && (
            <div className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
              <RotateCcw className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 font-medium">
                {tr("return_mode_on")}
                {returnOf && <span className="num"> · {tr("return_of_bill", { no: returnOf })}</span>}
              </span>
              <button type="button" onClick={toggleReturning} className="h-9 shrink-0 rounded-lg px-2 font-semibold underline-offset-2 hover:underline">
                {tr("exit_return")}
              </button>
            </div>
          )}
          {pro && wholesale && !returning && (
            <div className="flex items-center gap-2 rounded-xl border border-primary/40 bg-accent/60 px-3 py-2 text-sm text-accent-foreground">
              <span className="min-w-0 flex-1 font-medium">{tr("wholesale_rates_on")}</span>
              <button type="button" onClick={() => toggleWholesale(false)} className="h-9 shrink-0 rounded-lg px-2 font-semibold underline-offset-2 hover:underline">
                {tr("wholesale_retail")}
              </button>
            </div>
          )}
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute start-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                // A USB scanner typing here is handled by this box (not the page-wide
                // scanner listener), so "3*" typed first still sets the quantity.
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.preventDefault();
                    setQuery("");
                    return;
                  }
                  if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
                  e.preventDefault();
                  const { qty, rest } = splitQty(query);
                  if (!rest) return;
                  const exact = findByCode(codes, rest);
                  const pick = exact ?? (results.length === 1 ? results[0] : undefined);
                  if (pick) {
                    if (!exact) rememberPick(rest, pick.id);
                    add(pick, qty);
                    setQuery("");
                    beep(true);
                  } else if (/^\d{6,}$/.test(rest)) {
                    // An unknown code typed or scanned into the box.
                    const r = onCode(rest, qty);
                    beep(r.ok);
                    if (!r.ok) toast.error(r.text);
                    setQuery("");
                  }
                }}
                placeholder={tr("search_or_scan")}
                aria-label={tr("search_or_scan")}
                className="h-12 w-full rounded-xl border border-input bg-card pe-12 ps-11 text-base placeholder:text-muted-foreground/70 focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label={tr("clear_search")} className="absolute end-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <Button size="lg" className="h-12 px-4" icon={<ScanLine className="h-5 w-5" />} onClick={() => setScanning(true)} aria-label={tr("scan")}>
              <span className="hidden sm:inline">{tr("scan")}</span>
            </Button>
          </div>

          {held.length > 0 && !query && (
            <button
              type="button"
              onClick={() => setHeldOpen(true)}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium hover:bg-muted"
            >
              <PauseCircle className="h-4 w-4 text-primary" /> {tr("held_n", { n: held.length })}
            </button>
          )}

          {query ? (
            <div className="overflow-hidden rounded-2xl border border-border bg-card">
              {typed.qty !== 1 && (
                <p className="num border-b border-border bg-muted/50 px-4 py-2 text-sm font-medium" dir="ltr">
                  × {typed.qty}
                </p>
              )}
              <ul className="divide-y divide-border">
                {results.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => {
                        rememberPick(typed.rest, p.id);
                        add(p, typed.qty);
                        setQuery("");
                      }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-muted/50 active:bg-muted"
                    >
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block truncate font-medium rtl:text-right">{p.name}</span>
                        {tracksStock(p) && (
                          <span className={cn("num text-sm", isOutOfStock(p) ? "text-destructive" : "text-muted-foreground")} dir="ltr">
                            {isOutOfStock(p) ? tr("out_of_stock") : stockText(p)}
                          </span>
                        )}
                      </span>
                      <Money value={priceFor(p, pro && wholesale)} className="shrink-0 font-semibold" />
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                        <Plus className="h-5 w-5" />
                      </span>
                    </button>
                    {pro && !!p.packs?.length && (
                      <div className="-mt-1 flex flex-wrap gap-1.5 px-4 pb-3">
                        {p.packs.map((pk) => (
                          <button
                            key={pk.name}
                            type="button"
                            onClick={() => {
                              addPack(p, pk, typed.qty);
                              setQuery("");
                            }}
                            className="inline-flex h-9 items-center gap-1 rounded-full border border-primary/40 bg-accent/50 px-3 text-sm font-medium hover:bg-accent"
                          >
                            <Plus className="h-3.5 w-3.5 text-primary" />
                            {pk.name} ({pk.qty}) · <span className="num" dir="ltr">{formatCurrency(pk.price > 0 ? pk.price : roundMoney(p.price * pk.qty))}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <div className="grid grid-cols-1 divide-y divide-border border-t border-border sm:grid-cols-2 sm:divide-x sm:divide-y-0 rtl:sm:divide-x-reverse">
                <button type="button" onClick={() => setCustomOpen(true)} className="flex items-center gap-2 px-4 py-3 text-start text-sm font-medium text-primary hover:bg-muted/50">
                  <PenLine className="h-4 w-4 shrink-0" /> <span className="min-w-0 truncate">{tr("one_time_item", { name: typed.rest })}</span>
                </button>
                <button type="button" onClick={() => setNewItem(/^\d{6,}$/.test(typed.rest) ? { sku: typed.rest } : { name: typed.rest })} className="flex items-center gap-2 px-4 py-3 text-start text-sm font-medium text-primary hover:bg-muted/50">
                  <PackagePlus className="h-4 w-4 shrink-0" /> <span className="min-w-0 truncate">{tr("save_as_item")}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {usual.length > 0 && customer && (
                <section aria-label={tr("usually_buys", { name: customer.name })}>
                  <p className="mb-2 truncate text-sm font-medium text-muted-foreground">{tr("usually_buys", { name: customer.name })}</p>
                  <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar">
                    {usual.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => add(p)}
                        className={cn(
                          "flex h-11 shrink-0 items-center gap-2 rounded-full border bg-card px-4 text-sm font-medium hover:bg-muted",
                          qtyInCart(p.id) > 0 ? "border-primary/60" : "border-border",
                          flash === p.id && "animate-flash",
                        )}
                      >
                        <Plus className="h-4 w-4 text-primary" />
                        <span className="max-w-[10rem] truncate">{p.name}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {quick.length > 0 && (
                <section aria-label={tr("quick_items")}>
                  <p className="mb-2 text-sm font-medium text-muted-foreground">{tr(top?.length ? "top_items" : "quick_items")}</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                    {quick.map((p) => {
                      const n = qtyInCart(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => add(p)}
                          className={cn(
                            "relative flex min-h-[4.5rem] flex-col justify-between rounded-xl border bg-card p-3 text-start transition-colors hover:bg-muted/50 active:scale-[0.98]",
                            n > 0 ? "border-primary/60" : "border-border",
                            flash === p.id && "animate-flash",
                          )}
                        >
                          <span className="line-clamp-2 text-sm font-medium leading-snug">{p.name}</span>
                          <Money value={priceFor(p, pro && wholesale)} tone="muted" className="mt-1 text-sm" />
                          {n > 0 && (
                            <span className="num absolute -end-1.5 -top-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground" dir="ltr">
                              {Math.round(n * 1000) / 1000}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
              {products.length === 0 && productsRaw !== undefined && (
                <div className="rounded-2xl border border-dashed border-border bg-card p-6 text-center">
                  <ShoppingBasket className="mx-auto h-8 w-8 text-muted-foreground" />
                  <p className="mt-2 font-medium">{tr("bill_no_items_title")}</p>
                  <div className="mt-4 flex flex-col justify-center gap-2 sm:flex-row">
                    <Button icon={<PackagePlus className="h-4 w-4" />} onClick={() => setNewItem({})}>
                      {tr("new_item")}
                    </Button>
                    <Button variant="secondary" icon={<PenLine className="h-4 w-4" />} onClick={() => setCustomOpen(true)}>
                      {tr("one_time_item_short")}
                    </Button>
                  </div>
                </div>
              )}
              {products.length > 0 && (
                <button type="button" onClick={() => setCustomOpen(true)} className="flex items-center gap-2 py-1 text-sm font-medium text-primary hover:underline">
                  <PenLine className="h-4 w-4" /> {tr("one_time_item_short")}
                </button>
              )}
              {/* phones: cart under the picker */}
              <div className="lg:hidden">{cartPanel}</div>
            </>
          )}
        </div>

        {/* ── Desktop: cart and pay on the right ─────────────────── */}
        <aside className="hidden lg:block">
          <div className="sticky top-[4.5rem] space-y-3">
            {cartPanel}
            <Button size="lg" block disabled={!cart.length} variant={returning ? "gave" : "primary"} onClick={() => setPaying(true)}>
              {chargeLabel}
            </Button>
            {cart.length > 0 && (
              <Button variant="secondary" block icon={<PauseCircle className="h-5 w-5" />} onClick={holdBill}>
                {tr("hold_bill")}
              </Button>
            )}
            <p className="text-center text-xs text-muted-foreground">{tr("shortcuts_hint")}</p>
          </div>
        </aside>
      </div>

      {/* ── Phones: total + Charge under the thumb ─────────────────── */}
      {cart.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 pt-3 pb-[max(0.75rem,var(--sab))]">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs text-muted-foreground">{returning ? tr("refund_total") : tr("n_items", { n: cart.length })}</p>
              <Money value={t.total} className="block text-xl font-bold" />
            </div>
            <button
              type="button"
              onClick={holdBill}
              aria-label={tr("hold_bill")}
              title={tr("hold_bill")}
              className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-input bg-card text-muted-foreground hover:bg-muted"
            >
              <PauseCircle className="h-5 w-5" />
            </button>
            <Button size="lg" className="min-w-[8.5rem]" variant={returning ? "gave" : "primary"} onClick={() => setPaying(true)}>
              {returning ? tr("refund_short") : tr("charge_short")}
            </Button>
          </div>
        </div>
      )}

      <PaySheet
        open={paying}
        onClose={() => setPaying(false)}
        cart={cart}
        t={t}
        discount={discount}
        setDiscount={setDiscount}
        customer={customer}
        onChooseCustomer={() => setPicking(true)}
        startUdhar={startUdhar && !!customer}
        products={products}
        returning={returning}
        returnOf={returnOf}
        canSeeProfit={advanced}
        onSaved={(saved) => {
          setPaying(false);
          clearDraft();
          setPrintDoc(null);
          const fbr = fbrOn && settings?.fbr?.enabled ? settings.fbr : null;
          setDone(fbr ? { ...saved, fbrNo: "pending" } : saved);
          toast.success(tr(saved.returning ? "return_saved" : "bill_saved"));
          void (async () => {
            let r = saved;
            // Pro FBR: get the fiscal number first, so it is on the printed bill.
            if (fbr) {
              const { fiscalise } = await import("@/lib/fbr");
              const no = await fiscalise(saved, fbr).catch(() => null);
              r = { ...saved, fbrNo: no ?? "pending" };
              setDone((d) => (d && d.receiptNo === r.receiptNo ? r : d));
              if (no) toast.success(tr("fbr_got", { no }));
              else toast.warning(tr("fbr_queued"));
            }
            // Pro: print by itself and open the drawer, as a till does.
            if (btOn && getPrintPrefs().auto && getPrintPrefs().printer) void printReceipt(r, { drawer: r.mode === "cash" });
          })();
        }}
      />
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title={tr("clear_bill_q")}
        description={tr("clear_bill_body")}
        confirmLabel={tr("clear_bill")}
        cancelLabel={tr("cancel")}
        onConfirm={() => {
          startNew();
          setClearing(false);
        }}
      />
      <CustomerPicker open={picking} onClose={() => setPicking(false)} customers={customers ?? []} onPick={setCustomerId} allowNone={!!customerId} />
      <Scanner
        open={scanning}
        onClose={() => setScanning(false)}
        onScan={(c) => onCode(c)}
        continuous
        title={tr("scan_to_bill")}
        isKnown={(c) => !!findByCode(codes, c) || !!findPackByCode(codes, c)}
      />
      <LineSheet
        line={editLine}
        onClose={() => setEditLine(null)}
        onSave={(oldKey, l) =>
          setCart((c) => {
            const rest = c.filter((x) => x.key !== oldKey);
            const i = c.findIndex((x) => x.key === oldKey);
            // Changing pieces ↔ carton may meet a line already in that pack: join them.
            const same = rest.findIndex((x) => x.key === l.key);
            if (same >= 0) {
              const merged = [...rest];
              merged[same] = { ...merged[same], qty: roundQty(merged[same].qty + l.qty) };
              return merged;
            }
            return [...rest.slice(0, i), l, ...rest.slice(i)];
          })
        }
        onRemove={(k) => setQty(k, 0)}
        returning={returning}
        product={pro && editLine ? products.find((p) => p.id === editLine.productId) : undefined}
      />
      <SerialPickSheet
        product={serialFor}
        taken={cart.flatMap((l) => l.serials ?? [])}
        onClose={() => setSerialFor(null)}
        onPick={(codes) => {
          if (serialFor) addSerials(serialFor, codes);
          setSerialFor(null);
        }}
      />
      <CustomItemSheet
        open={customOpen}
        initialName={typed.rest}
        onClose={() => setCustomOpen(false)}
        onAdd={(name, amount) => {
          setCart((c) => [...c, customLine(name, amount)]);
          setQuery("");
        }}
      />
      <ItemSheet
        open={!!newItem}
        onClose={() => setNewItem(null)}
        initialBarcode={newItem?.sku}
        initialName={newItem?.name}
        products={productsRaw ?? []}
        onSaved={(p) => {
          add({ ...p, stock: p.stock }, typed.qty);
          if (newItem?.sku) setUnknown((u) => u.filter((x) => x !== newItem.sku));
          setNewItem(null);
          setQuery("");
        }}
      />
      <BillOptionsSheet
        open={optionsOpen}
        onClose={() => setOptionsOpen(false)}
        returning={returning}
        onReturning={toggleReturning}
        canHold={cart.length > 0}
        onHold={holdBill}
        heldCount={held.length}
        onHeld={() => setHeldOpen(true)}
        onRecent={() => setRecentOpen(true)}
        scale={settings?.scaleLabels ?? "off"}
        onScale={(m) => void updateSettings({ scaleLabels: m })}
        showScale={advanced}
        canClear={cart.length > 0 || !!customerId}
        onClear={() => setClearing(true)}
        wholesale={pro && !returning ? wholesale : undefined}
        onWholesale={() => toggleWholesale()}
      />
      <HeldSheet open={heldOpen} onClose={() => setHeldOpen(false)} held={held} customers={customers ?? []} onResume={resume} onDrop={(id) => putHeld(held.filter((h) => h.id !== id))} />
      <RecentBillsSheet open={recentOpen} onClose={() => setRecentOpen(false)} customers={customers ?? []} onOpen={setViewBill} />
      <BillDetailSheet
        bill={viewBill}
        onClose={() => setViewBill(null)}
        customers={customers ?? []}
        onPrint={printReceipt}
        onRepeat={repeat}
        onReturn={(b) => setReturnBill(b)}
      />
      <ReturnPickSheet
        bill={returnBill}
        onClose={() => setReturnBill(null)}
        onPick={(lines) => {
          const b = returnBill!;
          loadLines(lines, { customerId: b.customerId ?? "", returning: true, returnOf: b.receiptNo, udhar: b.type === "credit" && !!b.customerId });
          setPaying(true);
        }}
      />
      {printPortal}
    </>
  );
}

function CartList({
  cart,
  products,
  onQty,
  onEdit,
  unknown,
  onAddUnknown,
  onDismissUnknown,
  returning,
}: {
  returning?: boolean;
  cart: CartLine[];
  products: Product[];
  onQty: (key: string, qty: number) => void;
  onEdit: (l: CartLine) => void;
  unknown: string[];
  onAddUnknown: (sku: string) => void;
  onDismissUnknown: (sku: string) => void;
}) {
  const tr = useTr();
  return (
    <section aria-label={tr("cart")} className="space-y-2">
      {unknown.map((code) => (
        <div key={code} className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">
            {tr("not_found_code", { code: "" })} <span className="num font-semibold" dir="ltr">{code}</span>
          </span>
          <Button size="sm" className="shrink-0" onClick={() => onAddUnknown(code)}>
            {tr("add_it")}
          </Button>
          <button type="button" onClick={() => onDismissUnknown(code)} aria-label={tr("dismiss")} className="-me-1 grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
      {cart.length === 0 ? (
        <p className="hidden rounded-2xl border border-dashed border-border px-4 py-10 text-center text-muted-foreground lg:block">{tr("cart_empty_hint")}</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {cart.map((l) => {
            const p = isCustom(l) ? undefined : products.find((x) => x.id === l.productId);
            // All lines of the item together (pieces and a carton of the same thing).
            const inCart = p ? cart.filter((x) => x.productId === p.id).reduce((n, x) => n + baseQty(x), 0) : 0;
            const short = !returning && p && tracksStock(p) && p.stock < inCart - 1e-9;
            return (
              <li key={l.key} className="flex items-center gap-2 px-3 py-2.5">
                <button type="button" onClick={() => onEdit(l)} className="min-w-0 flex-1 rounded-lg px-1 py-1 text-start hover:bg-muted/50">
                  <span className="block truncate font-medium">{l.name}</span>
                  <span className="num block text-sm text-muted-foreground" dir="ltr">
                    {formatCurrency(l.unitPrice)} × {lineQtyLabel(l, unitLabel)} = <span className="font-semibold text-foreground">{formatCurrency(lineAmount(l))}</span>
                  </span>
                  {l.serials?.length ? (
                    <span className="num block truncate text-xs text-muted-foreground" dir="ltr">
                      IMEI {l.serials.join(", ")}
                    </span>
                  ) : null}
                  {l.exp && (
                    <span className={cn("block text-xs", l.exp < todayLocal() ? "font-medium text-destructive" : "text-muted-foreground")}>
                      {[l.batch && `B ${l.batch}`, `Exp ${l.exp}`].filter(Boolean).join(" · ")}
                    </span>
                  )}
                  {short && <span className="text-xs text-warning">{tr("only_left", { n: stockText(p!) })}</span>}
                </button>
                <div className="flex shrink-0 items-center rounded-full border border-input" dir="ltr">
                  <button type="button" onClick={() => onQty(l.key, l.qty - 1)} aria-label={tr("less")} className="grid h-10 w-10 place-items-center rounded-full hover:bg-muted">
                    {l.qty <= 1 ? <Trash2 className="h-4 w-4 text-destructive" /> : <Minus className="h-4 w-4" />}
                  </button>
                  <span className="num min-w-[2rem] text-center font-semibold">{Math.round(l.qty * 1000) / 1000}</span>
                  <button type="button" onClick={() => onQty(l.key, l.qty + 1)} aria-label={tr("more_qty")} className="grid h-10 w-10 place-items-center rounded-full hover:bg-muted">
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Exact quantity (e.g. 2.5 kg) and price for one line. */
function LineSheet({
  line,
  onClose,
  onSave,
  onRemove,
  returning,
  product,
}: {
  line: CartLine | null;
  onClose: () => void;
  onSave: (oldKey: string, l: CartLine) => void;
  onRemove: (key: string) => void;
  returning?: boolean;
  /** Pro: the item, so the line can switch between pieces and its packs. */
  product?: Product;
}) {
  const tr = useTr();
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [byAmount, setByAmount] = useState("");
  const [packName, setPackName] = useState("");
  const canPrice = useCan("billPrice");
  useEffect(() => {
    if (!line) return;
    setQty(String(line.qty));
    setPrice(String(line.unitPrice));
    setByAmount("");
    setPackName(line.pack ?? "");
  }, [line]);
  const packs = !line?.serials?.length ? product?.packs ?? [] : [];
  /** Sell the line as pieces or as one of the item's packs: price and cost follow. */
  function switchPack(name: string) {
    if (!line || !product || name === packName) return;
    setPackName(name);
    const pk = packs.find((x) => x.name === name);
    setPrice(String(pk ? (pk.price > 0 ? pk.price : roundMoney(product.price * pk.qty)) : product.price));
  }
  const q = Number(qty);
  const p = parseNonNegative(price) ?? 0;
  const valid = Number.isFinite(q) && q > 0;
  // "Rs 100 ka dena": sell by money, quantity follows (loose items by weight).
  function fromAmount(v: string) {
    setByAmount(v);
    const a = parseNonNegative(v);
    if (a && p > 0) setQty(String(roundQty(a / p)));
  }
  const weighed = line && line.unit && !["pcs", "dozen", "pack", "box", ""].includes(line.unit);

  return (
    <Sheet
      open={!!line}
      onClose={onClose}
      title={line?.name ?? ""}
      footer={
        <div className="flex gap-2">
          <Button
            variant="danger-ghost"
            size="lg"
            onClick={() => {
              if (line) onRemove(line.key);
              onClose();
            }}
            aria-label={tr("remove")}
          >
            <Trash2 className="h-5 w-5" />
          </Button>
          <Button
            size="lg"
            className="flex-1"
            disabled={!valid}
            onClick={() => {
              if (line && valid) {
                const pk = packs.find((x) => x.name === packName);
                const base = { ...line, qty: roundQty(q), unitPrice: roundMoney(p), manualPrice: line.manualPrice || roundMoney(p) !== line.unitPrice };
                if (product && packName !== (line.pack ?? ""))
                  onSave(line.key, {
                    ...base,
                    key: pk ? `${product.id}#${pk.name}` : product.id,
                    pack: pk?.name,
                    perPack: pk?.qty,
                    costPrice: roundMoney((product.costPrice || 0) * (pk?.qty ?? 1)),
                    manualPrice: false,
                  });
                else onSave(line.key, base);
              }
              onClose();
            }}
          >
            {valid ? `${tr("done")} · ${formatCurrency(roundMoney(q * p))}` : tr("done")}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {packs.length > 0 && product && (
          <div>
            <p className="mb-1.5 text-sm font-medium text-muted-foreground">{tr("sold_as")}</p>
            <Chips
              value={packName}
              onChange={switchPack}
              options={[{ value: "", label: unitLabel(product.unit) }, ...packs.map((pk) => ({ value: pk.name, label: `${pk.name} (${pk.qty})` }))]}
            />
          </div>
        )}
        <div>
          <label htmlFor="line-qty" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("quantity")} {packName ? `(${packName})` : line?.unit ? `(${unitLabel(line.unit)})` : ""}
          </label>
          <div className="flex items-center gap-2" dir="ltr">
            <button type="button" onClick={() => setQty(String(Math.max(0, roundQty((Number(qty) || 0) - 1))))} className="grid h-14 w-14 place-items-center rounded-xl border border-input" aria-label={tr("less")}>
              <Minus className="h-5 w-5" />
            </button>
            <input
              id="line-qty"
              data-autofocus=""
              inputMode="decimal"
              value={qty}
              onChange={(e) => {
                setQty(digitsOnly(e.target.value).slice(0, 9));
                setByAmount("");
              }}
              className="num h-14 min-w-0 flex-1 rounded-xl border-2 border-input bg-background text-center text-2xl font-bold outline-none focus:border-ring"
            />
            <button type="button" onClick={() => setQty(String(roundQty((Number(qty) || 0) + 1)))} className="grid h-14 w-14 place-items-center rounded-xl border border-input" aria-label={tr("more_qty")}>
              <Plus className="h-5 w-5" />
            </button>
          </div>
          {weighed && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[0.25, 0.5, 0.75, 1.5, 2].map((n) => (
                <button key={n} type="button" onClick={() => setQty(String(n))} className="num rounded-full bg-muted px-3 py-1.5 text-sm hover:bg-secondary" dir="ltr">
                  {n} {unitLabel(line?.unit)}
                </button>
              ))}
            </div>
          )}
        </div>
        {weighed && (
          <div>
            <label htmlFor="line-by-amount" className="mb-1.5 block text-sm font-medium text-muted-foreground">
              {tr("sell_by_amount")}
            </label>
            <input id="line-by-amount" inputMode="decimal" value={byAmount} onChange={(e) => fromAmount(digitsOnly(e.target.value))} placeholder="0" className={cn(inputClass, "num")} dir="ltr" />
          </div>
        )}
        <div>
          <label htmlFor="line-price" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("price_each")}
          </label>
          <input id="line-price" inputMode="decimal" value={price} readOnly={!canPrice} onChange={(e) => setPrice(digitsOnly(e.target.value).slice(0, 12))} className={cn(inputClass, "num")} dir="ltr" />
          {!returning && line && line.costPrice > 0 && p > 0 && p < line.costPrice && (
            <p className="mt-2 flex items-start gap-2 rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {tr("below_cost", { amount: formatCurrency(line.costPrice) })}
            </p>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/** A line that is not in the item list ("khula maal", a service, a repair). */
function CustomItemSheet({ open, initialName, onClose, onAdd }: { open: boolean; initialName: string; onClose: () => void; onAdd: (name: string, amount: number) => void }) {
  const tr = useTr();
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  useEffect(() => {
    if (open) {
      setName(/^\d+$/.test(initialName) ? "" : initialName);
      setAmount("");
    }
  }, [open, initialName]);
  const value = amountOf(amount);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr("one_time_item_short")}
      footer={
        <Button
          size="lg"
          block
          disabled={!value}
          onClick={() => {
            if (!value) return;
            onAdd(name || tr("item"), value);
            onClose();
          }}
        >
          {tr("add_to_bill")}
        </Button>
      }
    >
      <div className="space-y-4">
        <AmountField label={tr("amount")} value={amount} onChange={setAmount} autoFocus />
        <div>
          <label htmlFor="custom-name" className="mb-1.5 block text-sm font-medium text-muted-foreground">
            {tr("what_is_it")} · {tr("optional")}
          </label>
          <input id="custom-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("one_time_ph")} className={inputClass} />
        </div>
      </div>
    </Sheet>
  );
}
