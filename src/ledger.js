/** Pure ledger math for the crab trade book. Amounts are yuan, rounded to cents. */

export const LOW_STOCK_AT = 10;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CENTS = 100;
const QTY_SCALE = 1000;
// Keep sub-cent precision across receipts without growing a fraction's
// denominator on every trading day. These integers never enter saved records.
const COST_SCALE = 10n ** 24n;
export const JIN = "斤";
const LEGACY_COUNT = "只";
const BACKUP_UNITS = new Set([LEGACY_COUNT, JIN]);
const compareChinese = new Intl.Collator("zh-CN").compare;
const LEVEL_ORDER = { negative: 0, low: 1, empty: 2, ok: 3 };

const SAMPLE = {
  version: 2,
  specs: ["公蟹3两", "公蟹4两", "公蟹5两", "母蟹3两", "母蟹4两"],
  suppliers: ["阳澄湖老王", "洪泽湖阿强", "太湖蟹农小周"],
  customers: ["张记酒店", "李老板", "城南饭店", "王阿姨", "夜宵摊老陈"],
  purchases: [
    { id: "p1", date: "2026-11-18", supplier: "阳澄湖老王", spec: "公蟹4两", quantity: 100, unit: "斤", unitPrice: 42 },
    { id: "p2", date: "2026-11-18", supplier: "阳澄湖老王", spec: "母蟹3两", quantity: 80, unit: "斤", unitPrice: 28 },
    { id: "p3", date: "2026-11-21", supplier: "洪泽湖阿强", spec: "公蟹5两", quantity: 30, unit: "斤", unitPrice: 160 },
    { id: "p4", date: "2026-11-25", supplier: "阳澄湖老王", spec: "公蟹4两", quantity: 40, unit: "斤", unitPrice: 44 },
    { id: "p5", date: "2026-11-26", supplier: "太湖蟹农小周", spec: "母蟹4两", quantity: 12, unit: "斤", unitPrice: 36 },
    { id: "p6", date: "2026-11-20", supplier: "太湖蟹农小周", spec: "公蟹3两", quantity: 15, unit: "斤", unitPrice: 30 },
  ],
  sales: [
    { id: "s1", date: "2026-11-19", customer: "张记酒店", spec: "公蟹4两", quantity: 36, unit: "斤", unitPrice: 68, amountReceived: 2448 },
    { id: "s2", date: "2026-11-22", customer: "李老板", spec: "母蟹3两", quantity: 20, unit: "斤", unitPrice: 48, amountReceived: 0 },
    { id: "s3", date: "2026-11-24", customer: "城南饭店", spec: "公蟹5两", quantity: 10, unit: "斤", unitPrice: 240, amountReceived: 1000 },
    { id: "s4", date: "2026-11-27", customer: "张记酒店", spec: "公蟹4两", quantity: 50, unit: "斤", unitPrice: 70, amountReceived: 3500 },
    { id: "s5", date: "2026-11-28", customer: "王阿姨", spec: "母蟹4两", quantity: 10, unit: "斤", unitPrice: 58, amountReceived: 200 },
    { id: "s6", date: "2026-11-29", customer: "夜宵摊老陈", spec: "公蟹3两", quantity: 18, unit: "斤", unitPrice: 55, amountReceived: 0 },
  ],
  losses: [
    { id: "l1", date: "2026-11-23", spec: "公蟹4两", quantity: 4, unit: "斤", note: "运输途中死了" },
  ],
};

export function isWeighed(row) {
  return row.unit === JIN;
}

export function isLegacyCount(row) {
  return row.unit === LEGACY_COUNT;
}

export function emptyState() {
  return {
    version: 2,
    purchases: [],
    sales: [],
    losses: [],
    specs: ["公蟹3两", "公蟹4两", "公蟹5两", "母蟹3两", "母蟹4两"],
    customers: [],
    suppliers: [],
  };
}

export function sampleData() {
  return normalizeState(SAMPLE).data;
}

export function roundQty(value) {
  return Math.round(Number(value) * QTY_SCALE) / QTY_SCALE;
}

export function toCents(value) {
  return Math.round(Number(value) * CENTS);
}

export function roundMoney(value) {
  return toCents(value) / CENTS;
}

export function sumMoney(values) {
  return sumCents(values) / CENTS;
}

