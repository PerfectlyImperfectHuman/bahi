import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowUpRight, ArrowDownRight, Search, UserPlus, Scan, Plus, Minus,
  Trash2, ShoppingCart, X, Check, Printer, ChevronDown, UserCircle, AlertCircle, Package,
} from "lucide-react";
import { addTransaction, makeReceiptNo, ValidationError } from "@/lib/db";
import { formatCurrency, cn, parseAmount, sumMoney, roundMoney, dateInputToISO } from "@/lib/utils";
import { toast } from "sonner";
import { useNavigate, useSearchParams } from "react-router-dom";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { useLanguage } from "@/contexts/LanguageContext";
import { useProducts, useCustomersWithBalance, useSettings } from "@/hooks/useData";
import type { Customer, Product, TxnItem } from "@/types";
import { useToday, useDateField } from "@/hooks/useToday";

interface CartItem { product: Product; qty: number; unitPrice: number; }
interface SavedUdhar { customer: Customer; items: CartItem[]; total: number; date: string; receiptNo: string; }

export default function NewTransaction() {
  const { t } = useLanguage();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"credit" | "payment">(searchParams.get("type") === "payment" ? "payment" : "credit");

  // Live data: stock and balances update automatically after every save.
  const allProducts  = useProducts();
  const allCustomers = useCustomersWithBalance();
  const settings     = useSettings();
  const products  = useMemo(() => (allProducts ?? []).filter(x => x.isActive), [allProducts]);
  const customers = useMemo(() => (allCustomers ?? []).filter(x => x.isActive), [allCustomers]);

  const [customerId, setCustomerId]           = useState(searchParams.get("customer") || "");
  const [customerSearch, setCustomerSearch]   = useState("");
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);
  const today = useToday();
  const [date, setDate]       = useDateField(today);
  const [submitting, setSubmitting] = useState(false);

  const [cart, setCart]                     = useState<CartItem[]>([]);
  const [showScanner, setShowScanner]       = useState(false);
  const [productSearch, setProductSearch]   = useState("");
  const [showProductSearch, setShowProductSearch] = useState(false);
  const [udharNote, setUdharNote]           = useState("");
  const [udharAmount, setUdharAmount]       = useState("");
  const [savedUdhar, setSavedUdhar]         = useState<SavedUdhar | null>(null);
  const [showReceipt, setShowReceipt]       = useState(false);

  const [payAmount, setPayAmount]           = useState("");
  const [payDescription, setPayDescription] = useState("");

  useEffect(() => {
    const ty = searchParams.get("type");
    if (ty === "payment" || ty === "credit") setMode(ty);
    const cid = searchParams.get("customer");
    if (cid) setCustomerId(cid);
  }, [searchParams]);

  const selectedCustomer = useMemo(
    () => (allCustomers ?? []).find(c => c.id === customerId) ?? null,
    [allCustomers, customerId],
  );
  const balance = selectedCustomer ? selectedCustomer.balance : null;

  const cartTotal = sumMoney(cart.map(i => i.qty * i.unitPrice));
  // Udhar can be a plain amount (most common) or a list of products.
  const udharTotal = cart.length > 0 ? cartTotal : parseAmount(udharAmount) ?? 0;

  const creditWarning = useMemo(() => {
    if (!selectedCustomer || mode !== "credit" || udharTotal === 0) return "";
    const limit = selectedCustomer.creditLimit ?? 0;
    if (limit <= 0) return "";
    const nb = roundMoney(selectedCustomer.balance + udharTotal);
    return nb > limit
      ? `Will exceed credit limit of ${formatCurrency(limit)} by ${formatCurrency(nb - limit)}`
      : "";
  }, [selectedCustomer, mode, udharTotal]);

  function addToCart(product: Product) {
    setCart(prev => {
      const idx = prev.findIndex(i => i.product.id === product.id);
      if (idx >= 0) { const u = [...prev]; u[idx] = { ...u[idx], qty: u[idx].qty + 1 }; return u; }
      return [...prev, { product, qty: 1, unitPrice: product.price }];
    });
    setProductSearch(""); setShowProductSearch(false);
  }

  function handleScan(code: string) {
    const c = code.trim().toLowerCase();
    const p = products.find(p => p.sku?.toLowerCase() === c) ?? products.find(p => p.name.toLowerCase() === c);
    if (p) { addToCart(p); toast.success(`Added: ${p.name}`); }
    else toast.error(`No product for barcode "${code}". Add from Products page first.`);
    setShowScanner(false);
  }

  function updateQty(id: string, delta: number) {
    setCart(prev => prev.map(i => i.product.id === id ? { ...i, qty: Math.max(1, i.qty + delta) } : i));
  }
  function updatePrice(id: string, raw: string) {
    const price = raw === "" ? 0 : roundMoney(Number(raw));
    if (!Number.isFinite(price) || price < 0) return;
    setCart(prev => prev.map(i => i.product.id === id ? { ...i, unitPrice: price } : i));
  }
  function removeItem(id: string) { setCart(prev => prev.filter(i => i.product.id !== id)); }

  function selectCustomer(c: Customer) {
    setCustomerId(c.id);
    setShowCustomerPicker(false); setCustomerSearch("");
  }

  function errorMessage(err: unknown, fallback: string) {
    return err instanceof ValidationError ? err.message : fallback;
  }

  async function handleSaveUdhar() {
    if (submitting) return; // double-tap guard
    if (!selectedCustomer) { toast.error("Please select a customer"); return; }
    if (cart.length === 0 && parseAmount(udharAmount) === null) { toast.error("Please enter a valid amount"); return; }
    if (cart.length > 0 && cartTotal <= 0) { toast.error("Total must be more than zero"); return; }
    setSubmitting(true);
    try {
      const total = udharTotal;
      const note = udharNote.trim();
      const desc = cart.length
        ? (note ? note + " — " : "") + cart.map(i => `${i.product.name}${i.qty > 1 ? ` ×${i.qty}` : ""}`).join(", ")
        : note || "Udhar";
      const items: TxnItem[] = cart.map(i => ({
        productId: i.product.id, name: i.product.name, qty: i.qty,
        unitPrice: i.unitPrice, costPrice: i.product.costPrice || 0, unit: i.product.unit,
      }));
      const receiptNo = makeReceiptNo("UDH");
      const when = dateInputToISO(date);
      // One atomic record: balance and stock are derived from it.
      await addTransaction({ customerId: selectedCustomer.id, type: "credit", amount: total, description: desc, date: when, items, receiptNo });
      setSavedUdhar({ customer: selectedCustomer, items: [...cart], total, date: when, receiptNo });
      setShowReceipt(true);
      toast.success(`Udhar of ${formatCurrency(total)} recorded`);
      setCart([]); setUdharNote(""); setUdharAmount("");
    } catch (err) { toast.error(errorMessage(err, "Failed to record udhar.")); }
    finally { setSubmitting(false); }
  }

  async function handleSavePayment(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    if (!customerId) { toast.error("Please select a customer"); return; }
    const amt = parseAmount(payAmount);
    if (amt === null) { toast.error("Please enter a valid amount"); return; }
    setSubmitting(true);
    try {
      await addTransaction({ customerId, type: "payment", amount: amt, description: payDescription.trim() || "Payment", date: dateInputToISO(date) });
      toast.success(`Payment of ${formatCurrency(amt)} recorded`);
      setPayAmount(""); setPayDescription("");
    } catch (err) { toast.error(errorMessage(err, "Something went wrong.")); }
    finally { setSubmitting(false); }
  }

  const filteredProducts  = products.filter(p => p.name.toLowerCase().includes(productSearch.toLowerCase()) || (p.sku && p.sku.toLowerCase().includes(productSearch.toLowerCase())));
  const filteredCustomers = customers.filter(c => c.name.toLowerCase().includes(customerSearch.toLowerCase()) || c.phone.includes(customerSearch));
  const shopName          = settings?.shopName || "My Shop";
  const currency          = settings?.currency || "Rs.";

  return (
    <>
      {/* Print-only receipt */}
      {savedUdhar && (
        <div className="receipt-print-area hidden print:block">
          <div className="receipt-58" style={{ fontFamily: "monospace", fontSize: "12px", width: "80mm", margin: "0 auto", padding: "4mm" }}>
            <div style={{ textAlign: "center", marginBottom: "8px" }}>
              <div style={{ fontSize: "16px", fontWeight: "bold" }}>{shopName}</div>
              <div style={{ fontSize: "10px", marginTop: "2px" }}>{new Date(savedUdhar.date).toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" })}</div>
              <div style={{ fontSize: "10px" }}>Ref: {savedUdhar.receiptNo}</div>
            </div>
            <div style={{ borderTop: "1px dashed #000", margin: "6px 0" }} />
            <div style={{ marginBottom: "6px", fontSize: "11px" }}>
              Customer: <strong>{savedUdhar.customer.name}</strong>
              {savedUdhar.customer.phone && <> | {savedUdhar.customer.phone}</>}
            </div>
            <div style={{ fontSize: "11px", marginBottom: "4px", fontStyle: "italic" }}>UDHAR (Credit)</div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "11px" }}>
              <thead><tr>
                <th style={{ textAlign: "left", paddingBottom: "4px" }}>Item</th>
                <th style={{ textAlign: "center" }}>Qty</th>
                <th style={{ textAlign: "right" }}>Price</th>
                <th style={{ textAlign: "right" }}>Total</th>
              </tr></thead>
              <tbody>
                {savedUdhar.items.map(item => (
                  <tr key={item.product.id}>
                    <td style={{ paddingBottom: "3px", maxWidth: "120px", wordBreak: "break-word" }}>{item.product.name}</td>
                    <td style={{ textAlign: "center" }}>{item.qty}</td>
                    <td style={{ textAlign: "right" }}>{item.unitPrice.toLocaleString()}</td>
                    <td style={{ textAlign: "right" }}>{(item.qty * item.unitPrice).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ borderTop: "1px dashed #000", margin: "6px 0" }} />
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "bold", fontSize: "13px" }}>
              <span>TOTAL UDHAR</span><span>{currency} {savedUdhar.total.toLocaleString()}</span>
            </div>
            <div style={{ marginTop: "4px", fontSize: "10px", textAlign: "center" }}>* Charged to account (Udhar)</div>
            <div style={{ borderTop: "1px dashed #000", margin: "8px 0" }} />
            <div style={{ textAlign: "center", fontSize: "10px" }}>{settings?.receiptFooter || "Thank you!"}</div>
          </div>
        </div>
      )}

      <div className="max-w-lg mx-auto animate-fade-in print:hidden space-y-4">

        {showScanner && <BarcodeScanner onScan={handleScan} onClose={() => setShowScanner(false)} />}

        {/* Customer Picker */}
        {showCustomerPicker && (
          <div className="fixed inset-0 z-40 bg-black/60 flex items-end sm:items-center justify-center p-4" onClick={() => setShowCustomerPicker(false)}>
            <div className="bg-card rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="p-4 border-b border-border flex items-center justify-between">
                <h3 className="font-display font-semibold text-card-foreground">Select Customer</h3>
                <button onClick={() => setShowCustomerPicker(false)} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"><X className="w-4 h-4" /></button>
              </div>
              <div className="p-3 border-b border-border">
                <input autoFocus type="text" placeholder="Search name or phone..."
                  value={customerSearch} onChange={e => setCustomerSearch(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
              </div>
              <div className="max-h-64 overflow-y-auto">
                {filteredCustomers.length === 0
                  ? <p className="text-sm text-muted-foreground text-center py-8">No customers found</p>
                  : filteredCustomers.map(c => {
                    const b = c.balance;
                    return (
                      <button key={c.id} onClick={() => selectCustomer(c)} className="w-full flex items-center gap-3 px-4 py-3 hover:bg-muted text-left transition">
                        <div className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center text-sm font-bold shrink-0">{c.name.charAt(0)}</div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-card-foreground truncate">{c.name}</p>
                          {c.phone && <p className="text-xs text-muted-foreground truncate">{c.phone}</p>}
                        </div>
                        {b !== undefined && (
                          <span
                            className={cn(
                              "shrink-0 text-xs font-mono font-semibold tabular-nums text-right max-w-[42%]",
                              b > 0 && "text-destructive",
                              b < 0 && "text-success",
                              b === 0 && "text-muted-foreground",
                            )}
                          >
                            {b > 0 ? `${formatCurrency(b)} due` : b < 0 ? `${formatCurrency(Math.abs(b))} adv` : "Settled"}
                          </span>
                        )}
                      </button>
                    );
                  })
                }
              </div>
              <div className="p-3 border-t border-border">
                <button onClick={() => { setShowCustomerPicker(false); navigate("/customers"); }}
                  className="w-full flex items-center justify-center gap-1.5 py-2 text-sm text-primary font-medium hover:underline">
                  <UserPlus className="w-3.5 h-3.5" /> Add New Customer
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Receipt Modal */}
        <AnimatePresence>
          {showReceipt && savedUdhar && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
              <motion.div initial={{ scale: 0.94, y: 12 }} animate={{ scale: 1, y: 0 }}
                className="bg-card rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-9 h-9 rounded-full bg-success/10 flex items-center justify-center"><Check className="w-5 h-5 text-success" /></div>
                    <div>
                      <p className="font-display font-semibold text-card-foreground">Udhar Recorded!</p>
                      <p className="text-xs text-muted-foreground">{savedUdhar.receiptNo}</p>
                    </div>
                  </div>
                  <button onClick={() => setShowReceipt(false)} className="p-1 text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>
                </div>
                <div className="bg-muted/40 rounded-lg p-3 space-y-1.5 text-sm">
                  <div className="flex justify-between"><span className="text-muted-foreground">Customer</span><span className="font-semibold">{savedUdhar.customer.name}</span></div>
                  {savedUdhar.items.map(item => (
                    <div key={item.product.id} className="flex justify-between text-xs">
                      <span className="text-muted-foreground">{item.product.name} ×{item.qty}</span>
                      <span className="font-mono">{formatCurrency(item.qty * item.unitPrice)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between font-bold text-destructive pt-1 border-t border-border">
                    <span>Total Udhar</span><span className="font-mono">{formatCurrency(savedUdhar.total)}</span>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => window.print()} className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-primary text-primary-foreground rounded-xl font-medium text-sm hover:opacity-90 transition">
                    <Printer className="w-4 h-4" /> Print
                  </button>
                  <button onClick={() => { setShowReceipt(false); navigate(`/customers/${savedUdhar.customer.id}`); }}
                    className="flex-1 py-2.5 bg-secondary text-secondary-foreground rounded-xl font-medium text-sm hover:opacity-90 text-center transition">
                    View Ledger →
                  </button>
                </div>
                <button onClick={() => setShowReceipt(false)} className="w-full text-xs text-muted-foreground hover:underline text-center">Record Another</button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Mode Toggle */}
        <div className="flex rounded-xl border border-border overflow-hidden">
          <button type="button" onClick={() => setMode("credit")}
            className={`flex-1 flex items-center justify-center gap-2 py-3 text-sm font-semibold transition ${mode === "credit" ? "bg-destructive text-destructive-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}>
            <ArrowUpRight className="w-4 h-4" /> Udhar (Credit)
          </button>
          <button type="button" onClick={() => setMode("payment")}
            className={`flex-1 flex items-center justify-center gap-2 py-3 text-sm font-semibold transition ${mode === "payment" ? "bg-success text-success-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}>
            <ArrowDownRight className="w-4 h-4" /> Payment (Wapsi)
          </button>
        </div>

        {/* Customer selector */}
        <div className="bg-card rounded-xl border border-border p-4 shadow-sm space-y-2.5">
          <label className="block text-xs font-medium text-muted-foreground">Customer *</label>
          <button onClick={() => setShowCustomerPicker(true)}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-lg border border-input bg-background text-sm text-left hover:border-ring/50 transition">
            <UserCircle className="w-4 h-4 text-muted-foreground shrink-0" />
            <span className={selectedCustomer ? "text-foreground font-medium flex-1 truncate" : "text-muted-foreground flex-1"}>
              {selectedCustomer ? selectedCustomer.name : "Select customer..."}
            </span>
            {selectedCustomer
              ? <button onClick={e => { e.stopPropagation(); setCustomerId(""); }} className="p-0.5 hover:text-destructive text-muted-foreground shrink-0"><X className="w-3.5 h-3.5" /></button>
              : <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
            }
          </button>
          {balance !== null && (
            <div className={`px-4 py-2 rounded-lg text-sm font-medium ${balance > 0 ? "bg-destructive/10 text-destructive" : balance < 0 ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}`}>
              Balance: {balance > 0 ? `${formatCurrency(balance)} due` : balance < 0 ? `${formatCurrency(Math.abs(balance))} advance` : "Settled ✓"}
            </div>
          )}
        </div>

        {/* ── UDHAR (Credit) CART ── */}
        {mode === "credit" && (
          <>
            {/* Add toolbar */}
            <div className="flex gap-2">
              <button onClick={() => setShowScanner(true)}
                className="flex items-center gap-2 px-4 py-2.5 bg-primary text-primary-foreground rounded-xl text-sm font-medium hover:opacity-90 transition shrink-0">
                <Scan className="w-4 h-4" /> {t("scan")}
              </button>
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <input type="text" placeholder="Search products to add..."
                  value={productSearch} onChange={e => { setProductSearch(e.target.value); setShowProductSearch(true); }} onFocus={() => setShowProductSearch(true)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-input bg-card text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                {showProductSearch && productSearch && (
                  <div className="absolute top-full mt-1 left-0 right-0 z-30 bg-card border border-border rounded-xl shadow-xl max-h-56 overflow-y-auto">
                    {filteredProducts.length === 0
                      ? <div className="p-4 text-center">
                          <Package className="w-7 h-7 mx-auto mb-1 text-muted-foreground/30" />
                          <p className="text-sm text-muted-foreground">No products found</p>
                          <button onClick={() => navigate("/products")} className="mt-1 text-xs text-primary hover:underline">Add from Products →</button>
                        </div>
                      : filteredProducts.slice(0, 8).map(p => (
                          <button key={p.id} onMouseDown={() => addToCart(p)} className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-muted text-left transition">
                            <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center text-xs font-bold shrink-0">{p.name.charAt(0)}</div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-card-foreground truncate">{p.name}</p>
                              <p className="text-xs text-muted-foreground">{formatCurrency(p.price)}/{p.unit} · {p.stock} in stock</p>
                            </div>
                            <Plus className="w-4 h-4 text-primary shrink-0" />
                          </button>
                        ))
                    }
                  </div>
                )}
              </div>
              {showProductSearch && <button onClick={() => { setShowProductSearch(false); setProductSearch(""); }} className="p-2.5 rounded-xl hover:bg-muted text-muted-foreground transition shrink-0"><X className="w-4 h-4" /></button>}
            </div>

            {/* Cart */}
            <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-muted-foreground" />
                  <span className="font-display font-semibold text-sm text-card-foreground">Cart · {cart.length} item{cart.length !== 1 ? "s" : ""}</span>
                </div>
                {cart.length > 0 && <button onClick={() => setCart([])} className="text-xs text-muted-foreground hover:text-destructive transition">Clear</button>}
              </div>

              {cart.length === 0 ? (
                <div className="py-10 text-center">
                  <ShoppingCart className="w-9 h-9 mx-auto mb-2 text-muted-foreground/20" />
                  <p className="text-sm text-muted-foreground">Cart empty — scan or search above, or just enter the amount below</p>
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {cart.map(item => (
                    <div key={item.product.id} className="px-4 py-3 space-y-2">
                      {/* Row 1: avatar + name + delete */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center text-xs font-bold shrink-0">{item.product.name.charAt(0)}</div>
                          <p className="text-sm font-semibold text-card-foreground truncate">{item.product.name}</p>
                        </div>
                        <button onClick={() => removeItem(item.product.id)} className="p-1 rounded-lg hover:bg-destructive/10 hover:text-destructive text-muted-foreground transition shrink-0">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {/* Row 2: price + qty + line total */}
                      <div className="flex items-center gap-2 pl-9">
                        <span className="text-xs text-muted-foreground">{currency}</span>
                        <input type="number" min="0" inputMode="decimal" value={item.unitPrice} onChange={e => updatePrice(item.product.id, e.target.value)}
                          className="w-16 text-xs font-mono text-card-foreground bg-transparent border-b border-dashed border-border focus:outline-none focus:border-primary"
                        />
                        <span className="text-xs text-muted-foreground flex-1">/{item.product.unit}</span>
                        <button onClick={() => updateQty(item.product.id, -1)} className="w-7 h-7 rounded-lg border border-border flex items-center justify-center text-muted-foreground hover:bg-muted transition shrink-0">
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-7 text-center text-sm font-bold text-card-foreground shrink-0">{item.qty}</span>
                        <button onClick={() => updateQty(item.product.id, 1)} className="w-7 h-7 rounded-lg border border-border flex items-center justify-center text-muted-foreground hover:bg-muted transition shrink-0">
                          <Plus className="w-3 h-3" />
                        </button>
                        <span className="w-16 text-right text-sm font-bold font-mono text-card-foreground shrink-0">{formatCurrency(item.qty * item.unitPrice)}</span>
                      </div>
                    </div>
                  ))}
                  <div className="flex items-center justify-between px-4 py-3 bg-muted/30">
                    <span className="font-display font-bold text-sm text-card-foreground">Total Udhar</span>
                    <span className="font-display font-bold text-lg text-destructive font-mono">{formatCurrency(cartTotal)}</span>
                  </div>
                </div>
              )}
            </div>

            {creditWarning && (
              <div className="flex items-center gap-2 px-4 py-3 rounded-lg bg-warning/10 text-warning text-sm border border-warning/20">
                <AlertCircle className="w-4 h-4 shrink-0" /> {creditWarning}
              </div>
            )}

            <div className="bg-card rounded-xl border border-border p-4 shadow-sm space-y-3">
              {cart.length === 0 && (
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1.5">Amount ({settings?.currency || "Rs."}) *</label>
                  <input type="text" inputMode="decimal" placeholder="0" value={udharAmount} onChange={e => setUdharAmount(e.target.value)}
                    className="w-full px-4 py-3 rounded-lg border border-input bg-background text-foreground text-2xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-ring" />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Note (optional)</label>
                <input type="text" placeholder="e.g. Ration, Grocery, Medicine..." value={udharNote} onChange={e => setUdharNote(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Date</label>
                <input type="date" value={date} onChange={e => setDate(e.target.value)} max={today}
                  className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
              </div>
            </div>

            <button onClick={handleSaveUdhar} disabled={submitting || !customerId || udharTotal <= 0}
              className="w-full py-3.5 rounded-xl text-sm font-bold bg-destructive text-destructive-foreground hover:opacity-90 transition active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed">
              {submitting ? "Saving..." : `Record Udhar${udharTotal > 0 ? ` · ${formatCurrency(udharTotal)}` : ""}`}
            </button>
          </>
        )}

        {/* ── PAYMENT MODE ── */}
        {mode === "payment" && (
          <form onSubmit={handleSavePayment} className="bg-card rounded-xl border border-border p-4 shadow-sm space-y-4">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Amount ({settings?.currency || "Rs."}) *</label>
              <input type="text" inputMode="decimal" placeholder="0" value={payAmount} onChange={e => setPayAmount(e.target.value)}
                className="w-full px-4 py-3 rounded-lg border border-input bg-background text-foreground text-2xl font-mono font-bold focus:outline-none focus:ring-2 focus:ring-ring" required />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Description (optional)</label>
              <input type="text" placeholder="e.g. Partial payment, Cash..." value={payDescription} onChange={e => setPayDescription(e.target.value)}
                className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Date</label>
              <input type="date" value={date} onChange={e => setDate(e.target.value)} max={today}
                className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring" />
            </div>
            <button type="submit" disabled={submitting || !customerId}
              className="w-full py-3.5 rounded-xl text-sm font-bold bg-success text-success-foreground hover:opacity-90 transition active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed">
              {submitting ? "Saving..." : "Record Payment (Wapsi)"}
            </button>
          </form>
        )}

        {customerId && (
          <button onClick={() => navigate(`/customers/${customerId}`)} className="w-full py-2 text-sm text-primary hover:underline text-center">
            View {selectedCustomer?.name || "Customer"} Ledger →
          </button>
        )}
      </div>
    </>
  );
}
