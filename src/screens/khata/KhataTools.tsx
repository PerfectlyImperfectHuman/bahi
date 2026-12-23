/**
 * Tools for the whole khata: collect dues, send or print the udhar list, save
 * everyone as a spreadsheet, and bring people in from one (another khata app,
 * Excel, an old register typed up).
 */
import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { FileDown, FileUp, HandCoins, MessageCircle, Printer } from "lucide-react";
import { useTr } from "@/lib/tr";
import { useBusy } from "@/hooks/useBusy";
import { useSettings, type CustomerWithBalance, type SupplierWithBalance } from "@/hooks/useData";
import { importParties, planPartyImport, type PartyRow } from "@/lib/db";
import { saveTextFile } from "@/lib/fileShare";
import { parseCsv } from "@/lib/itemsFile";
import { csvToParties, partiesToCsv, udharListText } from "@/lib/partiesFile";
import { cn, formatCurrency, formatDate, roundMoney, shareOnWhatsApp } from "@/lib/utils";
import { Sheet } from "@/ui/Sheet";
import { Button } from "@/ui/Button";
import { Group, Row } from "@/ui/List";
import { balanceText } from "../shared";
import type { PartyKind } from "./PartyFormSheet";

function ToolIcon({ children }: { children: React.ReactNode }) {
  return <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted text-foreground">{children}</span>;
}

