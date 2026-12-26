import assert from "node:assert/strict";
import test from "node:test";
import {
  JIN,
  addContact,
  addSavedSpec,
  amountOwed,
  amountPayable,
  computeAccounts,
  createCostBasis,
  customerStatement,
  draftStockBase,
  emptyState,
  filterRecords,
  hasContactHistory,
  inventorySummary,
  ledgerCsvFile,
  monthlyStats,
  normalizeState,
  paidOf,
  removeContact,
  removeSavedSpec,
  renameContact,
  sampleData,
  settleRecord,
  statementCustomers,
  stockChange,
  withLossCosts,
} from "../src/ledger.js";

const row = { spec: "母蟹3两", date: "2026-01-01", quantity: 1, unit: JIN };
const purchase = { ...row, supplier: "小周", unitPrice: 10 };
const sale = { ...row, customer: "李老板", unitPrice: 50 };

test("indexed draft books match full stockChange for each spec and preserve fractional subtotals", () => {
  const book = {
    purchases: [
      { ...row, id: "p1", quantity: "3.0006" },
      { ...row, id: "p2", quantity: 0.0006, spec: " 母蟹3两 " },
      { ...row, id: "p3", unit: "只", quantity: 20 },
      { ...row, id: "p4", spec: "公蟹4两" },
    ],
    sales: [{ ...row, id: "s1", quantity: 0.0004 }, { ...row, id: "s2", quantity: 1.5 }],
    losses: [{ ...row, id: "l1", quantity: 0.0004 }, { ...row, id: "l2", quantity: 1.5 }],
  };
  const original = structuredClone(book);
  for (const [kind, key, edited] of [
    ["purchase", "purchases", "p2"], ["sale", "sales", "s2"], ["loss", "losses", "l2"],
  ]) {
    for (const editingId of [undefined, edited]) {
      const lookup = draftStockBase(book, kind, editingId);
      const full = { ...book, [key]: book[key].filter((item) => item.id !== editingId) };
      for (const spec of [row.spec, " 母蟹3两 ", "公蟹4两", "无进货", ""]) {
        const compact = lookup(spec);
        for (const list of Object.values(compact)) assert.ok(list.length <= 1);
        for (const quantity of [0.0004, "1.0006", 30]) {
          const draft = { ...row, spec, quantity };
          const change = (before) => stockChange(before, { ...before, [key]: [...before[key], draft] }, spec);
          assert.deepEqual(change(compact), change(full));
        }
      }
    }
  }
  assert.deepEqual(book, original);
});

test("older purchases default to fully paid and notes and partial payment survive a round trip", () => {
  const original = {
    purchases: [
      { ...purchase, quantity: 2.125 },
      { ...purchase, amountPaid: "2.15", note: "  冰袋  " },
      { ...purchase, amountPaid: 0 },
      { ...purchase, amountPaid: 40 },
    ],
    sales: [sale, { ...sale, note: "单".repeat(81) }],
  };
  const result = normalizeState(original);
  assert.equal(result.ok, true);
  const { purchases, sales } = result.data;
  assert.deepEqual(purchases.map((item) => item.amountPaid), [21.25, 2.15, 0, 10]);
  assert.deepEqual(purchases.map(amountPayable), [0, 7.85, 10, 0]);
  assert.deepEqual(purchases.map((item) => item.note), ["", "冰袋", "", ""]);
  assert.equal(sales[0].note, "");
  assert.equal(sales[1].note, "单".repeat(80));
  assert.deepEqual(normalizeState(JSON.stringify(result.data)), result);
  for (const amountPaid of [-0.01, "无效", Infinity]) {
    assert.equal(normalizeState({ purchases: [{ ...purchase, amountPaid }], sales: [] }).ok, false);
  }
});

