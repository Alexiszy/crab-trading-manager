import { formatDate, formatMoney, formatQty, quickDateRange, todayISO } from "./format.js";
import {
  allocatedCost,
  availableStock,
  computeAccounts,
  computeInventory,
  customerStatement,
  filterRecords,
  ledgerCsv,
  emptyState,
  lineTotal,
  normalizeState,
  replaceRecord,
  roundQty,
  sampleData,
  withLossCosts,
} from "./ledger.js";
import { loadRaw, saveState, loadLastBackup, saveLastBackup, confirmsClear } from "./store.js";
import { renderApp, renderListResults } from "./view.js";

const app = document.querySelector("#app");

const view = {
  tab: "purchase",
  accountsView: "profit",
  editing: null,
  form: null,
  range: { from: "", to: "" },
  filters: {},
  statementCustomer: "",
  message: "",
  messageTone: "info",
  flashId: null,
  lastBackup: loadLastBackup(),
};

let state = boot();

app.addEventListener("click", onClick);
app.addEventListener("submit", onSubmit);
app.addEventListener("input", onField);
app.addEventListener("change", onField);
render();

function boot() {
  const raw = loadRaw();
  if (!raw) return emptyState();
  const result = normalizeState(raw);
  if (!result.ok) {
    view.message = "浏览器里有一份旧数据读不出来，先从空白账本开始。如果以前导出过备份，可以用「导入备份」找回。";
    view.messageTone = "bad";
    return emptyState();
  }
  return result.data;
}

function buildModel() {
  const legacyFilter = view.filters.legacy ?? {};
  const legacyLists = ["purchase", "sale", "loss"].map((kind) => ({
    kind,
    records: recordsFor(kind).filter((row) => row.unit === "只"),
  }));
  const model = {
    tab: view.tab,
    accountsView: view.accountsView,
    editing: view.editing,
    specs: state.specs,
    customers: state.customers,
    suppliers: state.suppliers,
    range: view.range,
    message: view.message,
    messageTone: view.messageTone,
    flashId: view.flashId,
    lastBackup: view.lastBackup ? todayISO(new Date(view.lastBackup)) : null,
    dataMessage: view.dataMessage,
    dataMessageTone: view.dataMessageTone,
    editRecord: view.editing && recordsFor(view.editing.type).find((row) => row.id === view.editing.id),
    legacyFilter,
    legacyCount: legacyLists.reduce((count, { records }) => count + records.length, 0),
    legacyRecords: legacyLists.flatMap(({ kind, records }) =>
      filterRecords(records, legacyFilter).map((record) => ({ kind, label: labelFor(kind), record })),
    ),
  };

  if (model.tab !== "accounts") {
    model.filter = view.filters[kindForTab(model.tab)] ?? {};
  }

  switch (model.tab) {
    case "purchase":
      model.purchases = filterRecords(state.purchases.filter((row) => row.unit === "斤"), model.filter).sort(byRecent);
      model.purchaseTotal = sumTotals(model.purchases);
      break;
    case "sale":
      model.sales = filterRecords(state.sales.filter((row) => row.unit === "斤"), model.filter).sort(byRecent);
      model.saleTotal = sumTotals(model.sales);
      break;
    case "inventory":
      model.inventory = computeInventory(state.purchases, state.sales, state.losses);
      model.losses = withLossCosts(
        state.purchases,
        filterRecords(state.losses.filter((row) => row.unit === "斤"), model.filter).sort(byRecent),
      );
      break;
    case "accounts":
      model.accounts = computeAccounts(state.purchases, state.sales, model.range, state.losses);
      if (model.accountsView === "statement") {
        model.statementCustomer = state.customers.includes(view.statementCustomer) ? view.statementCustomer : "";
        model.statement = customerStatement(state.sales, model.statementCustomer, model.range);
      }
      break;
    default: {
      const unknown = model.tab;
      throw new Error(`未知分页: ${unknown}`);
    }
  }

  return model;
}

function render() {
  app.innerHTML = renderApp(buildModel());
  restoreForm();
  if (!view.flashId) return;
  const row = app.querySelector(`[data-id="${cssEscape(view.flashId)}"]`);
  row?.scrollIntoView({ block: "nearest" });
}

