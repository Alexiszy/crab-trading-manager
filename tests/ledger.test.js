import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import test, { before } from "node:test";
import { formatDate, formatMoney, formatQty, formatMonth, formatMonthDay, quickDateRange } from "../src/format.js";
import { confirmsClear, loadLastBackup, saveLastBackup } from "../src/store.js";
import {
  allocatedCost,
  computeAccounts,
  computeInventory,
  customerStatement,
  emptyState,
  filterRecords,
  inventorySummary,
  monthlyStats,
  ledgerCsv,
  lineTotal,
  newId,
  normalizeState,
  replaceRecord,
  sampleData,
  stockChange,
} from "../src/ledger.js";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

let App;
before(async () => {
  // Skip dev plugins, including React Refresh's explicit client prebundles.
  const server = await createServer({
    configFile: false,
    esbuild: { jsx: "automatic" },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    assert.ok(Object.values(server.environments).every(env => !env.depsOptimizer), "SSR must not write shared Vite deps");
    ({ App } = await server.ssrLoadModule("/src/view.jsx"));
  } finally {
    await server.close();
  }
});

async function renderLedger(scenario) {
  const { actions, mount } = await import(`../src/main.js?${scenario}`);
  const app = { actions };
  mount(model => {
    app.model = model;
    app.html = renderToStaticMarkup(createElement(App, { model, actions }));
  });
  return app;
}

const sample = () => sampleData();
const ledgerKey = "crab-trade-ledger-v1";
const corruptKey = "crab-trade-ledger-corrupt";

function storedBook(raw) {
  const { lastModified, lastPayment, ...book } = JSON.parse(raw);
  assert.ok(Number.isFinite(Date.parse(lastModified)));
  assert.equal(lastPayment, "unpaid");
  return book;
}

function mockLedgerStorage(t, raw = null) {
  const items = new Map([[ledgerKey, raw]]);
  const storage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: t.mock.fn((key, value) => items.set(key, value)),
  };
  mockGlobals(t, { localStorage: storage });
  return storage;
}

test("overselling warns in a dialog, preserves a cancelled draft and only saves once on acceptance", async (t) => {
  const storage = mockLedgerStorage(t, JSON.stringify(sample()));
  const app = await renderLedger("oversell-sale");
  const { setTab, changeField, saveEntry, cancelConfirm, acceptConfirm } = app.actions;
  setTab("sale");
  changeField("customer", "新客户");
  changeField("spec", "母蟹4两");
  changeField("quantity", "10");
  changeField("unitPrice", "12");
  saveEntry();
  assert.match(app.html, /<dialog id="confirm-dialog"[^>]*aria-labelledby="confirm-title" aria-describedby="confirm-description"/);
  assert.match(app.html, /库存不足.*母蟹4两 \/ 斤」变成 -8.*仍要保存/);
  assert.equal(storage.setItem.mock.callCount(), 0);
  cancelConfirm();
  assert.doesNotMatch(app.html, /<dialog/);
  assert.equal(app.model.form.quantity, "10");
  assert.equal(app.model.customers.includes("新客户"), false);
  assert.equal(storage.setItem.mock.callCount(), 0);

  saveEntry();
  acceptConfirm();
  acceptConfirm();
  assert.equal(storage.setItem.mock.callCount(), 1);
  assert.equal(JSON.parse(storage.getItem(ledgerKey)).sales.at(-1).customer, "新客户");
  assert.equal(app.model.form.quantity, "");
  assert.equal(app.model.confirm, null);
});

test("changing or deleting a purchase warns about the original spec, and a loss warns before saving", async (t) => {
  const storage = mockLedgerStorage(t, JSON.stringify(sample()));
  const app = await renderLedger("stock-confirmations");
  const { changeField, saveEntry, acceptConfirm, cancelConfirm } = app.actions;
  app.actions.removeRecord("purchase", "p1");
  assert.match(app.model.confirm.message, /阳澄湖老王.*进货.*\n删掉之后，「公蟹4两」会变成 -50 斤/);
  cancelConfirm();

  app.actions.startEdit("purchase", "p1");
  changeField("spec", "母蟹4两");
  saveEntry();
  assert.match(app.model.confirm.message, /公蟹4两 \/ 斤」的库存会变成 -50/);
  cancelConfirm();
  assert.equal(app.model.editing.id, "p1");
  assert.equal(app.model.form.spec, "母蟹4两");
  assert.equal(storage.setItem.mock.callCount(), 0);
  saveEntry();
  acceptConfirm();
  assert.equal(JSON.parse(storage.getItem(ledgerKey)).purchases[0].spec, "母蟹4两");

  app.actions.setTab("inventory");
  changeField("spec", "公蟹4两");
  changeField("quantity", "2");
  saveEntry();
  assert.match(app.model.confirm.message, /损耗.*公蟹4两 \/ 斤」变成 -52/);
  assert.equal(storage.setItem.mock.callCount(), 1);
  acceptConfirm();
  assert.equal(app.model.confirm, null);
  assert.equal(JSON.parse(storage.getItem(ledgerKey)).losses.at(-1).quantity, 2);
});

test("sample and backup replacement wait for confirmation, even when a file finishes reading during another dialog", async (t) => {
  const original = sample();
  original.sales = [];
  const storage = mockLedgerStorage(t, JSON.stringify(original));
  const app = await renderLedger("replace-confirmations");
  const { loadSample, importBackup, acceptConfirm, cancelConfirm } = app.actions;
  assert.doesNotMatch(app.html, /下载原始损坏数据/);
  const file = new Blob([JSON.stringify(original)]);
  const reading = importBackup(file);
  loadSample();
  await reading;
  assert.match(app.model.confirm.message, /样例账替换当前账本/);
  assert.match(app.model.dataMessage, /重新导入/);
  cancelConfirm();
  assert.equal(storage.setItem.mock.callCount(), 0);
  assert.equal(app.model.ledgerRevision, 0);

  loadSample();
  acceptConfirm();
  assert.deepEqual(storedBook(storage.getItem(ledgerKey)), sample());
  assert.equal(app.model.ledgerRevision, 1);

  await importBackup(file);
  assert.match(app.model.confirm.message, /导入.*替换/);
  assert.match(app.html, /确认导入/);
  cancelConfirm();
  assert.equal(storage.setItem.mock.callCount(), 1);
  assert.equal(app.model.ledgerRevision, 1);

  await importBackup(file);
  acceptConfirm();
  assert.deepEqual(storedBook(storage.getItem(ledgerKey)), original);
  assert.equal(app.model.ledgerRevision, 2);
  assert.equal(app.model.confirm, null);
  assert.match(app.model.dataMessage, /已导入 6 笔进货、0 笔卖货/);
});

test("failed saved-spec additions and removals leave the list unchanged and show errors", async (t) => {
  const original = emptyState();
  const existingSpec = original.specs[0];
  const newSpec = "母蟹6两";
  let stored = JSON.stringify(original);
  let failWrites = true;
  mockGlobals(t, {
    localStorage: {
      getItem: (key) => key === ledgerKey ? stored : null,
      setItem(_key, value) {
        if (failWrites) throw new DOMException("Storage is full", "QuotaExceededError");
        stored = value;
      },
    },
  });
  const app = await renderLedger("saved-specs");
  const add = () => app.actions.addSpec(newSpec);
  const remove = () => app.actions.removeSpec(existingSpec);
  app.actions.changeField("quantity", "12.5");
  app.actions.typeSpec(newSpec);
  const status = () => app.html.match(/<p id="status"[^>]*>[^<]*<\/p>/)?.[0];

  add();
  assert.match(status(), /status-bad.*没能保存.*未添加/);
  assert.ok(!app.html.includes(`data-remove-spec="${newSpec}"`));
  assert.deepEqual(JSON.parse(stored), original);

  remove();
  assert.match(status(), /status-bad.*没能保存.*未删除/);
  assert.ok(app.html.includes(`data-remove-spec="${existingSpec}"`));
  assert.deepEqual(JSON.parse(stored), original);

  assert.equal(app.model.form.quantity, "12.5");
  assert.equal(app.model.specDraft, newSpec);
  failWrites = false;
  add();
  assert.match(status(), /status-good.*已加上常用规格/);
  assert.deepEqual(JSON.parse(stored).specs, [...original.specs, newSpec]);

  remove();
  assert.match(status(), /status-info.*已从常用规格去掉/);
  assert.deepEqual(JSON.parse(stored).specs, [...original.specs.slice(1), newSpec]);
});

