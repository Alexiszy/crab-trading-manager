import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

test("desktop and browser sources avoid Electron's unsupported prompt API", () => {
  const root = new URL("../", import.meta.url);
  const files = ["index.html"];
  for (const dir of ["src", "electron"]) {
    for (const file of readdirSync(new URL(dir, root), { recursive: true })) {
      if (/\.(?:[cm]?jsx?|html)$/.test(file)) files.push(`${dir}/${file}`);
    }
  }
  for (const file of files) {
    assert.doesNotMatch(readFileSync(new URL(file, root), "utf8"), /\bprompt\s*\(|\bwindow\s*\.\s*prompt\b/, file);
  }
});
