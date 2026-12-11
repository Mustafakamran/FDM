import { describe, it, expect } from "vitest";
import { parseEmails } from "./share-emails";

describe("parseEmails", () => {
  it("splits on commas, spaces and new lines, dedupes, and flags bad ones", () => {
    expect(parseEmails(" a@x.com, B@y.org;a@x.com\nnope  c@z.io ")).toEqual({ valid: ["a@x.com", "B@y.org", "c@z.io"], invalid: ["nope"] });
  });
  it("is empty for blank input", () => {
    expect(parseEmails("  ")).toEqual({ valid: [], invalid: [] });
  });
});
