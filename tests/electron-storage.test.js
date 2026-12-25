import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { registerLedgerIpc } from "../electron/ipc.cjs";
import { dataDirectory, loadLedger, saveLedger } from "../electron/storage.cjs";

function temporaryDirectory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crab-ledger-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const ledger = (n) => JSON.stringify({ version: 2, purchases: [], sales: [], specs: ["规格" + n] });

test("portable and installed ledgers keep separate files and ten previous versions", (t) => {
  const dir = temporaryDirectory(t);
  const folder = dataDirectory(dir, path.join(dir, "portable"));
  assert.equal(folder, path.join(dir, "portable", "data"));
  assert.equal(dataDirectory(dir, undefined), dir);
  assert.equal(loadLedger(folder), null);
  const backups = path.join(folder, "backups");
  fs.mkdirSync(backups, { recursive: true });
  fs.writeFileSync(path.join(backups, "personal.bak.json"), "保留");
  t.mock.method(Date, "now", () => 1795600000000);
  for (let i = 0; i < 14; i++) {
    assert.equal(saveLedger(folder, ledger(i), i ? ledger(i - 1) : null), true);
    assert.equal(loadLedger(folder), ledger(i));
  }
  assert.equal(loadLedger(dir), null);
  assert.equal(fs.readFileSync(path.join(folder, "ledger.json"), "utf8"), ledger(13));
  assert.equal(fs.readFileSync(path.join(backups, "personal.bak.json"), "utf8"), "保留");
  const files = fs.readdirSync(backups).filter((file) => file.startsWith("ledger-")).sort();
  assert.equal(files.length, 10);
  files.forEach((file, i) => assert.equal(fs.readFileSync(path.join(backups, file), "utf8"), ledger(i + 3)));
});

test("a read error, invalid input, stale edit or failed atomic rename cannot overwrite a ledger", (t) => {
  const dir = temporaryDirectory(t);
  const target = path.join(dir, "ledger.json");
  fs.mkdirSync(target);
  assert.throws(() => loadLedger(dir));
  fs.rmdirSync(target);
  fs.writeFileSync(target, ledger(1));
  assert.equal(saveLedger(dir, "{}", ledger(1)), false);
  assert.equal(saveLedger(dir, ledger(2), null), "conflict");
  assert.equal(saveLedger(dir, ledger(2), ledger(0)), "conflict");
  assert.deepEqual(fs.readdirSync(dir), ["ledger.json"]);
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => {
    if (to !== target) return rename(from, to);
    assert.equal(path.dirname(from), dir);
    assert.equal(fs.readFileSync(from, "utf8"), ledger(2));
    throw new Error("rename failed");
  });
  assert.throws(() => saveLedger(dir, ledger(2), ledger(1)), /rename failed/);
  assert.equal(loadLedger(dir), ledger(1));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["backups", "ledger.json"]);
  assert.deepEqual(fs.readdirSync(path.join(dir, "backups")), []);
});

test("a malformed desktop ledger is preserved verbatim before writing a recovery copy", (t) => {
  const dir = temporaryDirectory(t);
  const damaged = '  {"purchases":[\n"旧账"\r\n';
  fs.writeFileSync(path.join(dir, "ledger.json"), damaged);
  assert.equal(loadLedger(dir), damaged);
  assert.equal(saveLedger(dir, ledger(1), damaged), true);
  const [backup] = fs.readdirSync(path.join(dir, "backups"));
  assert.equal(fs.readFileSync(path.join(dir, "backups", backup), "utf8"), damaged);
  assert.equal(loadLedger(dir), ledger(1));
});

function desktopBridge(t, folder) {
  const handlers = new Map();
  const ipcMain = {
    on: (channel, handler) => handlers.set(channel, handler),
    handle: (channel, handler) => handlers.set(channel, handler),
  };
  const url = "file:///app/dist/index.html";
  const frame = { url: url + "#data-section" };
  const win = { webContents: { mainFrame: frame, printToPDF: t.mock.fn(async () => Buffer.from("%PDF")) } };
  const dialog = { showSaveDialog: t.mock.fn(async () => ({ canceled: true })) };
  registerLedgerIpc({ ipcMain, dialog }, () => win, folder, url);
  const event = { sender: win.webContents, senderFrame: frame };
  const ipcRenderer = {
    sendSync(channel, ...args) {
      handlers.get(channel)(event, ...args);
      return event.returnValue;
    },
    invoke: (channel, ...args) => handlers.get(channel)(event, ...args),
  };
  let bridge;
  const contextBridge = {
    exposeInMainWorld(key, api) {
      assert.equal(key, "crabDesktop");
      bridge = api;
    },
  };
  const document = { querySelector: () => null };
  vm.runInNewContext(fs.readFileSync(new URL("../electron/preload.cjs", import.meta.url), "utf8"), {
    document,
    require(name) {
      assert.equal(name, "electron");
      return { contextBridge, ipcRenderer };
    },
  });
  return { bridge, event, win, dialog, document };
}

test("only the packaged top frame may read, save or export via the limited preload bridge", async (t) => {
  t.mock.method(console, "error", () => {});
  const dir = temporaryDirectory(t);
  const { bridge, event, win } = desktopBridge(t, dir);
  assert.deepEqual(Object.keys(bridge).sort(), ["exportStatementPdf", "loadLedger", "saveLedger"]);
  assert.equal(bridge.loadLedger(), null);
  assert.equal(bridge.saveLedger(ledger(1), null), true);
  assert.equal(bridge.loadLedger(), ledger(1));
  assert.equal(bridge.saveLedger(ledger(2), null), "conflict");
  event.senderFrame = { ...win.webContents.mainFrame };
  assert.throws(() => bridge.loadLedger(), /无法访问/);
  event.senderFrame = win.webContents.mainFrame;
  event.senderFrame.url = "file:///other.html";
  assert.throws(() => bridge.saveLedger(ledger(2), ledger(1)), /无法访问/);
  assert.equal(loadLedger(dir), ledger(1));
  await assert.rejects(bridge.exportStatementPdf("张记"), /请先查看对账单/);
});

test("statement PDF uses the native save path, safely handles filenames and skips cancellation", async (t) => {
  const folder = temporaryDirectory(t);
  const { bridge, dialog, win, document } = desktopBridge(t, folder);
  document.querySelector = (selector) => selector === "main > .statement";
  const filename = path.join(folder, "对账单.pdf");
  assert.equal(await bridge.exportStatementPdf("张记"), false);
  assert.equal(win.webContents.printToPDF.mock.callCount(), 0);
  dialog.showSaveDialog.mock.mockImplementationOnce(async () => ({ filePath: path.join(folder, "ledger.json") }));
  await assert.rejects(bridge.exportStatementPdf("张记"), /pdf/);
  assert.equal(loadLedger(folder), null);
  dialog.showSaveDialog.mock.mockImplementationOnce(async (_window, options) => {
    assert.doesNotMatch(options.defaultPath, /[\\/]/);
    assert.match(options.defaultPath, /张记\.pdf$/);
    return { filePath: filename };
  });
  assert.equal(await bridge.exportStatementPdf("../张记"), true);
  assert.equal(win.webContents.printToPDF.mock.callCount(), 1);
  assert.equal(fs.readFileSync(filename, "utf8"), "%PDF");
  win.webContents.mainFrame.url = "https://example.org/";
  await assert.rejects(bridge.exportStatementPdf("张记"), /来源无效/);
});
