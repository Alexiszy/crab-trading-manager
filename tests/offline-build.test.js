import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Script } from "node:vm";
import { build } from "vite";

test("the production HTML embeds the complete offline app and authorizes its exact script and style", async () => {
  const { output } = await build({ logLevel: "error", build: { write: false } });
  assert.deepEqual(output.map(file => file.fileName).sort(), ["THIRD_PARTY_NOTICES.md", "index.html"]);
  const html = output.find(file => file.fileName === "index.html").source.replace(/\r\n?/g, "\n");
  const [, policy] = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/);
  const [, code] = html.match(/<script>([\s\S]+?)<\/script>/);
  const [, css] = html.match(/<style>([\s\S]+?)<\/style>/);
  const markup = html.replace(code, "").replace(css, "");
  assert.ok(markup.indexOf('<div id="app">') > markup.indexOf("Content-Security-Policy"));
  assert.ok(markup.indexOf("<script>") > markup.indexOf('<div id="app">'));
  assert.doesNotMatch(markup, /\b(?:src|href)="(?!data:)/);
  assert.doesNotMatch(css, /@import|url\((?!data:)/);
  assert.match(css, /[.]statement/);
  assert.doesNotThrow(() => new Script(code));

  const directives = policy.split(/;\s*/);
  assert.ok(directives.includes("default-src 'none'"));
  assert.ok(directives.includes("img-src data:"));
  for (const [name, text] of [["script", code], ["style", css]]) {
    const hash = createHash("sha256").update(text).digest("base64");
    assert.ok(directives.includes(name + "-src 'sha256-" + hash + "'"));
  }
  for (const file of ["favicon.svg", "lake.svg"]) {
    const data = readFileSync(new URL("../public/" + file, import.meta.url)).toString("base64");
    assert.ok(code.includes("data:image/svg+xml;base64," + data));
    assert.ok(!html.includes("./" + file));
    if (file === "favicon.svg") assert.ok(markup.includes("data:image/svg+xml;base64," + data));
  }
});
