/**
 * Listen once and return what was said.
 *  - Phone app (Android): the speech-recognition plugin (the WebView has no
 *    speech API of its own). Uses the phone's Google voice typing, which
 *    knows Urdu.
 *  - Browser: the Web Speech API (Chrome / Edge / Samsung Internet).
 * Firefox and some phones have neither: the screen then offers typing.
 */

type Native = typeof import("@capacitor-community/speech-recognition").SpeechRecognition;

const isNative = () => !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

interface WebAlt {
  transcript: string;
  confidence: number;
}
interface WebRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  phrases?: unknown[];
  onresult: ((e: { results: ArrayLike<ArrayLike<WebAlt> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
const WebSR = (): (new () => WebRec) | undefined =>
  (globalThis as { SpeechRecognition?: new () => WebRec; webkitSpeechRecognition?: new () => WebRec }).SpeechRecognition ??
  (globalThis as { webkitSpeechRecognition?: new () => WebRec }).webkitSpeechRecognition;
/** Chrome's contextual biasing (newer versions): phrases the recogniser should expect. */
const Phrase = (): (new (phrase: string, boost?: number) => unknown) | undefined =>
  (globalThis as { SpeechRecognitionPhrase?: new (phrase: string, boost?: number) => unknown }).SpeechRecognitionPhrase;

export function canListen(): boolean {
  return isNative() || !!WebSR();
}

export type ListenError = "denied" | "no_speech" | "unavailable" | "network" | "language" | "other";

/** What was heard: the recogniser's guesses, best first. */
export interface Heard {
  text: string;
  alts: { text: string; confidence?: number }[];
}

export interface Listening {
  /** Resolves with what was heard (text "" when nothing). Rejects with a ListenError. */
  done: Promise<Heard>;
  stop(): void;
}

/**
 * lang: "ur-PK" or "en-IN". onPartial shows words while the person speaks.
 * hints: the shop's own names and words, so the recogniser expects them.
 */
export function listen(lang: string, onPartial: (text: string) => void, hints: string[] = []): Listening {
  return isNative() ? listenNative(lang, onPartial, hints) : listenWeb(lang, onPartial, hints);
}

const KHATA_WORDS = ["udhar", "jama", "wasool", "ادھار", "جمع", "وصول", "ہزار", "روپے", "hazar", "rupay"];

function listenWeb(lang: string, onPartial: (t: string) => void, hints: string[], withPhrases = true): Listening {
  const SR = WebSR();
  if (!SR) return { done: Promise.reject("unavailable" as ListenError), stop: () => {} };
  const rec = new SR();
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 5;
  const P = Phrase();
  let biased = false;
  if (withPhrases && P && "phrases" in rec && hints.length) {
    try {
      rec.phrases = [...hints.slice(0, 200), ...KHATA_WORDS].map((h) => new P(h, 5));
      biased = true;
    } catch {
      biased = false;
    }
  }
  let alts: { text: string; confidence?: number }[] = [];
  let failed: ListenError | null = null;
  let retry: Listening | null = null;
  const done = new Promise<Heard>((resolve, reject) => {
    rec.onresult = (e) => {
      const results = Array.from(e.results);
      // Alternatives come per result; for one short line there is one result.
      const n = Math.max(1, ...results.map((r) => r.length));
      alts = Array.from({ length: n }, (_, k) => {
        const text = results.map((r) => (r[k] ?? r[0])?.transcript ?? "").join(" ").replace(/\s+/g, " ").trim();
        const conf = results.map((r) => (r[k] ?? r[0])?.confidence ?? 0);
        return { text, confidence: conf.length ? Math.min(...conf) : undefined };
      }).filter((a, i, all) => a.text && all.findIndex((b) => b.text === a.text) === i);
      onPartial(alts[0]?.text ?? "");
    };
    rec.onerror = (e) => {
      if (biased && (e.error === "phrases-not-supported" || e.error === "language-not-supported")) {
        // This browser has the setting but not for this language: listen again without it.
        retry = listenWeb(lang, onPartial, hints, false);
        retry.done.then(resolve, reject);
        return;
      }
      failed =
        e.error === "not-allowed" || e.error === "service-not-allowed"
          ? "denied"
          : e.error === "no-speech"
            ? "no_speech"
            : e.error === "network"
              ? "network"
              : e.error === "language-not-supported"
                ? "language"
                : e.error === "aborted"
                  ? null
                  : "other";
    };
    rec.onend = () => {
      if (retry) return;
      if (failed) reject(failed);
      else resolve({ text: alts[0]?.text ?? "", alts });
    };
  });
  try {
    rec.start();
  } catch {
    return { done: Promise.reject("other" as ListenError), stop: () => {} };
  }
  return { done, stop: () => (retry ? retry.stop() : rec.stop()) };
}

interface BahiSpeechPlugin {
  available(): Promise<{ available: boolean; biasing: boolean }>;
  start(o: { language: string; maxResults: number; hints: string[] }): Promise<{ matches: string[]; scores: number[] }>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  addListener(e: "partial", f: (d: { matches: string[] }) => void): Promise<{ remove: () => Promise<void> }>;
}

/** Our own Android plugin (guesses + name hints); the community plugin if the app is older. */
function listenNative(lang: string, onPartial: (t: string) => void, hints: string[]): Listening {
  let stopFn = () => {};
  const done = (async (): Promise<Heard> => {
    const { registerPlugin } = await import("@capacitor/core");
    const Bahi = registerPlugin<BahiSpeechPlugin>("BahiSpeech");
    let own = false;
    try {
      own = (await Bahi.available()).available;
    } catch {
      own = false; // plugin missing in this build
    }
    if (!own) return listenCommunity(lang, onPartial, (f) => (stopFn = f));
    const handle = await Bahi.addListener("partial", (d) => d.matches?.[0] && onPartial(d.matches[0]));
    stopFn = () => void Bahi.stop().catch(() => {});
    try {
      const r = await Bahi.start({ language: lang, maxResults: 5, hints: [...hints.slice(0, 280), ...KHATA_WORDS] });
      const alts = (r.matches ?? []).map((text, i) => ({ text, confidence: r.scores?.[i] }));
      return { text: alts[0]?.text ?? "", alts };
    } catch (e) {
      const code = String((e as { code?: string; message?: string })?.code ?? (e as Error)?.message ?? e);
      throw (["denied", "no_speech", "network", "unavailable", "language"].includes(code) ? code : code === "aborted" ? "no_speech" : "other") as ListenError;
    } finally {
      void handle.remove();
    }
  })();
  return { done, stop: () => stopFn() };
}

async function listenCommunity(lang: string, onPartial: (t: string) => void, setStop: (f: () => void) => void): Promise<Heard> {
  const { SpeechRecognition } = (await import("@capacitor-community/speech-recognition")) as { SpeechRecognition: Native };
  const { available } = await SpeechRecognition.available().catch(() => ({ available: false }));
  if (!available) throw "unavailable" as ListenError;
  let perm = await SpeechRecognition.checkPermissions();
  if (perm.speechRecognition !== "granted") perm = await SpeechRecognition.requestPermissions();
  if (perm.speechRecognition !== "granted") throw "denied" as ListenError;
  let text = "";
  return await new Promise<Heard>((resolve, reject) => {
    const handles: Promise<{ remove: () => Promise<void> }>[] = [];
    const finish = () => {
      handles.forEach((h) => void h.then((x) => x.remove()));
      resolve({ text: text.trim(), alts: text.trim() ? [{ text: text.trim() }] : [] });
    };
    handles.push(
      SpeechRecognition.addListener("partialResults", (d: { matches?: string[] }) => {
        if (d.matches?.[0]) {
          text = d.matches[0];
          onPartial(text);
        }
      }),
    );
    handles.push(
      SpeechRecognition.addListener("listeningState", (d: { status: "started" | "stopped" }) => {
        if (d.status === "stopped") finish();
      }),
    );
    setStop(() => void SpeechRecognition.stop().catch(() => {}));
    SpeechRecognition.start({ language: lang, maxResults: 1, partialResults: true, popup: false }).catch((e: unknown) => {
      handles.forEach((h) => void h.then((x) => x.remove()));
      const msg = String((e as Error)?.message ?? e).toLowerCase();
      reject((msg.includes("no match") || msg.includes("no speech") ? "no_speech" : msg.includes("network") ? "network" : "other") as ListenError);
    });
  });
}