export function KhataToolsMenu({
  open,
  onClose,
  kind,
  people,
  onCollect,
  onImport,
}: {
  open: boolean;
  onClose: () => void;
  kind: PartyKind;
  people: (CustomerWithBalance | SupplierWithBalance)[];
  onCollect: () => void;
  onImport: () => void;
}) {
  const tr = useTr();
  const settings = useSettings();
  const isC = kind === "c";
  const owing = useMemo(() => people.filter((p) => p.balance > 0).sort((a, b) => b.balance - a.balance), [people]);
  const total = roundMoney(owing.reduce((s, p) => s + p.balance, 0));
  const title = `${settings?.shopName ? settings.shopName + " — " : ""}${tr(isC ? "udhar_list" : "supplier_list_title")} (${formatDate(new Date().toISOString())})`;

  async function exportFile() {
    const rows: PartyRow[] = people.map((p) => ({
      name: p.name,
      phone: p.phone,
      balance: p.balance,
      address: p.address ?? "",
      notes: p.notes ?? "",
      creditLimit: isC ? (p as CustomerWithBalance).creditLimit ?? 0 : undefined,
    }));
    const name = `bahi-${isC ? "customers" : "suppliers"}-${new Date().toISOString().slice(0, 10)}.csv`;
    const r = await saveTextFile(name, partiesToCsv(rows, isC), "text/csv");
    if (r !== "cancelled") toast.success(tr("people_file_saved"));
    onClose();
  }

  return (
    <>
      <Sheet open={open} onClose={onClose} title={tr("khata_tools")} focusField={false}>
        <Group>
          {isC && (
            <Row
              icon={<ToolIcon><HandCoins className="h-5 w-5" /></ToolIcon>}
              title={tr("collect_dues")}
              subtitle={owing.length ? tr(owing.length === 1 ? "collect_sub_one" : "collect_sub", { n: owing.length, amount: formatCurrency(total) }) : tr("nobody_owes")}
              onClick={onCollect}
              chevron
            />
          )}
          {owing.length > 0 && (
            <Row
              icon={<ToolIcon><MessageCircle className="h-5 w-5" /></ToolIcon>}
              title={tr("udhar_list_share")}
              subtitle={`${owing.length} · ${formatCurrency(total)}`}
              onClick={() => {
                shareOnWhatsApp(udharListText(title, tr("total"), owing));
                onClose();
              }}
            />
          )}
          {owing.length > 0 && (
            <Row icon={<ToolIcon><Printer className="h-5 w-5" /></ToolIcon>} title={tr("udhar_list_print")} onClick={() => window.print()} />
          )}
        </Group>
        <Group className="mt-4">
          {people.length > 0 && (
            <Row icon={<ToolIcon><FileDown className="h-5 w-5" /></ToolIcon>} title={tr("export_people")} onClick={() => void exportFile()} />
          )}
          <Row icon={<ToolIcon><FileUp className="h-5 w-5" /></ToolIcon>} title={tr("import_people")} onClick={onImport} chevron />
        </Group>
      </Sheet>

      {/* The udhar list on the 58 mm printer */}
      {open &&
        owing.length > 0 &&
        createPortal(
          <div className="receipt-print-area hidden print:block">
            <div className="receipt-58" style={{ fontFamily: "monospace", fontSize: 10, padding: "2mm" }}>
              <div style={{ textAlign: "center", fontWeight: 700, fontSize: 12 }}>{title}</div>
              <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
              {owing.map((p, i) => (
                <div key={p.id} style={{ display: "flex", justifyContent: "space-between", gap: 4 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {i + 1}. {p.name}
                  </span>
                  <span>{roundMoney(p.balance).toLocaleString()}</span>
                </div>
              ))}
              <div style={{ borderTop: "1px solid #000", margin: "4px 0" }} />
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
                <span>{tr("total")}</span>
                <span>{formatCurrency(total)}</span>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/** People from a CSV: preview what is new and what is already in the khata, then add the new ones in one go. */
export function PeopleImportSheet({ open, onClose, kind, existing }: { open: boolean; onClose: () => void; kind: PartyKind; existing: { name: string; phone: string }[] }) {
  const tr = useTr();
  const [busy, run] = useBusy();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState("");
  const [plan, setPlan] = useState<{ add: PartyRow[]; same: PartyRow[] } | null>(null);

  async function read(f: File) {
    const rows = csvToParties(parseCsv(await f.text()));
    if (!rows) return toast.error(tr("import_no_name"));
    const p = planPartyImport(rows, existing);
    if (!p.add.length) return toast(tr("import_nothing_new"));
    setFile(f.name);
    setPlan(p);
  }
  function close() {
    setPlan(null);
    setFile("");
    onClose();
  }
  const owed = plan ? roundMoney(plan.add.reduce((s, r) => s + r.balance, 0)) : 0;

  return (
    <Sheet
      open={open}
      onClose={close}
      title={tr("import_people")}
      focusField={false}
      footer={
        plan ? (
          <Button
            size="lg"
            block
            loading={busy}
            onClick={() =>
              run(async () => {
                const n = await importParties(kind, plan.add, tr("opening_balance"));
                toast.success(tr("import_people_done", { n }));
                close();
              })
            }
          >
            {tr("import_people_go", { n: plan.add.length })}
          </Button>
        ) : (
          <Button size="lg" block icon={<FileUp className="h-5 w-5" />} onClick={() => input.current?.click()}>
            {tr("import_people")}
          </Button>
        )
      }
    >
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv,text/plain"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void read(f);
        }}
      />
      {!plan ? (
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>{tr("import_people_help")}</p>
          <pre className="overflow-x-auto rounded-xl bg-muted p-3 text-xs" dir="ltr">
            name,phone,balance{"\n"}Ali Khan,03001234567,1500{"\n"}Bilal Store,03211234567,-200
          </pre>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{tr("csv_preview", { file })}</p>
          <p className="font-medium">{tr("import_people_preview", { n: plan.add.length, same: plan.same.length })}</p>
          {owed !== 0 && <p className="text-sm">{tr("import_people_total", { amount: formatCurrency(owed) })}</p>}
          <ul className="divide-y divide-border rounded-2xl border border-border text-sm">
            {plan.add.slice(0, 50).map((r, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate">{r.name}</span>
                  {r.phone && (
                    <span className="text-xs text-muted-foreground" dir="ltr">
                      {r.phone}
                    </span>
                  )}
                </span>
                {r.balance !== 0 && <bdi className={cn("num shrink-0 font-medium", r.balance < 0 && "text-success")}>{balanceText(r.balance, tr)}</bdi>}
              </li>
            ))}
            {plan.add.length > 50 && <li className="px-4 py-2.5 text-center text-muted-foreground">+{plan.add.length - 50}</li>}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