function onClick(event) {
  const tab = event.target.closest("[data-tab]");
  if (tab) {
    setTab(tab.dataset.tab);
    return;
  }
  const accountsView = event.target.closest("[data-accounts]");
  if (accountsView) {
    const next = accountsView.dataset.accounts;
    if (next !== "profit" && next !== "customers" && next !== "suppliers" && next !== "statement") return;
    if (next === view.accountsView) return;
    if (view.accountsView === "statement") rememberStatementCustomer();
    view.accountsView = next;
    view.message = "";
    render();
    window.scrollTo(0, 0);
    return;
  }
  if (event.target.closest("#load-sample")) {
    loadSample();
    return;
  }
  if (event.target.closest("#export-backup")) {
    exportBackup();
    return;
  }
  const csv = event.target.closest("[data-csv]");
  if (csv) {
    const kind = csv.dataset.csv;
    const filter = view.tab === "accounts" ? view.range : view.filters[kind];
    const key = listKey(kind);
    const legacyMatches = new Set(filterRecords(state[key].filter((row) => row.unit === "只"), view.filters.legacy));
    const records = state[key].filter((row) => row.unit === "斤" || legacyMatches.has(row));
    download(ledgerCsv({ ...state, [key]: records }, kind, filter), "text/csv;charset=utf-8", `${labelFor(kind)}-${todayISO()}.csv`);
    return;
  }
  if (event.target.closest("#clear-all")) {
    clearAll();
    return;
  }
  if (event.target.closest("#cancel-edit")) {
    view.editing = null;
    view.form = null;
    setMessage("已取消修改。", "info", { keepForm: false });
    return;
  }
  const period = event.target.closest("[data-period]");
  if (period) {
    const range = quickDateRange(period.dataset.period);
    const form = period.form;
    if (form.id === "range-form") {
      if (view.accountsView === "statement") rememberStatementCustomer();
      view.range = range;
      setMessage("", "info");
    } else {
      form.elements.from.value = range.from;
      form.elements.to.value = range.to;
      syncDateDisplay(form.elements.from);
      syncDateDisplay(form.elements.to);
      updateListFilter(form);
    }
    return;
  }
  const fill = event.target.closest("[data-fill-spec]");
  if (fill) {
    fillField("spec", fill.dataset.fillSpec);
    return;
  }
  const fillSupplier = event.target.closest("[data-fill-supplier]");
  if (fillSupplier) {
    fillField("supplier", fillSupplier.dataset.fillSupplier);
    return;
  }
  const fillCustomer = event.target.closest("[data-fill-customer]");
  if (fillCustomer) {
    fillField("customer", fillCustomer.dataset.fillCustomer);
    return;
  }
  const removeSpecButton = event.target.closest("[data-remove-spec]");
  if (removeSpecButton) {
    removeSpec(removeSpecButton.dataset.removeSpec);
    return;
  }
  const edit = event.target.closest("[data-edit]");
  if (edit) {
    startEdit(edit.dataset.edit, edit.dataset.id);
    return;
  }
  const del = event.target.closest("[data-delete]");
  if (del) removeRecord(del.dataset.delete, del.dataset.id);
}

function onSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.id === "range-form") {
    event.preventDefault();
    const data = new FormData(form);
    if (view.accountsView === "statement") rememberStatementCustomer();
    view.range = { from: String(data.get("from") || ""), to: String(data.get("to") || "") };
    view.message = "";
    render();
    if (event.submitter?.id === "print-statement" && app.querySelector(".statement")) window.print();
    return;
  }
  if (form.id === "spec-form") {
    event.preventDefault();
    addSpec(String(new FormData(form).get("spec") || ""));
    return;
  }
  if (form.id === "entry-form") {
    event.preventDefault();
    saveEntry(new FormData(form));
    return;
  }
  if (form.matches("[data-list-filter]")) event.preventDefault();
}

function updateListFilter(form) {
  const kind = form.dataset.listFilter;
  view.filters[kind] = Object.fromEntries(new FormData(form));
  view.flashId = null;
  const results = app.querySelector(`[data-filter-results="${kind}"]`);
  results.innerHTML = renderListResults(buildModel(), kind);
}

function rememberStatementCustomer() {
  view.statementCustomer = app.querySelector("#statement-customer").value;
}

function syncDateDisplay(input) {
  const display = input.parentElement?.querySelector("[data-date-display]");
  if (display) display.textContent = formatDate(input.value) || "选日期";
}

