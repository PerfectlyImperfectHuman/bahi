import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { registerServiceWorker } from "./lib/registerSW";
import { db } from "./lib/db";

// A newer app version (another tab, or an update) wants to upgrade the
// database: close ours and reload so we run the new code instead of failing.
db.on("versionchange", () => {
  db.close();
  window.location.reload();
  return false;
});

// Registers sw-firebase-passthrough.js — handles caching + never intercepts Firebase
registerServiceWorker();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