test("when the browser cannot store a replaced ledger, the new ledger stays on screen with a warning", async (t) => {
  mockGlobals(t, {
    localStorage: {
      getItem: (key) => key === ledgerKey ? JSON.stringify(emptyState()) : null,
      setItem() { throw new DOMException("Storage is full", "QuotaExceededError"); },
    },
  });
  const app = await renderLedger("replace-ledger-failure");
  app.actions.loadSample();
  assert.match(app.html, /status-bad[^>]*>[^<]*没能存下来/);
  assert.ok(app.html.includes("阳澄湖老王"));
});

test("boot quarantines damaged text before writes and keeps the original downloadable after a restart", async (t) => {
  const raw = '  {"purchases":[{"supplier":"旧账"}],\r\n';
  const storage = mockLedgerStorage(t, raw);
  const app = await renderLedger("damaged-boot");
  assert.equal(storage.getItem(ledgerKey), raw);
  assert.equal(storage.getItem(corruptKey), raw);
  assert.match(app.html, /本地账本读不出来/);
  assert.match(app.html, /下载原始损坏数据/);
  assert.deepEqual(app.model.purchases, []);

  app.actions.loadSample();
  assert.deepEqual(storedBook(storage.getItem(ledgerKey)), sample());
  app.actions.clearAll();
  app.actions.typeClear("清空");
  app.actions.submitClear();
  assert.deepEqual(JSON.parse(storage.getItem(ledgerKey)).purchases, []);
  assert.equal(storage.getItem(corruptKey), raw);

  const reopened = await renderLedger("damaged-restart");
  assert.doesNotMatch(reopened.html, /本地账本读不出来/);
  assert.match(reopened.html, /下载原始损坏数据/);
  const downloads = mockDownloads(t);
  reopened.actions.exportCorruptRaw();
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].filename, /原始损坏数据.*\.txt$/);
  assert.equal(await downloads[0].blob.text(), raw);
  assert.equal(reopened.model.lastBackup, null);
});

test("a failed quarantine leaves the only copy intact and retries before the next save", async (t) => {
  const raw = JSON.stringify({ purchases: [{}], sales: [] });
  const storage = mockLedgerStorage(t, raw);
  const full = () => { throw new DOMException("Storage is full", "QuotaExceededError"); };
  storage.setItem.mock.mockImplementationOnce(full);
  const app = await renderLedger("damaged-quota");
  assert.match(app.html, /已暂停写入/);
  storage.setItem.mock.mockImplementationOnce(full);
  app.actions.loadSample();
  assert.equal(storage.getItem(corruptKey), null);
  assert.equal(storage.getItem(ledgerKey), raw);
  assert.equal(app.model.purchases.length, sample().purchases.length);
  assert.match(app.html, /没能存下来/);
  const downloads = mockDownloads(t);
  app.actions.exportCorruptRaw();
  assert.equal(await downloads[0].blob.text(), raw);

  app.actions.addSpec("新规格");
  assert.equal(storage.getItem(corruptKey), raw);
  assert.ok(JSON.parse(storage.getItem(ledgerKey)).specs.includes("新规格"));
  assert.doesNotMatch(app.html, /已暂停写入/);
});

test("a malformed field that throws during normalization is recoverable, and a bad import leaves it alone", async (t) => {
  const raw = JSON.stringify({ purchases: [{ quantity: { toString: null } }], sales: [] });
  const storage = mockLedgerStorage(t, raw);
  const app = await renderLedger("broken-field");
  assert.equal(storage.getItem(corruptKey), raw);
  assert.deepEqual(app.model.purchases, []);
  await app.actions.importBackup(new Blob(["invalid backup"]));
  assert.equal(app.model.dataMessageTone, "bad");
  assert.equal(app.model.confirm, null);
  assert.equal(storage.getItem(ledgerKey), raw);
  assert.equal(storage.getItem(corruptKey), raw);
});

test("entry previews and saved values handle Chinese punctuation, grouped thousands and leading decimals", async (t) => {
  const { setItem } = mockLedgerStorage(t);
  const app = await renderLedger("number-input");
  const { changeField, saveEntry } = app.actions;
  changeField("supplier", "老王");
  changeField("spec", "公蟹4两");
  changeField("unitPrice", "12。5");
  for (const raw of ["", ".", "12，5", "1,00", "1,,000", "1.2,345", "1。2．3", "-1", "1e3", "三"]) {
    changeField("quantity", raw);
    saveEntry();
    assert.match(app.model.error, /数量/, raw);
  }
  assert.equal(setItem.mock.callCount(), 0);

  changeField("quantity", "1，000");
  assert.equal(app.model.preview.total, 12500);
  saveEntry();
  const [purchase] = app.model.purchases;
  assert.equal(purchase.quantity, 1000);
  assert.equal(purchase.unitPrice, 12.5);

  app.actions.startEdit("purchase", purchase.id);
  changeField("quantity", ".5");
  changeField("unitPrice", " １,２３４．５ ");
  assert.equal(app.model.preview.total, 617.25);
  saveEntry();
  assert.equal(app.model.purchases[0].quantity, 0.5);
  assert.equal(app.model.purchases[0].unitPrice, 1234.5);
});

test("line total is quantity times unit price, rounded to cents", () => {
  assert.equal(lineTotal(36, 68), 2448);
  assert.equal(lineTotal(10, 240), 2400);
  assert.equal(lineTotal(2.5, 10.1), 25.25);
  assert.equal(lineTotal(0.1, 0.2), 0.02);
});

test("inventory is purchased minus sold minus losses, using 斤", () => {
  const data = sample();
  const rows = computeInventory(data.purchases, data.sales, data.losses);
  const byKey = Object.fromEntries(rows.map((row) => [`${row.spec}|${row.unit}`, row]));

  assert.equal(byKey["公蟹4两|斤"].purchased, 140);
  assert.equal(byKey["公蟹4两|斤"].sold, 86);
  assert.equal(byKey["公蟹4两|斤"].lost, 4);
  assert.equal(byKey["公蟹4两|斤"].remaining, 50);
  assert.equal(byKey["公蟹4两|斤"].level, "ok");

  assert.equal(byKey["母蟹3两|斤"].remaining, 60);
  assert.equal(byKey["公蟹5两|斤"].remaining, 20);
  assert.equal(byKey["母蟹4两|斤"].remaining, 2);
  assert.equal(byKey["母蟹4两|斤"].level, "low");
  assert.equal(byKey["公蟹3两|斤"].remaining, -3);
  assert.equal(byKey["公蟹3两|斤"].level, "negative");

  assert.equal(rows[0].level, "negative");
  assert.equal(rows[1].level, "low");
});

