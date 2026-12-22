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

interface WebRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
const WebSR = (): (new () => WebRec) | undefined =>
  (globalThis as { SpeechRecognition?: new () => WebRec; webkitSpeechRecognition?: new () => WebRec }).SpeechRecognition ??
  (globalThis as { webkitSpeechRecognition?: new () => WebRec }).webkitSpeechRecognition;

export function canListen(): boolean {
  return isNative() || !!WebSR();
}

export type ListenError = "denied" | "no_speech" | "unavailable" | "network" | "other";

export interface Listening {
  /** Resolves with the words heard ("" when nothing). Rejects with a ListenError. */
  done: Promise<string>;
  stop(): void;
}

/** lang: "ur-PK" or "en-IN". onPartial shows words while the person speaks. */
export function listen(lang: string, onPartial: (text: string) => void): Listening {
  return isNative() ? listenNative(lang, onPartial) : listenWeb(lang, onPartial);
}

function listenWeb(lang: string, onPartial: (t: string) => void): Listening {
  const SR = WebSR();
  if (!SR) return { done: Promise.reject("unavailable" as ListenError), stop: () => {} };
  const rec = new SR();
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let text = "";
  let failed: ListenError | null = null;
  const done = new Promise<string>((resolve, reject) => {
    rec.onresult = (e) => {
      text = Array.from(e.results)
        .map((r) => r[0]?.transcript ?? "")
        .join(" ")
        .trim();
      onPartial(text);
    };
    rec.onerror = (e) => {
      failed =
        e.error === "not-allowed" || e.error === "service-not-allowed"
          ? "denied"
          : e.error === "no-speech"
            ? "no_speech"
            : e.error === "network"
              ? "network"
              : e.error === "aborted"
                ? null
                : "other";
    };
    rec.onend = () => (failed ? reject(failed) : resolve(text));
  });
  try {
    rec.start();
  } catch {
    return { done: Promise.reject("other" as ListenError), stop: () => {} };
  }
  return { done, stop: () => rec.stop() };
}

function listenNative(lang: string, onPartial: (t: string) => void): Listening {
  let text = "";
  let stopFn = () => {};
  const done = (async () => {
    const { SpeechRecognition } = (await import("@capacitor-community/speech-recognition")) as { SpeechRecognition: Native };
    const { available } = await SpeechRecognition.available().catch(() => ({ available: false }));
    if (!available) throw "unavailable" as ListenError;
    let perm = await SpeechRecognition.checkPermissions();
    if (perm.speechRecognition !== "granted") perm = await SpeechRecognition.requestPermissions();
    if (perm.speechRecognition !== "granted") throw "denied" as ListenError;
    return await new Promise<string>((resolve, reject) => {
      const handles: Promise<{ remove: () => Promise<void> }>[] = [];
      const finish = () => {
        handles.forEach((h) => void h.then((x) => x.remove()));
        resolve(text.trim());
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
      stopFn = () => void SpeechRecognition.stop().catch(() => {});
      SpeechRecognition.start({ language: lang, maxResults: 1, partialResults: true, popup: false }).catch((e: unknown) => {
        handles.forEach((h) => void h.then((x) => x.remove()));
        const msg = String((e as Error)?.message ?? e).toLowerCase();
        reject((msg.includes("no match") || msg.includes("no speech") ? "no_speech" : msg.includes("network") ? "network" : "other") as ListenError);
      });
    });
  })();
  return { done, stop: () => stopFn() };
}
