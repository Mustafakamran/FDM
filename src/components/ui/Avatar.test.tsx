import { expect, it } from "vitest";
import { render } from "@testing-library/react";
import { hueOf, initials, People } from "./Avatar";

it("shows a person by their initials", () => {
  expect(["Noor Aziz", "T. Maren Holt", "corin", "FDM · Corin Vale", "  ", "@"].map(initials)).toEqual(["NA", "TH", "C", "CV", "?", "?"]);
});

it("gives the same person the same colour, also when they write from FDM", () => {
  expect(hueOf("Noor Aziz")).toBe(hueOf(" noor aziz "));
  expect(hueOf("FDM · Noor Aziz")).toBe(hueOf("Noor Aziz"));
  expect(new Set(["Noor Aziz", "Tobin Ray", "Maren Holt", "Remy Rivera", "Corin Vale"].map(hueOf)).size).toBeGreaterThan(2);
});

it("writes the names out, and nothing when there's nobody", () => {
  const { container, rerender } = render(<People names={["Noor Aziz", "", "Tobin Ray"]} />);
  expect(container.textContent).toBe("Noor Aziz, Tobin Ray");
  expect(container.querySelectorAll(".avatar")).toHaveLength(2);
  rerender(<People names={["", undefined]} />);
  expect(container.firstChild).toBeNull();
});
