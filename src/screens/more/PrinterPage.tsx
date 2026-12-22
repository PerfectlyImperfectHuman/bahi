import { useEffect, useState, useSyncExternalStore } from "react";
import { Navigate } from "react-router-dom";
import { toast } from "sonner";
import { Bluetooth, BluetoothSearching, Check, Printer, RefreshCw, Vault } from "lucide-react";
import { useTr, type TrKey } from "@/lib/tr";
import { useLanguage } from "@/contexts/LanguageContext";
import { useFeature } from "@/contexts/ModeContext";
import { useSettings } from "@/hooks/useData";
import { TopBar } from "@/ui/TopBar";
import { Group, Row } from "@/ui/List";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { Switch } from "@/ui/Switch";
import { cn } from "@/lib/utils";
import {
  canBle,
  canClassic,
  getPrintPrefs,
  openDrawer,
  pairedPrinters,
  pickBlePrinter,
  printCanvas,
  setPrintPrefs,
  PrintError,
  type PrintPrefs,
} from "@/lib/print/bt";
import { drawTestPage } from "@/lib/print/drawReceipt";

const subscribe = (cb: () => void) => {
  window.addEventListener("bahi:printer", cb);
  return () => window.removeEventListener("bahi:printer", cb);
};
let cache: { raw: string; v: PrintPrefs } = { raw: "", v: {} };
/** The printer settings on this phone, kept fresh across screens. */
export function usePrintPrefs(): PrintPrefs {
  return useSyncExternalStore(subscribe, () => {
    const raw = localStorage.getItem("bahi:printer") ?? "";
    if (raw !== cache.raw) cache = { raw, v: getPrintPrefs() };
    return cache.v;
  });
}

export function printErrorKey(e: unknown): TrKey {
  const code = e instanceof PrintError ? e.code : "failed";
  return code === "unsupported"
    ? "bt_err_unsupported"
    : code === "denied"
      ? "bt_err_denied"
      : code === "off"
        ? "bt_err_off"
        : code === "not_found"
          ? "bt_err_not_printer"
          : code === "cancelled"
            ? "bt_err_cancelled"
            : code === "partial"
              ? "bt_err_partial"
              : "bt_err_failed";
}

