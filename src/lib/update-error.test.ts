import { describe, expect, it } from "vitest";
import { explainUpdateError } from "./update-error";

describe("update problems in plain words", () => {
  it("a release still being built for this system isn't an error", () => {
    for (const e of [
      'None of the fallback platforms `["darwin-aarch64-app", "darwin-aarch64"]` were found in the response `platforms` object',
      "the platform `windows-x86_64` was not found in the response `platforms` object",
    ]) {
      const r = explainUpdateError(e);
      expect(r.notReady).toBe(true);
      expect(r.text).not.toMatch(/platform|darwin|windows-x86/);
    }
  });

  it("says what to do about the rest, without the technical text", () => {
    expect(explainUpdateError("error sending request for url (https://github.com/x/latest.json)").text).toMatch(/internet connection/);
    expect(explainUpdateError("Could not fetch a valid release JSON from the remote").text).toMatch(/try again/i);
    expect(explainUpdateError("The signature verification failed").text).toMatch(/wasn't installed/);
    expect(explainUpdateError("No space left on device (os error 28)").text).toMatch(/space/);
    const odd = explainUpdateError(new Error("xyz 42"));
    expect(odd).toMatchObject({ notReady: false, detail: "xyz 42" });
    expect(odd.text).not.toContain("xyz");
  });
});
