import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import uiApi from "./ui-api.json";

/**
 * Stamp each build with `ui-build.json` ({ build, api }) for instant UI updates: the app uses a
 * downloaded UI bundle only if it's newer than the UI it shipped with and made for the same native
 * API (see src-tauri/src/ui_update.rs). `UI_BUILD` (set by CI) or the build time in seconds.
 */
// @ts-expect-error process is a nodejs global
const UI_BUILD = Number(process.env.UI_BUILD) || Math.floor(Date.now() / 1000);

function uiBuildStamp() {
  const build = UI_BUILD;
  return {
    name: "fdm-ui-build-stamp",
    apply: "build" as const,
    generateBundle(this: { emitFile: (f: { type: "asset"; fileName: string; source: string }) => void }) {
      this.emitFile({ type: "asset", fileName: "ui-build.json", source: JSON.stringify({ build, api: uiApi.api }) });
    },
  };
}

// This update's release notes (CI's `notes` input), shown in What's new after it installs.
// @ts-expect-error process is a nodejs global
const UI_NOTES: string = process.env.UI_NOTES || "";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async ({ command }) => ({
  plugins: [react(), uiBuildStamp()],
  // The same stamp, readable by the app (Settings shows it - proves an instant UI update landed).
  define: { __UI_BUILD__: JSON.stringify(UI_BUILD), __UI_NOTES__: JSON.stringify(UI_NOTES) },

  // DEV ONLY: route app imports of `@tauri-apps/api/core` through a shim whose
  // `invoke` can be answered by the dev mock-data toggle (src/dev/tauri-core-shim.ts).
  // Tauri's own internals are read-only, so this is the safe seam. Never in builds.
  resolve:
    command === "serve"
      ? {
          alias: [
            { find: /^@tauri-apps\/api\/core$/, replacement: fileURLToPath(new URL("./src/dev/tauri-core-shim.ts", import.meta.url)) },
            { find: /^tauri-real-core$/, replacement: fileURLToPath(new URL("./node_modules/@tauri-apps/api/core.js", import.meta.url)) },
          ],
        }
      : undefined,

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