export function lineTotal(quantity, unitPrice) {
  const qty = Number(quantity);
  const price = Number(unitPrice);
  if (!Number.isFinite(qty) || !Number.isFinite(price)) return 0;
  return roundMoney(qty * price);
}

export function stockLevel(remaining) {
  const value = roundQty(remaining);
  if (value < 0) return "negative";
  if (value === 0) return "empty";
  if (value <= LOW_STOCK_AT) return "low";
  return "ok";
}

function groupStock({ purchases, sales, losses = [] }, kind, editingId) {
  const map = new Map();
  const bump = (row, field, type) => {
    if (editingId != null && kind === type && row.id === editingId) return;
    const spec = text(row.spec);
    if (!spec || !isWeighed(row)) return;
    if (!map.has(spec)) map.set(spec, { spec, unit: JIN, purchased: 0, sold: 0, lost: 0 });
    map.get(spec)[field] += Number(row.quantity) || 0;
  };
  for (const row of purchases) bump(row, "purchased", "purchase");
  for (const row of sales) bump(row, "sold", "sale");
  for (const row of losses) bump(row, "lost", "loss");
  return map;
}

/** Index once per edit. Keep each unrounded subtotal separate so appending
 * a draft and calling stockChange rounds exactly as it does for the full book. */
export function draftStockBase(book, kind, editingId) {
  const groups = groupStock(book, kind, editingId);
  return (spec) => {
    const group = groups.get(text(spec));
    const rows = (quantity) => quantity ? [{ spec: group.spec, unit: JIN, quantity }] : [];
    return {
      purchases: rows(group?.purchased),
      sales: rows(group?.sold),
      losses: rows(group?.lost),
    };
  };
}

export function computeInventory(purchases, sales, losses = []) {
  const groups = groupStock({ purchases, sales, losses });
  return [...groups.values()]
    .map((row) => {
      const purchased = roundQty(row.purchased);
      const sold = roundQty(row.sold);
      const lost = roundQty(row.lost);
      const remaining = roundQty(purchased - sold - lost);
      return { spec: row.spec, unit: row.unit, purchased, sold, lost, remaining, level: stockLevel(remaining) };
    })
    .sort((a, b) => {
      const byLevel = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
      if (byLevel !== 0) return byLevel;
      return compareChinese(a.spec, b.spec);
    });
}

export function inventorySummary(purchases, sales, losses = [], mode = "all") {
  const basis = createCostBasis(purchases, sales, losses, mode);
  const rows = computeInventory(purchases, sales, losses).map((row) => ({
    ...row,
    value: basis.value(row.spec, Math.max(0, row.remaining)),
    lossRate: row.purchased > 0 ? row.lost / row.purchased : null,
  }));
  const totals = Object.fromEntries(["purchased", "sold", "lost", "remaining"].map((field) => [
    field,
    roundQty(rows.reduce((sum, row) => sum + row[field], 0)),
  ]));
  totals.value = sumMoney(rows.map((row) => row.value));
  totals.lossRate = totals.purchased > 0 ? totals.lost / totals.purchased : null;
  return {
    rows,
    totals,
    oversold: rows.some((row) => row.level === "negative"),
    legacyCount: purchases.concat(sales, losses).filter(isLegacyCount).length,
  };
}

/** Stock of `spec` in 斤 before and after a change. `warn` means the change leaves it below zero and lower than before. */
export function stockChange(before, after, spec) {
  const name = text(spec);
  if (!name) return null;
  const was = stockOf(before, name);
  const now = stockOf(after, name);
  return { before: was, after: now, warn: now < 0 && now < was };
}

export function allocatedCost(purchases, spec, unit, quantity) {
  if (!isWeighed({ unit })) return 0;
  return costForQuantity(costPools(purchases).get(text(spec)), quantity);
}

/** Build once per ledger revision. Pass the result to each view, even when its rows are filtered. */
export function createCostBasis(purchases, sales = [], losses = [], mode = "all") {
  if (typeof mode === "object" && mode?.cost) return mode;
  const prices = mode === "moving" ? movingPrices(purchases, sales, losses) : costPools(purchases);
  return {
    value: (spec, quantity) => costForQuantity(prices.get(text(spec)), quantity),
    average(spec, date, editingId) {
      const pool = prices.get(text(spec), date, editingId);
      return pool?.quantity > 0n ? costForQuantity(pool, 1) : null;
    },
    lossPreview({ spec, quantity, date, id }) {
      return costForQuantity(prices.get(text(spec), date, id), quantity);
    },
    cost(row) {
      if (!isWeighed(row)) return 0;
      return costForQuantity(prices.get(text(row.spec), row.date), row.quantity);
    },
  };
}

