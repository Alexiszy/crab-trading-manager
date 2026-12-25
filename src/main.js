import { formatDate, formatMoney, formatQty, todayISO } from "./format.js";
import {
  allocatedCost,
  byRecent,
  computeAccounts,
  customerStatement,
  filterRecords,
  ledgerCsvFile,
  emptyState,
  lineTotal,
  JIN,
  isIsoDate,
  isLegacyCount,
  isWeighed,
  inventorySummary,
  monthlyStats,
  newId,
  normalizeState,
  replaceRecord,
  roundMoney,
  roundQty,
  sampleData,
  stockChange,
  sumMoney,
  withLossCosts,
} from "./ledger.js";
import {
  confirmsClear,
  loadCorruptRaw,
  loadLastBackup,
  loadRaw,
  saveCorruptRaw,
  saveLastBackup,
  saveState,
} from "./store.js";

let notify = () => {};

export function mount(render) {
  notify = render;
  refresh();
}

const view = {
  tab: "purchase",
  accountsView: "profit",
  editing: null,
  confirm: null,
  form: null,
  range: { from: "", to: "" },
  filters: {},
  statementCustomer: "",
  statementDraft: "",
  ledgerRevision: 0,
  message: "",
  messageTone: "info",
  flashId: null,
  lastBackup: loadLastBackup(),
  corruptRaw: loadCorruptRaw(),
  quarantinePending: false,
};

let state = boot();

function boot() {
  const raw = loadRaw();
  if (raw === null) return emptyState();
  const result = readLedger(raw);
  if (!result.ok) {
    view.corruptRaw = raw;
    view.quarantinePending = !saveCorruptRaw(raw);
    view.message = "本地账本读不出来，暂时打开了空白账本。请到「数据」下载原始损坏数据，也可以用「导入备份」恢复账本。";
    view.messageTone = "bad";
    return emptyState();
  }
  return result.data;
}

function readLedger(raw) {
  try {
    return normalizeState(raw);
  } catch {
    return { ok: false, error: "账本数据格式异常，无法读取。" };
  }
}

