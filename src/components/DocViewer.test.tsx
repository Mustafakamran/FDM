import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DocViewer } from "./DocViewer";

const reply = (body: string, status = 200) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(new TextEncoder().encode(body), { status }));

afterEach(() => vi.restoreAllMocks());

const view = (name: string, kind: "text" | "sheet" | "docx" | "font", size = 100) =>
  render(<DocViewer url="http://127.0.0.1:1/media" name={name} size={size} kind={kind} loading={<p>loading</p>} failed={(m) => <p>failed: {m}</p>} />);

describe("DocViewer", () => {
  it("shows a text file, and asks only for its start", async () => {
    const f = reply("Scene 1\nINT. STUDIO - DAY");
    view("notes.txt", "text");
    expect(await screen.findByText(/INT\. STUDIO - DAY/)).toBeTruthy();
    expect((f.mock.calls[0][1] as RequestInit).headers).toMatchObject({ Range: "bytes=0-2097151" });
  });

  it("pretty-prints JSON", async () => {
    reply('{"fps":24}');
    view("project.json", "text", 10);
    expect(await screen.findByText(/"fps": 24/)).toBeTruthy();
  });

  it("draws a CSV as a table with column letters and row numbers", async () => {
    reply("Shot,Lens\n1,35mm\n2,85mm");
    view("shotlist.csv", "sheet");
    expect(await screen.findByText("85mm")).toBeTruthy();
    expect(screen.getByText("B")).toBeTruthy();
    expect(screen.getByText("3 rows")).toBeTruthy();
  });

  it("offers the download instead of loading a huge Word file", async () => {
    const f = reply("");
    view("book.docx", "docx", 200 * 1024 * 1024);
    expect(await screen.findByText(/too big to preview/)).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });

  it("says when the file can't be read", async () => {
    reply("nope", 500);
    view("budget.xlsx", "sheet");
    expect(await screen.findByText(/couldn't be read \(500\)/)).toBeTruthy();
    fireEvent.click(document.body);
  });
});