test("owed only combines with keyword and date limits and excludes pending legacy rows from sale CSV", () => {
  const open = { ...sale, amountReceived: 0.5, note: "付款,待核对" };
  const sales = [
    open,
    { ...open, date: "2025-12-31" },
    { ...open, unit: "只" },
    { ...open, note: "其他" },
    { ...open, amountReceived: 50 },
    { ...open, date: "2026-01-02" },
  ];
  const filter = { owedOnly: true, query: "待核对", from: row.date, to: row.date };
  assert.deepEqual(filterRecords(sales, filter), [open]);
  const { count, content } = ledgerCsvFile({ sales }, "sale", filter);
  assert.equal(count, 1);
  assert.match(content, /50,0\.5,49\.5,"付款,待核对"\r\n$/);
  const purchases = [{ ...purchase, note: "=退回", amountPaid: 2 }, purchase];
  const file = ledgerCsvFile({ purchases }, "purchase", { query: "退回" });
  assert.equal(file.count, 1);
  assert.match(file.content, /已付（元）,还欠（元）,备注/);
  assert.match(file.content, /10,2,8,'=退回\r\n$/);
});

test("a customer jump limits search, settlement and CSV to the exact customer, including pending rows", () => {
  const open = { ...sale, customer: "张三", note: "周末交付" };
  const closed = { ...open, amountReceived: 50 };
  const sales = [
    open, closed,
    { ...open, customer: "张三丰" },
    { ...open, customer: "王四", note: "张三介绍，周末交付" },
    { ...open, customer: "张  三" },
    { ...open, date: "2025-12-31" },
    { ...open, note: "延期" },
  ];
  const filter = { customer: "张三", query: "周末", from: row.date, to: row.date };
  const owed = { ...filter, owedOnly: true };
  assert.deepEqual(filterRecords(sales, filter), [open, closed]);
  assert.deepEqual(filterRecords(sales, owed), [open]);
  assert.deepEqual(filterRecords(sales, { customer: "张  三" }), [sales[4]]);
  assert.ok(filterRecords(sales, { query: "张三" }).includes(sales[3]));

  const state = { sales: [...sales, ...sales.map(item => ({ ...item, unit: "只" }))] };
  const file = ledgerCsvFile(state, "sale", filter);
  assert.equal(file.count, 4);
  assert.equal(file.content.match(/,只,/g).length, 2);
  assert.doesNotMatch(file.content, /张三丰|王四|张 {2}三|2025-12-31|延期/);
  assert.equal(ledgerCsvFile(state, "sale", filter, { query: "延期" }).count, 2);
  const debts = ledgerCsvFile(state, "sale", owed);
  assert.equal(debts.count, 1);
  assert.match(debts.content, /\r\n张三,2026-01-01,母蟹3两,1,斤,/);
});

test("settlements use cents, reject overpayment and preserve the original record", () => {
  const receivable = { ...sale, unitPrice: 0.3, amountReceived: 0.1 };
  const payable = { ...purchase, unitPrice: 0.3, amountPaid: 0.1 };
  for (const [kind, original, field, owing] of [
    ["sale", receivable, "amountReceived", amountOwed],
    ["purchase", payable, "amountPaid", amountPayable],
  ]) {
    for (const payment of [0, -1, 0.001, null, NaN, Infinity, 0.201, 0.21]) {
      assert.equal(settleRecord(kind, original, payment), null);
    }
    assert.equal(settleRecord(kind, { ...original, unit: "只" }), null);
    assert.equal(settleRecord(kind, original, 0.2)[field], 0.3);
    const partial = settleRecord(kind, original, 0.1);
    assert.equal(original[field], 0.1);
    assert.equal(partial[field], 0.2);
    assert.equal(owing(partial), 0.1);
    const closed = settleRecord(kind, partial);
    assert.equal(closed[field], 0.3);
    assert.equal(owing(closed), 0);
    assert.equal(settleRecord(kind, closed), null);
  }
  assert.equal(settleRecord("loss", row), null);
  assert.equal(settleRecord("sale", payable), null);
});

test("supplier totals use the selected period, ignore legacy rows and keep payments separate from cost", () => {
  const one = { ...purchase, amountPaid: 5.01 };
  const purchases = [
    one, purchase,
    { ...one, amountPaid: 0, supplier: "老王" },
    { ...one, date: "2026-01-02" },
    { ...one, unit: "只" },
  ];
  const range = { to: row.date };
  const a = computeAccounts(purchases, [sale], range);
  assert.equal(paidOf(purchase), 10);
  assert.equal(a.supplierPaid, 15.01);
  assert.equal(a.supplierOwed, 14.99);
  assert.equal(a.purchaseSpending, 30);
  assert.deepEqual(a.supplierTotals, [
    { supplier: "小周", spent: 20, paid: 15.01, owed: 4.99, purchaseCount: 2 },
    { supplier: "老王", spent: 10, paid: 0, owed: 10, purchaseCount: 1 },
  ]);
  purchases[0] = settleRecord("purchase", one);
  const b = computeAccounts(purchases, [sale], range);
  assert.equal(b.supplierOwed, 10);
  assert.equal(b.profit, a.profit);
});

test("contact removals survive reopening and do not remove records or access to statements", () => {
  const book = sampleData();
  const customer = book.customers[0];
  const supplier = book.suppliers[0];
  const without = removeContact(removeContact(book, "customer", customer), "supplier", supplier);
  assert.equal(without.sales, book.sales);
  assert.equal(without.purchases, book.purchases);
  const reopened = normalizeState(JSON.stringify(without)).data;
  assert.ok(!reopened.customers.includes(customer));
  assert.ok(!reopened.suppliers.includes(supplier));
  assert.ok(statementCustomers(reopened).includes(customer));
  assert.equal(customerStatement(reopened.sales, customer).rows.length, 2);
  const restored = addContact(addContact(reopened, "customer", customer), "supplier", supplier);
  assert.ok(normalizeState(restored).data.customers.includes(customer));
  assert.ok(normalizeState(restored).data.suppliers.includes(supplier));
  assert.equal(restored.hiddenCustomers, undefined);
  assert.equal(restored.hiddenSuppliers, undefined);
  assert.deepEqual(book, sampleData());
});

test("merge detection finds visible names and hidden names with a history in the right ledger", () => {
  const book = sampleData();
  for (const [field, name] of [["customer", "李老板"], ["supplier", "阳澄湖老王"]]) {
    const added = addContact(book, field, "张  三");
    assert.equal(hasContactHistory(added, field, " 张  三 "), true);
    assert.equal(hasContactHistory(added, field, "张 三"), false);
    const removed = removeContact(added, field, name);
    const reopened = normalizeState(JSON.stringify(removed)).data;
    assert.equal(hasContactHistory(reopened, field, name), true);
    assert.equal(hasContactHistory(reopened, field === "customer" ? "supplier" : "customer", name), false);
    assert.equal(hasContactHistory(removeContact(removed, field, "张  三"), field, "张  三"), false);
    const merged = renameContact(reopened, field, "张  三", name);
    const renamed = renameContact(merged, field, name, "新名称");
    assert.equal(hasContactHistory(renamed, field, name), false);
    assert.equal(hasContactHistory(renamed, field, "新名称"), true);
    assert.equal(hasContactHistory(reopened, field, name), true);
  }
});

test("contact rename and merge cover every matching record and deduplicate the saved list", () => {
  const book = sampleData();
  book.sales[0].unit = "只";
  const added = addContact(book, "customer", "  新客户  ");
  assert.equal(added.customers.at(-1), "新客户");
  assert.equal(addContact(added, "customer", "新客户"), added);
  assert.equal(addContact(added, "supplier", "长".repeat(41)), added);
  assert.equal(renameContact(added, "customer", "新客户", "  "), added);
  const merged = renameContact(added, "customer", book.customers[0], "新客户");
  assert.equal(merged.customers.length, book.customers.length);
  assert.equal(merged.sales.filter((item) => item.customer === "新客户").length, 2);
  assert.equal(merged.sales[1], added.sales[1]);
  const renamed = renameContact(merged, "supplier", book.suppliers[0], "  新供货人 ");
  assert.equal(renamed.purchases.filter((item) => item.supplier === "新供货人").length, 3);
  assert.equal(renamed.sales, merged.sales);
  assert.deepEqual(normalizeState(renamed).data, renamed);
});

test("stock valuation excludes oversold specs and reports loss rate only when purchases exist", () => {
  const purchases = [
    { ...purchase, quantity: 2 },
    { ...purchase, quantity: 3, unitPrice: 20 },
    { ...purchase, spec: "公蟹" },
  ];
  const losses = [row, { ...row, spec: "无货" }];
  const inventory = inventorySummary(purchases, [sale, { ...sale, spec: "公蟹", quantity: 3 }], losses);
  const bySpec = Object.fromEntries(inventory.rows.map((r) => [r.spec, r]));
  assert.equal(bySpec[row.spec].value, 48);
  assert.equal(bySpec[row.spec].lossRate, 0.2);
  assert.equal(bySpec["公蟹"].value, 0);
  assert.equal(bySpec["无货"].lossRate, null);
  assert.equal(inventory.totals.value, 48);
  assert.equal(inventory.totals.lossRate, 2 / 6);
});

test("moving cost carries the remaining inventory, ignores future receipts and agrees across views", () => {
  const feb = "2026-02-01";
  const purchases = [
    { ...purchase, quantity: 6, unitPrice: 30, date: feb },
    { ...purchase, quantity: 10 },
    { ...purchase, quantity: 7, unit: "只" },
  ];
  const sales = [{ ...sale, quantity: 3, date: feb }, { ...sale, quantity: 5 }];
  const losses = [{ ...row, id: "l1" }, { ...row, id: "l2", date: feb, quantity: 2 }];
  const moving = createCostBasis(purchases, sales, losses, "moving");
  // January leaves four units at 10. February adds six at 30 for a new average of 22.
  assert.equal(moving.average(row.spec), 22);
  assert.equal(createCostBasis(purchases).average(row.spec), 17.5);
  assert.equal(computeAccounts(purchases, sales, { to: row.date }, losses, "moving").cogs, 50);
  const late = computeAccounts(purchases, sales, { from: feb }, losses, moving);
  assert.deepEqual([late.cogs, late.loss, late.profit], [66, 44, 40]);
  assert.equal(withLossCosts(purchases, [losses[1]], moving)[0].cost, 44);
  assert.equal(inventorySummary(purchases, sales, losses, moving).totals.value, 110);
  assert.equal(inventorySummary(purchases, sales, losses).totals.value, 87.5);
  const report = monthlyStats(purchases, sales, losses, "moving");
  assert.deepEqual(report.map((r) => [r.month, r.cost, r.profit]), [
    ["2026-02", 110, 40],
    ["2026-01", 60, 190],
  ]);
  assert.deepEqual(monthlyStats(purchases, sales, losses, moving), report);
});

test("moving cost treats same-day receipts together and replenishes a deficit without retroactive charges", () => {
  const later = "2026-01-02";
  const purchases = [{ ...purchase, date: later, quantity: 3 }, { ...purchase, date: later, unitPrice: 30 }];
  const sales = [{ ...sale, quantity: 2 }, { ...sale, date: later }];
  const moving = createCostBasis(purchases, sales, [], "moving");
  assert.equal(moving.cost(sales[0]), 0);
  assert.equal(moving.cost(sales[1]), 15);
  assert.equal(inventorySummary(purchases, sales, [], moving).totals.value, 15);
  assert.equal(createCostBasis([{ ...purchase, unitPrice: 0 }]).average(row.spec), 0);
  assert.equal(moving.average("空规格"), null);
});

test("both cost methods round individual outgoing amounts to cents including exact half cents", () => {
  const purchases = [{ ...purchase, unitPrice: 1 }, { ...purchase, unitPrice: 1.01 }];
  for (const mode of ["all", "moving"]) {
    const accounts = computeAccounts(purchases, [sale], {}, [row], mode);
    assert.equal(accounts.cogs, 1.01);
    assert.equal(accounts.loss, 1.01);
    assert.equal(monthlyStats(purchases, [sale], [row], mode)[0].cost, 2.02);
  }
});

test("same-price receipts across days preserve half cents in sales, loss, monthly totals and stock", () => {
  const feb = "2026-02-01";
  const later = "2026-02-02";
  for (const [unitPrice, firstQty, expected] of [[30.01, 0.65, 15.01], [10.01, 0.3, 5.01]]) {
    const purchases = [{ ...purchase, unitPrice }, { ...purchase, unitPrice, date: feb }];
    const first = { ...sale, unitPrice, quantity: firstQty, date: "2026-01-02" };
    const last = { ...sale, unitPrice, quantity: 0.5, date: later };
    for (const mode of ["all", "moving"]) {
      const account = computeAccounts(purchases, [first, last], { from: feb }, [], mode);
      assert.deepEqual([account.revenue, account.cogs, account.profit], [expected, expected, 0]);
      const [month] = monthlyStats(purchases, [first, last], [], mode);
      assert.deepEqual([month.month, month.cost, month.profit], ["2026-02", expected, 0]);
      const loss = { ...row, date: later, quantity: 0.5 };
      const basis = createCostBasis(purchases, [first], [loss], mode);
      assert.equal(basis.lossPreview(loss), expected);
      assert.equal(withLossCosts(purchases, [loss], basis)[0].cost, expected);
      assert.equal(computeAccounts(purchases, [first], { from: feb }, [loss], basis).loss, expected);
      assert.equal(monthlyStats(purchases, [first], [loss], basis)[0].cost, expected);
      const sales = [first, { ...last, quantity: 1.5 - firstQty }];
      assert.equal(inventorySummary(purchases, sales, [], mode).totals.value, expected);
    }
  }
});

test("costs round only at allocation, including a repeating carry and a fractional full-period rate", () => {
  const feb = "2026-02-01";
  const purchases = [
    { ...purchase, unitPrice: 0.04 },
    { ...purchase, unitPrice: 0.03, quantity: 2 },
    { ...purchase, unitPrice: 0.05, date: feb },
  ];
  const moving = createCostBasis(purchases, [{ ...sale, quantity: 2 }], [], "moving");
  // Carry 10/3 cents, add 5 cents. 0.12 of a jin at 25/6 cents per jin costs exactly half a cent.
  assert.equal(moving.value(row.spec, 0.12), 0.01);
  assert.equal(moving.value(row.spec, 0.119), 0);
  for (const mode of ["all", "moving"]) {
    const basis = createCostBasis([{ ...purchase, unitPrice: 30.25 }], [], [], mode);
    assert.equal(basis.value(row.spec, 0.58), 17.55);
    assert.equal(basis.cost({ ...sale, quantity: 0.58 }), 17.55);
  }
});

test("moving previews use the requested date, remove the prior draft and reuse the prepared history", () => {
  const feb = "2026-02-01";
  const purchases = [{ ...purchase, quantity: 10 }, { ...purchase, quantity: 6, unitPrice: 30, date: feb }];
  const sales = [{ ...sale, id: "s1", quantity: 5 }];
  const losses = [{ ...row, id: "l1" }];
  const all = createCostBasis(purchases);
  const moving = createCostBasis(purchases, sales, losses, "moving");
  assert.equal(all.average(row.spec, row.date), 17.5);
  assert.equal(all.lossPreview(row), 17.5);
  assert.equal(moving.average(row.spec, "2025-12-31"), null);
  assert.equal(moving.average(row.spec, "2026-01-14"), 10);
  assert.equal(moving.average(row.spec, feb), 22);
  assert.equal(moving.lossPreview({ ...row, date: "2026-02-08", quantity: 2 }), 44);
  // Moving the January loss to February leaves five units at 10, then six at 30.
  const correction = { ...losses[0], date: feb, quantity: 2 };
  assert.equal(moving.lossPreview(correction), 41.82);
  assert.equal(moving.lossPreview({ ...correction, quantity: 3 }), 62.73);
  assert.equal(moving.lossPreview({ ...correction, date: "2026-02-08" }), 41.82);
  assert.equal(moving.lossPreview(correction), computeAccounts(purchases, sales, {}, [correction], "moving").loss);
  assert.equal(moving.average(row.spec, feb, "s1"), 18);
  assert.equal(moving.lossPreview({ ...correction, spec: "无进货" }), 0);
  assert.equal(moving.average(row.spec, feb), 22);

  purchases[1].unitPrice = 40;
  assert.equal(moving.average(row.spec, feb), 22);
  assert.equal(createCostBasis(purchases, sales, losses, "moving").average(row.spec, feb), 28);
});

test("normalizeState rejects quantities that round to zero and keeps removed specs hidden on reload", () => {
  for (const tiny of [0.0001, 0.0004, "0.0004"]) {
    assert.equal(normalizeState({ purchases: [{ ...purchase, quantity: tiny }], sales: [] }).ok, false);
    assert.equal(normalizeState({ purchases: [], sales: [{ ...sale, quantity: tiny }] }).ok, false);
    assert.equal(normalizeState({ purchases: [], sales: [], losses: [{ ...row, quantity: tiny }] }).ok, false);
  }
  const rounded = normalizeState({ purchases: [{ ...purchase, quantity: 0.0005 }], sales: [] });
  assert.equal(rounded.ok, true);
  assert.equal(rounded.data.purchases[0].quantity, 0.001);
  assert.deepEqual(normalizeState(JSON.stringify(rounded.data)), rounded);

  const emptyRemoved = removeSavedSpec(emptyState(), "公蟹4两");
  assert.equal(emptyRemoved.hiddenSpecs, undefined);
  assert.ok(!emptyRemoved.specs.includes("公蟹4两"));

  const book = sampleData();
  const without = removeSavedSpec(book, "公蟹4两");
  assert.deepEqual(without.hiddenSpecs, ["公蟹4两"]);
  const reopened = normalizeState(JSON.stringify(without)).data;
  assert.ok(!reopened.specs.includes("公蟹4两"));
  const restored = addSavedSpec(reopened, "公蟹4两");
  assert.equal(restored.hiddenSpecs, undefined);
  assert.ok(normalizeState(JSON.stringify(restored)).data.specs.includes("公蟹4两"));
});
