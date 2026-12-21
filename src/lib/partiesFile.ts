/**
 * Customers / suppliers as a spreadsheet (CSV) and back, and the udhar list
 * as text. Pure functions: no database, easy to test.
 */
import { cell } from "./itemsFile";
import { formatCurrency, roundMoney } from "./utils";
import type { PartyRow } from "@/data/khata";

const COLUMNS = ["name", "phone", "balance", "address", "notes", "credit_limit"] as const;

export function partiesToCsv(rows: PartyRow[], withLimit: boolean): string {
  const cols = withLimit ? COLUMNS : COLUMNS.slice(0, 5);
  const body = rows.map((r) =>
    [r.name, r.phone ? `="${r.phone}"` : "", roundMoney(r.balance), r.address, r.notes, ...(withLimit ? [r.creditLimit ?? 0] : [])]
      .map((v, i) => (i === 1 ? (v ? `"${String(v).replace(/"/g, '""')}"` : "") : cell(v as string | number)))
      .join(","),
  );
  return "\uFEFF" + [cols.join(","), ...body].join("\r\n") + "\r\n";
}

const ALIASES: Record<(typeof COLUMNS)[number], RegExp> = {
  name: /^(name|customer|customer name|supplier|supplier name|party|party name|نام|گاہک|سپلائر)$/i,
  phone: /^(phone|mobile|mobile no|phone no|phone number|contact|number|فون|موبائل|نمبر)$/i,
  balance: /^(balance|due|dues|udhar|amount|outstanding|baqaya|بقایا|ادھار|رقم)$/i,
  address: /^(address|area|پتہ|علاقہ)$/i,
  notes: /^(notes?|remarks?|نوٹ)$/i,
  credit_limit: /^(credit_limit|credit limit|limit|حد)$/i,
};

const num = (s: string | undefined) => {
  const t = (s ?? "").replace(/[,\s]|rs\.?|pkr|روپے/gi, "");
  const neg = /^\(.*\)$/.test(t) || t.startsWith("-");
  const n = Number(t.replace(/[()-]/g, ""));
  return Number.isFinite(n) ? roundMoney(neg ? -n : n) : 0;
};
const unText = (s: string | undefined) => (s ?? "").trim().replace(/^="(.*)"$/, "$1").replace(/^'/, "");

/** Rows read from a CSV (header row needed: at least a name column). null when no name column is found. */
export function csvToParties(rows: string[][]): PartyRow[] | null {
  if (!rows.length) return null;
  const head = rows[0].map((h) => h.trim());
  const at = (c: (typeof COLUMNS)[number]) => head.findIndex((h) => ALIASES[c].test(h));
  const iName = at("name");
  if (iName < 0) return null;
  const [iPhone, iBal, iAddr, iNotes, iLimit] = [at("phone"), at("balance"), at("address"), at("notes"), at("credit_limit")];
  const out: PartyRow[] = [];
  for (const r of rows.slice(1)) {
    const name = unText(r[iName]).slice(0, 120);
    if (!name) continue;
    out.push({
      name,
      phone: iPhone >= 0 ? unText(r[iPhone]).replace(/[^\d+\-\s]/g, "").trim().slice(0, 40) : "",
      balance: iBal >= 0 ? num(r[iBal]) : 0,
      address: iAddr >= 0 ? unText(r[iAddr]).slice(0, 300) : "",
      notes: iNotes >= 0 ? unText(r[iNotes]).slice(0, 1000) : "",
      creditLimit: iLimit >= 0 ? Math.max(0, num(r[iLimit])) : 0,
    });
  }
  return out;
}

/** Everyone who owes, biggest first, as a WhatsApp-friendly list. */
export function udharListText(title: string, totalLabel: string, people: { name: string; balance: number }[]): string {
  const owing = people.filter((p) => p.balance > 0).sort((a, b) => b.balance - a.balance);
  const total = roundMoney(owing.reduce((s, p) => s + p.balance, 0));
  return [`*${title}*`, "", ...owing.map((p, i) => `${i + 1}. ${p.name} — ${formatCurrency(p.balance)}`), "———", `*${totalLabel}: ${formatCurrency(total)}*`].join("\n");
}
