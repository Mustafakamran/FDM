import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn(() => Promise.resolve(undefined as unknown));
const handlers: Record<string, (e: { payload: unknown }) => void> = {};
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...(a as [])) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, h: (e: { payload: unknown }) => void) => {
    handlers[name] = h;
    return Promise.resolve(() => {});
  },
}));

import { useSpeedTest, SPEEDTEST_HISTORY_KEY } from "./speedtest";

const AMS = { name: "Amsterdam, Netherlands (Clouvider)", server: "https://ams.example/backend", dlURL: "garbage.php", ulURL: "empty.php", pingURL: "empty.php" };

beforeEach(() => {
  localStorage.clear();
  invokeMock.mockClear();
  useSpeedTest.setState({ status: "idle", history: [], server: null });
});

describe("speed test store", () => {
  it("runs against the chosen server, or Cloudflare (auto) when none is chosen", async () => {
    await useSpeedTest.getState().run();
    expect(invokeMock).toHaveBeenLastCalledWith("start_speed_test", { server: null });
    useSpeedTest.getState().setServer(AMS);
    await useSpeedTest.getState().run();
    expect(invokeMock).toHaveBeenLastCalledWith("start_speed_test", { server: AMS });
    expect(useSpeedTest.getState().status).toBe("running");
  });

  it("keeps a history of finished tests (newest first, remembered) that can be cleared", async () => {
    useSpeedTest.getState().setServer(AMS);
    await useSpeedTest.getState().run();
    handlers["speedtest-ping"]({ payload: { pingMs: 18 } });
    handlers["speedtest-done"]({ payload: { downloadMbps: 412.4, uploadMbps: 95.2, peakDownMbps: 450, peakUpMbps: 99, pingMs: 18 } });
    const h = useSpeedTest.getState().history;
    expect(h).toEqual([expect.objectContaining({ server: "Amsterdam, Netherlands (Clouvider)", down: 412.4, up: 95.2, ping: 18 })]);
    expect(JSON.parse(localStorage.getItem(SPEEDTEST_HISTORY_KEY)!)).toHaveLength(1);
    expect(useSpeedTest.getState().status).toBe("done");
    useSpeedTest.getState().clearHistory();
    expect(useSpeedTest.getState().history).toEqual([]);
    expect(JSON.parse(localStorage.getItem(SPEEDTEST_HISTORY_KEY)!)).toEqual([]);
  });

  it("loads the LibreSpeed server list once", async () => {
    invokeMock.mockImplementation(((cmd: string) => Promise.resolve(cmd === "speedtest_servers" ? [AMS] : undefined)) as never);
    await useSpeedTest.getState().loadServers();
    await useSpeedTest.getState().loadServers();
    expect(useSpeedTest.getState().servers).toEqual([AMS]);
    expect(invokeMock.mock.calls.filter((c) => (c as unknown[])[0] === "speedtest_servers")).toHaveLength(1);
  });
});
