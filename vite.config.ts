import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

/**
 * Writes /sw-precache.json — the list of every file in this build — so the
 * service worker can cache the whole app (including lazily loaded screens)
 * for offline use, and drop files from older builds.
 */
function swPrecacheManifest(): Plugin {
  return {
    name: "bahi-sw-precache",
    apply: "build",
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith(".map"));
      this.emitFile({
        type: "asset",
        fileName: "sw-precache.json",
        source: JSON.stringify({ builtAt: new Date().toISOString(), files }),
      });
    },
  };
}

export default defineConfig(() => ({
  plugins: [react(), swPrecacheManifest()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: "::",
    port: 8080,
  },
  // Absolute base. The app uses BrowserRouter, so a relative base ("./")
  // breaks any reload on a nested route (/customers/123 would request
  // /customers/assets/…). Capacitor serves the bundle from the root of its
  // local https server (https://bahi.digitalkhata/), so "/" works there too.
  // Override with BAHI_BASE only if the app is hosted in a sub-folder.
  base: process.env.BAHI_BASE ?? "/",
  build: {
    target: "es2020",
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks: {
          firebase: ["firebase/app", "firebase/auth", "firebase/firestore"],
          vendor: ["react", "react-dom", "react-router-dom"],
          dexie: ["dexie", "dexie-react-hooks"],
        },
      },
    },
  },
}));
