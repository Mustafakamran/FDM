/**
 * DEV-ONLY shim for `@tauri-apps/api/core` (wired by the Vite alias in
 * vite.config.ts during `vite serve` / `tauri dev`; never in builds).
 *
 * Re-exports the real module, but `invoke` first asks the dev mock (installed
 * by the dev menu's "Use mock data" toggle) whether it answers that command.
 * Unmocked commands - window, reveal, events, settings - go to the real
 * backend untouched.
 */
// @ts-expect-error resolved by the dev-only Vite alias
import * as real from "tauri-real-core";
// @ts-expect-error resolved by the dev-only Vite alias
export * from "tauri-real-core";

interface DevMock {
  has: (cmd: string) => boolean;
  handle: (cmd: string, args: Record<string, unknown>) => unknown;
}

export function invoke<T>(cmd: string, args?: Record<string, unknown>, options?: unknown): Promise<T> {
  const mock = (globalThis as { __FDM_DEV_MOCK__?: DevMock }).__FDM_DEV_MOCK__;
  if (mock && mock.has(cmd)) return Promise.resolve(mock.handle(cmd, args ?? {}) as T);
  return (real as { invoke: (c: string, a?: unknown, o?: unknown) => Promise<T> }).invoke(cmd, args, options);
}