export function withLossCosts(purchases, losses, basis = createCostBasis(purchases)) {
  if (losses.length === 0) return [];
  return losses.map((row) => ({ ...row, cost: basis.cost(row) }));
}

export function computeAccounts(purchases, sales, range = {}, losses = [], mode = "all") {
  const from = text(range.from);
  const to = text(range.to);
  if (from && to && from > to) {
    return {
      invalidRange: true,
      revenue: 0,
      cogs: 0,
      loss: 0,
      profit: 0,
      purchaseSpending: 0,
      supplierPaid: 0,
      supplierOwed: 0,
      received: 0,
      owed: 0,
      customers: [],
      customerTotals: [],
      supplierTotals: [],
    };
  }
  const chosenPurchases = purchases.filter((row) => isWeighed(row) && inRange(row.date, from, to));
  const chosenSales = sales.filter((row) => isWeighed(row) && inRange(row.date, from, to));
  const chosenLosses = losses.filter((row) => isWeighed(row) && inRange(row.date, from, to));
  // Always cost the entire ledger before restricting the reported events.
  const basis = createCostBasis(purchases, sales, losses, mode);
  const revenueCents = sumCents(chosenSales.map((row) => lineTotal(row.quantity, row.unitPrice)));
  const cogsCents = sumCents(chosenSales.map(basis.cost));
  const lossCents = sumCents(chosenLosses.map(basis.cost));
  const purchaseCents = sumCents(chosenPurchases.map((row) => lineTotal(row.quantity, row.unitPrice)));
  const received = sumMoney(chosenSales.map(receivedOf));
  const customers = owedByCustomer(chosenSales);
  const owed = sumMoney(customers.map((row) => row.owed));
  const supplierTotals = totalsBySupplier(chosenPurchases);
  return {
    invalidRange: false,
    revenue: revenueCents / CENTS,
    cogs: cogsCents / CENTS,
    loss: lossCents / CENTS,
    profit: (revenueCents - cogsCents - lossCents) / CENTS,
    purchaseSpending: purchaseCents / CENTS,
    supplierPaid: sumMoney(supplierTotals.map((row) => row.paid)),
    supplierOwed: sumMoney(supplierTotals.map((row) => row.owed)),
    received,
    owed,
    customers,
    customerTotals: totalsByCustomer(chosenSales),
    supplierTotals,
  };
}

export function monthlyStats(purchases, sales, losses = [], mode = "all") {
  const basis = createCostBasis(purchases, sales, losses, mode);
  const months = new Map();

  function collect(records, add) {
    for (const row of records) {
      if (!isWeighed(row) || !isIsoDate(row.date)) continue;
      const month = row.date.slice(0, 7);
      if (!months.has(month)) {
        months.set(month, { month, purchased: 0, sold: 0, revenueCents: 0, costCents: 0 });
      }
      add(months.get(month), row);
    }
  }

  collect(purchases, (month, row) => { month.purchased += Number(row.quantity) || 0; });
  collect(sales, (month, row) => {
    month.sold += Number(row.quantity) || 0;
    month.revenueCents += toCents(lineTotal(row.quantity, row.unitPrice));
    month.costCents += toCents(basis.cost(row));
  });
  collect(losses, (month, row) => {
    month.costCents += toCents(basis.cost(row));
  });

  return [...months.values()]
    .sort((a, b) => b.month.localeCompare(a.month))
    .map(({ month, purchased, sold, revenueCents, costCents }) => ({
      month,
      purchased: roundQty(purchased),
      sold: roundQty(sold),
      revenue: revenueCents / CENTS,
      cost: costCents / CENTS,
      profit: (revenueCents - costCents) / CENTS,
    }));
}

