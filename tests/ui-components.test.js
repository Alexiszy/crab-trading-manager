import assert from "node:assert/strict";
import { before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { formatMoney, formatMonth } from "../src/format.js";
import { emptyState, inventorySummary, JIN, sampleData } from "../src/ledger.js";
import { createLedgerStore } from "../src/main.js";
import { STORAGE_KEY } from "../src/store.js";

let App, Entry, Records, Inventory, Stats, Accounts, ErrorBoundary;
before(async () => {
  // Skip dev plugins, including React Refresh's explicit client prebundles.
  const server = await createServer({
    configFile: false,
    esbuild: { jsx: "automatic" },
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    assert.ok(Object.values(server.environments).every(env => !env.depsOptimizer), "SSR must not write shared Vite deps");
    ({ App } = await server.ssrLoadModule("/src/view.jsx"));
    ({ Entry } = await server.ssrLoadModule("/src/components/Entry.jsx"));
    ({ Records } = await server.ssrLoadModule("/src/components/Records.jsx"));
    ({ Inventory, Stats } = await server.ssrLoadModule("/src/components/Inventory.jsx"));
    ({ Accounts } = await server.ssrLoadModule("/src/components/Accounts.jsx"));
    ({ ErrorBoundary } = await server.ssrLoadModule("/src/components/ErrorBoundary.jsx"));
  } finally {
    await server.close();
  }
});

const render = (component, props, ...children) => renderToStaticMarkup(createElement(component, props, ...children));

function openLedger(data) {
  const items = new Map([[STORAGE_KEY, JSON.stringify(data)]]);
  return createLedgerStore({
    storage: { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) },
  });
}

test("spec handles and selected shortcuts follow the same order without fragmenting the displayed total", () => {
  const { actions, getSnapshot } = openLedger(sampleData());
  const [a, b] = getSnapshot().specs;
  actions.changeField("quantity", "380");
  actions.changeField("unitPrice", "42.35");
  actions.changeField("spec", a);
  actions.moveSpec(a, b);
  const html = render(App, { model: getSnapshot(), actions });
  assert.ok(html.includes(`aria-label="移动${b}，第 1 位"`));
  assert.ok(html.includes(`aria-label="移动${a}，第 2 位"`));
  assert.ok(html.includes(`aria-pressed="true" data-fill-spec="${a}"`));
  assert.deepEqual([...html.matchAll(/data-fill-spec="([^"]+)"/g)].map(match => match[1]), getSnapshot().specs);
  assert.ok(html.includes(formatMoney(16093)));
  assert.doesNotMatch(html, /digit-roll|data-moving/);
});

test("statement and backup buttons report pending work and clear their feedback on cancellation", async () => {
  const { actions, getSnapshot } = openLedger(sampleData());
  const app = () => render(App, { model: getSnapshot(), actions });
  actions.setTab("accounts");
  actions.openStatement("李老板");
  const copying = actions.shareStatement();
  const busy = app();
  assert.match(busy, /id="copy-statement"[^>]*disabled=""/);
  assert.match(busy, /data-phase="pending"[^]*?复制中/);
  actions.selectCustomer("城南饭店");
  await copying;
  assert.doesNotMatch(app(), /data-phase=|已复制|手动复制/);

  await actions.importBackup(new Blob([JSON.stringify(sampleData())]));
  const confirming = app();
  assert.match(confirming, /id="import-file"[^>]*disabled=""/);
  assert.match(confirming, /id="export-backup"[^>]*disabled=""/);
  assert.match(confirming, /导入中/);
  actions.cancelConfirm();
  assert.doesNotMatch(app(), /data-phase=|导入中|已导入/);
});

test("sale and purchase lists show notes and settlement controls only on outstanding records", () => {
  const data = sampleData();
  data.purchases[0] = { ...data.purchases[0], note: "冷链配送", amountPaid: 1000 };
  data.sales[1].note = "下周回款";
  const { actions, getSnapshot } = openLedger(data);
  const incoming = render(Records, { model: getSnapshot(), actions, kind: "purchase", noun: "进货" });
  assert.match(incoming, /冷链配送/);
  assert.ok(incoming.includes("欠付 " + formatMoney(3200)));
  assert.match(incoming, /data-settle="purchase" data-id="p1">付清/);
  assert.match(incoming, /已付清/);
  assert.doesNotMatch(incoming, /data-settle="purchase" data-id="p2"|data-repayment|只看欠款/);

  actions.setTab("sale");
  const outgoing = () => render(Records, { model: getSnapshot(), actions, kind: "sale", noun: "卖货" });
  assert.doesNotMatch(outgoing(), /data-repayment="s1"/);
  actions.filterList("sale", { query: "回款", owedOnly: true, from: "2026-11-22" });
  const html = outgoing();
  assert.match(html, /name="owedOnly" checked=""\/>只看欠款/);
  assert.match(html, /找到 1 笔/);
  assert.match(html, /下周回款/);
  assert.match(html, /data-repayment="s2">记回款/);
  assert.match(html, /data-settle="sale" data-id="s2">收齐/);
  actions.startEdit("sale", "s2");
  assert.match(outgoing(), /data-repayment="s2" disabled=""/);
  assert.match(outgoing(), /data-settle="sale" data-id="s2" disabled=""/);
  actions.cancelEdit();
  actions.openRepayment("s2");
  actions.typeRepayment("100.50");
  actions.submitRepayment();
  assert.ok(outgoing().includes("还欠 " + formatMoney(859.5)));
  assert.match(outgoing(), /data-repayment="s2">记回款/);
  actions.settle("sale", "s2");
  assert.match(outgoing(), /没有找到记录/);
  actions.undoChange();
  assert.match(outgoing(), /data-settle="sale" data-id="s2"/);
});

test("purchase, sale and loss pages limit visible rows without truncating the summary", () => {
  const data = sampleData();
  for (const [kind, key, noun] of [
    ["purchase", "purchases", "进货"],
    ["sale", "sales", "卖货"],
    ["loss", "losses", "损耗"],
  ]) {
    const rows = Array.from({ length: 101 }, (_, i) => ({
      ...data[key][0], id: String(i), quantity: 1, unitPrice: 1, cost: 1,
    }));
    const { actions, getSnapshot } = openLedger({ ...emptyState(), [key]: rows });
    actions.setTab(kind === "loss" ? "inventory" : kind);
    const list = () => render(Records, { model: getSnapshot(), actions, kind, noun });
    const first = list();
    assert.match(first, /共 101 笔/);
    if (kind !== "loss") assert.ok(first.includes(formatMoney(101)));
    assert.match(first, /已显示 50 \/ 101 笔.*显示更多.*展开全部/);
    assert.equal(first.match(/<article/g).length, 50);
    actions.showMore(false);
    assert.equal(list().match(/<article/g).length, 100);
    actions.showMore(true);
    const all = list();
    assert.equal(all.match(/<article/g).length, 101);
    assert.doesNotMatch(all, /显示更多|展开全部/);
    actions.filterList(kind, { query: rows[0].spec });
    assert.equal(list().match(/<article/g).length, 50);
  }
});

test("inventory shows value and loss percentage per spec and in total, omitting the rate without purchases", () => {
  const row = { spec: "母蟹", unit: JIN, quantity: 1 };
  const inventory = inventorySummary(
    [{ ...row, quantity: 4, unitPrice: 2.5 }],
    [row, { ...row, spec: "公蟹" }],
    [row],
  );
  const html = render(Inventory, { inventory, costMethod: "all" });
  assert.equal(html.match(/<dt>估算货值<\/dt>/g).length, 3);
  assert.equal(html.split(formatMoney(5)).length - 1, 2);
  assert.equal(html.match(/<dd>25%<\/dd>/g).length, 2);
  assert.match(html, /<dt>损耗率<\/dt><dd>—<\/dd>/);
  assert.match(html, /超卖规格按零计/);
});

test("charts run oldest to newest for each metric while detailed months keep newest first", () => {
  const { actions, getSnapshot } = openLedger({
    ...emptyState(),
    purchases: [{ date: "2026-12-02", supplier: "老王", unit: JIN, spec: "母蟹", quantity: 8, unitPrice: 84 }],
    sales: [{ date: "2027-01-02", customer: "小张", unit: JIN, spec: "母蟹", quantity: 1.5, unitPrice: 80 }],
  });
  actions.setTab("stats");
  const recent = formatMonth("2027-01");
  const older = formatMonth("2026-12");
  for (const [metric, label] of [["profit", formatMoney(-6)], ["revenue", formatMoney(120)], ["sold", "1.5 斤"]]) {
    actions.setMetric(metric);
    const html = render(Stats, { ...getSnapshot(), actions });
    const [chart, ...details] = html.split('<article class="stock month">');
    assert.ok(chart.includes(`data-metric="${metric}" aria-pressed="true"`));
    assert.ok(chart.includes("新进货会改变历史均价"));
    const titles = [...chart.matchAll(/class="column" title="([^"]+)"/g)].map((match) => match[1]);
    assert.equal(titles.length, 2);
    assert.ok(titles[0].startsWith(older));
    assert.ok(titles[1].startsWith(recent) && titles[1].endsWith(label));
    assert.match(chart, /class="zero-bar" style="[^"]*height:2px/);
    assert.ok(details[0].startsWith(`<h3>${recent}</h3>`));
    assert.ok(details[1].startsWith(`<h3>${older}</h3>`));
  }
  actions.setMetric("profit");
  actions.setCostMethod("moving");
  const moving = render(Stats, { ...getSnapshot(), actions });
  assert.match(moving, /data-cost-method="moving" aria-pressed="true"/);
  assert.match(moving, /同日先算进货/);
  assert.match(moving, /class="loss-bar"/);
});

test("accounts preserve double-spaced customer option values, render settlement links, and ErrorBoundary renders fallback UI", () => {
  const data = sampleData();
  data.customers.push("张记  二店");
  data.sales.push({ ...data.sales[1], id: "s-space", customer: "张记  二店" });
  const { actions, getSnapshot } = openLedger(data);
  actions.setTab("accounts");
  const profitHtml = render(Accounts, { model: getSnapshot(), actions });
  assert.match(profitHtml, /去核销/);
  assert.match(profitHtml, /查看对账单/);

  actions.setAccountsView("statement");
  const statementHtml = render(Accounts, { model: getSnapshot(), actions });
  assert.ok(statementHtml.includes('<option value="张记  二店">张记  二店</option>'));

  assert.equal(render(ErrorBoundary, null, createElement("span", null, "正常内容")), "<span>正常内容</span>");
  const fallback = new ErrorBoundary({});
  fallback.state = { failed: true, message: "测试提示" };
  const crashHtml = renderToStaticMarkup(fallback.render());
  assert.match(crashHtml, /账本页面遇到了问题/);
  assert.match(crashHtml, /下载本地原始数据/);
  assert.match(crashHtml, /测试提示/);
});

test("inventory page places stock above loss history, folds optional notes, and highlights unpaid totals", () => {
  const { actions, getSnapshot } = openLedger(sampleData());

  const entryHtml = render(Entry, { model: getSnapshot(), actions, kind: "purchase", noun: "进货" });
  assert.match(entryHtml, /<details class="note-fold"><summary>＋ 添加备注（选填）<\/summary>/);

  actions.setTab("sale");
  actions.filterList("sale", { owedOnly: true });
  const debtSales = render(Records, { model: getSnapshot(), actions, kind: "sale", noun: "卖货" });
  assert.ok(debtSales.includes("还欠合计 · 找到 4 笔"));
  assert.ok(debtSales.includes(formatMoney(3730)));
  assert.ok(debtSales.includes(formatMoney(4930)));
  assert.ok(debtSales.includes(formatMoney(1200)));
  assert.match(debtSales, /<details class="more-menu"/);

  actions.setTab("inventory");
  const collapsed = render(App, { model: getSnapshot(), actions });
  assert.ok(collapsed.indexOf("当前库存") < collapsed.indexOf("损耗记录"));
  assert.match(collapsed, /id="toggle-loss-entry"[^>]*aria-expanded="false"/);
  assert.doesNotMatch(collapsed, /id="entry-form"/);

  actions.startEdit("loss", "l1");
  const editing = render(App, { model: getSnapshot(), actions });
  assert.match(editing, /id="toggle-loss-entry"[^>]*aria-expanded="true"/);
  assert.match(editing, /修改这笔损耗/);
  assert.match(editing, /id="entry-form"/);

  actions.setTab("stats");
  const singleMonthStats = render(Stats, { ...getSnapshot(), actions });
  assert.match(singleMonthStats, /class="chart-stage is-compact"/);
  assert.match(singleMonthStats, /class="axis"/);
  assert.match(singleMonthStats, /class="bar-tag/);
});
