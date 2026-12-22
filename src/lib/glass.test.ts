import { describe, it, expect } from "vitest";
import { cleanGlass, glassVars, materialOf, MATERIALS, savedGlass } from "./glass";

describe("glass", () => {
  it("knows a ready-made material, and when it has been adjusted", () => {
    expect(materialOf({ ...MATERIALS.clear })).toBe("clear");
    expect(materialOf({ ...MATERIALS.clear, blur: 5 })).toBeNull();
  });
  it("broken or missing saved values fall back, and the rest stay in range", () => {
    expect(cleanGlass(undefined)).toEqual(MATERIALS.regular);
    expect(cleanGlass({ blur: 900, tint: -4, colour: NaN, accent: true })).toEqual({ ...MATERIALS.regular, blur: 40, tint: 0, accent: true });
  });
  it("turns into what the styles read", () => {
    expect(glassVars(MATERIALS.tinted)).toMatchObject({ "--g-blur": "12px", "--g-tint": "0.46", "--g-accent": "30%" });
  });
  it("who had Regular gets the new one; anything of their own stays", () => {
    const old = { blur: 10, tint: 42, colour: 190, edge: 35, depth: 30, accent: false };
    expect(savedGlass(old)).toEqual({ blur: 5, tint: 60, colour: 140, edge: 35, depth: 35, accent: false });
    expect(savedGlass({ ...old, blur: 11 })).toEqual({ ...old, blur: 11 });
    expect(savedGlass(MATERIALS.frosted)).toEqual(MATERIALS.frosted);
    expect(savedGlass(undefined)).toEqual(MATERIALS.regular);
  });
});
