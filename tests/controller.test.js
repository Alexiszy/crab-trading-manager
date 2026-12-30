import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyState, sampleData } from "../src/ledger.js";
import { createLedgerStore } from "../src/main.js";
import { backupReminder, LAST_BACKUP_KEY, STORAGE_KEY } from "../src/store.js";
import { formatMoney } from "../src/format.js";

function memory(data = sampleData()) {
  const items = new Map([[STORAGE_KEY, JSON.stringify(data)]]);
  return {
    getItem: key => items.get(key) ?? null,
    setItem(key, value) { items.set(key, value); },
    read: () => JSON.parse(items.get(STORAGE_KEY)),
  };
}

function fill(actions, fields) {
  for (const [key, value] of Object.entries(fields)) actions.changeField(key, value);
}

test("snapshots are stable per revision and form changes reuse the right lists, prices and aggregates", () => {
  const storage = memory();
  const { getSnapshot, actions, subscribe } = createLedgerStore({ storage });
  const other = createLedgerStore({ storage: memory(emptyState()) });
  const initial = getSnapshot();
  let notified = 0;
  const stop = subscribe(() => notified++);
  assert.equal(initial, getSnapshot());
  actions.changeField("supplier", "陈");
  assert.equal(notified, 1);
  assert.notEqual(initial, getSnapshot());
  assert.equal(initial.form.supplier, "");
  assert.equal(initial.purchases, getSnapshot().purchases);
  assert.equal(initial.legacyRecords, getSnapshot().legacyRecords);
  assert.equal(other.getSnapshot().purchases.length, 0);
  stop();
  actions.setTab("inventory");
  const inventory = getSnapshot();
  fill(actions, { spec: "公蟹4两", quantity: "2", note: "破损" });
  assert.equal(inventory.inventory, getSnapshot().inventory);
  assert.equal(inventory.losses, getSnapshot().losses);
  assert.equal(inventory.losses[0], getSnapshot().losses[0]);
  assert.equal(getSnapshot().preview.total, 85.14);
  actions.filterList("loss", { query: "没有" });
  assert.equal(getSnapshot().losses.length, 0);
  assert.equal(inventory.inventory, getSnapshot().inventory);
  actions.setTab("stats");
  const months = getSnapshot().months;
  actions.setMetric("sold");
  assert.equal(getSnapshot().months, months);
  actions.setCostMethod("moving");
  assert.notEqual(getSnapshot().months, months);
  actions.setTab("accounts");
  const accounts = getSnapshot().accounts;
  actions.setAccountsView("customers");
  assert.equal(getSnapshot().accounts, accounts);
  assert.equal(notified, 1);
});

test("a partial purchase, payment and undo update the supplier balance and preserve its note", () => {
  const storage = memory(emptyState());
  const { actions, getSnapshot } = createLedgerStore({ storage });
  assert.equal(getSnapshot().form.payment, "paid");
  fill(actions, { supplier: "陈师傅", spec: "大蟹", quantity: "1.5", unitPrice: "11.1",
    payment: "unpaid", amountPaid: "16.66", note: "  周六交付  " });
  actions.saveEntry();
  assert.match(getSnapshot().error, /已付金额不能超过/);
  actions.changeField("amountPaid", "６。５");
  assert.equal(getSnapshot().preview.owed, 10.15);
  actions.saveEntry();
  const [purchase] = storage.read().purchases;
  assert.equal(purchase.note, "周六交付");
  assert.equal(purchase.amountPaid, 6.5);
  actions.startEdit("purchase", purchase.id);
  assert.equal(getSnapshot().form.amountPaid, "6.5");
  assert.equal(getSnapshot().form.note, "周六交付");
  actions.cancelEdit();
  actions.settle("purchase", purchase.id);
  assert.equal(storage.read().purchases[0].amountPaid, 16.65);
  actions.setTab("accounts");
  assert.equal(getSnapshot().accounts.supplierOwed, 0);
  actions.undoChange();
  assert.equal(getSnapshot().accounts.supplierOwed, 10.15);
  assert.equal(storage.read().purchases[0].amountPaid, 6.5);
});

