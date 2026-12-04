import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { AsyncButton } from "./AsyncButton";

describe("AsyncButton", () => {
  it("is a plain button (no hover arrow) that is busy while its action runs", async () => {
    let finish!: () => void;
    const { container } = render(<AsyncButton onAction={() => new Promise<void>((r) => (finish = r))}>Download</AsyncButton>);
    const btn = screen.getByRole("button", { name: "Download" });
    expect(container.querySelector(".fb-cell, .fb-arrow")).toBeNull();
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finish());
    expect(btn.getAttribute("aria-busy")).toBe("false");
    expect((btn as HTMLButtonElement).disabled).toBe(false);
  });
});