const ledger = (purchases, sales, losses = []) => ({ purchases, sales, losses });
const withSale = (book, draft, editingId) => {
  const sales = book.sales.filter((row) => row.id !== editingId);
  return [{ ...book, sales }, { ...book, sales: [...sales, draft] }];
};

test("a sale draft compares stock after losses, ignoring the sale being edited", () => {
  const book = sample();
  const fresh = stockChange(...withSale(book, { spec: "公蟹4两", unit: "斤", quantity: 60 }), "公蟹4两");
  assert.deepEqual(fresh, { before: 50, after: -10, warn: true });

  const editingHotelSale = stockChange(...withSale(book, { spec: "公蟹4两", unit: "斤", quantity: 40 }, "s1"), "公蟹4两");
  // Without s1 (36), stock is 54 + 36 - 4 = 86, then this draft sells 40.
  assert.deepEqual(editingHotelSale, { before: 86, after: 46, warn: false });

  assert.equal(stockChange(...withSale(book, { spec: "母蟹2两", unit: "斤", quantity: 1 }), "母蟹2两").after, -1);
  assert.equal(stockChange(book, book, ""), null);
});

test("a text quantity counts the same as a number when comparing stock", () => {
  const book = sample();
  const asText = stockChange(...withSale(book, { spec: "母蟹4两", unit: "斤", quantity: "10" }), "母蟹4两");
  const asNumber = stockChange(...withSale(book, { spec: "母蟹4两", unit: "斤", quantity: 10 }), "母蟹4两");
  assert.deepEqual(asText, asNumber);
  assert.deepEqual(asText, { before: 2, after: -8, warn: true });
});

test("stock lookup rounds purchases and sales separately and matches only the requested spec in 斤", () => {
  const purchases = [
    { spec: " 公蟹4两 ", unit: "斤", quantity: 1.0006 },
    { spec: "公蟹4两", unit: "只", quantity: 10 },
    { spec: "公蟹5两", unit: "斤", quantity: 20 },
  ];
  const sales = [
    { id: "s1", spec: "公蟹4两", unit: "斤", quantity: 0.0004 },
    { id: "s2", spec: "公蟹4两", unit: "斤", quantity: 0.5 },
  ];
  const book = ledger(purchases, sales);
  assert.deepEqual(stockChange(...withSale(book, sales[1], "s2"), "公蟹4两"), { before: 1.001, after: 0.501, warn: false });
});

test("profit is revenue minus average cost of goods sold and losses, while purchase spending stays separate", () => {
  const data = sample();
  const accounts = computeAccounts(data.purchases, data.sales, {}, data.losses);
  assert.equal(accounts.invalidRange, false);
  assert.equal(accounts.revenue, 10878);
  assert.equal(accounts.cogs, 6721.14);
  assert.equal(accounts.loss, 170.29);
  assert.equal(accounts.profit, 3986.57);
  assert.equal(accounts.purchaseSpending, 13882);
  assert.equal(accounts.received, 7148);
  assert.equal(accounts.owed, 3730);
  assert.deepEqual(
    accounts.customers.map((row) => [row.customer, row.owed]),
    [
      ["城南饭店", 1400],
      ["夜宵摊老陈", 990],
      ["李老板", 960],
      ["王阿姨", 380],
    ],
  );
  assert.deepEqual(
    accounts.customerTotals.map((row) => [row.customer, row.bought, row.paid, row.owed]),
    [
      ["城南饭店", 2400, 1000, 1400],
      ["夜宵摊老陈", 990, 0, 990],
      ["李老板", 960, 0, 960],
      ["王阿姨", 580, 200, 380],
      ["张记酒店", 5948, 5948, 0],
    ],
  );
  assert.deepEqual(
    accounts.supplierTotals.map((row) => [row.supplier, row.spent, row.purchaseCount]),
    [
      ["阳澄湖老王", 8200, 3],
      ["洪泽湖阿强", 4800, 1],
      ["太湖蟹农小周", 882, 2],
    ],
  );
});

test("date range is inclusive and limits sales, losses, spending, and who owes money", () => {
  const data = sample();
  const accounts = computeAccounts(data.purchases, data.sales, {
    from: "2026-11-24",
    to: "2026-11-28",
  }, data.losses);
  assert.equal(accounts.purchaseSpending, 2192);
  assert.equal(accounts.revenue, 6480);
  assert.equal(accounts.cogs, 4088.57);
  assert.equal(accounts.loss, 0);
  assert.equal(accounts.profit, 2391.43);
  assert.deepEqual(
    accounts.customers.map((row) => [row.customer, row.owed]),
    [
      ["城南饭店", 1400],
      ["王阿姨", 380],
    ],
  );
  assert.equal(accounts.owed, 1780);
});

test("a backwards date range is rejected instead of showing a misleading profit", () => {
  const accounts = computeAccounts(sample().purchases, sample().sales, {
    from: "2026-11-28",
    to: "2026-11-01",
  });
  assert.equal(accounts.invalidRange, true);
  assert.equal(accounts.revenue, 0);
  assert.equal(accounts.cogs, 0);
  assert.equal(accounts.loss, 0);
  assert.equal(accounts.purchaseSpending, 0);
  assert.equal(accounts.profit, 0);
  assert.deepEqual(accounts.customers, []);
  assert.deepEqual(accounts.customerTotals, []);
  assert.deepEqual(accounts.supplierTotals, []);
});

test("names are trimmed, overpayment does not create a negative debt, and blank receipts count as unpaid", () => {
  const purchases = [
    {
      id: "p",
      date: "2026-11-01",
      supplier: " 老王 ",
      spec: " 公蟹4两 ",
      quantity: 10,
      unit: "斤",
      unitPrice: 10,
    },
  ];
  const sales = [
    {
      id: "a",
      date: "2026-11-02",
      customer: " 张记 ",
      spec: "公蟹4两",
      quantity: 2,
      unit: "斤",
      unitPrice: 20,
      amountReceived: 100,
    },
    {
      id: "b",
      date: "2026-11-03",
      customer: "张记",
      spec: "公蟹4两",
      quantity: 1,
      unit: "斤",
      unitPrice: 20,
    },
  ];
  const normalized = normalizeState({ version: 1, purchases, sales, specs: [] });
  assert.equal(normalized.ok, true);
  assert.equal(normalized.data.purchases[0].supplier, "老王");
  assert.equal(normalized.data.purchases[0].spec, "公蟹4两");
  assert.equal(normalized.data.sales[0].amountReceived, 40);
  assert.equal(normalized.data.sales[1].amountReceived, 0);

  const accounts = computeAccounts(normalized.data.purchases, normalized.data.sales, {});
  assert.deepEqual(accounts.customers, [{ customer: "张记", owed: 20, saleCount: 1 }]);
});

test("backup import rejects a file that is not this ledger", () => {
  assert.equal(normalizeState(null).ok, false);
  assert.equal(normalizeState({ purchases: [] }).ok, false);
  assert.equal(normalizeState({ purchases: [{}], sales: [] }).ok, false);
  assert.equal(normalizeState("not json").ok, false);

  const parsed = normalizeState(JSON.stringify(sample()));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.purchases.length, 6);
  assert.equal(parsed.data.sales.length, 6);
});

test("sample records use the same spec text the inventory groups on", () => {
  const data = sample();
  assert.ok(data.specs.includes("公蟹4两"));
  assert.ok(data.specs.includes("母蟹3两"));
  const specs = new Set(
    data.purchases.map((row) => row.spec)
      .concat(data.sales.map((row) => row.spec))
      .concat(data.losses.map((row) => row.spec)),
  );
  for (const spec of specs) assert.ok(data.specs.includes(spec));
  assert.equal(data.losses.length, 1);
  assert.equal(data.losses[0].note, "运输途中死了");
  for (const sale of data.sales) assert.ok(data.customers.includes(sale.customer));
  for (const purchase of data.purchases) assert.ok(data.suppliers.includes(purchase.supplier));
});