test("only new sales remember payment mode, while sale edits recalculate debt and can be undone", () => {
  const storage = memory();
  const { actions, getSnapshot } = createLedgerStore({ storage });
  actions.setTab("sale");
  assert.equal(getSnapshot().form.payment, "unpaid");
  fill(actions, { customer: "阿云", spec: "没有进货" });
  assert.equal(getSnapshot().preview.average, null);
  fill(actions, { spec: "公蟹4两", quantity: "1", unitPrice: "55", note: "长".repeat(81) });
  assert.equal(getSnapshot().preview.average, 42.57);
  assert.equal(getSnapshot().preview.owed, 55);
  actions.saveEntry();
  assert.match(getSnapshot().error, /备注/);
  fill(actions, { note: "开票", amountReceived: "55.01" });
  actions.saveEntry();
  assert.match(getSnapshot().error, /已收金额不能超过/);
  actions.changeField("payment", "paid");
  actions.saveEntry();
  assert.equal(getSnapshot().form.payment, "paid");
  const saved = storage.read().sales.at(-1);
  assert.equal(saved.amountReceived, 55);
  actions.startEdit("sale", saved.id);
  fill(actions, { payment: "unpaid", amountReceived: "12.35" });
  assert.equal(getSnapshot().preview.owed, 42.65);
  actions.saveEntry();
  assert.equal(getSnapshot().form.payment, "paid");
  assert.equal(storage.read().sales.at(-1).amountReceived, 12.35);
  actions.undoChange();
  assert.deepEqual(storage.read().sales.at(-1), saved);
  const reopened = createLedgerStore({ storage });
  reopened.actions.setTab("sale");
  assert.equal(reopened.getSnapshot().form.payment, "paid");
});

test("repayments use the outstanding cents, validate partial receipts and close the filtered row", () => {
  const storage = memory();
  const { actions, getSnapshot } = createLedgerStore({ storage });
  actions.setTab("sale");
  actions.filterList("sale", { owedOnly: true, query: "城南", from: "2026-11-24" });
  actions.openRepayment("s3");
  assert.equal(getSnapshot().repayment.owed, 1400);
  for (const invalid of ["", "0", "1.001", "1400.01", "-1"]) {
    actions.typeRepayment(invalid);
    actions.submitRepayment();
    assert.match(getSnapshot().repayment.error, /回款金额/);
    assert.equal(getSnapshot().sales[0].amountReceived, 1000);
  }
  actions.typeRepayment("１００。０１");
  actions.submitRepayment();
  assert.equal(getSnapshot().repayment, null);
  assert.equal(getSnapshot().sales[0].amountReceived, 1100.01);
  actions.openRepayment("s3");
  assert.equal(getSnapshot().repayment.owed, 1299.99);
  actions.cancelRepayment();
  actions.settle("sale", "s3");
  assert.deepEqual(getSnapshot().sales, []);
  assert.equal(storage.read().sales[2].amountReceived, 2400);
  actions.undoChange();
  assert.equal(getSnapshot().sales[0].amountReceived, 1100.01);
});

test("merging and removing customer shortcuts preserves statement access on reload", () => {
  const storage = memory();
  const { actions, getSnapshot } = createLedgerStore({ storage });
  actions.setTab("sale");
  actions.openContact("customer");
  actions.typeContact("新客户");
  actions.submitContact();
  assert.ok(getSnapshot().customers.includes("新客户"));
  actions.changeField("customer", "张记酒店");
  actions.openContact("customer", "张记酒店");
  actions.typeContact("新客户");
  actions.submitContact();
  assert.equal(getSnapshot().form.customer, "新客户");
  assert.equal(getSnapshot().customers.filter(name => name === "新客户").length, 1);
  actions.deleteContact("customer", "新客户");
  actions.acceptConfirm();
  const reopened = createLedgerStore({ storage });
  assert.ok(!reopened.getSnapshot().customers.includes("新客户"));
  reopened.actions.setTab("accounts");
  reopened.actions.setRange({ from: "2026-11-26", to: "" });
  reopened.actions.openStatement("新客户");
  assert.equal(reopened.getSnapshot().accountsView, "statement");
  assert.equal(reopened.getSnapshot().statementDraft, "新客户");
  assert.equal(reopened.getSnapshot().statement.rows.length, 1);
  assert.equal(reopened.getSnapshot().statement.totals.amount, 3500);
});

