import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("print styles hide page content only while a customer statement is shown", () => {
  const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  const blocks = [...css.matchAll(/^@media print \{\r?\n([\s\S]*?)^\}/gm)].map((match) => match[1]);
  const hidden = blocks
    .flatMap((block) => [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)])
    .filter(([, , body]) => /display:\s*none/.test(body))
    .flatMap(([, selectors]) => selectors.split(",").map((selector) => selector.trim()));

  assert.ok(hidden.includes(".page:has(.statement) > :not(main)"));
  assert.ok(hidden.includes("main:has(.statement) > :not(.statement)"));
  for (const selector of hidden) {
    assert.ok(selector.includes(":has(.statement)") || selector.startsWith(".statement"), selector);
  }
});