export function normalizeState(input) {
  const value = parseInput(input);
  if (!value) return { ok: false, error: "这个文件读不了。请选择从本页面导出的备份。" };
  if (!Array.isArray(value.purchases) || !Array.isArray(value.sales)) {
    return { ok: false, error: "文件里没有进货和卖货记录，没有导入。" };
  }
  if (value.losses !== undefined && !Array.isArray(value.losses)) {
    return { ok: false, error: "损耗记录读不懂，没有导入。" };
  }
  const purchases = [];
  for (const row of value.purchases) {
    const purchase = normalizePurchase(row);
    if (!purchase) return { ok: false, error: "有一笔进货读不懂，没有导入。" };
    purchases.push(purchase);
  }
  const sales = [];
  for (const row of value.sales) {
    const sale = normalizeSale(row);
    if (!sale) return { ok: false, error: "有一笔卖货读不懂，没有导入。" };
    sales.push(sale);
  }
  const losses = [];
  for (const row of value.losses ?? []) {
    const loss = normalizeLoss(row);
    if (!loss) return { ok: false, error: "有一笔损耗读不懂，没有导入。" };
    losses.push(loss);
  }
  const ids = new Set();
  for (const row of purchases.concat(sales, losses)) {
    if (ids.has(row.id)) return { ok: false, error: "文件里有重复的记录，没有导入。" };
    ids.add(row.id);
  }
  return {
    ok: true,
    data: {
      version: 2,
      purchases,
      sales,
      losses,
      ...normalizeSpecs(value.specs, value.hiddenSpecs, purchases, sales, losses),
      ...normalizeContacts(value, "customer", sales),
      ...normalizeContacts(value, "supplier", purchases),
    },
  };
}

function stockOf({ purchases, sales, losses = [] }, name) {
  const total = (rows) => roundQty(rows.reduce(
    (sum, row) => (isWeighed(row) && text(row.spec) === name ? sum + (Number(row.quantity) || 0) : sum),
    0,
  ));
  return roundQty(total(purchases) - total(sales) - total(losses));
}

function milliJin(quantity) {
  const scaled = Math.round(Number(quantity) * QTY_SCALE);
  return Number.isFinite(scaled) ? BigInt(scaled) : 0n;
}

function receiptCost(row) {
  const cents = toCents(lineTotal(row.quantity, row.unitPrice));
  return Number.isFinite(cents) ? BigInt(cents) * COST_SCALE : 0n;
}

function costPools(purchases) {
  const map = new Map();
  for (const row of purchases) {
    const spec = text(row.spec);
    if (!spec || !isWeighed(row)) continue;
    if (!map.has(spec)) map.set(spec, { quantity: 0n, cost: 0n });
    const pool = map.get(spec);
    pool.quantity += milliJin(row.quantity);
    pool.cost += receiptCost(row);
  }
  return map;
}

// Dates have no time of day. Combine same-day receipts first, then use the
// same rate for every sale and loss that day, regardless of entry order.
function movingPrices(purchases, sales, losses) {
  const bySpec = new Map();
  const outgoing = new Map();
  function collect(records, purchase) {
    for (const row of records) {
      const spec = text(row.spec);
      if (!spec || !isWeighed(row) || !isIsoDate(row.date)) continue;
      if (!bySpec.has(spec)) bySpec.set(spec, new Map());
      const days = bySpec.get(spec);
      if (!days.has(row.date)) days.set(row.date, { received: 0n, cost: 0n, issued: 0n });
      const movement = days.get(row.date);
      if (purchase) {
        movement.received += milliJin(row.quantity);
        movement.cost += receiptCost(row);
      } else {
        movement.issued += milliJin(row.quantity);
        if (row.id) outgoing.set(row.id, row);
      }
    }
  }
  collect(purchases, true);
  collect(sales, false);
  collect(losses, false);

  const histories = new Map();
  for (const [spec, days] of bySpec) {
    const dates = [...days.keys()].sort();
    histories.set(spec, { dates, prices: dailyPrices(days, dates) });
  }
  // Only moving an outgoing record to a later day can change its quoted rate.
  // Cache that one edit separately so typing does not replay the ledger.
  let edit;
  return {
    get(spec, date, editingId) {
      const history = histories.get(spec);
      if (!history) return null;
      const { dates } = history;
      let { prices } = history;
      const old = outgoing.get(editingId);
      if (old && text(old.spec) === spec && old.date < date) {
        if (edit?.id !== old.id) {
          edit = { id: old.id, prices: dailyPrices(bySpec.get(spec), dates, old) };
        }
        prices = edit.prices;
      }
      if (!date) return prices.get(dates.at(-1)).closing;
      if (prices.has(date)) return prices.get(date).price;
      // A draft on a day with no recorded activity inherits the previous close.
      let low = 0;
      let high = dates.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (dates[mid] < date) low = mid + 1;
        else high = mid;
      }
      return prices.get(dates[low - 1])?.closing;
    },
  };
}

