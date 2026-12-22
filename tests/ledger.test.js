import assert from "node:assert/strict";
import test from "node:test";
import { formatDate, formatMonth, formatMonthDay, quickDateRange } from "../src/format.js";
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
  normalizeState,
  replaceRecord,
  sampleData,
  stockChange,
} from "../src/ledger.js";

const sample = () => sampleData();

test("saving a sale with a text quantity warns when it exceeds stock", async (t) => {
  const app = { addEventListener() {}, querySelector: () => null };
  const confirm = t.mock.fn(() => false);
  const setItem = t.mock.fn();
  const globals = {
    document: { querySelector: () => app },
    window: {},
    localStorage: { getItem: () => JSON.stringify(sample()), setItem },
    confirm,
  };
  mockGlobals(t, globals);

  const { saveSale } = await import("../src/main.js");
  saveSale({ id: "new-sale", spec: "母蟹4两", unit: "斤", quantity: "10" });

  assert.equal(confirm.mock.callCount(), 1);
  assert.match(confirm.mock.calls[0].arguments[0], /母蟹4两 \/ 斤」变成 -8/);
  assert.equal(setItem.mock.callCount(), 0);
});

test("failed saved-spec additions and removals leave the list unchanged and show errors", async (t) => {
  const original = emptyState();
  const existingSpec = original.specs[0];
  const newSpec = "母蟹6两";
  let stored = JSON.stringify(original);
  let failWrites = true;
  const events = {};
  const app = {
    addEventListener: (event, handler) => { events[event] = handler; },
    querySelector: () => null,
  };
  class SpecForm {
    id = "spec-form";
  }
  mockGlobals(t, {
    document: { querySelector: () => app },
    HTMLFormElement: SpecForm,
    FormData: class {
      get(name) { return name === "spec" ? newSpec : null; }
    },
    localStorage: {
      getItem: () => stored,
      setItem(_key, value) {
        if (failWrites) throw new DOMException("Storage is full", "QuotaExceededError");
        stored = value;
      },
    },
  });
  await import("../src/main.js?saved-specs");

  const add = () => events.submit({ target: new SpecForm(), preventDefault() {} });
  const remove = () => events.click({
    target: {
      closest: (selector) => selector === "[data-remove-spec]" ? { dataset: { removeSpec: existingSpec } } : null,
    },
  });
  const status = () => app.innerHTML.match(/<p id="status"[^>]*>[^<]*<\/p>/)?.[0];

  add();
  assert.match(status(), /status-bad.*没能保存.*未添加/);
  assert.ok(!app.innerHTML.includes(`data-remove-spec="${newSpec}"`));
  assert.deepEqual(JSON.parse(stored), original);

  remove();
  assert.match(status(), /status-bad.*没能保存.*未删除/);
  assert.ok(app.innerHTML.includes(`data-remove-spec="${existingSpec}"`));
  assert.deepEqual(JSON.parse(stored), original);

  failWrites = false;
  add();
  assert.match(status(), /status-good.*已加上常用规格/);
  assert.deepEqual(JSON.parse(stored).specs, [...original.specs, newSpec]);

  remove();
  assert.match(status(), /status-info.*已从常用规格去掉/);
  assert.deepEqual(JSON.parse(stored).specs, [...original.specs.slice(1), newSpec]);
});