test("delete undo expires after eight seconds and cannot overwrite a later change", t => {
  const storage = memory();
  const { actions, getSnapshot } = createLedgerStore({ storage });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const remove = id => {
    actions.removeRecord("sale", id);
    actions.acceptConfirm();
    assert.equal(getSnapshot().canUndo, true);
  };
  remove("s1");
  now += 8001;
  actions.undoChange();
  assert.equal(storage.read().sales.length, 5);
  remove("s2");
  actions.addSpec("新规格");
  assert.equal(getSnapshot().canUndo, false);
  actions.undoChange();
  assert.equal(storage.read().sales.length, 4);
  assert.ok(storage.read().specs.includes("新规格"));
});

test("backup reminders distinguish an empty ledger, new edits and a week-old backup", () => {
  const date = "2026-12-01T00:00:00.000Z";
  const now = Date.parse(date);
  assert.equal(backupReminder(null, null, false), "");
  assert.match(backupReminder(null, null, true), /尚未备份/);
  assert.equal(backupReminder(date, date, true, now), "");
  assert.match(backupReminder(date, date, true, now + 8 * 86400000), /7 天/);
  const storage = memory();
  storage.setItem(LAST_BACKUP_KEY, "2020-01-01T00:00:00.000Z");
  const app = createLedgerStore({ storage });
  app.actions.addSpec("新规格");
  assert.ok(storage.read().lastModified);
  assert.match(createLedgerStore({ storage }).getSnapshot().backupReminder, /新改动/);
});

test("storage events update clean tabs without feedback writes, protect active edits and unsubscribe", t => {
  const storage = memory();
  const events = new EventTarget();
  const change = () => events.dispatchEvent(Object.assign(new Event("storage"), { key: STORAGE_KEY, storageArea: storage }));
  const app = createLedgerStore({ storage, events });
  const stop = app.subscribe(() => {});
  const other = createLedgerStore({ storage });
  const writes = t.mock.method(storage, "setItem");
  other.actions.addSpec("新规格");
  change();
  assert.equal(writes.mock.callCount(), 1);
  assert.ok(app.getSnapshot().specs.includes("新规格"));
  assert.match(app.getSnapshot().message, /已同步/);
  app.actions.startEdit("purchase", "p1");
  app.actions.changeField("note", "未保存");
  other.actions.addSpec("再加一条");
  change();
  assert.equal(app.getSnapshot().conflict, true);
  assert.equal(app.getSnapshot().form.note, "未保存");
  app.actions.saveEntry();
  assert.equal(storage.read().purchases[0].note, "");
  assert.equal(app.getSnapshot().unsaved, true);
  app.actions.reloadLatest();
  app.actions.acceptConfirm();
  assert.equal(app.getSnapshot().conflict, false);
  assert.equal(app.getSnapshot().unsaved, false);
  assert.ok(app.getSnapshot().specs.includes("再加一条"));
  stop();
  other.actions.addSpec("最后一条");
  change();
  assert.ok(!app.getSnapshot().specs.includes("最后一条"));
  app.actions.addSpec("陈旧写入");
  assert.equal(app.getSnapshot().conflict, true);
  assert.ok(!storage.read().specs.includes("陈旧写入"));
});

