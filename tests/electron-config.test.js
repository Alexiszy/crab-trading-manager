import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import vite from "../vite.config.js";
import desktop from "../electron/window.cjs";

const root = new URL("../", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));

test("Electron loads a relative Vite build from the packaged entry point", () => {
  assert.equal(vite.base, "./");
  assert.equal(pkg.main, "electron/main.cjs");
  assert.ok(statSync(new URL(pkg.main, root)).isFile());
  assert.ok(pkg.devDependencies.electron);
  assert.ok(pkg.devDependencies["electron-builder"]);
});

test("Windows builds separate x64 installer and portable executables", () => {
  const { build } = pkg;
  assert.equal(build.appId, "com.alexiszy.crabtradingmanager");
  assert.equal(build.productName, desktop.windowOptions.title);
  assert.equal(build.directories.output, "release");
  for (const [target, kind] of [["nsis", "setup"], ["portable", "portable"]]) {
    assert.deepEqual(build.win.target.find((item) => item.target === target)?.arch, ["x64"]);
    assert.equal(build[target].artifactName, `crab-trading-manager-${kind}-\${version}-x64.\${ext}`);
  }
  assert.equal(build.nsis.perMachine, false);
  assert.equal(build.nsis.oneClick, false);
  assert.equal(build.nsis.allowToChangeInstallationDirectory, true);
});

test("desktop icons include a 256px PNG and six Windows sizes", () => {
  const png = readFileSync(desktop.windowOptions.icon);
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [256, 256]);
  const ico = readFileSync(new URL(pkg.build.win.icon, root));
  assert.equal(ico.subarray(0, 4).toString("hex"), "00000100");
  assert.equal(ico.readUInt16LE(4), 6);
  for (const [index, size] of [16, 32, 48, 64, 128, 256].entries()) {
    const offset = 6 + index * 16;
    assert.equal(ico[offset] || 256, size);
    assert.equal(ico[offset + 1] || 256, size);
    const length = ico.readUInt32LE(offset + 8);
    assert.ok(length > 0 && ico.readUInt32LE(offset + 12) + length <= ico.length);
  }
});

test("the desktop window isolates the renderer and preserves the app title and dimensions", () => {
  const { title, width, height, minWidth, minHeight, webPreferences } = desktop.windowOptions;
  assert.equal(title, "螃蟹交易管理系统");
  assert.deepEqual([width, height, minWidth, minHeight], [1200, 800, 900, 600]);
  assert.equal(webPreferences.contextIsolation, true);
  assert.equal(webPreferences.nodeIntegration, false);
  assert.equal(webPreferences.sandbox, true);
});

test("only web URLs can be passed to the system browser", () => {
  for (const url of ["https://example.org/", "http://example.org/"]) {
    assert.equal(desktop.externalUrl(url), url);
  }
  for (const url of ["file:///tmp/example", "javascript:alert(1)", "data:text/plain,test", "bad url"]) {
    assert.equal(desktop.externalUrl(url), null);
  }
});
