import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

test("desktop and browser sources use in-page dialogs instead of native prompt or confirm", () => {
  const root = new URL("../", import.meta.url);
  const files = ["index.html"];
  for (const dir of ["src", "electron"]) {
    for (const file of readdirSync(new URL(dir, root), { recursive: true })) {
      if (/\.(?:[cm]?jsx?|html)$/.test(file)) files.push(`${dir}/${file}`);
    }
  }
  for (const file of files) {
    assert.doesNotMatch(
      readFileSync(new URL(file, root), "utf8"),
      /\b(?:prompt|confirm)\s*\(|\b(?:window|globalThis)\s*\.\s*(?:prompt|confirm)\b/,
      file,
    );
  }
});
