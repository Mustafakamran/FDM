import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async ({ command }) => ({
  plugins: [react()],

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