function onField(event) {
  if (event.target.id === "import-file") {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) importBackup(file);
    return;
  }
  if (event.target.type === "date") syncDateDisplay(event.target);
  const filter = event.target.closest?.("[data-list-filter]");
  if (filter) {
    if (!event.isComposing && (event.type === "input" || event.target.type === "date")) updateListFilter(filter);
    return;
  }
  const form = event.target.closest?.("#entry-form");
  if (!form) return;
  if (event.type === "change" && event.target.name === "payment" && event.target.value === "unpaid") {
    const amount = form.elements.amountReceived;
    if (amount) {
      amount.readOnly = false;
      amount.value = "";
    }
  }
  clearFormError();
  updatePreview();
}

function setTab(tab) {
  if (tab !== "purchase" && tab !== "sale" && tab !== "inventory" && tab !== "accounts") return;
  if (tab === view.tab) return;
  view.tab = tab;
  view.dataMessage = "";
  view.form = null;
  view.flashId = null;
  if (view.editing && tabForEditing(view.editing.type) !== tab) view.editing = null;
  view.message = "";
  render();
  window.scrollTo(0, 0);
}

function saveEntry(formData) {
  const data = Object.fromEntries(formData.entries());
  const kind = kindForTab(view.tab);
  const error = validate(kind, data);
  if (error) {
    showFormError(error);
    return;
  }
  const record = buildRecord(kind, data);
  switch (kind) {
    case "purchase":
      savePurchase(record);
      break;
    case "sale":
      saveSale(record);
      break;
    case "loss":
      saveLoss(record);
      break;
    default: {
      const unknown = kind;
      throw new Error(`未知记录: ${unknown}`);
    }
  }
}

function savePurchase(record) {
  const wasEditing = view.editing?.type === "purchase";
  const next = replaceRecord(state.purchases, record);
  const previous = wasEditing ? state.purchases.find((row) => row.id === record.id) : null;
  if (previous?.unit === "斤" && previous.spec !== record.spec && !confirmPurchaseStock(next, previous)) return;
  if (!confirmPurchaseStock(next, record)) return;
  commitRecords("purchases", next, record, wasEditing ? "已保存修改。" : "已记下这笔进货。");
}

function confirmPurchaseStock(next, { spec, unit }) {
  const before = stockOf(state.purchases, state.sales, spec, unit);
  const after = stockOf(next, state.sales, spec, unit);
  return after >= 0 || after >= before ||
    confirm(`这样记完，「${spec} / ${unit}」的库存会变成 ${formatQty(after)}。仍要保存吗？`);
}

export function saveSale(record) {
  const wasEditing = view.editing?.type === "sale";
  const excludeId = wasEditing ? record.id : undefined;
  const have = availableStock(state.purchases, state.sales, record.spec, record.unit, excludeId, state.losses);
  const quantity = Number(record.quantity);
  const remaining = have === null || !Number.isFinite(quantity)
    ? null
    : roundQty(have - quantity);
  if (remaining !== null && remaining < 0 && remaining < have) {
    const ok = confirm(`按目前库存，这笔卖出会让「${record.spec} / ${record.unit}」变成 ${formatQty(remaining)}。账可以照记，请先核对有没有漏记进货。仍要保存吗？`);
    if (!ok) return;
  }
  const next = replaceRecord(state.sales, record);
  commitRecords("sales", next, record, wasEditing ? "已保存修改。" : "已记下这笔卖货。");
}

function saveLoss(record) {
  const wasEditing = view.editing?.type === "loss";
  const excludeId = wasEditing ? record.id : undefined;
  const have = availableStock(state.purchases, state.sales, record.spec, record.unit, undefined, state.losses, excludeId);
  const quantity = Number(record.quantity);
  const remaining = have === null || !Number.isFinite(quantity) ? null : roundQty(have - quantity);
  if (remaining !== null && remaining < 0 && remaining < have) {
    const ok = confirm(`按目前库存，这笔损耗会让「${record.spec} / ${record.unit}」变成 ${formatQty(remaining)}。账可以照记。仍要保存吗？`);
    if (!ok) return;
  }
  const next = replaceRecord(state.losses, record);
  commitRecords("losses", next, record, wasEditing ? "已保存修改。" : "已记下这笔损耗。");
}