function buildModel() {
  const legacyFilter = view.filters.legacy ?? {};
  const legacyLists = ["purchase", "sale", "loss"].map((kind) => ({
    kind,
    records: recordsFor(kind).filter(isLegacyCount),
  }));
  const model = {
    tab: view.tab,
    ledgerRevision: view.ledgerRevision,
    error: view.error,
    clear: view.clear,
    confirm: view.confirm,
    specDraft: view.specDraft ?? "",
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
    hasCorruptData: view.corruptRaw !== null,
    quarantinePending: view.quarantinePending,
    dataMessage: view.dataMessage,
    dataMessageTone: view.dataMessageTone,
    editRecord: view.editing && recordsFor(view.editing.type).find((row) => row.id === view.editing.id),
    legacyFilter,
    legacyCount: legacyLists.reduce((count, { records }) => count + records.length, 0),
    legacyRecords: legacyLists.flatMap(({ kind, records }) =>
      filterRecords(records, legacyFilter).map((record) => ({ kind, label: labelFor(kind), record })),
    ),
  };

  if (model.tab !== "accounts" && model.tab !== "stats") {
    view.form ??= view.editing ? valuesFromRecord(view.editing) : defaultValues();
    model.form = view.form;
    model.preview = preview(model.form);
    model.filter = view.filters[kindForTab(model.tab)] ?? {};
  }

  switch (model.tab) {
    case "purchase":
      model.purchases = filterRecords(state.purchases.filter(isWeighed), model.filter).sort(byRecent);
      model.purchaseTotal = sumTotals(model.purchases);
      break;
    case "sale":
      model.sales = filterRecords(state.sales.filter(isWeighed), model.filter).sort(byRecent);
      model.saleTotal = sumTotals(model.sales);
      break;
    case "inventory":
      model.inventory = inventorySummary(state.purchases, state.sales, state.losses);
      model.losses = withLossCosts(
        state.purchases,
        filterRecords(state.losses.filter(isWeighed), model.filter).sort(byRecent),
      );
      break;
    case "stats":
      model.months = monthlyStats(state.purchases, state.sales, state.losses);
      break;
    case "accounts":
      model.accounts = computeAccounts(state.purchases, state.sales, model.range, state.losses);
      if (model.accountsView === "statement") {
        model.statementDraft = view.statementDraft;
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

function refresh() {
  notify(buildModel());
}

function setAccountsView(next) {
  if (view.accountsView === "statement") view.statementCustomer = view.statementDraft;
  view.accountsView = next;
  view.message = "";
  refresh();
}

function exportCsv(kind) {
  const label = labelFor(kind);
  const accounts = view.tab === "accounts";
  const filter = accounts ? view.range : view.filters[kind] ?? {};
  const legacyFilter = view.filters.legacy ?? {};
  const filters = [[accounts ? "账目" : `${label}记录`, filter]];
  if (recordsFor(kind).some(isLegacyCount)) filters.push(["待补录旧记录", legacyFilter]);

  const scopes = [];
  let filtered = false;
  for (const [source, { query, from, to }] of filters) {
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) {
      setDataMessage(`${source}的筛选日期无效，请重新选择后再导出。`, "bad");
      return;
    }
    if (from && to && from > to) {
      setDataMessage(`${source}的开始日期不能晚于结束日期，请调整后再导出。`, "bad");
      return;
    }
    const parts = [];
    if (query?.trim()) parts.push(`关键词「${query.trim()}」`);
    if (from) parts.push(`从${formatDate(from)}`);
    if (to) parts.push(`到${formatDate(to)}`);
    if (parts.length) filtered = true;
    scopes.push(`${source}（${parts.join("，") || "全部"}）`);
  }

  const { content, count } = ledgerCsvFile(state, kind, filter, legacyFilter);
  download(content, "text/csv;charset=utf-8", `${label}-${todayISO()}.csv`);
  const summary = filtered
    ? `已按当前筛选条件导出 ${count} 笔${label}。适用范围为${scopes.join("、")}。`
    : `已导出全部 ${count} 笔${label}。`;
  setDataMessage(summary, "good");
}

function filterList(kind, changes) {
  view.filters[kind] = { ...view.filters[kind], ...changes };
  view.flashId = null;
  refresh();
}

function selectCustomer(customer) {
  view.statementDraft = customer;
  refresh();
}

function setRange(range, customer) {
  view.range = range;
  if (customer !== undefined) view.statementCustomer = customer;
  setMessage("");
}

function cancelEdit() {
  view.editing = null;
  setMessage("已取消修改。", "info", { keepForm: false });
}

function changeField(name, value) {
  view.form = { ...view.form, [name]: value };
  if (name === "payment" && value === "unpaid") view.form.amountReceived = "";
  view.error = "";
  refresh();
}

function setTab(tab) {
  if (tab !== "purchase" && tab !== "sale" && tab !== "inventory" && tab !== "accounts" && tab !== "stats") return;
  if (tab === view.tab) return;
  view.tab = tab;
  view.dataMessage = "";
  view.error = "";
  view.form = null;
  view.flashId = null;
  if (view.editing && tabForEditing(view.editing.type) !== tab) view.editing = null;
  view.message = "";
  refresh();
}

function saveEntry() {
  const data = view.form;
  const kind = kindForTab(view.tab);
  const error = validate(kind, data);
  if (error) {
    view.error = error;
    refresh();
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

function requestConfirm(options) {
  view.confirm = options;
  refresh();
}

function cancelConfirm() {
  view.confirm = null;
  refresh();
}

function acceptConfirm() {
  if (!view.confirm) return;
  const { onConfirm } = view.confirm;
  view.confirm = null;
  onConfirm();
}

function confirmStock(message, onConfirm) {
  requestConfirm({ title: "库存不足", message, confirmLabel: "仍要保存", onConfirm });
}

function savePurchase(record) {
  const wasEditing = view.editing?.type === "purchase";
  const next = replaceRecord(state.purchases, record);
  const previous = wasEditing ? state.purchases.find((row) => row.id === record.id) : null;
  // When the spec changes, only the original spec can lose stock.
  const { spec, unit } = previous && isWeighed(previous) ? previous : record;
  const change = stockChange(state, { ...state, purchases: next }, spec);
  const save = () => commitRecords("purchases", next, record, wasEditing ? "已保存修改。" : "已记下这笔进货。");
  if (!change?.warn) return save();
  confirmStock(`这样记完，「${spec} / ${unit}」的库存会变成 ${formatQty(change.after)}。仍要保存吗？`, save);
}

export function saveSale(record) {
  const wasEditing = view.editing?.type === "sale";
  const change = draftChange("sale", record);
  const next = replaceRecord(state.sales, record);
  const save = () => commitRecords("sales", next, record, wasEditing ? "已保存修改。" : "已记下这笔卖货。");
  if (!change?.warn) return save();
  confirmStock(`按目前库存，这笔卖出会让「${record.spec} / ${record.unit}」变成 ${formatQty(change.after)}。请先核对有没有漏记进货。仍要保存吗？`, save);
}

function saveLoss(record) {
  const wasEditing = view.editing?.type === "loss";
  const change = draftChange("loss", record);
  const next = replaceRecord(state.losses, record);
  const save = () => commitRecords("losses", next, record, wasEditing ? "已保存修改。" : "已记下这笔损耗。");
  if (!change?.warn) return save();
  confirmStock(`按目前库存，这笔损耗会让「${record.spec} / ${record.unit}」变成 ${formatQty(change.after)}。仍要保存吗？`, save);
}

/** The only writer of `state`. Returns false when the browser could not store it. */
function commitState(next, { keepOnFailure = true } = {}) {
  // A smaller replacement might fit even when copying the original hit the quota.
  if (view.quarantinePending) view.quarantinePending = !saveCorruptRaw(view.corruptRaw);
  const saved = !view.quarantinePending && saveState(next);
  if (saved || keepOnFailure) state = next;
  return saved;
}

function replaceLedger(next) {
  const saved = commitState(next);
  view.editing = null;
  view.error = "";
  view.form = null;
  view.specDraft = "";
  view.range = { from: "", to: "" };
  view.filters = {};
  view.statementCustomer = "";
  view.statementDraft = "";
  view.ledgerRevision += 1;
  view.flashId = null;
  return saved;
}

function commitRecords(key, next, record, message) {
  const customers = record.customer && !state.customers.includes(record.customer)
    ? [...state.customers, record.customer]
    : state.customers;
  const suppliers = record.supplier && !state.suppliers.includes(record.supplier)
    ? [...state.suppliers, record.supplier]
    : state.suppliers;
  const saved = commitState({
    ...state,
    [key]: next,
    specs: state.specs.includes(record.spec) ? state.specs : [...state.specs, record.spec],
    customers,
    suppliers,
  });
  view.editing = null;
  view.error = "";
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
    const change = stockChange(state, { ...state, purchases: next }, record.spec);
    if (change?.warn) note = `删掉之后，「${record.spec}」会变成 ${formatQty(change.after)} ${record.unit}。`;
  }
  const noun = labelFor(kind);
  const detail = kind === "loss"
    ? `${record.spec} ${formatQty(record.quantity)}${record.unit}${record.note ? `，${record.note}` : ""}`
    : `${record.spec} ${formatQty(record.quantity)}${record.unit}，${formatMoney(lineTotal(record.quantity, record.unitPrice))}`;
  const who = kind === "purchase" ? record.supplier : kind === "sale" ? record.customer : "";
  const head = who ? `${who} 的这笔${noun}` : `这笔${noun}`;
  const question = `删除 ${formatDate(record.date)} ${head}（${detail}）？${note ? `\n${note}` : ""}`;
  requestConfirm({
    title: `删除${noun}记录`,
    message: question,
    confirmLabel: "确认删除",
    onConfirm: () => deleteRecord(kind, id),
  });
}

function deleteRecord(kind, id) {
  const key = listKey(kind);
  const saved = commitState({ ...state, [key]: state[key].filter((row) => row.id !== id) });
  const deletingEditedRecord = view.editing?.id === id;
  if (deletingEditedRecord) view.editing = null;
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
  view.error = "";
  view.form = null;
  view.message = "";
  view.flashId = null;
  refresh();
}

function loadSample() {
  if (!hasLedgerRecords()) return applySample();
  requestConfirm({
    title: "载入示例账",
    message: "看看示例会用样例账替换当前账本。还没备份的话，请先导出。要继续吗？",
    confirmLabel: "载入示例",
    onConfirm: applySample,
  });
}

function applySample() {
  const saved = replaceLedger(sampleData());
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
  view.clear = { value: "", error: "" };
  refresh();
}

function cancelClear() {
  view.clear = null;
  refresh();
}

function typeClear(value) {
  view.clear = { value, error: "" };
  refresh();
}

function submitClear() {
  if (!view.clear) return;
  if (!confirmsClear(view.clear.value)) {
    view.clear = { ...view.clear, error: "没有清空。请输入「清空」两个字再确认。" };
    refresh();
    return;
  }
  view.clear = null;
  clearLedger();
}

function clearLedger() {
  const specs = state.specs.length ? state.specs : emptyState().specs;
  const saved = replaceLedger({ ...emptyState(), specs, customers: state.customers, suppliers: state.suppliers });
  setDataMessage(saved ? "已经清空。可以开始记自己的账了。" : "页面上已清空，但浏览器没能存下来。先别刷新。", saved ? "info" : "bad", { keepForm: false });
}

function exportCorruptRaw() {
  if (view.corruptRaw === null) return;
  download(view.corruptRaw, "text/plain;charset=utf-8", `螃蟹账本-原始损坏数据-${todayISO()}.txt`);
  setDataMessage("已开始下载原始损坏数据。", "info");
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
  const result = readLedger(text);
  if (!result.ok) {
    setDataMessage(result.error, "bad");
    return;
  }
  if (view.confirm || view.clear) {
    setDataMessage("还有操作等待确认。请先处理弹窗，再重新导入备份。", "bad");
    return;
  }
  if (!hasLedgerRecords()) return applyBackup(result.data);
  requestConfirm({
    title: "导入备份",
    message: "导入会用文件里的账替换现在这个浏览器里的账。确定导入吗？",
    confirmLabel: "确认导入",
    onConfirm: () => applyBackup(result.data),
  });
}

function applyBackup(data) {
  const saved = replaceLedger(data);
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
    if (!commitState({ ...state, specs: [...state.specs, spec] }, { keepOnFailure: false })) {
      setMessage(`浏览器没能保存，未添加常用规格「${spec}」。`, "bad");
      return;
    }
  }
  view.specDraft = "";
  view.error = "";
  view.form = { ...view.form, spec };
  setMessage(existed ? `规格栏已填上「${spec}」。` : `已加上常用规格「${spec}」。`, "good");
}

function removeSpec(spec) {
  if (!commitState({ ...state, specs: state.specs.filter((item) => item !== spec) }, { keepOnFailure: false })) {
    setMessage(`浏览器没能保存，未删除常用规格「${spec}」。`, "bad");
    return;
  }
  setMessage(`已从常用规格去掉「${spec}」。已经记下的账还在。`, "info");
}

function typeSpec(value) {
  view.specDraft = value;
  refresh();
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
    id: editingId || newId(),
    date: data.date,
    spec: data.spec.trim(),
    quantity: roundQty(quantity),
    unit: JIN,
  };
  if (kind === "loss") return { ...record, note: String(data.note ?? "").trim() };
  const unitPrice = parseNumber(data.unitPrice);
  const priced = { ...record, unitPrice: roundMoney(unitPrice) };
  if (kind === "purchase") return { ...priced, supplier: data.supplier.trim() };
  const total = lineTotal(priced.quantity, priced.unitPrice);
  const typed = String(data.amountReceived ?? "").trim();
  const received = data.payment === "paid" ? total : (typed === "" ? 0 : parseNumber(typed));
  return { ...priced, customer: data.customer.trim(), amountReceived: roundMoney(received) };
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
  const legacy = isLegacyCount(record);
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

function preview(data) {
  const quantity = parseNumber(data.quantity);
  const unitPrice = parseNumber(data.unitPrice);
  const total = quantity !== null && unitPrice !== null ? lineTotal(roundQty(quantity), roundMoney(unitPrice)) : 0;
  const spec = data.spec.trim();
  const loss = view.tab === "inventory";
  return {
    total: loss ? (quantity === null ? 0 : allocatedCost(state.purchases, spec, JIN, quantity)) : total,
    hint: view.tab === "purchase" ? null : stockHint(spec, quantity, loss ? "损耗" : "卖掉"),
  };
}

function stockHint(spec, quantity, verb) {
  const hint = {};
  if (!spec || quantity === null) {
    hint.className = "hint";
    hint.textContent = verb === "损耗"
      ? "写好规格和数量后，这里会告诉你损耗之后还剩多少。"
      : "写好规格和数量后，这里会告诉你卖完还剩多少。";
    return hint;
  }
  const kind = verb === "损耗" ? "loss" : "sale";
  const editingId = view.editing?.type === kind ? view.editing.id : undefined;
  const change = draftChange(kind, { id: editingId, spec, unit: JIN, quantity });
  if (!change) return;
  const { before: have, after: remaining } = change;
  if (remaining < 0) {
    hint.className = "hint warn";
    const tail = verb === "损耗" ? "可以照记。" : "可以照记，但请核对是不是漏了进货。";
    hint.textContent = `现在有 ${formatQty(have)} 斤。这笔${verb} ${formatQty(quantity)} 斤后，会变成 ${formatQty(remaining)} 斤。${tail}`;
    return hint;
  }
  hint.className = "hint ok";
  hint.textContent = `现在有 ${formatQty(have)} 斤。这笔${verb}之后还剩 ${formatQty(remaining)} 斤。`;
  return hint;
}

function setDataMessage(text, tone, { keepForm = true } = {}) {
  view.dataMessage = text;
  view.dataMessageTone = tone;
  view.flashId = null;
  setMessage("", "info", { keepForm });
}

function setMessage(text, tone = "info", { keepForm = true } = {}) {
  if (!keepForm) {
    view.error = "";
    view.form = null;
  }
  view.message = text;
  view.messageTone = tone;
  refresh();
}

function draftChange(kind, record) {
  const key = listKey(kind);
  const before = { ...state, [key]: state[key].filter((row) => row.id !== record.id) };
  return stockChange(before, { ...before, [key]: [...before[key], record] }, record.spec);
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
  return sumMoney(records.map((record) => lineTotal(record.quantity, record.unitPrice)));
}

function parseNumber(raw) {
  const text = String(raw ?? "").trim()
    .replace(/[０-９．，]+/g, (part) => part.normalize("NFKC"))
    .replace(/。/g, ".");
  // Validate grouping before removing commas so a typo like 12，5 cannot become 125.
  if (text.includes(",") && !/^\d{1,3}(?:,\d{3})+(?:\.\d*)?$/.test(text)) return null;
  const decimal = text.replace(/,/g, "");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(decimal)) return null;
  const value = Number(decimal);
  return Number.isFinite(value) ? value : null;
}

export const actions = {
  setTab, setAccountsView, filterList, setRange, selectCustomer, changeField, saveEntry, startEdit, cancelEdit,
  removeRecord, typeSpec, addSpec, removeSpec, loadSample, exportBackup, exportCorruptRaw, importBackup, exportCsv,
  clearAll, cancelClear, typeClear, submitClear,
  acceptConfirm, cancelConfirm,
};