test("gross profit uses the weighted average cost of what left stock, not the whole purchase", () => {
  const purchases = [
    { id: "p1", date: "2026-11-01", supplier: "老王", spec: "公蟹4两", quantity: 10, unit: "斤", unitPrice: 10 },
    { id: "p2", date: "2026-11-02", supplier: "老王", spec: "公蟹4两", quantity: 10, unit: "斤", unitPrice: 30 },
  ];
  const sales = [
    { id: "s1", date: "2026-11-03", customer: "张记", spec: "公蟹4两", quantity: 4, unit: "斤", unitPrice: 50, amountReceived: 200 },
  ];
  const accounts = computeAccounts(purchases, sales, {});
  assert.equal(accounts.revenue, 200);
  assert.equal(accounts.cogs, 80);
  assert.equal(accounts.loss, 0);
  assert.equal(accounts.profit, 120);
  assert.equal(accounts.purchaseSpending, 400);
});

test("legacy records stay out of stock and accounts until corrected", () => {
  const purchases = [
    { date: "2026-11-01", supplier: "老王", spec: "公蟹4两", quantity: 10, unit: "只", unitPrice: 10 },
    { date: "2026-11-01", supplier: "老王", spec: "公蟹4两", quantity: 10, unit: "斤", unitPrice: 50 },
  ];
  const sales = [
    { date: "2026-11-02", customer: "张记", spec: "公蟹4两", quantity: 2, unit: "只", unitPrice: 20, amountReceived: 40 },
    { date: "2026-11-02", customer: "张记", spec: "公蟹4两", quantity: 2, unit: "斤", unitPrice: 80, amountReceived: 160 },
  ];
  const accounts = computeAccounts(purchases, sales, {}, [
    { date: "2026-11-02", spec: "公蟹4两", quantity: 1, unit: "只" },
  ]);
  const [stock] = computeInventory(purchases, sales, [
    { date: "2026-11-02", spec: "公蟹4两", quantity: 1, unit: "只" },
  ]);
  assert.equal(stock.remaining, 8);
  assert.equal(stock.unit, "斤");
  assert.equal(accounts.loss, 0);
  assert.equal(accounts.purchaseSpending, 500);
  assert.equal(accounts.received, 160);
  assert.equal(accounts.cogs, 100);
  assert.equal(accounts.revenue, 160);
  assert.equal(accounts.profit, 60);
});

test("losses reduce stock and their average cost reduces profit", () => {
  const purchases = [
    { id: "p", date: "2026-11-01", supplier: "老王", spec: "母蟹3两", quantity: 10, unit: "斤", unitPrice: 28 },
  ];
  const sales = [
    { id: "s", date: "2026-11-02", customer: "张记", spec: "母蟹3两", quantity: 3, unit: "斤", unitPrice: 48, amountReceived: 48 },
  ];
  const losses = [
    { id: "l", date: "2026-11-03", spec: "母蟹3两", quantity: 2, unit: "斤", note: "死了" },
  ];
  const inventory = computeInventory(purchases, sales, losses);
  assert.equal(inventory.length, 1);
  assert.equal(inventory[0].purchased, 10);
  assert.equal(inventory[0].sold, 3);
  assert.equal(inventory[0].lost, 2);
  assert.equal(inventory[0].remaining, 5);

  assert.deepEqual(
    stockChange(ledger(purchases, sales), ledger(purchases, sales, losses), "母蟹3两"),
    { before: 7, after: 5, warn: false },
  );
  assert.equal(allocatedCost(purchases, "母蟹3两", "斤", 2), 56);

  const accounts = computeAccounts(purchases, sales, {}, losses);
  assert.equal(accounts.cogs, 84);
  assert.equal(accounts.loss, 56);
  assert.equal(accounts.revenue, 144);
  assert.equal(accounts.profit, 4);
  assert.deepEqual(accounts.customerTotals, [{ customer: "张记", bought: 144, paid: 48, owed: 96, saleCount: 1 }]);
  assert.deepEqual(accounts.supplierTotals, [{ supplier: "老王", spent: 280, paid: 280, owed: 0, purchaseCount: 1 }]);
});

test("a date range still uses the average of every purchase, and only counts events inside the range", () => {
  const purchases = [
    { date: "2026-11-01", supplier: "老王", spec: "公蟹4两", quantity: 10, unit: "斤", unitPrice: 10 },
    { date: "2026-11-10", supplier: "阿强", spec: "公蟹4两", quantity: 10, unit: "斤", unitPrice: 30 },
  ];
  const sales = [
    { date: "2026-11-12", customer: "张记", spec: "公蟹4两", quantity: 4, unit: "斤", unitPrice: 50, amountReceived: 80 },
  ];
  const losses = [
    { date: "2026-11-02", spec: "公蟹4两", quantity: 1, unit: "斤", note: "" },
  ];
  const late = computeAccounts(purchases, sales, { from: "2026-11-11", to: "2026-11-30" }, losses);
  assert.equal(late.cogs, 80);
  assert.equal(late.loss, 0);
  assert.equal(late.purchaseSpending, 0);
  assert.equal(late.profit, 120);
  assert.deepEqual(late.supplierTotals, []);
  assert.equal(late.customerTotals[0].customer, "张记");
  assert.equal(late.customerTotals[0].paid, 80);
  assert.equal(late.customerTotals[0].owed, 120);

  const early = computeAccounts(purchases, sales, { from: "2026-11-01", to: "2026-11-02" }, losses);
  assert.equal(early.revenue, 0);
  assert.equal(early.cogs, 0);
  assert.equal(early.loss, 20);
  assert.equal(early.purchaseSpending, 100);
  assert.equal(early.profit, -20);
  assert.deepEqual(early.customerTotals, []);
  assert.deepEqual(early.supplierTotals, [{ supplier: "老王", spent: 100, paid: 100, owed: 0, purchaseCount: 1 }]);
});

test("each outgoing line is rounded to the cent before the loss total is added up", () => {
  const purchases = [
    { date: "2026-11-01", supplier: "老王", spec: "公蟹", quantity: 3, unit: "斤", unitPrice: 0.033 },
  ];
  const losses = [
    { date: "2026-11-02", spec: "公蟹", quantity: 1, unit: "斤", note: "" },
    { date: "2026-11-03", spec: "公蟹", quantity: 1, unit: "斤", note: "" },
  ];
  assert.equal(lineTotal(3, 0.033), 0.1);
  const accounts = computeAccounts(purchases, [], {}, losses);
  assert.equal(accounts.loss, 0.06);
  assert.equal(accounts.profit, -0.06);
});

test("a loss with no matching purchase costs nothing and still reduces stock", () => {
  const losses = [{ date: "2026-11-01", spec: "公蟹4两", quantity: 1, unit: "斤", note: "" }];
  const inventory = computeInventory([], [], losses);
  assert.equal(inventory[0].remaining, -1);
  assert.equal(inventory[0].level, "negative");
  assert.equal(computeAccounts([], [], {}, losses).loss, 0);
  assert.equal(allocatedCost([], "公蟹4两", "斤", 1), 0);
});

