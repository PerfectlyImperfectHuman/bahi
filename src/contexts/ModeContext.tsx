/**
 * ModeContext — the ONE source of truth for the app mode (Simple / Advanced /
 * Pro). Previously LanguageContext kept its own copy, so choosing "Pro"
 * on first run left routes locked until the app was reloaded.
 */
import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";
import { initSettings, updateSettings } from "@/lib/db";
import { hasFeature, normaliseMode, type AppMode, type ProFeature } from "@/lib/modeConfig";

interface ModeContextValue {
  mode: AppMode;
  /** Change the active mode and persist it. */
  setMode: (mode: AppMode) => Promise<void>;
  isLoading: boolean;
}

const ModeContext = createContext<ModeContextValue | null>(null);

export function ModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<AppMode>("simple");
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const load = () => initSettings().then((s) => setModeState(normaliseMode(s.shopType)));
    void load().finally(() => setIsLoading(false));
    // The shop's level came from the account (another phone changed it).
    const onPulled = () => void load();
    window.addEventListener("bahi:profile-pulled", onPulled);
    return () => window.removeEventListener("bahi:profile-pulled", onPulled);
  }, []);

  const setMode = useCallback(async (next: AppMode) => {
    setModeState(next);
    await updateSettings({ shopType: next });
  }, []);

  return <ModeContext.Provider value={{ mode, setMode, isLoading }}>{children}</ModeContext.Provider>;
}

export function useMode(): ModeContextValue {
  const ctx = useContext(ModeContext);
  if (!ctx) throw new Error("useMode must be used inside <ModeProvider>");
  return ctx;
}

/** True when the current level shows this Pro tool. */
export function useFeature(feature: ProFeature): boolean {
  return hasFeature(useMode().mode, feature);
}