function commitRecords(key, next, record, message) {
  const customers = record.customer && !state.customers.includes(record.customer)
    ? [...state.customers, record.customer]
    : state.customers;
  const suppliers = record.supplier && !state.suppliers.includes(record.supplier)
    ? [...state.suppliers, record.supplier]
    : state.suppliers;
  state = {
    ...state,
    [key]: next,
    specs: state.specs.includes(record.spec) ? state.specs : [...state.specs, record.spec],
    customers,
    suppliers,
  };
  const saved = saveState(state);
  view.editing = null;
  view.form = null;
  view.flashId = record.id;
  setMessage(saved ? message : "账记在页面上了，但浏览器没能存下来。先别刷新。", saved ? "good" : "bad", { keepForm: false });
}

function removeRecord(kind, id) {
  if (kind !== "purchase" && kind !== "sale" && kind !== "loss") return;
  const list = recordsFor(kind);
  const record = list.find((row) => row.id === id);
  if (!record) return;
  let note = "";
  if (kind === "purchase") {
    const next = list.filter((row) => row.id !== id);
    const before = stockOf(state.purchases, state.sales, record.spec, record.unit);
    const after = stockOf(next, state.sales, record.spec, record.unit);
    if (after < 0 && after < before) note = `删掉之后，「${record.spec}」会变成 ${formatQty(after)} ${record.unit}。`;
  }
  const noun = labelFor(kind);
  const detail = kind === "loss"
    ? `${record.spec} ${formatQty(record.quantity)}${record.unit}${record.note ? `，${record.note}` : ""}`
    : `${record.spec} ${formatQty(record.quantity)}${record.unit}，${formatMoney(lineTotal(record.quantity, record.unitPrice))}`;
  const who = kind === "purchase" ? record.supplier : kind === "sale" ? record.customer : "";
  const head = who ? `${who} 的这笔${noun}` : `这笔${noun}`;
  const question = `删除 ${formatDate(record.date)} ${head}（${detail}）？${note ? `\n${note}` : ""}`;
  if (!confirm(question)) return;
  const key = listKey(kind);
  state = { ...state, [key]: state[key].filter((row) => row.id !== id) };
  const deletingEditedRecord = view.editing?.id === id;
  if (deletingEditedRecord) view.editing = null;
  const saved = saveState(state);
  view.flashId = null;
  setMessage(
    saved ? "已删除。库存和账目已经重算。" : "页面上已删除，但浏览器没能存下来。先别刷新。",
    saved ? "info" : "bad",
    { keepForm: !deletingEditedRecord },
  );
}

function startEdit(type, id) {
  if (type !== "purchase" && type !== "sale" && type !== "loss") return;
  const list = recordsFor(type);
  if (!list.some((row) => row.id === id)) return;
  view.tab = tabForEditing(type);
  view.editing = { type, id };
  view.form = null;
  view.message = "";
  view.flashId = null;
  render();
  const formCard = app.querySelector(".editing-form");
  formCard?.focus({ preventScroll: true });
  formCard?.scrollIntoView({ block: "start" });
}

function loadSample() {
  if (hasLedgerRecords() && !confirm("看看示例会用样例账替换当前账本。还没备份的话，请先导出。要继续吗？")) return;
  state = sampleData();
  const saved = saveState(state);
  view.editing = null;
  view.form = null;
  view.range = { from: "", to: "" };
  view.filters = {};
  view.statementCustomer = "";
  view.flashId = null;
  setDataMessage(
    saved ? "已填入示例账。里面有进货、卖货、一笔损耗，还有客户和供货人。这些是假数据，熟悉之后可以清空，再记自己的。" : "示例已经显示，但浏览器没能存下来。先别刷新。",
    saved ? "good" : "bad",
    { keepForm: false },
  );
}

function clearAll() {
  if (!hasLedgerRecords()) {
    setDataMessage("现在本来就是空的。", "info");
    return;
  }
  if (!confirmsClear(prompt("清空进货、卖货和损耗，无法撤销。客户、供货人和规格会保留。请输入「清空」确认。"))) return;
  const specs = state.specs.length ? state.specs : emptyState().specs;
  state = { ...emptyState(), specs, customers: state.customers, suppliers: state.suppliers };
  const saved = saveState(state);
  view.editing = null;
  view.form = null;
  view.range = { from: "", to: "" };
  view.filters = {};
  view.statementCustomer = "";
  view.flashId = null;
  setDataMessage(saved ? "已经清空。可以开始记自己的账了。" : "页面上已清空，但浏览器没能存下来。先别刷新。", saved ? "info" : "bad", { keepForm: false });
}

