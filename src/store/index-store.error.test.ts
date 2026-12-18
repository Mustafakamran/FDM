import { expect, it } from "vitest";
import { indexErrorText } from "./index-store";

const rc = (error: string) => `rc operations/list failed: 500 Internal Server Error {\n\t"error": ${JSON.stringify(error)},\n\t"path": "operations/list",\n\t"status": 500\n}`;

it("says why indexing failed in plain words", () => {
  expect(indexErrorText(rc("directory not found"))).toMatch(/couldn't be found/);
  expect(indexErrorText(rc("googleapi: Error 403: User Rate Limit Exceeded"))).toMatch(/limiting requests/);
  expect(indexErrorText(rc('couldn\'t read "Cam A"'))).toBe('Couldn\'t read "Cam A"');
  expect(indexErrorText("rclone not started")).toBe("rclone not started");
});
