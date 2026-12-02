import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../store/file-picker", () => ({ pickFolder: vi.fn(), pickOpen: vi.fn(), pickSave: vi.fn() }));

import { SettingsView } from "./SettingsView";
import { useSettings, effectiveStaging } from "../store/settings";
import { parseNotionId } from "../lib/tauri/projects";

beforeEach(() => {
  invokeMock.mockReset();
  // get_secret returns null on mount so fields start empty.
  invokeMock.mockImplementation((cmd: string) =>
    cmd === "get_secret" ? Promise.resolve(null) : Promise.resolve(undefined),
  );
});

describe("SettingsView", () => {
  it("saves Google credentials to the keychain under the right keys", async () => {
    render(<SettingsView />);

    fireEvent.click(screen.getByText("Cloud API keys")); // credentials live in their tab
    fireEvent.change(screen.getByLabelText("Client ID"), { target: { value: "my-id" } });
    fireEvent.change(screen.getByLabelText("Client Secret"), { target: { value: "my-secret" } });
    fireEvent.click(screen.getByText("Save Google credentials"));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("set_secret", { key: "google_client_id", value: "my-id" });
      expect(invokeMock).toHaveBeenCalledWith("set_secret", { key: "google_client_secret", value: "my-secret" });
    });
  });
  it("saves the Notion token and the database id parsed from its URL, and tests the connection", async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === "get_secret" ? Promise.resolve(null) : cmd === "notion_test" ? Promise.resolve(100) : Promise.resolve(undefined),
    );
    render(<SettingsView />);

    fireEvent.click(screen.getByText("Notion"));
    fireEvent.change(screen.getByLabelText("Integration token"), { target: { value: "secret_abc" } });
    fireEvent.change(screen.getByLabelText("Database URL or ID"), {
      target: { value: "https://www.notion.so/x/fe9df8c79660474bb91ea2b1c0d5a3f4?v=1234" },
    });
    fireEvent.click(screen.getByText("Save Notion connection"));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("set_secret", { key: "notion_token", value: "secret_abc" });
      expect(useSettings.getState().notionDbId).toBe("fe9df8c79660474bb91ea2b1c0d5a3f4");
      expect(useSettings.getState().notionTokenSet).toBe(true);
    });

    fireEvent.click(screen.getByText("Test connection"));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("notion_test", { databaseId: "fe9df8c79660474bb91ea2b1c0d5a3f4" });
      expect(screen.getByText("Connected")).toBeTruthy();
    });
  });
});

describe("Notion test connection", () => {
  it("persists the typed token before testing, without Save", async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === "get_secret" ? Promise.resolve(null) : cmd === "notion_test" ? Promise.resolve(1) : Promise.resolve(undefined),
    );
    render(<SettingsView />);
    fireEvent.click(screen.getByText("Notion"));
    fireEvent.change(screen.getByLabelText("Integration token"), { target: { value: "  secret_xyz " } });
    fireEvent.change(screen.getByLabelText("Database URL or ID"), { target: { value: "d693440de99a41d784e2116000d17efb" } });
    fireEvent.click(screen.getByText("Test connection"));
    await waitFor(() => expect(screen.getByText("Connected")).toBeTruthy());
    const calls = invokeMock.mock.calls.map((c) => c[0]);
    expect(invokeMock).toHaveBeenCalledWith("set_secret", { key: "notion_token", value: "secret_xyz" });
    expect(calls.indexOf("set_secret")).toBeLessThan(calls.indexOf("notion_test"));
  });
});

describe("effectiveStaging", () => {
  it("falls back to the default download folder", () => {
    localStorage.setItem("default_download_folder", "/dl");
    useSettings.setState({ projectStaging: "" });
    expect(effectiveStaging()).toBe("/dl");
    useSettings.setState({ projectStaging: "/stage" });
    expect(effectiveStaging()).toBe("/stage");
    useSettings.setState({ projectStaging: "" });
  });
});

describe("parseNotionId", () => {
  it("extracts a 32-hex id from urls, slugs and dashed uuids", () => {
    expect(parseNotionId("https://www.notion.so/d693440de99a41d784e2116000d17efb?v=abc")).toBe("d693440de99a41d784e2116000d17efb");
    expect(parseNotionId("https://www.notion.so/ws/Edit-d693440de99a41d784e2116000d17efb?v=abc")).toBe("d693440de99a41d784e2116000d17efb");
    expect(parseNotionId("d693440d-e99a-41d7-84e2-116000d17efb")).toBe("d693440de99a41d784e2116000d17efb");
    expect(parseNotionId("nope")).toBeNull();
  });
});