function dailyPrices(days, dates, excluded) {
  const prices = new Map();
  let closing = null;
  let quantity = 0n;
  for (const date of dates) {
    const { received, cost, issued } = days.get(date);
    // A deficit reduces physical stock but carries no cost. Round the carry
    // up at the last fixed-point digit so an exact half-cent cannot slip below
    // the tie when the previous rate is a repeating decimal.
    let price = closing;
    if (received > 0n) {
      const carried = closing ? (quantity * closing.cost + closing.quantity - 1n) / closing.quantity : 0n;
      price = { quantity: (quantity > 0n ? quantity : 0n) + received, cost: carried + cost };
    }
    const restored = excluded?.date === date ? milliJin(excluded.quantity) : 0n;
    quantity += received - issued + restored;
    closing = quantity > 0n ? price : null;
    prices.set(date, { price, closing });
  }
  return prices;
}

function costForQuantity(pool, quantity) {
  if (!pool || pool.quantity <= 0n) return 0;
  const numerator = milliJin(quantity) * pool.cost;
  const denominator = pool.quantity * COST_SCALE;
  const remainder = 2n * (numerator % denominator);
  // Match Math.round, including ties toward positive infinity.
  const adjustment = remainder >= denominator ? 1n : remainder < -denominator ? -1n : 0n;
  return Number(numerator / denominator + adjustment) / CENTS;
}

function totalsByCustomer(sales) {
  const map = new Map();
  for (const sale of sales) {
    const customer = text(sale.customer);
    if (!customer) continue;
    if (!map.has(customer)) map.set(customer, { customer, bought: 0, paid: 0, owed: 0, saleCount: 0 });
    const row = map.get(customer);
    row.bought = sumMoney([row.bought, lineTotal(sale.quantity, sale.unitPrice)]);
    row.paid = sumMoney([row.paid, receivedOf(sale)]);
    row.owed = sumMoney([row.owed, amountOwed(sale)]);
    row.saleCount += 1;
  }
  return [...map.values()].sort((a, b) => b.owed - a.owed || b.bought - a.bought || compareChinese(a.customer, b.customer));
}

function totalsBySupplier(purchases) {
  const map = new Map();
  for (const purchase of purchases) {
    const supplier = text(purchase.supplier);
    if (!supplier) continue;
    if (!map.has(supplier)) map.set(supplier, { supplier, spent: 0, paid: 0, owed: 0, purchaseCount: 0 });
    const row = map.get(supplier);
    row.spent = sumMoney([row.spent, lineTotal(purchase.quantity, purchase.unitPrice)]);
    row.paid = sumMoney([row.paid, paidOf(purchase)]);
    row.owed = sumMoney([row.owed, amountPayable(purchase)]);
    row.purchaseCount += 1;
  }
  return [...map.values()].sort((a, b) => b.spent - a.spent || compareChinese(a.supplier, b.supplier));
}

function owedByCustomer(sales) {
  const map = new Map();
  for (const sale of sales) {
    const owed = amountOwed(sale);
    if (owed <= 0) continue;
    const customer = text(sale.customer);
    if (!customer) continue;
    if (!map.has(customer)) map.set(customer, { customer, owed: 0, saleCount: 0 });
    const row = map.get(customer);
    row.owed = roundMoney(row.owed + owed);
    row.saleCount += 1;
  }
  return [...map.values()].sort((a, b) => b.owed - a.owed || compareChinese(a.customer, b.customer));
}

export function amountOwed(sale) {
  return roundMoney(lineTotal(sale.quantity, sale.unitPrice) - receivedOf(sale));
}

export function receivedOf(sale) {
  const total = lineTotal(sale.quantity, sale.unitPrice);
  const received = Number(sale.amountReceived ?? 0);
  if (!Number.isFinite(received) || received <= 0) return 0;
  return Math.min(roundMoney(received), total);
}

export function paidOf(purchase) {
  const total = lineTotal(purchase.quantity, purchase.unitPrice);
  const raw = purchase.amountPaid;
  if (raw == null || raw === "") return total;
  const paid = Number(raw);
  return Number.isFinite(paid) ? Math.min(Math.max(0, roundMoney(paid)), total) : 0;
}

export function amountPayable(purchase) {
  return roundMoney(lineTotal(purchase.quantity, purchase.unitPrice) - paidOf(purchase));
}

