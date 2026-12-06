import assert from "node:assert/strict";
import test from "node:test";
import {
  allocatedCost,
  computeAccounts,
  computeInventory,
  lineTotal,
  normalizeState,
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