test("editing a sale compares stock after losses, ignoring the sale being edited", () => {
  const purchases = [{ spec: "公蟹4两", unit: "斤", quantity: 10 }];
  const sales = [{ id: "s1", spec: "公蟹4两", unit: "斤", quantity: 4 }];
  const losses = [{ id: "l1", spec: "公蟹4两", unit: "斤", quantity: 1 }];
  const book = ledger(purchases, sales, losses);
  const draft = { id: "s1", spec: "公蟹4两", unit: "斤", quantity: 6 };
  assert.equal(stockChange(...withSale(book, draft), "公蟹4两").after, -1);
  assert.equal(stockChange(...withSale(book, draft, "s1"), "公蟹4两").after, 3);
});

test("old backups without losses or contact lists still import, and record names seed the lists", () => {
  const old = {
    version: 1,
    specs: ["公蟹4两"],
    purchases: [{ id: "p", date: "2026-11-01", supplier: " 老王 ", spec: "公蟹4两", quantity: 1, unit: "只", unitPrice: 10 }],
    sales: [{ id: "s", date: "2026-11-02", customer: " 张记 ", spec: "公蟹4两", quantity: 1, unit: "只", unitPrice: 20, amountReceived: 0 }],
  };
  const result = normalizeState(old);
  assert.equal(result.ok, true);
  assert.equal(result.data.version, 2);
  assert.deepEqual(result.data.purchases, [{ ...old.purchases[0], supplier: "老王", amountPaid: 10, note: "" }]);
  assert.deepEqual(result.data.sales, [{ ...old.sales[0], customer: "张记", note: "" }]);
  assert.deepEqual(result.data.losses, []);
  assert.deepEqual(result.data.suppliers, ["老王"]);
  assert.deepEqual(result.data.customers, ["张记"]);
});

test("saved contact lists keep their order and pick up names that only appear on records", () => {
  const result = normalizeState({
    version: 2,
    purchases: [
      { id: "p", date: "2026-11-01", supplier: "阿强", spec: "公蟹4两", quantity: 1, unit: "只", unitPrice: 10 },
    ],
    sales: [
      { id: "s", date: "2026-11-02", customer: "王阿姨", spec: "公蟹4两", quantity: 1, unit: "只", unitPrice: 20, amountReceived: 0 },
    ],
    customers: ["李老板", "王阿姨"],
    suppliers: ["老王"],
    losses: [
      { id: "l", date: "2026-11-03", spec: " 公蟹4两 ", quantity: 1, unit: "只", note: "  死了  " },
    ],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.customers, ["李老板", "王阿姨"]);
  assert.deepEqual(result.data.suppliers, ["老王", "阿强"]);
  assert.equal(result.data.losses[0].spec, "公蟹4两");
  assert.equal(result.data.losses[0].unit, "只");
  assert.equal(result.data.losses[0].quantity, 1);
  assert.deepEqual(normalizeState(JSON.stringify(result.data)), result);
  assert.equal(result.data.losses[0].note, "死了");
});

test("missing backup IDs and new entries get distinct v4 UUIDs without randomUUID", async (t) => {
  mockLedgerStorage(t);
  const app = await renderLedger("insecure-context");
  let byte = 255;
  mockGlobals(t, { crypto: { getRandomValues: (bytes) => bytes.fill(byte--) } });
  const backup = sample();
  delete backup.purchases[0].id;
  const result = normalizeState(backup);
  assert.equal(result.ok, true);
  assert.equal(result.data.purchases[1].id, backup.purchases[1].id);

  const { changeField, saveEntry } = app.actions;
  changeField("supplier", "老王");
  changeField("spec", "公蟹4两");
  changeField("quantity", "1");
  changeField("unitPrice", "10");
  saveEntry();
  const ids = [result.data.purchases[0].id, app.model.purchases[0].id, newId()];
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(new Set(ids).size, ids.length);
});

test("newId still generates distinct IDs without Web Crypto", (t) => {
  mockGlobals(t, { crypto: undefined });
  const id = newId();
  assert.ok(id);
  assert.notEqual(newId(), id);
});

test("a backup with a broken loss is refused, and duplicate ids across losses are refused", () => {
  assert.equal(normalizeState({ purchases: [], sales: [], losses: [{ date: "昨天" }] }).ok, false);
  const clash = normalizeState({
    purchases: [],
    sales: [{ id: "same", date: "2026-11-02", customer: "张记", spec: "公蟹4两", quantity: 1, unit: "只", unitPrice: 20, amountReceived: 0 }],
    losses: [{ id: "same", date: "2026-11-03", spec: "公蟹4两", quantity: 1, unit: "只", note: "" }],
  });
  assert.equal(clash.ok, false);
});

function mockGlobals(t, globals) {
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    });
  }
}

function mockDownloads(t) {
  const downloads = [];
  mockGlobals(t, {
    document: {
      body: { appendChild() {} },
      createElement(tag) {
        assert.equal(tag, "a");
        return {
          click() { downloads.push({ blob: resolveObjectURL(this.href), filename: this.download }); },
          remove() {},
        };
      },
    },
  });
  return downloads;
}

test("inventory loss results keep per-row costs when the loss list is filtered", async (t) => {
  const data = sample();
  const loss = data.losses[0];
  const backup = {
    ...data,
    losses: [loss, { ...loss, id: "l2", quantity: 1, note: "筛选", date: "2026-12-01" }],
  };
  mockLedgerStorage(t, JSON.stringify(backup));
  const app = await renderLedger("loss-costs");
  app.actions.setTab("inventory");

  const costs = (html) => Array.from(html.matchAll(/data-testid="loss-cost" data-value="([^"]+)"/g), (match) => Number(match[1]));
  assert.deepEqual(costs(app.html), [42.57, 170.29]);

  app.actions.filterList("loss", { query: "筛选", from: "2026-12-01" });
  assert.deepEqual(costs(app.html), [42.57]);
});

test("saved 只 records can be corrected one at a time through the entry form", async (t) => {
  const data = sample();
  const backup = {
    ...data,
    purchases: [{ ...data.purchases[0], unit: "只" }],
    sales: [{ ...data.sales[0], unit: "只" }],
    losses: [{ ...data.losses[0], unit: "只" }],
  };
  const { setItem } = mockLedgerStorage(t, JSON.stringify(backup));
  const app = await renderLedger("legacy-correction");
  assert.match(app.html, /待补录斤数（3 笔旧记录）/);
  assert.equal(setItem.mock.callCount(), 0);

  const { startEdit: edit, saveEntry: submit, changeField } = app.actions;
  function savedState() {
    return JSON.parse(setItem.mock.calls.at(-1).arguments[1]);
  }

  edit("purchase", "p1");
  assert.match(app.html, /data-date-display="" aria-hidden="true">2026年11月18日</);
  assert.match(app.html, /data-date-display="" aria-hidden="true">选日期</);
  assert.equal(app.model.form.quantity, "");
  assert.equal(app.model.form.unitPrice, "");
  assert.doesNotMatch(app.html, /name="unit"/);
  submit();
  assert.match(app.html, /id="form-error"[^>]*>[^<]*数量/);
  assert.equal(setItem.mock.callCount(), 0);
  changeField("quantity", "25");
  changeField("unitPrice", "168");
  submit();
  assert.equal(savedState().purchases[0].unit, "斤");
  assert.equal(savedState().purchases[0].quantity, 25);
  assert.equal(savedState().sales[0].unit, "只");
  assert.match(app.html, /待补录斤数（2 笔旧记录）/);

  edit("sale", "s1");
  assert.equal(app.model.form.quantity, "");
  assert.equal(app.model.form.unitPrice, "");
  assert.equal(app.model.form.amountReceived, "2448");
  changeField("quantity", "9");
  changeField("unitPrice", "272");
  submit();
  assert.equal(savedState().sales[0].unit, "斤");
  assert.equal(savedState().sales[0].amountReceived, 2448);

  edit("loss", "l1");
  assert.equal(app.model.form.quantity, "");
  assert.equal(app.model.form.note, "运输途中死了");
  changeField("quantity", "1");
  submit();
  assert.equal(savedState().losses[0].unit, "斤");
  assert.match(app.html, /data-remaining="15"/);
  assert.doesNotMatch(app.html, /待补录斤数/);
});