function exportBackup() {
  const now = new Date();
  const payload = {
    version: 2,
    exportedAt: now.toISOString(),
    purchases: state.purchases,
    sales: state.sales,
    losses: state.losses,
    specs: state.specs,
    customers: state.customers,
    suppliers: state.suppliers,
  };
  download(`${JSON.stringify(payload, null, 2)}\n`, "application/json", `螃蟹账本-${todayISO()}.json`);
  view.lastBackup = payload.exportedAt;
  const saved = saveLastBackup(view.lastBackup);
  setDataMessage(saved ? "已开始下载备份。" : "已开始下载备份，但备份日期没能存下。", saved ? "good" : "bad");
}

function download(content, type, filename) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function importBackup(file) {
  let text = "";
  try {
    text = await file.text();
  } catch {
    setDataMessage("这个文件读不了。", "bad");
    return;
  }
  const result = normalizeState(text);
  if (!result.ok) {
    setDataMessage(result.error, "bad");
    return;
  }
  if (hasLedgerRecords() && !confirm("导入会用文件里的账替换现在这个浏览器里的账。确定导入吗？")) return;
  state = result.data;
  const saved = saveState(state);
  view.editing = null;
  view.form = null;
  view.range = { from: "", to: "" };
  view.filters = {};
  view.statementCustomer = "";
  view.flashId = null;
  const count = `已导入 ${state.purchases.length} 笔进货、${state.sales.length} 笔卖货、${state.losses.length} 笔损耗。`;
  setDataMessage(saved ? count : `${count}不过浏览器没能存下来，先别刷新。`, saved ? "good" : "bad", { keepForm: false });
}

function addSpec(raw) {
  const spec = raw.trim();
  if (!spec) return;
  if (spec.length > 30) {
    setMessage("规格写短一点，30 个字以内就好认。", "bad");
    return;
  }
  const existed = state.specs.includes(spec);
  if (!existed) {
    const next = { ...state, specs: [...state.specs, spec] };
    if (!saveState(next)) {
      setMessage(`浏览器没能保存，未添加常用规格「${spec}」。`, "bad");
      return;
    }
    state = next;
  }
  const input = app.querySelector('#entry-form [name="spec"]');
  if (input) input.value = spec;
  setMessage(existed ? `规格栏已填上「${spec}」。` : `已加上常用规格「${spec}」。`, "good");
}

function removeSpec(spec) {
  const next = { ...state, specs: state.specs.filter((item) => item !== spec) };
  if (!saveState(next)) {
    setMessage(`浏览器没能保存，未删除常用规格「${spec}」。`, "bad");
    return;
  }
  state = next;
  setMessage(`已从常用规格去掉「${spec}」。已经记下的账还在。`, "info");
}

function fillField(name, value) {
  const input = app.querySelector(`#entry-form [name="${name}"]`);
  if (!input) return;
  input.value = value;
  updatePreview();
  input.focus();
}

function validate(kind, data) {
  if (!data.date) return "请选择日期。";
  if (!isIsoDate(data.date)) return "日期看不懂，请重新选一次。";
  if (kind !== "loss") {
    const who = kind === "purchase" ? data.supplier : data.customer;
    const whoLabel = kind === "purchase" ? "供货人" : "客户";
    if (!String(who ?? "").trim()) return `请填写${whoLabel}。`;
    if (String(who).trim().length > 40) return `${whoLabel}名字太长了，40 个字以内就好。`;
  }
  const spec = String(data.spec ?? "").trim();
  if (!spec) return "请填写规格，比如「公蟹4两」。";
  if (spec.length > 30) return "规格写短一点，30 个字以内就好认。";
  const quantity = parseNumber(data.quantity);
  if (quantity === null || roundQty(quantity) <= 0) return "数量要填大于 0 的斤数，保留到小数点后三位。";
  if (quantity > 1000000) return "数量太大了，请核对一下。";
  if (kind === "loss" && String(data.note ?? "").trim().length > 80) return "备注写短一点，80 个字以内就好。";
  const unitPrice = parseNumber(data.unitPrice);
  if (kind !== "loss" && (unitPrice === null || unitPrice < 0)) return "单价要填 0 或者更大的数字。";
  if (kind !== "loss" && unitPrice > 1000000) return "单价太大了，请核对一下。";
  if (kind === "sale" && data.payment !== "paid") {
    const typed = String(data.amountReceived ?? "").trim();
    const received = typed === "" ? 0 : parseNumber(typed);
    if (received === null || received < 0) return "已收金额要填 0 或者更大的数字。没收就填 0。";
    const total = lineTotal(roundQty(quantity), roundMoney(unitPrice));
    if (received - total > 0.001) return "已收金额不能超过本笔合计。收齐了就点「已收款」。";
  }
  return "";
}