test("desktop migration imports a v1 book once, saves to file only and exposes PDF to desktop", async t => {
  const storage = memory({ version: 1, purchases: sampleData().purchases, sales: sampleData().sales });
  let file = null;
  const desktop = {
    loadLedger: () => file,
    saveLedger: t.mock.fn((raw, expected) => {
      assert.equal(expected, file);
      file = raw;
      return true;
    }),
    exportStatementPdf: t.mock.fn(async () => true),
  };
  const app = createLedgerStore({ storage, desktop });
  assert.equal(JSON.parse(file).version, 2);
  assert.match(app.getSnapshot().message, /已将原账本迁移/);
  assert.equal(app.getSnapshot().canExportPdf, true);
  app.actions.addSpec("只写文件");
  assert.equal(storage.read().version, 1);
  const reopened = createLedgerStore({ storage, desktop });
  assert.equal(desktop.saveLedger.mock.callCount(), 2);
  assert.ok(reopened.getSnapshot().specs.includes("只写文件"));
  reopened.actions.setTab("accounts");
  reopened.actions.openStatement("张记酒店");
  await reopened.actions.shareStatement(true);
  assert.equal(desktop.exportStatementPdf.mock.calls[0].arguments[0], "张记酒店");
  assert.equal(reopened.getSnapshot().statementStatus.phase, "success");
  assert.match(reopened.getSnapshot().statementStatus.message, /已保存/);
  desktop.loadLedger = () => { throw new Error("blocked"); };
  const blocked = createLedgerStore({ storage, desktop });
  blocked.actions.loadSample();
  assert.equal(blocked.getSnapshot().readError, true);
  assert.equal(desktop.saveLedger.mock.callCount(), 2);
});

test("statement clipboard output includes the selected customer, date range, details and totals", async t => {
  const writeText = t.mock.fn(async () => {});
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText } } });
  t.after(() => Object.defineProperty(globalThis, "navigator", previous));
  const app = createLedgerStore({ storage: memory() });
  assert.equal(app.getSnapshot().canExportPdf, false);
  app.actions.setTab("accounts");
  app.actions.setRange({ from: "2026-11-20", to: "2026-11-27" });
  app.actions.openStatement("城南饭店");
  const copying = app.actions.shareStatement();
  assert.deepEqual(app.getSnapshot().statementStatus, { action: "copy", phase: "pending" });
  await copying;
  const text = writeText.mock.calls[0].arguments[0];
  assert.match(text, /城南饭店.*2026年11月20日 至 2026年11月27日.*2026年11月24日.*公蟹5两.*10 斤.*合计 1 笔/s);
  assert.ok(text.includes("金额 " + formatMoney(2400)));
  assert.ok(text.includes("已收 " + formatMoney(1000)));
  assert.ok(text.includes("还欠 " + formatMoney(1400)));
  assert.equal(app.getSnapshot().statementStatus.phase, "success");
  assert.match(app.getSnapshot().statementStatus.message, /已复制/);
  app.actions.setRange({ from: "2026-11-28", to: "2026-11-01" });
  await app.actions.shareStatement();
  assert.equal(writeText.mock.callCount(), 1);
});

test("PDF cancellation, failure and stale completion never show a successful export", async () => {
  const requests = [];
  const storage = memory();
  const desktop = {
    loadLedger: () => storage.getItem(STORAGE_KEY),
    exportStatementPdf: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
  };
  const { actions, getSnapshot } = createLedgerStore({ storage, desktop });
  actions.setTab("accounts");
  actions.openStatement("城南饭店");
  const first = actions.shareStatement(true);
  assert.deepEqual(getSnapshot().statementStatus, { action: "pdf", phase: "pending" });
  requests[0].resolve(false);
  await first;
  assert.equal(getSnapshot().statementStatus.phase, "cancelled");

  const stale = actions.shareStatement(true);
  actions.setAccountsView("profit");
  actions.setAccountsView("statement");
  const latest = actions.shareStatement(true);
  requests[2].reject(new Error("blocked"));
  await latest;
  assert.equal(getSnapshot().statementStatus.phase, "error");
  requests[1].resolve(true);
  await stale;
  assert.equal(getSnapshot().statementStatus.phase, "error");
});

