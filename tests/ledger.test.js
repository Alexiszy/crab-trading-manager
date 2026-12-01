import assert from "node:assert/strict";
import test from "node:test";
import {
  availableStock,
  computeAccounts,
  computeInventory,
  lineTotal,
  normalizeState,
  projectedRemaining,
  sampleData,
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
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    });
  }

  const { saveSale } = await import("../src/main.js");
  saveSale({ id: "new-sale", spec: "母蟹4两", unit: "只", quantity: "10" });

  assert.equal(confirm.mock.callCount(), 1);
  assert.match(confirm.mock.calls[0].arguments[0], /母蟹4两 \/ 只」变成 -8/);
  assert.equal(setItem.mock.callCount(), 0);
});

test("line total is quantity times unit price, rounded to cents", () => {
  assert.equal(lineTotal(36, 68), 2448);
  assert.equal(lineTotal(10, 240), 2400);
  assert.equal(lineTotal(2.5, 10.1), 25.25);
  assert.equal(lineTotal(0.1, 0.2), 0.02);
});

test("inventory is purchased minus sold, and 只 does not mix with 斤", () => {
  const rows = computeInventory(sample().purchases, sample().sales);
  const byKey = Object.fromEntries(rows.map((row) => [`${row.spec}|${row.unit}`, row]));

  assert.equal(byKey["公蟹4两|只"].purchased, 140);
  assert.equal(byKey["公蟹4两|只"].sold, 86);
  assert.equal(byKey["公蟹4两|只"].remaining, 54);
  assert.equal(byKey["公蟹4两|只"].level, "ok");

  assert.equal(byKey["母蟹3两|只"].remaining, 60);
  assert.equal(byKey["公蟹5两|斤"].remaining, 20);
  assert.equal(byKey["母蟹4两|只"].remaining, 2);
  assert.equal(byKey["母蟹4两|只"].level, "low");
  assert.equal(byKey["公蟹3两|只"].remaining, -3);
  assert.equal(byKey["公蟹3两|只"].level, "negative");

  assert.equal(rows[0].level, "negative");
  assert.equal(rows[1].level, "low");
});

test("a sale projects the stock that would remain, ignoring the sale being edited", () => {
  const { purchases, sales } = sample();
  const fresh = projectedRemaining(purchases, sales, {
    spec: "公蟹4两",
    unit: "只",
    quantity: 60,
  });
  assert.equal(fresh, -6);

  const editingHotelSale = projectedRemaining(
    purchases,
    sales,
    { spec: "公蟹4两", unit: "只", quantity: 40 },
    "s1",
  );
  // Without s1 (36), stock is 54 + 36 = 90, then this draft sells 40.
  assert.equal(editingHotelSale, 50);

  assert.equal(
    projectedRemaining(purchases, sales, { spec: "母蟹2两", unit: "只", quantity: 1 }),
    -1,
  );
  assert.equal(
    projectedRemaining(purchases, sales, { spec: "", unit: "只", quantity: 1 }),
    null,
  );
});

test("stock lookup rounds purchases and sales separately and matches only the requested spec and unit", () => {
  const purchases = [
    { spec: " 公蟹4两 ", unit: "只", quantity: 1.0006 },
    { spec: "公蟹4两", unit: "斤", quantity: 10 },
    { spec: "公蟹5两", unit: "只", quantity: 20 },
  ];
  const sales = [
    { id: "s1", spec: "公蟹4两", unit: "只", quantity: 0.0004 },
    { id: "s2", spec: "公蟹4两", unit: "只", quantity: 0.5 },
  ];

  assert.equal(availableStock(purchases, sales, "公蟹4两", "只"), 0.501);
  assert.equal(availableStock(purchases, sales, "公蟹4两", "只", "s2"), 1.001);
  assert.equal(availableStock(purchases, sales, "公蟹4两", "斤"), 10);
});

test("accounts sum all purchases as cost and all sales as revenue", () => {
  const accounts = computeAccounts(sample().purchases, sample().sales, {});
  assert.equal(accounts.invalidRange, false);
  assert.equal(accounts.cost, 13882);
  assert.equal(accounts.revenue, 10878);
  assert.equal(accounts.profit, -3004);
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
});

test("date range is inclusive and limits cost, revenue, profit, and who owes money", () => {
  const accounts = computeAccounts(sample().purchases, sample().sales, {
    from: "2026-11-24",
    to: "2026-11-28",
  });
  assert.equal(accounts.cost, 2192);
  assert.equal(accounts.revenue, 6480);
  assert.equal(accounts.profit, 4288);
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
  assert.equal(accounts.cost, 0);
  assert.equal(accounts.profit, 0);
  assert.deepEqual(accounts.customers, []);
});

test("names are trimmed, overpayment does not create a negative debt, and blank receipts count as unpaid", () => {
  const purchases = [
    {
      id: "p",
      date: "2026-11-01",
      supplier: " 老王 ",
      spec: " 公蟹4两 ",
      quantity: 10,
      unit: "只",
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
      unit: "只",
      unitPrice: 20,
      amountReceived: 100,
    },
    {
      id: "b",
      date: "2026-11-03",
      customer: "张记",
      spec: "公蟹4两",
      quantity: 1,
      unit: "只",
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
  const specs = new Set(data.purchases.map((row) => row.spec).concat(data.sales.map((row) => row.spec)));
  for (const spec of specs) assert.ok(data.specs.includes(spec));
});