function buildRecord(kind, data) {
  const quantity = parseNumber(data.quantity);
  const editingId = view.editing?.type === kind ? view.editing.id : "";
  const record = {
    id: editingId || crypto.randomUUID(),
    date: data.date,
    spec: data.spec.trim(),
    quantity: roundQty(quantity),
    unit: "斤",
  };
  if (kind === "loss") return { ...record, note: String(data.note ?? "").trim() };
  const unitPrice = parseNumber(data.unitPrice);
  const priced = { ...record, unitPrice: roundMoney(unitPrice) };
  if (kind === "purchase") return { ...priced, supplier: data.supplier.trim() };
  const total = lineTotal(priced.quantity, priced.unitPrice);
  const typed = String(data.amountReceived ?? "").trim();
  const received = data.payment === "paid" ? total : (typed === "" ? 0 : parseNumber(typed));
  return { ...priced, customer: data.customer.trim(), amountReceived: Math.round(received * 100) / 100 };
}

function restoreForm() {
  const form = app.querySelector("#entry-form");
  if (!form) return;
  const values = view.form || (view.editing && tabForEditing(view.editing.type) === view.tab
    ? valuesFromRecord(view.editing)
    : defaultValues());
  for (const [key, value] of Object.entries(values)) {
    const field = form.elements[key];
    if (!field) continue;
    field.value = value ?? "";
    if (field.type === "date") syncDateDisplay(field);
  }
  updatePreview();
}

function defaultValues() {
  return {
    date: todayISO(),
    supplier: "",
    customer: "",
    spec: "",
    quantity: "",
    unitPrice: "",
    payment: "unpaid",
    amountReceived: "",
    note: "",
  };
}

function valuesFromRecord(editing) {
  const list = recordsFor(editing.type);
  const record = list.find((row) => row.id === editing.id);
  if (!record) return defaultValues();
  const legacy = record.unit === "只";
  const total = editing.type === "loss" ? 0 : lineTotal(record.quantity, record.unitPrice);
  const paid = !legacy && editing.type === "sale" && Number(record.amountReceived) >= total;
  return {
    date: record.date,
    supplier: record.supplier || "",
    customer: record.customer || "",
    spec: record.spec,
    quantity: legacy ? "" : String(record.quantity),
    unitPrice: legacy || editing.type === "loss" ? "" : String(record.unitPrice),
    payment: paid ? "paid" : "unpaid",
    amountReceived: editing.type === "sale" ? String(record.amountReceived ?? 0) : "",
    note: record.note || "",
  };
}

function updatePreview() {
  const form = app.querySelector("#entry-form");
  if (!form) return;
  const data = Object.fromEntries(new FormData(form).entries());
  const quantity = parseNumber(data.quantity);
  const unitPrice = parseNumber(data.unitPrice);
  const total = quantity !== null && unitPrice !== null ? lineTotal(roundQty(quantity), roundMoney(unitPrice)) : 0;
  const totalEl = app.querySelector("#total-preview");
  if (view.tab === "inventory") {
    const spec = String(data.spec ?? "").trim();
    const cost = quantity !== null
      ? allocatedCost(state.purchases, spec, "斤", quantity)
      : 0;
    if (totalEl) totalEl.textContent = formatMoney(cost);
  } else if (totalEl) {
    totalEl.textContent = formatMoney(total);
  }
  const amount = form.elements.amountReceived;
  if (amount && view.tab !== "inventory") {
    const paid = data.payment === "paid";
    amount.readOnly = paid;
    if (paid) amount.value = String(total);
  }
  const hint = app.querySelector("#stock-hint");
  if (hint) paintStockHint(hint, data, quantity, view.tab === "inventory" ? "损耗" : "卖掉");
}