test("spec removal survives reload, statement dropdown syncs immediately, and customer jump prefilters sales", async () => {
  const storage = memory();
  const app = createLedgerStore({ storage });
  app.actions.removeSpec("公蟹4两");
  app.actions.startEdit("purchase", "p1");
  app.actions.changeField("note", "仅改备注");
  app.actions.saveEntry();
  const reopened = createLedgerStore({ storage });
  assert.ok(!reopened.getSnapshot().specs.includes("公蟹4两"));

  reopened.actions.setTab("accounts");
  reopened.actions.setAccountsView("statement");
  reopened.actions.selectCustomer("张记酒店");
  assert.equal(reopened.getSnapshot().statementCustomer, "张记酒店");
  reopened.actions.selectCustomer("李老板");
  assert.equal(reopened.getSnapshot().statementCustomer, "李老板");
  assert.equal(reopened.getSnapshot().statement.totals.amount, 960);

  reopened.actions.setRange({ from: "2026-11-20", to: "2026-11-30" });
  reopened.actions.openCustomerSales("城南饭店", true);
  assert.equal(reopened.getSnapshot().tab, "sale");
  assert.deepEqual(reopened.getSnapshot().filter, {
    customer: "城南饭店",
    query: "",
    from: "2026-11-20",
    to: "2026-11-30",
    owedOnly: true,
  });
  assert.equal(reopened.getSnapshot().sales.length, 1);

  fill(reopened.actions, { customer: "新客", spec: "公蟹4两", quantity: "1", unitPrice: "20", payment: "unpaid", amountReceived: "10.005" });
  assert.equal(reopened.getSnapshot().preview.owed, 9.99);
  reopened.actions.saveEntry();
  assert.equal(storage.read().sales.at(-1).amountReceived, 10.01);
  assert.ok(createLedgerStore({ storage }).getSnapshot().specs.includes("公蟹4两"));

  const customEmpty = memory({ ...emptyState(), customers: ["老熟客"] });
  const guarded = createLedgerStore({ storage: customEmpty });
  guarded.actions.loadSample();
  assert.ok(guarded.getSnapshot().confirm);
  guarded.actions.cancelConfirm();
  await guarded.actions.importBackup(new Blob([JSON.stringify(sampleData())]));
  assert.ok(guarded.getSnapshot().confirm);
  guarded.actions.cancelConfirm();
  assert.deepEqual(customEmpty.read().customers, ["老熟客"]);
});

function captureDownloads(t) {
  const downloads = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = {
    body: { appendChild() {} },
    createElement: () => ({ click() {}, remove() {}, select() {} }),
    execCommand: () => false,
  };
  t.mock.method(URL, "createObjectURL", blob => {
    downloads.push(blob);
    return "blob:test";
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "document", original);
    else delete globalThis.document;
  });
  return downloads;
}

test("import feedback waits for confirmation and reports storage failures", async t => {
  captureDownloads(t);
  const storage = memory();
  const { actions, getSnapshot } = createLedgerStore({ storage });
  const file = new Blob([JSON.stringify(sampleData())]);
  const reading = actions.importBackup(file);
  actions.exportCsv("sale");
  assert.deepEqual(getSnapshot().backupStatus, { action: "import", phase: "pending" });
  await reading;
  assert.ok(getSnapshot().confirm);
  assert.equal(getSnapshot().backupStatus.phase, "pending");
  actions.cancelConfirm();
  assert.equal(getSnapshot().backupStatus, null);
  await actions.importBackup(new Blob(["invalid"]));
  assert.equal(getSnapshot().backupStatus.phase, "error");
  await actions.importBackup(file);
  actions.acceptConfirm();
  assert.deepEqual(getSnapshot().backupStatus, { action: "import", phase: "success" });
  storage.setItem = () => { throw new Error("quota"); };
  await actions.importBackup(file);
  actions.acceptConfirm();
  assert.equal(getSnapshot().backupStatus.phase, "error");
  assert.equal(getSnapshot().unsaved, true);
});

