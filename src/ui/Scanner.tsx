import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Flashlight, FlashlightOff, Keyboard, RefreshCw, X, ZoomIn } from "lucide-react";
import { useTr } from "@/lib/tr";
import { beep, getDetector, pickHit, ReadVoter, secondOpinionAgrees } from "@/lib/scan";
import { cn } from "@/lib/utils";

export interface ScanFeedback {
  ok: boolean;
  text: string;
}

type Phase = "starting" | "scanning" | "error";

/**
 * Full-screen camera scanner.
 *
 * single (default): the first good read calls onScan and the parent closes it.
 * continuous: stays open for billing or stock-taking. onScan returns what to
 * show ("Added: Tapal 190g ×2"); the same code is ignored for 1.5 s so one
 * long look at a pack doesn't add it five times.
 */
export function Scanner({
  open,
  onClose,
  onScan,
  continuous = false,
  title,
  isKnown,
}: {
  open: boolean;
  onClose: () => void;
  onScan: (code: string) => ScanFeedback | void | Promise<ScanFeedback | void>;
  continuous?: boolean;
  title?: string;
  /** A code that is an item in the shop: one clean frame is enough for it. */
  isKnown?: (code: string) => boolean;
}) {
  if (!open) return null;
  return createPortal(<ScannerBody onClose={onClose} onScan={onScan} continuous={continuous} title={title} isKnown={isKnown} />, document.body);
}

