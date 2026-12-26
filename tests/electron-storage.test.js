import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { registerLedgerIpc } from "../electron/ipc.cjs";
import { dataDirectory, loadLedger, preserveLedger, saveLedger, storageInfo } from "../electron/storage.cjs";
import { sampleData } from "../src/ledger.js";
import { createLedgerStore } from "../src/main.js";
import { STORAGE_KEY } from "../src/store.js";

function temporaryDirectory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crab-ledger-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const ledger = (n) => JSON.stringify({ version: 2, purchases: [], sales: [], specs: ["规格" + n] });

test("storage metadata distinguishes locations and detects missing primary files without creating directories", t => {
  const dir = temporaryDirectory(t);
  const folder = dataDirectory(dir, path.join(dir, "portable"));
  const info = storageInfo(folder);
  assert.match(info.id, /^[0-9a-f]{64}$/);
  assert.notEqual(info.id, storageInfo(dir).id);
  assert.deepEqual(info, { id: info.id, hasBackups: false });
  assert.deepEqual(storageInfo(path.join(folder, ".")), info);
  assert.equal(fs.existsSync(folder), false);
  const backups = path.join(folder, "backups");
  fs.mkdirSync(backups, { recursive: true });
  fs.writeFileSync(path.join(backups, "personal.bak.json"), "保留");
  assert.deepEqual(storageInfo(folder), info);
  assert.equal(saveLedger(folder, ledger(1), null), true);
  fs.unlinkSync(path.join(folder, "ledger.json"));
  assert.equal(loadLedger(folder), null);
  assert.deepEqual(storageInfo(folder), { ...info, hasBackups: true });
  assert.equal(storageInfo(dir).hasBackups, false);
});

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
  for (let i = 2; i < 15; i++) assert.equal(saveLedger(dir, ledger(i), ledger(i - 1)), true);
  const recovery = path.join(dir, "recovery");
  const originals = fs.readdirSync(recovery);
  assert.equal(originals.length, 1);
  assert.equal(fs.readFileSync(path.join(recovery, originals[0]), "utf8"), damaged);
});

test("invalid UTF-8 inside a string and truncated multibyte text are archived byte-for-byte and block writes", t => {
  const dir = temporaryDirectory(t);
  const primary = path.join(dir, "ledger.json");
  const recovery = path.join(dir, "recovery");
  const prefix = Buffer.from('{"purchases":[],"sales":[],"customers":["');
  const damagedFiles = [
    Buffer.concat([prefix, Buffer.from([0xff]), Buffer.from('EST"]}')]),
    Buffer.concat([prefix, Buffer.from("蟹").subarray(0, 2)]),
  ];
  for (const bytes of damagedFiles) {
    fs.writeFileSync(primary, bytes);
    assert.throws(() => loadLedger(dir), /UTF-8/);
    assert.throws(() => saveLedger(dir, ledger(1), bytes.toString("utf8")), /UTF-8/);
    assert.deepEqual(fs.readFileSync(primary), bytes);
    assert.equal(fs.existsSync(path.join(dir, "backups")), false);
  }
  fs.unlinkSync(primary);
  assert.equal(storageInfo(dir).hasBackups, true);
  const copies = fs.readdirSync(recovery).map(name => fs.readFileSync(path.join(recovery, name)));
  assert.equal(copies.length, damagedFiles.length);
  for (const bytes of damagedFiles) assert.ok(copies.some(copy => bytes.equals(copy)));
});

