import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
// Urdu font, self-hosted (works offline, never blocks the first screen). Only
// the Arabic-script subset: the browser downloads it only when Urdu is shown.
import "@fontsource/noto-nastaliq-urdu/arabic-400.css";
import "@fontsource/noto-nastaliq-urdu/arabic-700.css";
import "./index.css";
import { registerServiceWorker } from "./lib/registerSW";
import { installNativeBackButton } from "./lib/nativeBack";
import { db } from "./lib/db";
import { installErrorLog } from "./lib/errorLog";

installErrorLog();

// A newer app version (another tab, or an update) wants to upgrade the
// database: close ours and reload so we run the new code instead of failing.
db.on("versionchange", () => {
  db.close();
  window.location.reload();
  return false;
});

// After a deploy, an old open tab may ask for a screen's code file that no
// longer exists. Reload once to get the new version instead of a blank screen;
// the session flag stops a reload loop if the file is truly missing (offline).
window.addEventListener("vite:preloadError", (event) => {
  const key = "bahi_chunk_reload_at";
  const last = Number(sessionStorage.getItem(key) || 0);
  if (Date.now() - last < 30_000) return; // already tried — let the error show
  sessionStorage.setItem(key, String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

// Registers sw-firebase-passthrough.js — handles caching + never intercepts Firebase
registerServiceWorker();
void installNativeBackButton();

// A customer opening the shop's balance link (/s/<token>) sees only that page:
// no PIN, no setup, nothing of a shop on their phone.
const shared = /^\/s\/([A-Za-z0-9_-]{16,64})\/?$/.exec(window.location.pathname);
const PublicBalance = React.lazy(() => import("./screens/PublicBalance"));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {shared ? (
      <React.Suspense fallback={null}>
        <PublicBalance token={shared[1]} />
      </React.Suspense>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
