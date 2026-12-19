import { describe, it, expect } from "vitest";
import { cleanGlass, glassVars, materialOf, MATERIALS } from "./glass";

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
});