test("a blocked download reports failure and never advances the backup timestamp", t => {
  captureDownloads(t);
  const { actions, getSnapshot } = createLedgerStore({ storage: memory() });
  document.createElement = () => ({ click() { throw new Error("blocked"); }, remove() {} });
  actions.exportBackup();
  assert.deepEqual(getSnapshot().backupStatus, { action: "export", phase: "error" });
  assert.equal(getSnapshot().lastBackup, null);
});

test("two simultaneous settlements compare and write under the same exclusive lock", async t => {
  const storage = memory();
  const events = new EventTarget();
  const jobs = [];
  const writeLock = callback => new Promise(resolve => jobs.push(() => resolve(callback())));
  const first = createLedgerStore({ storage, writeLock });
  const second = createLedgerStore({ storage, writeLock, events });
  const unsubscribe = second.subscribe(() => {});
  t.after(unsubscribe);
  const writes = t.mock.method(storage, "setItem");
  const one = first.actions.settle("sale", "s2");
  const two = second.actions.settle("sale", "s3");
  assert.equal(jobs.length, 2);
  assert.equal(writes.mock.callCount(), 0);
  jobs.shift()();
  await one;
  events.dispatchEvent(Object.assign(new Event("storage"), { key: STORAGE_KEY, storageArea: storage }));
  assert.ok(second.getSnapshot().saving);
  jobs.shift()();
  await two;
  assert.equal(writes.mock.callCount(), 1);
  assert.deepEqual(storage.read().sales.slice(1, 3).map(s => s.amountReceived), [960, 1000]);
  assert.equal(second.getSnapshot().conflict, true);
  assert.equal(second.getSnapshot().unsaved, true);
  assert.equal(second.getSnapshot().saving, false);
  second.actions.setTab("sale");
  assert.equal(second.getSnapshot().sales.find(r => r.id === "s3").amountReceived, 2400);
  second.actions.reloadLatest();
  const load = second.actions.acceptConfirm();
  jobs.shift()();
  await load;
  const retry = second.actions.settle("sale", "s3");
  jobs.shift()();
  await retry;
  assert.deepEqual(storage.read().sales.slice(1, 3).map(s => s.amountReceived), [960, 2400]);
});

test("if the browser refuses locking, no unlocked save is attempted and edits remain exportable", async t => {
  const storage = memory();
  const writes = t.mock.method(storage, "setItem");
  const writeLock = async () => { throw new Error("access denied"); };
  const { actions, getSnapshot } = createLedgerStore({ storage, writeLock });
  await actions.addSpec("未保存规格");
  assert.ok(!getSnapshot().specs.includes("未保存规格"));
  actions.setTab("sale");
  await actions.settle("sale", "s2");
  assert.ok(getSnapshot().unsaved);
  assert.equal(getSnapshot().sales.find(row => row.id === "s2").amountReceived, 960);
  assert.equal(storage.read().sales[1].amountReceived, 0);
  assert.equal(writes.mock.callCount(), 0);
});

test("stale, unreadable and unsaved copies never advance another ledger's backup date", async t => {
  const downloads = captureDownloads(t);
  const storage = memory();
  const stale = createLedgerStore({ storage });
  const current = createLedgerStore({ storage });
  current.actions.settle("sale", "s2");
  stale.actions.exportBackup();
  assert.equal(JSON.parse(await downloads[0].text()).sales[1].amountReceived, 0);
  assert.equal(storage.getItem(LAST_BACKUP_KEY), null);
  assert.match(stale.getSnapshot().dataMessage, /临时副本/);
  assert.equal(stale.getSnapshot().backupStatus, null);
  stale.actions.settle("sale", "s3");
  stale.actions.exportBackup();
  assert.equal(storage.getItem(LAST_BACKUP_KEY), null);
  current.actions.exportBackup();
  assert.deepEqual(current.getSnapshot().backupStatus, { action: "export", phase: "success" });
  assert.equal(createLedgerStore({ storage }).getSnapshot().backupReminder, "");
  current.actions.settle("sale", "s3");
  assert.match(createLedgerStore({ storage }).getSnapshot().backupReminder, /新改动/);
  const open = (id, loadLedger = () => storage.getItem(STORAGE_KEY)) =>
    createLedgerStore({ storage, desktop: { loadLedger, storageInfo: () => ({ id }) } });
  const blocked = open("a", () => { throw new Error("blocked"); });
  blocked.actions.exportBackup();
  assert.equal(open("a").getSnapshot().lastBackup, null);
  open("a").actions.exportBackup();
  assert.ok(open("a").getSnapshot().lastBackup);
  assert.equal(open("b").getSnapshot().lastBackup, null);
});