function paintStockHint(hint, data, quantity, verb) {
  const spec = String(data.spec ?? "").trim();
  if (!spec || quantity === null) {
    hint.className = "hint";
    hint.textContent = verb === "损耗"
      ? "写好规格和数量后，这里会告诉你损耗之后还剩多少。"
      : "写好规格和数量后，这里会告诉你卖完还剩多少。";
    return;
  }
  const excludeSaleId = view.editing?.type === "sale" ? view.editing.id : undefined;
  const excludeLossId = view.editing?.type === "loss" ? view.editing.id : undefined;
  const have = availableStock(state.purchases, state.sales, spec, "斤", excludeSaleId, state.losses, excludeLossId);
  if (have === null || !Number.isFinite(quantity)) return;
  const remaining = roundQty(have - quantity);
  if (remaining < 0) {
    hint.className = "hint warn";
    const tail = verb === "损耗" ? "可以照记。" : "可以照记，但请核对是不是漏了进货。";
    hint.textContent = `现在有 ${formatQty(have)} 斤。这笔${verb} ${formatQty(quantity)} 斤后，会变成 ${formatQty(remaining)} 斤。${tail}`;
    return;
  }
  hint.className = "hint ok";
  hint.textContent = `现在有 ${formatQty(have)} 斤。这笔${verb}之后还剩 ${formatQty(remaining)} 斤。`;
}

function rememberForm() {
  const form = app.querySelector("#entry-form");
  view.form = form ? Object.fromEntries(new FormData(form).entries()) : null;
}

function setDataMessage(text, tone, { keepForm = true } = {}) {
  view.dataMessage = text;
  view.dataMessageTone = tone;
  view.flashId = null;
  setMessage("", "info", { keepForm });
  app.querySelector(".data-section .status")?.scrollIntoView({ block: "nearest" });
}

function setMessage(text, tone = "info", { keepForm = true } = {}) {
  if (keepForm) rememberForm();
  else view.form = null;
  view.message = text;
  view.messageTone = tone;
  render();
}

function showFormError(text) {
  const error = app.querySelector("#form-error");
  if (!error) return;
  error.hidden = false;
  error.textContent = text;
}

function clearFormError() {
  const error = app.querySelector("#form-error");
  if (!error) return;
  error.hidden = true;
  error.textContent = "";
}

function stockOf(purchases, sales, spec, unit) {
  return availableStock(purchases, sales, spec, unit, undefined, state.losses) ?? 0;
}

function hasLedgerRecords() {
  return state.purchases.length + state.sales.length + state.losses.length > 0;
}

function recordsFor(kind) {
  switch (kind) {
    case "purchase":
      return state.purchases;
    case "sale":
      return state.sales;
    case "loss":
      return state.losses;
    default: {
      const unknown = kind;
      throw new Error(`未知记录: ${unknown}`);
    }
  }
}

function listKey(kind) {
  switch (kind) {
    case "purchase":
      return "purchases";
    case "sale":
      return "sales";
    case "loss":
      return "losses";
    default: {
      const unknown = kind;
      throw new Error(`未知记录: ${unknown}`);
    }
  }
}

function labelFor(kind) {
  switch (kind) {
    case "purchase":
      return "进货";
    case "sale":
      return "卖货";
    case "loss":
      return "损耗";
    default: {
      const unknown = kind;
      throw new Error(`未知记录: ${unknown}`);
    }
  }
}

function tabForEditing(type) {
  switch (type) {
    case "purchase":
      return "purchase";
    case "sale":
      return "sale";
    case "loss":
      return "inventory";
    default: {
      const unknown = type;
      throw new Error(`未知记录: ${unknown}`);
    }
  }
}

function kindForTab(tab) {
  switch (tab) {
    case "purchase":
      return "purchase";
    case "sale":
      return "sale";
    case "inventory":
      return "loss";
    case "accounts":
      throw new Error("账目页没有记账表单");
    default: {
      const unknown = tab;
      throw new Error(`未知分页: ${unknown}`);
    }
  }
}

function sumTotals(records) {
  const cents = records.reduce((sum, record) => sum + Math.round(lineTotal(record.quantity, record.unitPrice) * 100), 0);
  return cents / 100;
}

function byRecent(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

function parseNumber(raw) {
  const text = String(raw ?? "").trim().replace(/，/g, ".").replace(/,/g, "");
  if (!/^\d+(\.\d*)?$/.test(text)) return null;
  return Number(text.endsWith(".") ? text.slice(0, -1) : text);
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function cssEscape(value) {
  if (window.CSS?.escape) return CSS.escape(value);
  return String(value).replace(/"/g, '\\"');
}