/** Omitting the payment settles the outstanding balance. Reject overpayment instead of silently clamping it. */
export function settleRecord(kind, record, amount) {
  if (!record || !isWeighed(record) || (kind !== "sale" && kind !== "purchase")) return null;
  const sale = kind === "sale";
  if (!(sale ? record.customer : record.supplier)) return null;
  const outstanding = sale ? amountOwed(record) : amountPayable(record);
  const payment = amount === undefined ? outstanding : amount;
  if (!Number.isFinite(payment) || roundMoney(payment) !== payment) return null;
  if (toCents(payment) <= 0 || toCents(payment) > toCents(outstanding)) return null;
  const paid = sale ? receivedOf(record) : paidOf(record);
  return { ...record, [sale ? "amountReceived" : "amountPaid"]: sumMoney([paid, payment]) };
}

function sumCents(values) {
  return values.reduce((sum, value) => sum + toCents(value), 0);
}

function inRange(date, from, to) {
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

function parseInput(input) {
  if (typeof input === "string") {
    try {
      return parseInput(JSON.parse(input));
    } catch {
      return null;
    }
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  return input;
}

function normalizePurchase(row) {
  if (!row || typeof row !== "object") return null;
  const date = text(row.date);
  const supplier = text(row.supplier);
  const spec = text(row.spec);
  const quantity = roundQty(row.quantity);
  const unitPrice = roundMoney(row.unitPrice);
  if (!isIsoDate(date) || !supplier || !spec || !BACKUP_UNITS.has(row.unit)) return null;
  if (!Number.isFinite(Number(row.quantity)) || !Number.isFinite(quantity) || quantity <= 0) return null;
  if (!Number.isFinite(Number(row.unitPrice)) || !Number.isFinite(unitPrice) || Number(row.unitPrice) < 0) return null;
  const rawPaid = row.amountPaid;
  if (rawPaid != null && (!Number.isFinite(Number(rawPaid)) || Number(rawPaid) < 0)) return null;
  const purchase = {
    id: cleanId(row.id),
    date,
    supplier,
    spec,
    quantity,
    unit: row.unit,
    unitPrice,
    note: normalizeNote(row.note),
    amountPaid: rawPaid,
  };
  purchase.amountPaid = paidOf(purchase);
  return purchase;
}

function normalizeSale(row) {
  if (!row || typeof row !== "object") return null;
  const date = text(row.date);
  const customer = text(row.customer);
  const spec = text(row.spec);
  const quantity = roundQty(row.quantity);
  const unitPrice = roundMoney(row.unitPrice);
  if (!isIsoDate(date) || !customer || !spec || !BACKUP_UNITS.has(row.unit)) return null;
  if (!Number.isFinite(Number(row.quantity)) || !Number.isFinite(quantity) || quantity <= 0) return null;
  if (!Number.isFinite(Number(row.unitPrice)) || !Number.isFinite(unitPrice) || Number(row.unitPrice) < 0) return null;
  const rawReceived = row.amountReceived;
  const receivedInput = rawReceived === undefined || rawReceived === null || rawReceived === "" ? 0 : Number(rawReceived);
  if (!Number.isFinite(receivedInput) || receivedInput < 0) return null;
  const total = lineTotal(quantity, unitPrice);
  return {
    id: cleanId(row.id),
    date,
    customer,
    spec,
    quantity,
    unit: row.unit,
    unitPrice,
    amountReceived: Math.min(roundMoney(receivedInput), total),
    note: normalizeNote(row.note),
  };
}

function normalizeLoss(row) {
  if (!row || typeof row !== "object") return null;
  const date = text(row.date);
  const spec = text(row.spec);
  const quantity = roundQty(row.quantity);
  if (!isIsoDate(date) || !spec || !BACKUP_UNITS.has(row.unit)) return null;
  if (!Number.isFinite(Number(row.quantity)) || !Number.isFinite(quantity) || quantity <= 0) return null;
  return {
    id: cleanId(row.id),
    date,
    spec,
    quantity,
    unit: row.unit,
    note: normalizeNote(row.note),
  };
}

function normalizeNote(value) {
  return typeof value === "string" ? value.trim().slice(0, 80) : "";
}

function mergeNames(rawList, recordNames) {
  const names = [];
  const seen = new Set();
  const push = (value) => {
    const name = text(value);
    if (!name || seen.has(name)) return;
    seen.add(name);
    names.push(name);
  };
  if (Array.isArray(rawList)) rawList.forEach(push);
  recordNames.forEach(push);
  return names;
}

function contactKeys(field) {
  if (field === "customer") return ["customers", "hiddenCustomers", "sales"];
  if (field === "supplier") return ["suppliers", "hiddenSuppliers", "purchases"];
  throw new Error("未知名单");
}

// Old backups may not have a complete address book. Only an explicit
// removal can suppress a name still referenced by a transaction.
function normalizeContacts(value, field, records) {
  const [list, hidden] = contactKeys(field);
  const names = records.map((row) => row[field]);
  const removed = new Set(mergeNames(value[hidden], []));
  const visible = mergeNames(value[list], names).filter((name) => !removed.has(name));
  return { [list]: visible, ...(removed.size && { [hidden]: [...removed] }) };
}

export function statementCustomers(state) {
  return mergeNames(state.customers, state.sales.map((row) => row.customer));
}

// The store replaces arrays on edits. Index each immutable list only once
// while the user types a prospective merge target.
const contactIndexes = new WeakMap();

function contactIndex(entries, field) {
  let index = contactIndexes.get(entries);
  if (!index || index.field !== field) {
    const names = new Set();
    for (const entry of entries) names.add(field ? entry[field] : entry);
    index = { field, names };
    contactIndexes.set(entries, index);
  }
  return index.names;
}

export function hasContactHistory(book, field, name) {
  const [list, , records] = contactKeys(field);
  const target = text(name);
  return !!target && (contactIndex(book[list]).has(target) || contactIndex(book[records], field).has(target));
}

export function removeContact(state, field, name) {
  const [list, hidden, records] = contactKeys(field);
  if (!state[list].includes(name)) return state;
  const next = { ...state, [list]: state[list].filter((entry) => entry !== name) };
  if (state[records].some((row) => row[field] === name)) {
    next[hidden] = [...(state[hidden] ?? []), name];
  }
  return next;
}

function restoreContact(state, hidden, name) {
  if (!state[hidden]?.includes(name)) return;
  state[hidden] = state[hidden].filter((entry) => entry !== name);
  if (!state[hidden].length) delete state[hidden];
}

export function addContact(state, field, raw) {
  const [list, hidden] = contactKeys(field);
  const name = text(raw);
  if (!name || name.length > 40 || state[list].includes(name)) return state;
  const next = { ...state, [list]: [...state[list], name] };
  restoreContact(next, hidden, name);
  return next;
}

export function renameContact(state, field, oldName, raw) {
  const [list, hidden, records] = contactKeys(field);
  const name = text(raw);
  if (!name || name.length > 40 || name === oldName || !state[list].includes(oldName)) return state;
  const next = {
    ...state,
    [list]: [...new Set(state[list].map((entry) => entry === oldName ? name : entry))],
    [records]: state[records].map((row) => row[field] === oldName ? { ...row, [field]: name } : row),
  };
  restoreContact(next, hidden, name);
  return next;
}

function normalizeSpecs(rawSpecs, rawHidden, purchases, sales, losses) {
  const removed = new Set(mergeNames(rawHidden, []));
  const specs = new Set();
  const push = (value) => {
    const spec = text(value);
    if (spec && !removed.has(spec)) specs.add(spec);
  };
  if (Array.isArray(rawSpecs)) rawSpecs.forEach(push);
  purchases.forEach((row) => push(row.spec));
  sales.forEach((row) => push(row.spec));
  losses.forEach((row) => push(row.spec));
  return { specs: [...specs], ...(removed.size && { hiddenSpecs: [...removed] }) };
}

export function addSavedSpec(book, raw) {
  const spec = text(raw);
  if (!spec || spec.length > 30 || book.specs.includes(spec)) return book;
  const next = { ...book, specs: [...book.specs, spec] };
  restoreContact(next, "hiddenSpecs", spec);
  return next;
}

export function removeSavedSpec(book, spec) {
  if (!book.specs.includes(spec)) return book;
  const next = { ...book, specs: book.specs.filter((item) => item !== spec) };
  if (book.purchases.concat(book.sales, book.losses).some((row) => row.spec === spec)) {
    next.hiddenSpecs = [...new Set([...(book.hiddenSpecs ?? []), spec])];
  }
  return next;
}

export function newId() {
  const id = globalThis.crypto?.randomUUID?.();
  if (id) return id;
  if (!globalThis.crypto?.getRandomValues) {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
  // Non-secure HTTP contexts can provide random bytes but no randomUUID.
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function cleanId(id) {
  return text(id) || newId();
}

export function parseIsoDate(value) {
  if (!DATE_RE.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? { year, month, day } : null;
}

export function isIsoDate(value) {
  return parseIsoDate(value) !== null;
}

function text(value) {
  return String(value ?? "").trim();
}
export function replaceRecord(list, record) {
  const index = list.findIndex((row) => row.id === record.id);
  if (index === -1) return [...list, record];
  const next = list.slice();
  next[index] = record;
  return next;
}


export function filterRecords(records, { customer, query, from, to, owedOnly } = {}) {
  const keyword = text(query).toLowerCase();
  if (from && to && from > to) return [];
  return records.filter((row) =>
    (!customer || row.customer === customer) &&
    (!owedOnly || (isWeighed(row) && row.customer && amountOwed(row) > 0)) &&
    inRange(row.date, from, to) && (!keyword ||
      [row.customer, row.supplier, row.spec, row.note].some((field) => text(field).toLowerCase().includes(keyword))),
  );
}

export function customerStatement(sales, customer, range = {}) {
  const matchingSales = customer
    ? filterRecords(sales, range).filter((row) => row.customer === customer && isWeighed(row))
    : [];
  const rows = matchingSales.sort((a, b) => a.date.localeCompare(b.date)).map((sale) => ({
    id: sale.id,
    date: sale.date,
    spec: sale.spec,
    quantity: sale.quantity,
    amount: lineTotal(sale.quantity, sale.unitPrice),
    paid: receivedOf(sale),
    owed: amountOwed(sale),
  }));
  return {
    rows,
    totals: {
      quantity: roundQty(rows.reduce((sum, row) => sum + row.quantity, 0)),
      amount: sumMoney(rows.map((row) => row.amount)),
      paid: sumMoney(rows.map((row) => row.paid)),
      owed: sumMoney(rows.map((row) => row.owed)),
    },
  };
}

export function byRecent(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

export function ledgerCsv(state, kind, filter, legacyFilter) {
  return ledgerCsvFile(state, kind, filter, legacyFilter).content;
}

export function ledgerCsvFile(state, kind, filter, legacyFilter) {
  const select = (records) => {
    const weighed = filterRecords(records.filter(isWeighed), filter);
    if (kind === "sale" && filter?.owedOnly) return weighed.sort(byRecent);
    const legacy = filterRecords(records.filter(isLegacyCount), legacyFilter);
    // A customer jump scopes the entire export, including pending count rows.
    const scoped = kind === "sale" && filter?.customer ? filterRecords(legacy, filter) : legacy;
    return weighed.concat(scoped).sort(byRecent);
  };
  const header = ["日期", "规格", "数量", "单位"];
  const common = (row) => [row.date, row.spec, row.quantity, row.unit];
  switch (kind) {
    case "purchase":
      return csv(["供货人", ...header, "单价（元）", "金额（元）", "已付（元）", "还欠（元）", "备注"], select(state.purchases).map((row) =>
        [row.supplier, ...common(row), row.unitPrice, lineTotal(row.quantity, row.unitPrice), paidOf(row), amountPayable(row), row.note],
      ));
    case "sale":
      return csv(["客户", ...header, "单价（元）", "金额（元）", "已收（元）", "还欠（元）", "备注"], select(state.sales).map((row) =>
        [row.customer, ...common(row), row.unitPrice, lineTotal(row.quantity, row.unitPrice), receivedOf(row), amountOwed(row), row.note],
      ));
    case "loss":
      return csv([...header, "备注"], select(state.losses).map((row) => [...common(row), row.note]));
    default:
      throw new Error(`未知记录: ${kind}`);
  }
}

function csv(header, rows) {
  const content = "\uFEFF" + [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
  return { content, count: rows.length };
}

function csvCell(value) {
  let cell = String(value ?? "");
  // Keep user-entered text from being interpreted as a spreadsheet formula.
  if (typeof value === "string" && /^(?:\s*[=+@-]|[\t\r\n])/.test(cell)) cell = "'" + cell;
  return /[",\r\n]/.test(cell) ? '"' + cell.replace(/"/g, '""') + '"' : cell;
}