test("conflict recovery preserves nonconflicting edits and separately exports unsubmitted text", async t => {
  const downloads = captureDownloads(t);
  const storage = memory();
  const app = createLedgerStore({ storage });
  const other = createLedgerStore({ storage });
  app.actions.startEdit("purchase", "p1");
  app.actions.changeField("note", "未提交的草稿");
  other.actions.addSpec("新规格");
  app.actions.addSpec("冲突");
  app.actions.exportDraft();
  assert.match(await downloads[0].text(), /未提交的草稿/);
  app.actions.reloadLatest();
  assert.match(app.getSnapshot().confirm.message, /不含表单草稿/);
  app.actions.acceptConfirm();
  assert.equal(app.getSnapshot().form.note, "未提交的草稿");
  assert.equal(app.getSnapshot().editing.id, "p1");
  other.actions.startEdit("purchase", "p1");
  other.actions.changeField("note", "另一页的更改");
  other.actions.saveEntry();
  app.actions.reloadLatest();
  app.actions.acceptConfirm();
  assert.equal(app.getSnapshot().editing, null);
  assert.equal(app.getSnapshot().purchases.find(r => r.id === "p1").note, "另一页的更改");
});

test("an unrelated sync preserves a draft on a locally created row with different key order", () => {
  const storage = memory(emptyState());
  const { actions, getSnapshot } = createLedgerStore({ storage });
  fill(actions, { supplier: "新供货人", spec: "母蟹", quantity: "1", unitPrice: "50" });
  actions.saveEntry();
  const id = getSnapshot().purchases[0].id;
  actions.startEdit("purchase", id);
  actions.changeField("note", "临时备注");
  createLedgerStore({ storage }).actions.addSpec("无关规格");
  actions.reloadLatest();
  actions.acceptConfirm();
  assert.equal(getSnapshot().editing.id, id);
  assert.equal(getSnapshot().form.note, "临时备注");
});

test("a backup of the exact current revision stays current across clock skew", t => {
  captureDownloads(t);
  const storage = memory({ ...sampleData(), lastModified: new Date(Date.now() + 30000).toISOString() });
  const app = createLedgerStore({ storage });
  app.actions.addSpec("今天");
  app.actions.exportBackup();
  assert.equal(app.getSnapshot().backupReminder, "");
  assert.equal(createLedgerStore({ storage }).getSnapshot().backupReminder, "");
});

test("customer jump isolates exact names and can be cleared without resetting debt or search", async t => {
  const downloads = captureDownloads(t);
  const book = sampleData();
  book.sales = ["张三", "张三丰", "王四"].map((customer, i) =>
    ({ ...book.sales[1], id: "s" + i, customer, note: i === 2 ? "张三介绍" : "" }));
  const { actions, getSnapshot } = createLedgerStore({ storage: memory(book) });
  actions.setTab("accounts");
  actions.openCustomerSales("张三", true);
  assert.deepEqual(getSnapshot().sales.map(r => r.customer), ["张三"]);
  actions.exportCsv("sale");
  assert.match(getSnapshot().dataMessage, /仅客户「张三」/);
  const csv = await downloads[0].text();
  assert.match(csv, /张三,/);
  assert.doesNotMatch(csv, /张三丰|王四/);
  actions.filterList("sale", { query: "介绍" });
  assert.equal(getSnapshot().sales.length, 0);
  actions.filterList("sale", { customer: "" });
  assert.deepEqual(getSnapshot().sales.map(r => r.customer), ["王四"]);
  assert.ok(getSnapshot().filter.owedOnly);
});