test("only a matching original may be archived and a failed quarantine cannot overwrite it", t => {
  const dir = temporaryDirectory(t);
  const primary = path.join(dir, "ledger.json");
  const recovery = path.join(dir, "recovery");
  const damaged = "残缺的 JSON";
  assert.equal(preserveLedger(dir, damaged), false);
  fs.writeFileSync(primary, damaged);
  assert.equal(preserveLedger(dir, "其他账本"), false);
  assert.equal(fs.existsSync(recovery), false);
  fs.writeFileSync(recovery, "不可创建同名目录");
  assert.equal(preserveLedger(dir, damaged), false);
  assert.throws(() => saveLedger(dir, ledger(1), damaged));
  assert.equal(fs.existsSync(path.join(dir, "backups")), false);
  assert.equal(loadLedger(dir), damaged);
  fs.unlinkSync(recovery);
  assert.equal(preserveLedger(dir, damaged), true);
  assert.equal(preserveLedger(dir, damaged), true);
  assert.equal(fs.readdirSync(recovery).length, 1);
  const filename = path.join(recovery, fs.readdirSync(recovery)[0]);
  assert.equal(fs.readFileSync(filename, "utf8"), damaged);
  fs.writeFileSync(filename, "未通过校验");
  assert.equal(preserveLedger(dir, damaged), false);
  assert.throws(() => saveLedger(dir, ledger(1), damaged), /验证/);
  assert.equal(loadLedger(dir), damaged);
});

