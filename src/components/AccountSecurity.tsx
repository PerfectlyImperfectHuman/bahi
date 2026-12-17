/**
 * AccountSecurity — shown inside the signed-in cloud panel in Settings.
 * Lets the owner move an old 4-digit account PIN to 6 digits and replace an
 * old short (40-bit) recovery code with a new 80-bit one. Both issue a new
 * recovery code, which is shown once.
 */
import { useEffect, useState } from "react";
import { ShieldAlert, KeyRound, RefreshCw, Copy, X } from "lucide-react";
import { toast } from "sonner";
import {
  accountPinLength,
  changeAccountPin,
  currentAccountPhone,
  getRecoveryVersion,
  isValidSignInPin,
  isValidNewPin,
  NEW_PIN_LENGTH,
  regenerateRecoveryCode,
  RC_VERSION,
} from "@/lib/authService";

type Mode = null | "change-pin" | "new-code";

function DigitsInput({
  label,
  value,
  onChange,
  max = 6,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  max?: number;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={max}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, max))}
        className="w-full px-3 py-2.5 rounded-lg border border-input bg-background text-center font-mono tracking-[0.4em] focus:outline-none focus:ring-2 focus:ring-primary/40"
      />
    </label>
  );
}

export function AccountSecurity() {
  const phone = currentAccountPhone();
  const [pinLen, setPinLen] = useState<number | null>(() => (phone ? accountPinLength(phone) : null));
  const [rcVersion, setRcVersion] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [newCode, setNewCode] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    getRecoveryVersion()
      .then((v) => alive && setRcVersion(v))
      .catch(() => {
        /* offline — the warning simply is not shown */
      });
    return () => {
      alive = false;
    };
  }, [newCode]);

  if (!phone) return null;

  const reset = () => {
    setMode(null);
    setCurrent("");
    setNext("");
    setConfirm("");
  };

  const describe = (err: unknown) => {
    const code = (err as { code?: string })?.code ?? "";
    if (code === "bahi/wrong-pin") return "Maujooda account PIN galat hai";
    if (code === "auth/network-request-failed") return "Internet chahiye — connection check karein";
    if (code === "auth/too-many-requests") return "Bohat zyada koshishen — thori dair baad try karein";
    return "Kaam nahi hua — dobara try karein";
  };

  const submit = async () => {
    if (busy) return;
    if (!isValidSignInPin(current)) return toast.error("Maujooda account PIN darj karein");
    if (mode === "change-pin") {
      if (!isValidNewPin(next)) return toast.error(`Naya PIN ${NEW_PIN_LENGTH} digits ka hona chahiye`);
      if (next !== confirm) return toast.error("Naya PIN match nahi kar raha");
    }
    setBusy(true);
    try {
      const { newRecoveryCode } =
        mode === "change-pin" ? await changeAccountPin(current, next) : await regenerateRecoveryCode(current);
      if (mode === "change-pin") setPinLen(next.length);
      setSaved(false);
      setNewCode(newRecoveryCode);
      reset();
    } catch (err) {
      toast.error(describe(err), { duration: 8000 });
    } finally {
      setBusy(false);
    }
  };

  const copy = () =>
    navigator.clipboard
      .writeText(newCode)
      .then(() => toast.success("Code copy ho gaya"))
      .catch(() => toast.error("Copy nahi hua — code likh lein ya screenshot lein"));

  if (newCode) {
    return (
      <div className="rounded-lg border-2 border-dashed border-warning/40 bg-warning/5 p-3 space-y-2">
        <p className="text-xs font-semibold text-warning">Naya recovery code — abhi likh lein ya screenshot lein</p>
        <p className="font-mono font-bold text-primary text-base tracking-wider break-all select-all text-center">
          {newCode}
        </p>
        <button onClick={copy} className="flex items-center gap-1.5 mx-auto text-xs text-muted-foreground">
          <Copy className="w-3.5 h-3.5" /> Copy
        </button>
        <p className="text-[11px] text-muted-foreground">Purana recovery code ab kaam nahi karega.</p>
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-0.5" />
          Maine yeh code mahfooz kar liya hai
        </label>
        <button
          disabled={!saved}
          onClick={() => setNewCode("")}
          className="w-full py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50"
        >
          Ho gaya
        </button>
      </div>
    );
  }

  const weakPin = pinLen !== null && pinLen < NEW_PIN_LENGTH;
  const oldCode = rcVersion !== null && rcVersion < RC_VERSION;

  return (
    <div className="space-y-2">
      {(weakPin || oldCode) && !mode && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-warning/10 border border-warning/25 text-xs text-card-foreground">
          <ShieldAlert className="w-4 h-4 text-warning shrink-0 mt-0.5" />
          <div className="space-y-1">
            {weakPin && <p>Account PIN sirf 4 digits ka hai — ise {NEW_PIN_LENGTH} digits ka bana lein.</p>}
            {oldCode && rcVersion === 0 && <p>Is account ka recovery code save nahi hai — naya bana lein.</p>}
            {oldCode && rcVersion !== 0 && (
              <p>
                Aapka recovery code purane (kamzor) tareeqe ka hai. &quot;Account PIN badlein&quot; se naya
                PIN aur naya code banayein — is se purana code hamesha ke liye bekaar ho jayega.
              </p>
            )}
          </div>
        </div>
      )}

      {!mode ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => setMode("change-pin")}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-border text-xs font-medium hover:bg-muted"
          >
            <KeyRound className="w-3.5 h-3.5" /> Account PIN badlein
          </button>
          <button
            onClick={() => setMode("new-code")}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-border text-xs font-medium hover:bg-muted"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Naya recovery code
          </button>
        </div>
      ) : (
        <div className="rounded-lg border border-border p-3 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">
              {mode === "change-pin" ? "Account PIN badlein" : "Naya recovery code banayein"}
            </p>
            <button onClick={reset} className="p-1 text-muted-foreground" aria-label="Close">
              <X className="w-4 h-4" />
            </button>
          </div>
          <DigitsInput label="Maujooda account PIN" value={current} onChange={setCurrent} />
          {mode === "change-pin" && (
            <>
              <DigitsInput label={`Naya PIN (${NEW_PIN_LENGTH} digits)`} value={next} onChange={setNext} />
              <DigitsInput label="Naya PIN dobara" value={confirm} onChange={setConfirm} />
            </>
          )}
          <p className="text-[11px] text-muted-foreground">
            Naya recovery code milega — purana kaam nahi karega. Internet chahiye.
          </p>
          <button
            onClick={() => void submit()}
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-60"
          >
            {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : "Tasdeeq karein"}
          </button>
        </div>
      )}
    </div>
  );
}
