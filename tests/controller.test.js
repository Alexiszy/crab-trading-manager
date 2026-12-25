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
  await app.actions.shareStatement();
  const text = writeText.mock.calls[0].arguments[0];
  assert.match(text, /城南饭店.*2026年11月20日 至 2026年11月27日.*2026年11月24日.*公蟹5两.*10 斤.*合计 1 笔/s);
  assert.ok(text.includes("金额 " + formatMoney(2400)));
  assert.ok(text.includes("已收 " + formatMoney(1000)));
  assert.ok(text.includes("还欠 " + formatMoney(1400)));
  assert.match(app.getSnapshot().statementStatus.message, /已复制/);
  app.actions.setRange({ from: "2026-11-28", to: "2026-11-01" });
  await app.actions.shareStatement();
  assert.equal(writeText.mock.callCount(), 1);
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
    query: "城南饭店",
    from: "2026-11-20",
    to: "2026-11-30",
    owedOnly: true,
  });
  assert.equal(reopened.getSnapshot().sales.length, 1);

  fill(reopened.actions, { customer: "新客", spec: "公蟹4两", quantity: "1", unitPrice: "20", payment: "unpaid", amountReceived: "10.005" });
  assert.equal(reopened.getSnapshot().preview.owed, 9.99);
  reopened.actions.saveEntry();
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