function ScannerBody({
  onClose,
  onScan,
  continuous,
  title,
  isKnown,
}: {
  onClose: () => void;
  onScan: (code: string) => ScanFeedback | void | Promise<ScanFeedback | void>;
  continuous: boolean;
  title?: string;
  isKnown?: (code: string) => boolean;
}) {
  const knownRef = useRef(isKnown);
  knownRef.current = isKnown;
  const tr = useTr();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const session = useRef(0);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const [phase, setPhase] = useState<Phase>("starting");
  const [error, setError] = useState("");
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState("");
  const [torch, setTorch] = useState<boolean | null>(null); // null = not supported
  const [zoom, setZoom] = useState<{ min: number; max: number; on: boolean } | null>(null);
  const [feedback, setFeedback] = useState<(ScanFeedback & { n: number }) | null>(null);
  const [count, setCount] = useState(0);

  const deliver = useCallback(
    async (value: string) => {
      const res = await onScanRef.current(value);
      if (res) {
        beep(res.ok);
        setFeedback((f) => ({ ...res, n: (f?.n ?? 0) + 1 }));
        if (res.ok) setCount((c) => c + 1);
      } else {
        beep(true);
      }
    },
    [],
  );

  const stop = useCallback(() => {
    session.current += 1;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  const start = useCallback(async () => {
    stop();
    const my = ++session.current;
    const live = () => session.current === my;
    setPhase("starting");
    setError("");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("NoCamera");
      const [{ detector, native }, s] = await Promise.all([
        getDetector(),
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        }),
      ]);
      if (!live()) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = s;
      const track = s.getVideoTracks()[0];
      const caps = (track.getCapabilities?.() ?? {}) as MediaTrackCapabilities & {
        torch?: boolean;
        zoom?: { min: number; max: number };
        focusMode?: string[];
      };
      if (caps.focusMode?.includes("continuous")) {
        void track.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
      }
      setTorch(caps.torch ? false : null);
      setZoom(caps.zoom && caps.zoom.max >= 2 ? { min: caps.zoom.min, max: caps.zoom.max, on: false } : null);

      const v = video.current!;
      v.srcObject = s;
      await v.play();
      if (!live()) return;
      setPhase("scanning");

      // Read the middle of the frame (where the guide box is), scaled down —
      // faster, and ignores other barcodes lying around the counter.
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      let lastCode = "";
      let lastAt = 0;
      const voter = new ReadVoter();
      let busy = false;

      const loop = async () => {
        if (!live()) return;
        if (!busy && v.readyState >= 2 && !document.hidden) {
          busy = true;
          try {
            const vw = v.videoWidth;
            const vh = v.videoHeight;
            const cw = Math.round(vw * 0.86);
            const ch = Math.round(vh * 0.56);
            const scale = Math.min(1, 1100 / cw);
            canvas.width = Math.round(cw * scale);
            canvas.height = Math.round(ch * scale);
            ctx.drawImage(v, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
            const found = await detector.detect(canvas);
            const hit = pickHit(found, canvas.width, canvas.height);
            if (!live()) return;
            if (hit) {
              const value = hit.rawValue.trim();
              const known = !!knownRef.current?.(value);
              let sure = voter.accept(value, hit.format, known);
              // The built-in reader double-checks a new shop code before trusting it.
              if (sure && !known && !native && /^(ean_13|ean_8|upc_a|upc_e)$/.test(hit.format)) {
                sure = await secondOpinionAgrees(ctx.getImageData(0, 0, canvas.width, canvas.height), value);
                if (!sure) voter.reset();
              }
              const now = performance.now();
              if (sure && !(value === lastCode && now - lastAt < 1500)) {
                lastCode = value;
                lastAt = now;
                await deliver(value);
                if (!continuous) return; // parent closes us
              } else if (sure) {
                lastAt = now; // still looking at the same pack: keep it suppressed
              }
            } else {
              voter.miss();
            }
          } catch {
            /* a bad frame — keep going */
          } finally {
            busy = false;
          }
        }
        if (live()) setTimeout(loop, 60);
      };
      void loop();
    } catch (e) {
      if (!live()) return;
      const name = e instanceof Error ? e.name || e.message : String(e);
      setError(
        /NotAllowed|Permission|Security/i.test(name)
          ? tr("scan_err_permission")
          : /NotFound|NoCamera|Overconstrained/i.test(name)
            ? tr("scan_err_nocamera")
            : tr("scan_err_generic"),
      );
      setPhase("error");
    }
  }, [continuous, deliver, stop, tr]);

  useEffect(() => {
    if (typing) {
      stop();
      return;
    }
    void start();
    return stop;
  }, [typing, start, stop]);

  // Hold the page still and let Back / Escape close the scanner.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 2200);
    return () => clearTimeout(t);
  }, [feedback]);

  async function toggleTorch() {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  }
  async function toggleZoom() {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || !zoom) return;
    const next = !zoom.on;
    try {
      await track.applyConstraints({ advanced: [{ zoom: next ? Math.min(2, zoom.max) : Math.max(1, zoom.min) } as MediaTrackConstraintSet] });
      setZoom({ ...zoom, on: next });
    } catch {
      setZoom(null);
    }
  }

  async function submitTyped(e: React.FormEvent) {
    e.preventDefault();
    const c = code.trim();
    if (!c) return;
    setCode("");
    await deliver(c);
  }

  return (
    <div data-scanner="" className="fixed inset-0 z-[80] flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label={title ?? tr("scan_title")}>
      {/* top bar */}
      <div className="relative z-10 flex items-center gap-2 px-3 pt-[max(0.75rem,var(--sat))] pb-3">
        <button type="button" onClick={onClose} aria-label={tr("close")} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 hover:bg-white/20">
          <X className="h-6 w-6" />
        </button>
        <p className="flex-1 truncate text-center text-base font-semibold">{title ?? tr("scan_title")}</p>
        {torch !== null && !typing ? (
          <button
            type="button"
            onClick={toggleTorch}
            aria-label={tr("scan_torch")}
            aria-pressed={torch}
            className={cn("grid h-11 w-11 place-items-center rounded-full", torch ? "bg-white text-black" : "bg-white/10 hover:bg-white/20")}
          >
            {torch ? <Flashlight className="h-5 w-5" /> : <FlashlightOff className="h-5 w-5" />}
          </button>
        ) : (
          <span className="w-11" />
        )}
      </div>

      {/* camera */}
      <div className="relative flex-1 overflow-hidden">
        {!typing && (
          <>
            <video ref={video} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
            {/* guide box; everything outside is dimmed */}
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <div className="relative h-[34%] max-h-56 w-[82%] max-w-md rounded-3xl shadow-[0_0_0_200vmax_rgba(0,0,0,0.55)]">
                <span className="absolute -left-0.5 -top-0.5 h-8 w-8 rounded-tl-3xl border-l-4 border-t-4 border-white" />
                <span className="absolute -right-0.5 -top-0.5 h-8 w-8 rounded-tr-3xl border-r-4 border-t-4 border-white" />
                <span className="absolute -bottom-0.5 -left-0.5 h-8 w-8 rounded-bl-3xl border-b-4 border-l-4 border-white" />
                <span className="absolute -bottom-0.5 -right-0.5 h-8 w-8 rounded-br-3xl border-b-4 border-r-4 border-white" />
                {phase === "scanning" && <span className="absolute inset-x-6 top-1/2 h-0.5 rounded bg-primary shadow-[0_0_12px_2px_hsl(var(--primary))] animate-pulse" />}
              </div>
            </div>
            <p className="pointer-events-none absolute inset-x-0 top-[calc(50%+min(17%,7rem)+1rem)] px-6 text-center text-sm text-white/85">
              {phase === "starting" ? tr("scan_starting") : phase === "scanning" ? tr("scan_hint") : ""}
            </p>
          </>
        )}

        {phase === "error" && !typing && (
          <div className="absolute inset-0 grid place-items-center p-6">
            <div className="max-w-sm rounded-2xl bg-white/10 p-5 text-center">
              <p className="text-base">{error}</p>
              <div className="mt-4 flex justify-center gap-2">
                <button type="button" onClick={() => void start()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-white px-4 font-semibold text-black">
                  <RefreshCw className="h-4 w-4" /> {tr("retry")}
                </button>
                <button type="button" onClick={() => setTyping(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-white/15 px-4 font-semibold">
                  <Keyboard className="h-4 w-4" /> {tr("scan_type")}
                </button>
              </div>
            </div>
          </div>
        )}

        {typing && (
          <form onSubmit={submitTyped} className="mx-auto mt-10 w-full max-w-sm px-6">
            <label htmlFor="typed-code" className="mb-2 block text-sm text-white/80">
              {tr("scan_type_label")}
            </label>
            <input
              id="typed-code"
              autoFocus
              inputMode="numeric"
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="num h-14 w-full rounded-2xl border-2 border-white/30 bg-white/10 px-4 text-2xl tracking-wider text-white outline-none focus:border-white"
            />
            <button type="submit" className="mt-3 h-12 w-full rounded-2xl bg-white font-semibold text-black">
              {tr("scan_use_code")}
            </button>
          </form>
        )}

        {/* result of the last read (continuous mode) */}
        {feedback && (
          <div key={feedback.n} className="absolute inset-x-4 bottom-4 mx-auto max-w-md animate-in fade-in slide-in-from-bottom-2 duration-200">
            <div className={cn("rounded-2xl px-4 py-3 text-center text-base font-semibold shadow-lg", feedback.ok ? "bg-success text-success-foreground" : "bg-destructive text-destructive-foreground")}>
              {feedback.text}
            </div>
          </div>
        )}
      </div>

      {/* bottom bar */}
      <div className="flex items-center gap-3 px-4 pt-3 pb-[max(1rem,var(--sab))]">
        <button
          type="button"
          onClick={() => setTyping((t) => !t)}
          className="inline-flex h-12 items-center gap-2 rounded-full bg-white/10 px-4 text-sm font-medium hover:bg-white/20"
        >
          <Keyboard className="h-5 w-5" /> {typing ? tr("scan_use_camera") : tr("scan_type")}
        </button>
        {zoom && !typing && (
          <button
            type="button"
            onClick={toggleZoom}
            aria-pressed={zoom.on}
            className={cn("inline-flex h-12 items-center gap-1.5 rounded-full px-4 text-sm font-medium", zoom.on ? "bg-white text-black" : "bg-white/10 hover:bg-white/20")}
          >
            <ZoomIn className="h-5 w-5" /> 2×
          </button>
        )}
        <span className="flex-1" />
        {continuous && (
          <button type="button" onClick={onClose} className="h-12 rounded-full bg-primary px-6 text-base font-semibold text-primary-foreground">
            {count > 0 ? tr("scan_done_n", { n: count }) : tr("done")}
          </button>
        )}
      </div>
    </div>
  );
}
