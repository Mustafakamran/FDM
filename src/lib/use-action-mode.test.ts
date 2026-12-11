import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useActionMode, actionStyle } from "./use-action-mode";

function refs(nameRight: number, cellW: number) {
  const cell = { clientWidth: cellW, getBoundingClientRect: () => ({ left: 0 }) } as unknown as HTMLElement;
  const name = { getBoundingClientRect: () => ({ right: nameRight }) } as unknown as HTMLElement;
  return { nameRef: { current: name }, cellRef: { current: cell } };
}

describe("row hover actions", () => {
  it("stay hidden until placed, so they never flash at the row's start", () => {
    const { nameRef, cellRef } = refs(100, 1000);
    const { result } = renderHook(() => useActionMode(nameRef, cellRef));
    expect(actionStyle(result.current)).toMatchObject({ visibility: "hidden" });
    act(() => result.current.measure());
    expect(result.current.mode).toBe("fixed");
    expect(actionStyle(result.current)).toEqual({ left: 640 - 78 });
  });
});