test("pending 只 records can be deleted individually after confirmation", async (t) => {
  const data = sample();
  const backup = {
    ...data,
    purchases: [{ ...data.purchases[0], unit: "只" }, ...data.purchases.slice(1)],
    sales: [{ ...data.sales[0], unit: "只" }, ...data.sales.slice(1)],
    losses: [{ ...data.losses[0], unit: "只" }, ...data.losses.slice(1)],
  };
  const { setItem } = mockLedgerStorage(t, JSON.stringify(backup));
  const app = await renderLedger("legacy-deletion");
  const clickDelete = app.actions.removeRecord;

  const originalView = app.html;
  clickDelete("purchase", "p1");
  assert.match(app.model.confirm.message, /删除.*进货.*只.*？/);
  assert.match(app.html, /确认删除/);
  app.actions.cancelConfirm();
  assert.equal(setItem.mock.callCount(), 0);
  assert.equal(app.html, originalView);

  app.actions.startEdit("loss", "l1");
  assert.equal(app.model.form.note, "运输途中死了");

  let remaining = 3;
  for (const [kind, key, id] of [
    ["purchase", "purchases", "p1"],
    ["sale", "sales", "s1"],
    ["loss", "losses", "l1"],
  ]) {
    const button = `data-delete="${kind}" data-id="${id}">删除</button>`;
    assert.ok(app.html.includes(button));
    clickDelete(kind, id);
    assert.match(app.model.confirm.message, /删除.*只.*？/);
    app.actions.acceptConfirm();
    assert.equal(app.model.confirm, null);
    remaining -= 1;
    assert.equal(setItem.mock.callCount(), 3 - remaining);
    const saved = JSON.parse(setItem.mock.calls.at(-1).arguments[1]);
    assert.deepEqual(saved[key], backup[key].slice(1));
    assert.ok(!app.html.includes(button));
    if (remaining) assert.ok(app.html.includes(`待补录斤数（${remaining} 笔旧记录）`));
  }
  assert.equal(app.model.form.note, "");
  assert.doesNotMatch(app.html, /待补录斤数/);
});

test("edits replace purchases, sales and losses in place and recompute stock and accounts", () => {
  const data = sample();
  const purchases = replaceRecord(data.purchases, { ...data.purchases[0], quantity: 110 });
  const sales = replaceRecord(data.sales, { ...data.sales[0], quantity: 40 });
  const losses = replaceRecord(data.losses, { ...data.losses[0], quantity: 6 });

  for (const [before, after] of [[data.purchases, purchases], [data.sales, sales], [data.losses, losses]]) {
    assert.deepEqual(after.map((row) => row.id), before.map((row) => row.id));
    assert.notEqual(after[0], before[0]);
    assert.deepEqual(after.slice(1), before.slice(1));
  }
  assert.deepEqual([data.purchases[0].quantity, data.sales[0].quantity, data.losses[0].quantity], [100, 36, 4]);

  const stock = computeInventory(purchases, sales, losses).find((row) => row.spec === "公蟹4两");
  assert.equal(stock.remaining, 54);
  const before = computeAccounts(data.purchases, data.sales, {}, data.losses);
  const after = computeAccounts(purchases, sales, {}, losses);
  assert.equal(after.purchaseSpending - before.purchaseSpending, 420);
  assert.equal(after.revenue - before.revenue, 272);
  assert.equal(after.owed - before.owed, 272);
  assert.equal(after.loss, 255.2);
});

test("list filtering combines name, spec or note search with inclusive date bounds", () => {
  const { purchases, sales, losses } = sample();
  const rows = [...purchases, ...sales, ...losses, { ...sales[0], customer: "Alexis", id: "english" }];
  const ids = (filter) => filterRecords(rows, filter).map((row) => row.id);
  assert.deepEqual(ids({ query: " 老王 ", from: "2026-11-18", to: "2026-11-18" }), ["p1", "p2"]);
  assert.deepEqual(ids({ query: "张记", from: "2026-11-27" }), ["s4"]);
  assert.deepEqual(ids({ query: "运输", to: "2026-11-23" }), ["l1"]);
  assert.deepEqual(ids({ query: "运输", from: "2026-11-24" }), []);
  assert.deepEqual(ids({ query: "公蟹4两", from: "2026-11-23", to: "2026-11-25" }), ["p4", "l1"]);
  assert.deepEqual(ids({ query: " ALEX " }), ["english"]);
  assert.deepEqual(ids({ from: "2026-11-25", to: "2026-11-23" }), []);
  assert.deepEqual(filterRecords(rows, {}), rows);
});

