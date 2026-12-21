import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));

import { LinkCard } from "./LinkActions";
import { useProjects } from "../../store/projects";
import { useLinkKinds, useLinkNames } from "../../lib/projects/open-render";
import type { NotionProject } from "../../lib/tauri/projects";

const FOOTAGE = "https://www.dropbox.com/scl/fo/given1/a?rlkey=r&dl=0";
const CUT = "https://www.dropbox.com/scl/fo/cut1/a?rlkey=r&dl=0";
const project = { id: "p1", name: "Mia & Leo", client: "Lumen Media", rawLinks: [], briefLinks: [] } as unknown as NotionProject;

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (_: string, a: { url: string }) => ({ name: a.url === CUT ? "Mia & Leo v2" : "Leo Bar Party 11-13", folder: null, files: [{ accountId: "x", path: "a.mp4", name: "a.mp4", fileId: "", size: 1, modified: "" }] }));
  useLinkKinds.setState({ byLink: {} });
  useLinkNames.setState({ byLink: {} });
  useProjects.setState({ sources: { p1: [FOOTAGE] }, renders: { p1: [{ url: CUT, by: "Noor", at: 1, note: "" }] } });
});

it("the account manager's link goes by its folder's name, and isn't called a render or offered for review", async () => {
  render(<LinkCard p={project} url={FOOTAGE} />);
  expect(await screen.findByText("Leo Bar Party 11-13")).toBeTruthy();
  expect(screen.queryByText("Render")).toBeNull();
  expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
  expect(screen.getByRole("button", { name: "Open folder in FDM" })).toBeTruthy();
});

it("the editor's link has its name too, and is a render to review", async () => {
  render(<LinkCard p={project} url={CUT} />);
  expect(await screen.findByText("Mia & Leo v2")).toBeTruthy();
  expect(screen.getByText("Render")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Review" })).toBeTruthy();
});