test("desktop writes reject invalid rows, IDs and book structure before rotating backups", t => {
  const dir = temporaryDirectory(t);
  const data = sampleData();
  const initial = JSON.stringify(data);
  assert.equal(saveLedger(dir, initial, null), true);
  const backups = path.join(dir, "backups");
  const names = fs.readdirSync(backups);
  const [purchase] = data.purchases;
  const [sale] = data.sales;
  const [loss] = data.losses;
  for (const patch of [
    { purchases: [null] },
    { purchases: [{ ...purchase, quantity: 0.0001 }] },
    { purchases: [{ ...purchase, unitPrice: null }] },
    { purchases: [{ ...purchase, amountPaid: -1 }] },
    { sales: [{ ...sale, customer: "" }] },
    { sales: [{ ...sale, id: undefined }] },
    { sales: [{ ...sale, amountReceived: 9999999 }] },
    { losses: "invalid" },
    { losses: [{ ...loss, date: "2026-02-29" }] },
    { losses: [{ ...loss, id: purchase.id }] },
    { customers: [{}] },
  ]) {
    assert.equal(saveLedger(dir, JSON.stringify({ ...data, ...patch }), initial), false);
  }
  assert.equal(saveLedger(dir, "{", initial), false);
  assert.equal(saveLedger(dir, JSON.stringify(initial), initial), false);
  assert.equal(loadLedger(dir), initial);
  assert.deepEqual(fs.readdirSync(backups), names);
  assert.equal(fs.readFileSync(path.join(backups, names[0]), "utf8"), initial);
  const legacy = JSON.stringify({ version: 1, purchases: [{ ...purchase, amountPaid: undefined, note: undefined }], sales: [] });
  assert.equal(saveLedger(dir, legacy, initial), true);
  assert.equal(loadLedger(dir), legacy);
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

test("a legacy profile is migrated once across two portable locations, with no writes after a read error", t => {
  const root = temporaryDirectory(t);
  const first = desktopBridge(t, path.join(root, "a")).bridge;
  const second = desktopBridge(t, path.join(root, "b")).bridge;
  const { purchases, sales } = sampleData();
  const legacy = JSON.stringify({ version: 1, purchases, sales });
  const items = new Map([[STORAGE_KEY, legacy]]);
  let blocked = true;
  let full = true;
  const storage = {
    getItem(key) {
      if (blocked && key === STORAGE_KEY) throw new Error("旧存储暂时不可用");
      return items.get(key) ?? null;
    },
    setItem(key, value) {
      if (full) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
  };
  const start = desktop => createLedgerStore({ desktop, storage });
  const failed = start(first);
  assert.equal(failed.getSnapshot().readError, true);
  failed.actions.addSpec("规格一");
  assert.equal(first.loadLedger(), null);
  blocked = false;
  const unmarked = start(first);
  assert.equal(unmarked.getSnapshot().readError, true);
  assert.equal(unmarked.getSnapshot().purchases.length, purchases.length);
  assert.equal(first.loadLedger(), null);
  full = false;
  const app = start(first);
  assert.equal(app.getSnapshot().purchases.length, purchases.length);
  app.actions.settle("sale", "s2");
  assert.equal(JSON.parse(first.loadLedger()).sales[1].amountReceived, 960);
  assert.equal(items.get(STORAGE_KEY), legacy);
  assert.equal(start(second).getSnapshot().missing, true);
  assert.equal(second.loadLedger(), null);
  assert.equal(JSON.parse(first.loadLedger()).sales[1].amountReceived, 960);
  // Backup history must independently protect the first directory if the
  // profile's migration marker is absent after a profile restore.
  items.clear();
  items.set(STORAGE_KEY, legacy);
  fs.unlinkSync(path.join(root, "a", "ledger.json"));
  assert.equal(start(first).getSnapshot().missing, true);
  assert.equal(first.loadLedger(), null);
});

test("an inaccessible archive blocks automatic migration without hiding a readable primary", t => {
  const dir = temporaryDirectory(t);
  const desktop = desktopBridge(t, dir).bridge;
  fs.writeFileSync(path.join(dir, "backups"), "此处无法创建目录");
  const storage = { getItem: key => key === STORAGE_KEY ? ledger(1) : null };
  const start = () => createLedgerStore({ desktop, storage }).getSnapshot();
  assert.equal(start().missing, true);
  assert.equal(desktop.loadLedger(), null);
  fs.writeFileSync(path.join(dir, "ledger.json"), ledger(2));
  const recovered = start();
  assert.equal(recovered.readError, false);
  assert.deepEqual(recovered.specs, ["规格2"]);
});

test("desktop recovery can quarantine damaged JSON and import a good file without browser storage", async t => {
  const full = { getItem: () => null, setItem() { throw new Error("QuotaExceededError"); } };
  for (const storage of [null, full]) {
    const dir = temporaryDirectory(t);
    const desktop = desktopBridge(t, dir).bridge;
    const damaged = '  {"purchases":["未写完的账本"\r\n';
    fs.writeFileSync(path.join(dir, "ledger.json"), damaged);
    const app = createLedgerStore({ desktop, storage });
    assert.equal(app.getSnapshot().hasCorruptData, true);
    assert.equal(app.getSnapshot().quarantinePending, false);
    const recovery = path.join(dir, "recovery");
    const [name] = fs.readdirSync(recovery);
    assert.equal(fs.readFileSync(path.join(recovery, name), "utf8"), damaged);
    await app.actions.importBackup(new Blob([JSON.stringify(sampleData())]));
    assert.equal(app.getSnapshot().unsaved, false);
    assert.deepEqual(JSON.parse(desktop.loadLedger()).purchases, sampleData().purchases);
    const reopened = createLedgerStore({ desktop, storage });
    assert.equal(reopened.getSnapshot().purchases.length, sampleData().purchases.length);
    assert.equal(fs.readFileSync(path.join(recovery, name), "utf8"), damaged);
  }
});

test("only the packaged top frame may read, save or export via the limited preload bridge", async (t) => {
  t.mock.method(console, "error", () => {});
  const dir = temporaryDirectory(t);
  const { bridge, event, win } = desktopBridge(t, dir);
  assert.deepEqual(Object.keys(bridge).sort(),
    ["exportStatementPdf", "loadLedger", "preserveLedger", "saveLedger", "storageInfo"]);
  assert.deepEqual(bridge.storageInfo(), storageInfo(dir));
  assert.equal(bridge.loadLedger(), null);
  assert.equal(bridge.preserveLedger("不存在"), false);
  assert.equal(bridge.saveLedger(ledger(1), null), true);
  assert.equal(bridge.loadLedger(), ledger(1));
  assert.equal(bridge.saveLedger(ledger(2), null), "conflict");
  assert.equal(bridge.saveLedger('{"purchases":[null],"sales":[]}', ledger(1)), false);
  event.senderFrame = { ...win.webContents.mainFrame };
  assert.throws(() => bridge.loadLedger(), /无法访问/);
  assert.throws(() => bridge.storageInfo(), /无法访问/);
  assert.throws(() => bridge.preserveLedger(ledger(1)), /无法访问/);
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