test("when the browser cannot store a replaced ledger, the new ledger stays on screen with a warning", async (t) => {
  const events = {};
  const app = {
    addEventListener: (event, handler) => { events[event] = handler; },
    querySelector: () => null,
  };
  mockGlobals(t, {
    document: { querySelector: () => app },
    localStorage: {
      getItem: () => JSON.stringify(emptyState()),
      setItem() { throw new DOMException("Storage is full", "QuotaExceededError"); },
    },
  });
  await import("../src/main.js?replace-ledger-failure");

  events.click({ target: { closest: (selector) => selector === "#load-sample" ? {} : null } });
  assert.match(app.innerHTML, /status-bad[^>]*>[^<]*没能存下来/);
  assert.ok(app.innerHTML.includes("阳澄湖老王"));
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
  assert.deepEqual(accounts.supplierTotals, [{ supplier: "老王", spent: 280, purchaseCount: 1 }]);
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
  assert.deepEqual(early.supplierTotals, [{ supplier: "老王", spent: 100, purchaseCount: 1 }]);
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
  assert.deepEqual(result.data.purchases, [{ ...old.purchases[0], supplier: "老王" }]);
  assert.deepEqual(result.data.sales, [{ ...old.sales[0], customer: "张记" }]);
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

test("inventory loss results keep per-row costs when the loss list is filtered", async (t) => {
  const data = sample();
  const loss = data.losses[0];
  const backup = {
    ...data,
    losses: [loss, { ...loss, id: "l2", quantity: 1, note: "筛选", date: "2026-12-01" }],
  };
  const events = {};
  const results = {};
  const app = {
    addEventListener: (event, handler) => { events[event] = handler; },
    querySelector: (selector) => selector === '[data-filter-results="loss"]' ? results : null,
  };
  mockGlobals(t, {
    document: { querySelector: () => app },
    window: { scrollTo() {} },
    localStorage: { getItem: () => JSON.stringify(backup) },
    FormData: class {
      constructor(form) { return Object.entries(form.filters); }
    },
  });
  await import("../src/main.js?loss-costs");
  const tab = { dataset: { tab: "inventory" } };
  events.click({ target: { closest: () => tab } });

  const costs = (html) => Array.from(html.matchAll(/data-testid="loss-cost" data-value="([^"]+)"/g), (match) => Number(match[1]));
  assert.deepEqual(costs(app.innerHTML), [42.57, 170.29]);

  const form = { dataset: { listFilter: "loss" }, filters: { query: "筛选", from: "2026-12-01" } };
  events.input({ type: "input", target: { closest: () => form } });
  assert.deepEqual(costs(results.innerHTML), [42.57]);
});

test("saved 只 records can be corrected one at a time through the entry form", async (t) => {
  const data = sample();
  const backup = {
    ...data,
    purchases: [{ ...data.purchases[0], unit: "只" }],
    sales: [{ ...data.sales[0], unit: "只" }],
    losses: [{ ...data.losses[0], unit: "只" }],
  };
  const events = {};
  const fields = [
    "date", "supplier", "customer", "spec", "quantity", "unitPrice",
    "payment", "amountReceived", "note",
  ];
  class EntryForm {
    id = "entry-form";
    elements = Object.fromEntries(fields.map((name) => [name, { value: "" }]));
    scrollIntoView() {}
  }
  const form = new EntryForm();
  const dateDisplay = {};
  Object.assign(form.elements.date, {
    type: "date",
    parentElement: { querySelector: () => dateDisplay },
  });
  const error = {};
  const app = {
    addEventListener: (event, handler) => { events[event] = handler; },
    querySelector: (selector) => ({
      "#entry-form": form,
      "#form-error": error,
    })[selector] ?? null,
  };
  const setItem = t.mock.fn();
  mockGlobals(t, {
    document: { querySelector: () => app },
    window: {},
    HTMLFormElement: EntryForm,
    FormData: class {
      constructor(entry) { this.entry = entry; }
      entries() {
        return fields.map((name) => [name, this.entry.elements[name].value]);
      }
    },
    localStorage: { getItem: () => JSON.stringify(backup), setItem },
  });
  await import("../src/main.js?legacy-correction");
  assert.match(app.innerHTML, /待补录斤数（3 笔旧记录）/);
  assert.equal(setItem.mock.callCount(), 0);

  function edit(kind, id) {
    const button = { dataset: { edit: kind, id } };
    events.click({ target: { closest: (selector) => selector === "[data-edit]" ? button : null } });
  }
  function submit() {
    events.submit({ target: form, preventDefault() {} });
  }
  function savedState() {
    return JSON.parse(setItem.mock.calls.at(-1).arguments[1]);
  }

  edit("purchase", "p1");
  assert.equal(dateDisplay.textContent, "2026年11月18日");
  assert.match(app.innerHTML, /data-date-display aria-hidden="true">选日期</);
  assert.equal(form.elements.quantity.value, "");
  assert.equal(form.elements.unitPrice.value, "");
  assert.doesNotMatch(app.innerHTML, /name="unit"/);
  submit();
  assert.match(error.textContent, /数量/);
  assert.equal(setItem.mock.callCount(), 0);
  form.elements.quantity.value = "25";
  form.elements.unitPrice.value = "168";
  submit();
  assert.equal(savedState().purchases[0].unit, "斤");
  assert.equal(savedState().purchases[0].quantity, 25);
  assert.equal(savedState().sales[0].unit, "只");
  assert.match(app.innerHTML, /待补录斤数（2 笔旧记录）/);

  edit("sale", "s1");
  assert.equal(form.elements.quantity.value, "");
  assert.equal(form.elements.unitPrice.value, "");
  assert.equal(form.elements.amountReceived.value, "2448");
  form.elements.quantity.value = "9";
  form.elements.unitPrice.value = "272";
  submit();
  assert.equal(savedState().sales[0].unit, "斤");
  assert.equal(savedState().sales[0].amountReceived, 2448);

  edit("loss", "l1");
  assert.equal(form.elements.quantity.value, "");
  assert.equal(form.elements.note.value, "运输途中死了");
  form.elements.quantity.value = "1";
  submit();
  assert.equal(savedState().losses[0].unit, "斤");
  assert.match(app.innerHTML, /data-remaining="15"/);
  assert.doesNotMatch(app.innerHTML, /待补录斤数/);
});

test("pending 只 records can be deleted individually after confirmation", async (t) => {
  const data = sample();
  const backup = {
    ...data,
    purchases: [{ ...data.purchases[0], unit: "只" }, ...data.purchases.slice(1)],
    sales: [{ ...data.sales[0], unit: "只" }, ...data.sales.slice(1)],
    losses: [{ ...data.losses[0], unit: "只" }, ...data.losses.slice(1)],
  };
  const events = {};
  const form = {
    elements: { note: { value: "" } },
    scrollIntoView() {},
  };
  const app = {
    addEventListener: (event, handler) => { events[event] = handler; },
    querySelector: (selector) => selector === "#entry-form" ? form : null,
  };
  const confirm = t.mock.fn(() => true);
  confirm.mock.mockImplementationOnce(() => false);
  const setItem = t.mock.fn();
  mockGlobals(t, {
    document: { querySelector: () => app },
    window: {},
    confirm,
    FormData: class {
      entries() { return [["note", form.elements.note.value]]; }
    },
    localStorage: { getItem: () => JSON.stringify(backup), setItem },
  });
  await import("../src/main.js?legacy-deletion");

  function clickDelete(kind, id) {
    const button = { dataset: { delete: kind, id } };
    events.click({ target: { closest: (selector) => selector === "[data-delete]" ? button : null } });
  }

  const originalView = app.innerHTML;
  clickDelete("purchase", "p1");
  assert.match(confirm.mock.calls[0].arguments[0], /删除.*进货.*只.*？/);
  assert.equal(setItem.mock.callCount(), 0);
  assert.equal(app.innerHTML, originalView);

  const edit = { dataset: { edit: "loss", id: "l1" } };
  events.click({ target: { closest: (selector) => selector === "[data-edit]" ? edit : null } });
  assert.equal(form.elements.note.value, "运输途中死了");

  let remaining = 3;
  for (const [kind, key, id] of [
    ["purchase", "purchases", "p1"],
    ["sale", "sales", "s1"],
    ["loss", "losses", "l1"],
  ]) {
    const button = `data-delete="${kind}" data-id="${id}">删除</button>`;
    assert.ok(app.innerHTML.includes(button));
    clickDelete(kind, id);
    remaining -= 1;
    assert.equal(setItem.mock.callCount(), 3 - remaining);
    const saved = JSON.parse(setItem.mock.calls.at(-1).arguments[1]);
    assert.deepEqual(saved[key], backup[key].slice(1));
    assert.ok(!app.innerHTML.includes(button));
    if (remaining) assert.ok(app.innerHTML.includes(`待补录斤数（${remaining} 笔旧记录）`));
  }
  assert.equal(confirm.mock.callCount(), 4);
  assert.equal(form.elements.note.value, "");
  assert.doesNotMatch(app.innerHTML, /待补录斤数/);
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
  assert.match(purchase, /"老王,""鲜蟹""",2026-11-18,公蟹4两,100,只,42,4200\r\n/);
  assert.match(sale, /城南饭店,2026-11-24,公蟹5两,10,斤,240,2400,1000,1400\r\n/);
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

test("last backup time persists separately from the ledger and handles unavailable storage", () => {
  const ledgerKey = "crab-trade-ledger-v1";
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
  assert.deepEqual(inventory.totals, { purchased: 12.125, sold: 5, lost: 1.25, remaining: 5.875 });
  assert.equal(inventory.oversold, true);
  assert.equal(inventory.legacyCount, 3);
  assert.deepEqual(inventorySummary([legacy], [], []), {
    rows: [],
    totals: { purchased: 0, sold: 0, lost: 0, remaining: 0 },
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
  const events = {};
  const app = {
    addEventListener: (event, handler) => { events[event] = handler; },
    querySelector: () => null,
  };
  const input = { focus() {} };
  const error = {};
  const cancel = {};
  const form = {};
  const dialog = {
    querySelector: (selector) => ({
      "#clear-input": input, "#clear-error": error, 'button[type="button"]': cancel, form,
    })[selector],
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  mockGlobals(t, {
    document: { querySelector: (selector) => selector === "#clear-dialog" ? dialog : app },
    localStorage: {
      getItem: () => stored,
      setItem: (_, value) => { stored = value; },
    },
  });
  await import("../src/main.js?clear-all");
  const open = () => events.click({ target: { closest: (selector) => selector === "#clear-all" } });
  const submit = () => form.onsubmit({ preventDefault() {} });

  open();
  input.value = "清空";
  cancel.onclick();
  assert.equal(dialog.open, false);
  assert.deepEqual(JSON.parse(stored), original);

  open();
  assert.equal(input.value, "");
  for (const value of ["", "清空 ", "删除"]) {
    input.value = value;
    submit();
    assert.equal(dialog.open, true);
    assert.match(error.textContent, /没有清空/);
    assert.deepEqual(JSON.parse(stored), original);
  }

  input.value = "清空";
  submit();
  assert.equal(dialog.open, false);
  assert.deepEqual(JSON.parse(stored), { ...original, purchases: [], sales: [], losses: [] });
  assert.match(app.innerHTML, /已经清空/);
  open();
  assert.equal(dialog.open, false);
  assert.match(app.innerHTML, /现在本来就是空的/);
});
