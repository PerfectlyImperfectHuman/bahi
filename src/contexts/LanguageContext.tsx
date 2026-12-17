import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from "react";
import { dictionaries, type Lang, type StringKey } from "@/lib/i18n";
import { initSettings, updateSettings } from "@/lib/db";

interface LanguageContextValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: StringKey) => string;
  isUrdu: boolean;
  printerWidth: "58mm" | "80mm";
  setPrinterWidth: (w: "58mm" | "80mm") => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  const [printerWidth, setPrinterWidthState] = useState<"58mm" | "80mm">("58mm");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    initSettings()
      .then((s) => {
        const l = s.language === "ur" ? "ur" : "en";
        setLangState(l);
        applyLangToDocument(l);
        setPrinterWidthState(s.printerWidth === "80mm" ? "80mm" : "58mm");
      })
      .finally(() => setReady(true));
  }, []);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    applyLangToDocument(l);
    void updateSettings({ language: l });
  }, []);

  const setPrinterWidth = useCallback((w: "58mm" | "80mm") => {
    setPrinterWidthState(w);
    void updateSettings({ printerWidth: w });
  }, []);

  useEffect(() => {
    document.documentElement.dataset.printerWidth = printerWidth;
    // @page cannot be scoped with a selector, so the 80mm page size lives in
    // its own style element (the 58mm default stays in index.css).
    const id = "bahi-page-size";
    let el = document.getElementById(id) as HTMLStyleElement | null;
    if (printerWidth === "80mm") {
      if (!el) {
        el = document.createElement("style");
        el.id = id;
        document.head.appendChild(el);
      }
      el.textContent = "@media print { @page { size: 80mm auto; margin: 2mm; } }";
    } else {
      el?.remove();
    }
  }, [printerWidth]);

  const t = useCallback((key: StringKey) => dictionaries[lang][key] ?? dictionaries.en[key] ?? key, [lang]);

  if (!ready) return null;

  return (
    <LanguageContext.Provider
      value={{ lang, setLang, t, isUrdu: lang === "ur", printerWidth, setPrinterWidth }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

function applyLangToDocument(l: Lang) {
  const html = document.documentElement;
  html.setAttribute("dir", l === "ur" ? "rtl" : "ltr");
  html.setAttribute("lang", l);
  html.classList.toggle("lang-ur", l === "ur");
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error("useLanguage must be used within LanguageProvider");
  return ctx;
}

export function useT() {
  return useLanguage().t;
}