test("undo preserves an unrelated row draft and reverts only automatic contact changes", () => {
  const { actions, getSnapshot } = createLedgerStore({ storage: memory() });
  actions.startEdit("sale", "s1");
  actions.changeField("note", "编辑中");
  actions.settle("sale", "s2");
  actions.undoChange();
  assert.equal(getSnapshot().editing.id, "s1");
  assert.equal(getSnapshot().form.note, "编辑中");
  actions.cancelEdit();
  actions.changeField("customer", "李老板");
  const merge = () => {
    actions.openContact("customer", "李老板");
    actions.typeContact("城南饭店");
    actions.submitContact();
    assert.equal(getSnapshot().form.customer, "城南饭店");
  };
  merge();
  actions.changeField("note", "保留手动输入");
  actions.undoChange();
  assert.equal(getSnapshot().form.customer, "李老板");
  assert.equal(getSnapshot().form.note, "保留手动输入");
  merge();
  actions.changeField("customer", "新客户");
  actions.undoChange();
  assert.equal(getSnapshot().form.customer, "新客户");
});

test("renaming into a hidden contact warns about merging and undo discards stale sharing text", async t => {
  captureDownloads(t);
  const { actions, getSnapshot } = createLedgerStore({ storage: memory() });
  actions.setTab("sale");
  actions.deleteContact("customer", "李老板");
  actions.acceptConfirm();
  actions.openContact("customer", "城南饭店");
  actions.typeContact("李老板");
  assert.equal(getSnapshot().contact.merge, true);
  actions.submitContact();
  actions.setTab("accounts");
  actions.openStatement("李老板");
  await actions.shareStatement();
  assert.equal(getSnapshot().statementStatus.phase, "error");
  assert.ok(getSnapshot().statementStatus.text.includes(formatMoney(2360)));
  actions.undoChange();
  assert.equal(getSnapshot().statementStatus, null);
  assert.equal(getSnapshot().statement.totals.owed, 960);
});

test("switching payment status twice retains typed partial amounts for both kinds of records", () => {
  const book = sampleData();
  book.purchases[0].amountPaid = 500;
  const storage = memory(book);
  const { actions, getSnapshot } = createLedgerStore({ storage });
  for (const [kind, id, field, original] of [
    ["purchase", "p1", "amountPaid", 500],
    ["sale", "s3", "amountReceived", 1000],
  ]) {
    actions.startEdit(kind, id);
    actions.changeField("payment", "paid");
    actions.changeField("payment", "unpaid");
    assert.equal(getSnapshot().form[field], String(original));
    actions.saveEntry();
    assert.equal(storage.read()[kind + "s"].find(r => r.id === id)[field], original);
  }
});

test("editing an expanded row keeps it visible and highlighted after save", () => {
  const data = sampleData();
  data.purchases = Array.from({ length: 101 }, (_, i) => ({ ...data.purchases[0], id: String(i) }));
  const { actions, getSnapshot } = createLedgerStore({ storage: memory(data) });
  actions.showMore();
  const { id } = getSnapshot().purchases[70];
  actions.startEdit("purchase", id);
  actions.changeField("note", "新备注");
  actions.saveEntry();
  const { purchases, flashId, visibleLimit } = getSnapshot();
  assert.equal(id, flashId);
  assert.equal(purchases.slice(0, visibleLimit).find(r => r.id === id).note, "新备注");
  actions.startEdit("purchase", id);
  actions.changeField("date", "2020-01-01");
  actions.saveEntry();
  assert.equal(getSnapshot().purchases[100].id, id);
  assert.ok(getSnapshot().visibleLimit > 100);
});