export function PrinterPage() {
  const tr = useTr();
  const pro = useFeature("btPrint");
  const { printerWidth, setPrinterWidth } = useLanguage();
  const settings = useSettings();
  const prefs = usePrintPrefs();
  const [paired, setPaired] = useState<{ name: string; address: string; printer: boolean }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const classic = canClassic();
  const bleOk = canBle();

  async function loadPaired() {
    setBusy("list");
    try {
      setPaired(await pairedPrinters());
    } catch (e) {
      toast.error(tr(printErrorKey(e)));
    } finally {
      setBusy(null);
    }
  }
  useEffect(() => {
    if (pro && classic) void loadPaired();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pro, classic]);

  if (!pro) return <Navigate to="/more" replace />;

  async function test(p = prefs.printer) {
    if (!p) return;
    setBusy("test");
    try {
      await printCanvas(drawTestPage(settings?.shopName || "Bahi", printerWidth), p, { cut: prefs.cut });
      toast.success(tr("bt_test_sent"));
    } catch (e) {
      toast.error(tr(printErrorKey(e)));
    } finally {
      setBusy(null);
    }
  }

  async function chooseBle() {
    setBusy("ble");
    try {
      const p = await pickBlePrinter();
      setPrintPrefs({ printer: p });
      toast.success(tr("bt_saved", { name: p.name }));
      await test(p);
    } catch (e) {
      if (!(e instanceof PrintError && e.code === "cancelled")) toast.error(tr(printErrorKey(e)));
    } finally {
      setBusy(null);
    }
  }

  async function chooseClassic(d: { name: string; address: string }) {
    const p = { kind: "spp" as const, id: d.address, name: d.name };
    setPrintPrefs({ printer: p });
    toast.success(tr("bt_saved", { name: d.name }));
    await test(p);
  }

  const chosen = prefs.printer;
  return (
    <>
      <TopBar title={tr("printer")} back="/more" />
      <div className="mx-auto w-full max-w-md space-y-6 px-4 pb-28 pt-4 lg:pb-10">
        <Group>
          <Row
            icon={<Printer className="h-5 w-5 text-muted-foreground" />}
            title={tr("paper_width")}
            right={
              <div className="w-36 shrink-0">
                <Segmented
                  value={printerWidth}
                  onChange={(v) => setPrinterWidth(v)}
                  options={[
                    { value: "58mm", label: "58 mm" },
                    { value: "80mm", label: "80 mm" },
                  ]}
                />
              </div>
            }
          />
        </Group>

        <section className="space-y-3">
          <h3 className="px-1 text-sm font-semibold text-muted-foreground">{tr("bt_printer")}</h3>
          {chosen ? (
            <div className="rounded-2xl border border-primary/40 bg-accent/40 p-4">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                  <Bluetooth className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{chosen.name}</p>
                  <p className="text-sm text-muted-foreground">{tr(chosen.kind === "spp" ? "bt_kind_classic" : "bt_kind_ble")}</p>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Button variant="secondary" loading={busy === "test"} onClick={() => void test()} icon={<Printer className="h-4 w-4" />}>
                  {tr("bt_test")}
                </Button>
                <Button variant="ghost" onClick={() => setPrintPrefs({ printer: undefined })}>
                  {tr("bt_forget")}
                </Button>
              </div>
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">{tr("bt_none")}</p>
          )}

          {classic && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-1">
                <p className="text-sm font-medium">{tr("bt_paired")}</p>
                <Button size="sm" variant="ghost" loading={busy === "list"} icon={<RefreshCw className="h-4 w-4" />} onClick={() => void loadPaired()}>
                  {tr("refresh")}
                </Button>
              </div>
              {paired && paired.length > 0 && (
                <Group>
                  {paired.map((d) => {
                    const on = chosen?.kind === "spp" && chosen.id === d.address;
                    return (
                      <Row
                        key={d.address}
                        onClick={() => void chooseClassic(d)}
                        icon={<Printer className={cn("h-5 w-5", d.printer ? "text-primary" : "text-muted-foreground")} />}
                        title={d.name}
                        subtitle={<span dir="ltr">{d.address}</span>}
                        right={on ? <Check className="h-5 w-5 text-primary" /> : undefined}
                      />
                    );
                  })}
                </Group>
              )}
              {paired && paired.length === 0 && <p className="px-1 text-sm text-muted-foreground">{tr("bt_paired_none")}</p>}
              <p className="px-1 text-sm text-muted-foreground">{tr("bt_pair_hint")}</p>
            </div>
          )}

          {bleOk ? (
            <Button block variant={classic || chosen ? "secondary" : "primary"} size="lg" loading={busy === "ble"} icon={<BluetoothSearching className="h-5 w-5" />} onClick={() => void chooseBle()}>
              {tr(classic ? "bt_find_ble" : chosen ? "bt_change" : "bt_connect")}
            </Button>
          ) : (
            <p className="rounded-2xl bg-muted p-4 text-sm text-muted-foreground">{tr("bt_web_unsupported")}</p>
          )}
        </section>

        {chosen && (
          <Group title={tr("bt_options")}>
            <Row title={tr("bt_auto")} subtitle={tr("bt_auto_sub")} right={<Switch on={!!prefs.auto} onChange={() => setPrintPrefs({ auto: !prefs.auto })} label={tr("bt_auto")} />} />
            <Row title={tr("bt_cut")} subtitle={tr("bt_cut_sub")} right={<Switch on={!!prefs.cut} onChange={() => setPrintPrefs({ cut: !prefs.cut })} label={tr("bt_cut")} />} />
            <Row title={tr("bt_drawer")} subtitle={tr("bt_drawer_sub")} right={<Switch on={!!prefs.drawer} onChange={() => setPrintPrefs({ drawer: !prefs.drawer })} label={tr("bt_drawer")} />} />
            {prefs.drawer && (
              <Row
                icon={<Vault className="h-5 w-5 text-muted-foreground" />}
                title={tr("bt_open_drawer")}
                onClick={() =>
                  void openDrawer(chosen).then(
                    () => toast.success(tr("bt_drawer_opened")),
                    (e) => toast.error(tr(printErrorKey(e))),
                  )
                }
              />
            )}
          </Group>
        )}
        <p className="px-1 text-xs text-muted-foreground">{tr("bt_honest")}</p>
      </div>
    </>
  );
}