test("all CSV files start with a UTF-8 BOM and include ledger rows with CSV escaping", () => {
  const data = sample();
  data.purchases[0] = { ...data.purchases[0], supplier: '老王,"鲜蟹"', unit: "只" };
  data.losses[0].note = '运输\n破了"箱"';
  data.losses.push({ ...data.losses[0], note: "=1+1" });
  const purchase = ledgerCsv(data, "purchase");
  const sale = ledgerCsv(data, "sale");
  const loss = ledgerCsv(data, "loss");

  for (const content of [purchase, sale, loss]) {
    assert.deepEqual([...Buffer.from(content, "utf8").subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.ok(content.endsWith("\r\n"));
  }
  assert.match(purchase, /"老王,""鲜蟹""",2026-11-18,公蟹4两,100,只,42,4200,4200,0,\r\n/);
  assert.match(sale, /城南饭店,2026-11-24,公蟹5两,10,斤,240,2400,1000,1400,\r\n/);
  assert.match(loss, /2026-11-23,公蟹4两,4,斤,"运输\n破了""箱"""\r\n/);
  assert.match(loss, /,'=1\+1\r\n/);
  assert.equal(ledgerCsv(emptyState(), "loss"), "\uFEFF日期,规格,数量,单位,备注\r\n");
});

test("a statement lists only the chosen customer's weighed sales and sums rounded line amounts", () => {
  const sale = { customer: "张记酒店", spec: "公蟹4两", quantity: 0.125, unit: "斤", unitPrice: 10.19 };
  const start = { ...sale, id: "start", date: "2026-11-18", amountReceived: 0.4 };
  const end = { ...sale, id: "end", date: "2026-11-25", amountReceived: 2 };
  const sales = [
    end, start,
    { ...start, id: "other", customer: "张记酒店二店" },
    { ...start, id: "legacy", unit: "只" },
    { ...end, id: "later", date: "2026-11-26" },
  ];
  const range = { from: start.date, to: end.date };
  const statement = customerStatement(sales, sale.customer, range);

  assert.deepEqual(statement.rows, [
    { id: "start", date: start.date, spec: sale.spec, quantity: 0.125, amount: 1.27, paid: 0.4, owed: 0.87 },
    { id: "end", date: end.date, spec: sale.spec, quantity: 0.125, amount: 1.27, paid: 1.27, owed: 0 },
  ]);
  assert.deepEqual(statement.totals, { quantity: 0.25, amount: 2.54, paid: 1.67, owed: 0.87 });
  assert.deepEqual(customerStatement(sales, "", range).rows, []);
  assert.deepEqual(customerStatement(sales, sale.customer, { from: end.date, to: start.date }).totals,
    { quantity: 0, amount: 0, paid: 0, owed: 0 });
});

test("CSV applies both the search and date filters for each record type", () => {
  const data = sample();
  const cases = [
    ["purchase", "老王", "2026-11-18", 2],
    ["sale", "张记", "2026-11-27", 1],
    ["loss", "运输", "2026-11-23", 1],
  ];
  for (const [kind, query, date, count] of cases) {
    const lines = (filter) => ledgerCsv(data, kind, filter).trimEnd().split("\r\n");
    const [header, ...rows] = lines({ query, from: date, to: date });
    assert.equal(header, lines({})[0]);
    assert.equal(rows.length, count);
    assert.ok(rows.every((row) => row.includes(query) && row.includes(date)));
    assert.deepEqual(lines({ query, from: "2026-11-28" }), [header]);
    assert.deepEqual(lines({ query: "不存在", from: date, to: date }), [header]);
  }
});

test("CSV sorts weighed and legacy matches together by descending date and id without changing the ledger", () => {
  const data = sample();
  const purchase = data.purchases[0];
  data.purchases.push(
    { ...purchase, id: "p7", unit: "只", supplier: "旧供货人" },
    { ...purchase, id: "p8", unit: "只", supplier: "老王旧账" },
  );
  const before = structuredClone(data.purchases);
  const rows = ledgerCsv(data, "purchase", { query: "老王" }, { query: "旧供货人" })
    .trimEnd().split("\r\n").slice(1);
  assert.deepEqual(rows.map((row) => row.split(",").slice(0, 3)), [
    ["阳澄湖老王", "2026-11-25", "公蟹4两"],
    ["旧供货人", "2026-11-18", "公蟹4两"],
    ["阳澄湖老王", "2026-11-18", "母蟹3两"],
    ["阳澄湖老王", "2026-11-18", "公蟹4两"],
  ]);
  assert.deepEqual(data.purchases, before);
});

test("CSV reports cross-tab filters and row counts, including independent legacy matches", async (t) => {
  const data = sample();
  data.purchases[4].unit = "只";
  data.purchases[5].unit = "只";
  data.losses[0].note = "破损\r\n退回";
  mockLedgerStorage(t, JSON.stringify(data));
  const app = await renderLedger("csv-filter");
  const downloads = mockDownloads(t);
  app.actions.filterList("purchase", { query: " 老王 ", from: "2026-11-25" });
  app.actions.filterList("legacy", { query: "小周", from: "2026-11-26" });
  app.actions.setTab("stats");
  app.actions.exportCsv("purchase");

  assert.match(downloads[0].filename, /^进货-.*\.csv$/);
  const csv = await downloads[0].blob.text();
  assert.match(csv, /小周,2026-11-26.*只.*\r\n阳澄湖老王,2026-11-25/);
  assert.doesNotMatch(csv, /2026-11-(18|20|21)/);
  assert.match(app.html, /id="data-status"[^>]*>已按当前筛选条件导出 2 笔进货/);
  assert.match(app.model.dataMessage, /进货记录.*老王.*11月25日.*旧记录.*小周.*11月26日/);

  app.actions.exportCsv("loss");
  assert.match(app.model.dataMessage, /已导出全部 1 笔损耗/);
  assert.match(await downloads[1].blob.text(), /"破损\r\n退回"/);

  app.actions.setTab("accounts");
  app.actions.setRange({ from: "2026-11-21", to: "2026-11-21" });
  app.actions.exportCsv("purchase");
  assert.match(app.model.dataMessage, /2 笔进货.*账目.*11月21日/);
  assert.doesNotMatch(app.model.dataMessage, /老王/);
  assert.match(await downloads[2].blob.text(), /小周,2026-11-26.*\r\n洪泽湖阿强,2026-11-21/);

  app.actions.filterList("legacy", { query: " ", from: "" });
  app.actions.exportCsv("purchase");
  assert.match(app.model.dataMessage, /3 笔进货.*旧记录（全部）/);
  assert.match(await downloads[3].blob.text(), /小周,2026-11-20/);
});

test("CSV blocks downloads for invalid record, legacy and accounts date ranges", async (t) => {
  const data = sample();
  data.sales[0].unit = "只";
  mockLedgerStorage(t, JSON.stringify(data));
  const app = await renderLedger("csv-invalid");
  const downloads = mockDownloads(t);
  const reversed = { from: "2026-11-24", to: "2026-11-23" };
  const blocked = (reason) => {
    app.actions.exportCsv("sale");
    assert.equal(downloads.length, 0);
    assert.equal(app.model.dataMessageTone, "bad");
    assert.match(app.model.dataMessage, reason);
  };
  app.actions.filterList("sale", reversed);
  blocked(/卖货记录.*开始日期不能晚于结束日期/);
  app.actions.filterList("sale", { from: "2026-02-30" });
  blocked(/卖货记录.*日期无效/);
  app.actions.setTab("accounts");
  app.actions.setRange(reversed);
  blocked(/账目.*开始日期不能晚于结束日期/);
  app.actions.setRange({});
  app.actions.filterList("legacy", reversed);
  blocked(/旧记录.*开始日期不能晚于结束日期/);
});

test("last backup time persists separately from the ledger and handles unavailable storage", () => {
  const ledger = JSON.stringify(sample());
  const items = new Map([[ledgerKey, ledger]]);
  const storage = { getItem: (key) => items.get(key), setItem: (key, value) => items.set(key, value) };
  assert.equal(loadLastBackup(storage), null);
  const exportedAt = "2026-11-27T18:46:00.000Z";
  assert.equal(saveLastBackup(exportedAt, storage), true);
  assert.equal(loadLastBackup(storage), exportedAt);
  assert.equal(items.get(ledgerKey), ledger);
  assert.equal(items.size, 2);
  assert.equal(loadLastBackup({ getItem: () => "错误日期" }), null);
  assert.equal(loadLastBackup({ getItem() { throw new Error("blocked"); } }), null);
  assert.equal(saveLastBackup(exportedAt, { setItem() { throw new Error("blocked"); } }), false);
});

test("clearing requires the exact confirmation and rejects cancellation", () => {
  assert.equal(confirmsClear("清空"), true);
  for (const value of [null, "", " 清空", "清空 ", "清空全部", "清"]) {
    assert.equal(confirmsClear(value), false);
  }
});

test("quick dates use full local calendar months across year boundaries and leap days", () => {
  const january = new Date(2026, 0, 1, 0, 30);
  assert.deepEqual(quickDateRange("this-month", january), { from: "2026-01-01", to: "2026-01-31" });
  assert.deepEqual(quickDateRange("last-month", january), { from: "2025-12-01", to: "2025-12-31" });
  assert.deepEqual(quickDateRange("last-month", new Date(2024, 2, 1)), { from: "2024-02-01", to: "2024-02-29" });
  assert.deepEqual(quickDateRange("all", january), { from: "", to: "" });
});

test("date display agrees with the ledger's date check, so a bad date shows nothing instead of NaN", () => {
  assert.equal(formatDate("2026-12-07"), "2026年12月7日");
  assert.equal(formatMonthDay("2026-12-07"), "12月7日");
  for (const bad of ["", undefined, "2026-13-45", "2026-02-30", "12月7日", "2026-1-5"]) {
    assert.equal(formatDate(bad), "");
    assert.equal(formatMonthDay(bad), "");
  }
});

test("monthly stats match accounts, with sales and losses costed in their own months", () => {
  const spec = "公蟹4两";
  const weighed = { spec, unit: "斤" };
  const purchases = [
    { ...weighed, date: "2026-12-31", quantity: 5, unitPrice: 10 },
    { ...weighed, date: "2027-01-01", quantity: 15, unitPrice: 30 },
  ];
  const sales = [
    { ...weighed, date: "2027-01-02", quantity: 2, unitPrice: 39.99, amountReceived: 0 },
    { ...weighed, date: "2027-01-31", quantity: 1.006, unitPrice: 40 },
  ];
  const losses = [
    { ...weighed, date: "2027-02-01", quantity: 1.006 },
  ];

  const rows = monthlyStats(purchases, sales, losses);
  assert.deepEqual(rows, [
    { month: "2027-02", purchased: 0, sold: 0, revenue: 0, cost: 25.15, profit: -25.15 },
    { month: "2027-01", purchased: 15, sold: 3.006, revenue: 120.22, cost: 75.15, profit: 45.07 },
    { month: "2026-12", purchased: 5, sold: 0, revenue: 0, cost: 0, profit: 0 },
  ]);
  for (const row of rows) {
    const accounts = computeAccounts(purchases, sales, {
      from: `${row.month}-01`, to: row.month === "2027-02" ? "2027-02-28" : `${row.month}-31`,
    }, losses);
    assert.equal(row.revenue, accounts.revenue);
    assert.equal(row.profit, accounts.profit);
  }
});

test("monthly stats omit legacy costs, quantities and legacy-only months", () => {
  const weighed = { spec: "公蟹4两", unit: "斤", date: "2026-11-01", quantity: 1, unitPrice: 5 };
  const legacy = { ...weighed, unit: "只", quantity: 100, unitPrice: 100 };
  assert.deepEqual(monthlyStats(
    [weighed, legacy],
    [{ ...weighed, unitPrice: 8 }, legacy],
    [legacy, { ...legacy, date: "2026-12-01" }],
  ), [
    { month: "2026-11", purchased: 1, sold: 1, revenue: 8, cost: 5, profit: 3 },
  ]);
  assert.deepEqual(monthlyStats([], [], []), []);
});

test("inventory totals subtract losses and flag an oversold spec even with positive total stock", () => {
  const first = { spec: "公蟹4两", unit: "斤" };
  const second = { spec: "母蟹3两", unit: "斤" };
  const legacy = { spec: "旧规格", unit: "只", quantity: 100 };
  const inventory = inventorySummary(
    [{ ...first, quantity: 2.125 }, { ...second, quantity: 10 }, legacy],
    [{ ...first, quantity: 2 }, { ...second, quantity: 3 }, legacy],
    [{ ...first, quantity: 0.25 }, { ...second, quantity: 1 }, legacy],
  );

  assert.deepEqual(inventory.rows.map(({ spec, remaining, level }) => ({ spec, remaining, level })), [
    { spec: first.spec, remaining: -0.125, level: "negative" },
    { spec: second.spec, remaining: 6, level: "low" },
  ]);
  assert.deepEqual(inventory.totals, {
    purchased: 12.125, sold: 5, lost: 1.25, remaining: 5.875, value: 0, lossRate: 1.25 / 12.125,
  });
  assert.equal(inventory.oversold, true);
  assert.equal(inventory.legacyCount, 3);
  assert.deepEqual(inventorySummary([legacy], [], []), {
    rows: [],
    totals: { purchased: 0, sold: 0, lost: 0, remaining: 0, value: 0, lossRate: null },
    oversold: false,
    legacyCount: 1,
  });
});

test("month labels read as a Chinese year and month, and a bad month shows nothing", () => {
  assert.equal(formatMonth("2026-11"), "2026年11月");
  for (const bad of ["", undefined, "2026-13", "2026-1", "2026-11-01"]) assert.equal(formatMonth(bad), "");
});

test("clear all requires exact confirmation and preserves saved names and specs", async (t) => {
  const original = sample();
  original.customers.push("备用客户");
  original.suppliers.push("备用供货人");
  original.specs.push("备用规格");
  let stored = JSON.stringify(original);
  mockGlobals(t, {
    localStorage: {
      getItem: (key) => key === ledgerKey ? stored : null,
      setItem: (_, value) => { stored = value; },
    },
  });
  const app = await renderLedger("clear-all");
  const { clearAll: open, submitClear: submit, cancelClear, typeClear } = app.actions;
  const dialogOpen = () => app.html.includes('id="clear-dialog"');

  open();
  typeClear("清空");
  cancelClear();
  assert.equal(dialogOpen(), false);
  assert.deepEqual(JSON.parse(stored), original);

  open();
  assert.equal(app.model.clear.value, "");
  for (const value of ["", "清空 ", "删除"]) {
    typeClear(value);
    submit();
    assert.equal(dialogOpen(), true);
    assert.match(app.html, /id="clear-error"[^>]*>没有清空/);
    assert.deepEqual(JSON.parse(stored), original);
  }

  typeClear("清空");
  submit();
  assert.equal(dialogOpen(), false);
  assert.deepEqual(storedBook(stored), { ...original, purchases: [], sales: [], losses: [] });
  assert.match(app.html, /已经清空/);
  open();
  assert.equal(dialogOpen(), false);
  assert.match(app.html, /现在本来就是空的/);
});

test("React totals keep exact formatted text, paid previews and filters preserve the draft", async (t) => {
  mockLedgerStorage(t, JSON.stringify(sample()));
  const app = await renderLedger("previews");
  const { setTab, changeField, filterList } = app.actions;
  setTab("sale");
  changeField("quantity", "12.5");
  changeField("unitPrice", "100.01");
  changeField("payment", "paid");
  filterList("sale", { query: "查不到的客户" });
  assert.match(app.html, /没有找到记录/);
  assert.match(app.html, /name="amountReceived"[^>]*value="1250.13"/);
  assert.match(app.html, /data-period="all" aria-pressed="true"/);
  assert.match(app.html, /class="[^"]*calendar-icon/);
  assert.ok(app.html.includes(">" + formatMoney(1250.13) + "<"));
  changeField("payment", "unpaid");
  assert.equal(app.model.form.amountReceived, "");
  assert.equal(app.model.form.quantity, "12.5");
});

test("React inventory shows the oversold badge, formatted remainder and pending count link", async (t) => {
  const data = sample();
  data.purchases[0].unit = "只";
  data.sales[0].quantity = 1234.5;
  const summary = inventorySummary(data.purchases, data.sales, data.losses);
  const negative = summary.rows.find((row) => row.level === "negative");
  mockLedgerStorage(t, JSON.stringify(data));
  const app = await renderLedger("oversold");
  app.actions.setTab("inventory");
  assert.ok(app.html.includes('class="stock stock-negative"'));
  assert.match(app.html, /已超卖/);
  assert.match(app.html, /href="#legacy-heading">待补录斤数/);
  assert.ok(app.html.includes(">" + formatQty(negative.remaining) + "<"));
});

test("React shows the selected customer's statement and preserves the selection across account tabs", async (t) => {
  const data = sample();
  const customer = data.sales[0].customer;
  mockLedgerStorage(t, JSON.stringify(data));
  const app = await renderLedger("statement");
  const { setTab, setAccountsView, selectCustomer, setRange } = app.actions;
  setTab("accounts");
  setAccountsView("statement");
  selectCustomer(customer);
  setRange({ from: "", to: "" }, customer);
  assert.ok(app.html.includes("对账单 · " + customer));
  assert.ok(app.html.includes(formatMoney(customerStatement(data.sales, customer).totals.amount)));
  assert.match(app.html, /id="print-statement"/);
  setAccountsView("profit");
  assert.doesNotMatch(app.html, /id="print-statement"/);
  setAccountsView("statement");
  assert.equal(app.model.statementCustomer, customer);
});
