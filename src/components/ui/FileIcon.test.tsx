import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { FolderIcon, FileIcon } from "./FileIcon";

describe("FolderIcon", () => {
  it("is the file browser's two-tone folder, optionally with a download arrow on its front", () => {
    const plain = render(<FileIcon name="" isDir size={32} />).container.innerHTML;
    const { container } = render(<FolderIcon size={32} />);
    expect(container.innerHTML).toBe(plain);
    const dl = render(<FolderIcon size={32} badge="download" />).container;
    expect(dl.querySelector("[data-badge='download']")).toBeTruthy();
  });
});
