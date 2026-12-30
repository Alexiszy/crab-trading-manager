import { formatDate, formatMoney, formatQty, todayISO } from "./format.js";
import {
  addContact,
  addSavedSpec,
  amountOwed,
  amountPayable,
  createCostBasis,
  hasContactHistory,
  paidOf,
  removeContact,
  removeSavedSpec,
  renameContact,
  settleRecord,
  statementCustomers,
  toCents,
  byRecent,
  computeAccounts,
  customerStatement,
  draftStockBase,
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
  backupReminder,
  browserStorage,
  browserWriteLock,
  confirmsClear,
  LAST_BACKUP_KEY,
  STORAGE_KEY,
  loadCorruptRaw,
  loadBackupInfo,
  loadRaw,
  markMigrated,
  migrationSource,
  saveCorruptRaw,
  saveLastBackup,
  saveState,
} from "./store.js";

import { copyText, statementText } from "./statement.js";

const EMPTY_FILTER = Object.freeze({});
const PAGE_SIZE = 50;
const UNDO_MS = 8000;

// Each selector keeps one result, keyed by immutable arrays, filter objects and scalar inputs.
function memo(select) {
  let previous;
  let result;
  return (...args) => {
    if (!previous || previous.length !== args.length || args.some((arg, i) => arg !== previous[i])) {
      result = select(...args);
      previous = args;
    }
    return result;
  };
}

function readLedger(raw) {
  try {
    const data = JSON.parse(raw);
    const result = normalizeState(data);
    if (result.ok) {
      result.lastModified = typeof data.lastModified === "string" && Number.isFinite(Date.parse(data.lastModified))
        ? data.lastModified : null;
      result.lastPayment = data.lastPayment === "paid" ? "paid" : "unpaid";
    }
    return result;
  } catch {
    return { ok: false, error: "账本数据格式异常，无法读取。" };
  }
}

export function createLedgerStore({
  storage = browserStorage(),
  desktop = globalThis.crabDesktop,
  events = globalThis.window,
  writeLock = !desktop && globalThis.window?.document ? browserWriteLock : null,
} = {}) {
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
    backupStatus: null,
    ledgerRevision: 0,
    message: "",
    messageTone: "info",
    flashId: null,
    corruptRaw: desktop ? null : loadCorruptRaw(storage),
    quarantinePending: false,
    visibleLimit: PAGE_SIZE,
    metric: "profit",
    costMethod: "all",
    lastPayment: "unpaid",
    lastModified: null,
    unsaved: false,
    conflict: false,
    readError: false,
    missing: false,
    saving: false,
  };

  const listeners = new Set();
  let expectedRaw = null;
  let migrating = false;
  let directory = "desktop";
  let storageChanged = false;
  let lockUnavailable = false;
  let undo;
  let undoTimer;
  let state = boot();
  const backupKey = desktop ? LAST_BACKUP_KEY + ":" + directory : LAST_BACKUP_KEY;
  let backup = loadBackupInfo(storage, backupKey);

  function protectCorrupt(raw) {
    if (!desktop) return saveCorruptRaw(raw, storage);
    // A damaged migration source is already preserved in the legacy store.
    if (expectedRaw === null) return true;
    try {
      return desktop.preserveLedger(raw) === true;
    } catch {
      return false;
    }
  }

  function boot() {
    let raw;
    try {
      const info = desktop?.storageInfo?.();
      directory = info?.id ?? directory;
      expectedRaw = loadRaw(storage, desktop);
      raw = expectedRaw;
      if (desktop && raw === null) {
        const source = migrationSource(storage, info?.hasBackups, directory);
        if (source.missing) {
          view.missing = true;
          return emptyState();
        }
        raw = source.raw;
        migrating = raw !== null;
      } else if (desktop) {
        // Also remember files created by builds that predate the marker.
        markMigrated(storage, directory);
      }
    } catch {
      view.readError = true;
      return emptyState();
    }
    if (raw === null) return emptyState();
    const result = readLedger(raw);
    if (!result.ok) {
      migrating = false;
      view.corruptRaw = raw;
      view.quarantinePending = !protectCorrupt(raw);
      view.message = "本地账本读不出来，暂时打开了空白账本。请到「数据」下载原始损坏数据，也可以用「导入备份」恢复账本。";
      view.messageTone = "bad";
      return emptyState();
    }
    view.lastModified = result.lastModified;
    view.lastPayment = result.lastPayment;
    return result.data;
  }

  const costs = memo(createCostBasis);
  const inventory = memo(inventorySummary);
  const months = memo(monthlyStats);
  const accounts = memo(computeAccounts);
  const statement = memo(customerStatement);
  const customerNames = memo(statementCustomers);
  const editRecord = memo((records, id) => records.find(row => row.id === id));
  const filtered = () => memo((records, filter) => filterRecords(records.filter(isWeighed), filter).sort(byRecent));
  const purchases = filtered();
  const sales = filtered();
  const losses = filtered();
  const purchaseTotal = memo(sumTotals);
  const saleTotal = memo(sumTotals);
  const purchaseOwed = memo((rows) => sumMoney(rows.map(amountPayable)));
  const saleOwed = memo((rows) => sumMoney(rows.map(amountOwed)));
  const statsSummary = memo((rows) => ({
    profit: sumMoney(rows.map((row) => row.profit)),
    revenue: sumMoney(rows.map((row) => row.revenue)),
    cost: sumMoney(rows.map((row) => row.cost)),
    sold: roundQty(rows.reduce((sum, row) => sum + row.sold, 0)),
    purchased: roundQty(rows.reduce((sum, row) => sum + row.purchased, 0)),
  }));
  const lossCosts = memo(withLossCosts);
  const legacy = memo((book, filter) => {
    let count = 0;
    const rows = ["purchase", "sale", "loss"].flatMap(kind => {
      const list = book[listKey(kind)].filter(isLegacyCount);
      count += list.length;
      return filterRecords(list, filter).map(record => ({ kind, label: labelFor(kind), record }));
    });
    return { legacyCount: count, legacyRecords: rows };
  });
  const stockBase = memo(draftStockBase);
  const basis = () => costs(state.purchases, state.sales, state.losses, view.costMethod);

  function buildModel() {
    const legacyFilter = view.filters.legacy ?? EMPTY_FILTER;
    const versioned = backup?.modified !== undefined;
    const changed = versioned && backup.modified !== view.lastModified;
    const model = {
      visibleLimit: view.visibleLimit,
      costMethod: view.costMethod,
      metric: view.metric,
      lastModified: view.lastModified,
      backupReminder: changed ? "上次备份后有新改动" :
        backupReminder(versioned ? null : view.lastModified, backup?.date, hasLedgerRecords()),
      unsaved: view.unsaved,
      conflict: view.conflict,
      readError: view.readError,
      missing: view.missing,
      saving: view.saving,
      canUndo: !!undo,
      canExportPdf: !!desktop?.exportStatementPdf,
      statementStatus: view.statementStatus,
      contact: view.contact,
      repayment: view.repayment,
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
      lastBackup: backup ? todayISO(new Date(backup.date)) : null,
      hasCorruptData: view.corruptRaw !== null,
      quarantinePending: view.quarantinePending,
      dataMessage: view.dataMessage,
      dataMessageTone: view.dataMessageTone,
      backupStatus: view.backupStatus,
      editRecord: view.editing && editRecord(recordsFor(view.editing.type), view.editing.id),
      legacyFilter,
      ...legacy(state, legacyFilter),
    };

    if (model.tab !== "accounts" && model.tab !== "stats") {
      view.form ??= view.editing ? valuesFromRecord(view.editing) : defaultValues();
      model.form = view.form;
      model.preview = preview(model.form);
      model.filter = view.filters[kindForTab(model.tab)] ?? EMPTY_FILTER;
    }

    switch (model.tab) {
      case "purchase":
        model.purchases = purchases(state.purchases, model.filter);
        model.purchaseTotal = purchaseTotal(model.purchases);
        model.purchaseOwed = purchaseOwed(model.purchases);
        model.purchasePaid = sumMoney([model.purchaseTotal, -model.purchaseOwed]);
        break;
      case "sale":
        model.sales = sales(state.sales, model.filter);
        model.saleTotal = saleTotal(model.sales);
        model.saleOwed = saleOwed(model.sales);
        model.saleReceived = sumMoney([model.saleTotal, -model.saleOwed]);
        break;
      case "inventory":
        model.inventory = inventory(state.purchases, state.sales, state.losses, basis());
        model.losses = lossCosts(state.purchases, losses(state.losses, model.filter), basis());
        break;
      case "stats":
        model.months = months(state.purchases, state.sales, state.losses, basis());
        model.statsSummary = statsSummary(model.months);
        break;
      case "accounts":
        model.accounts = accounts(state.purchases, state.sales, model.range, state.losses, basis());
        if (view.accountsView === "statement") {
          model.statementCustomers = customerNames(state);
          model.statementDraft = view.statementDraft;
          model.statementCustomer = model.statementCustomers.includes(view.statementCustomer) ? view.statementCustomer : "";
          model.statement = statement(state.sales, model.statementCustomer, model.range);
        }
        break;
    }
    return model;
  }

  if (migrating) {
    // Reserve this source before creating a file. A failed first save can be
    // retried in the same directory, never silently copied to a different one.
    const reserved = markMigrated(storage, "pending:" + directory);
    const saved = reserved && commitState(state);
    if (!reserved) view.readError = true;
    view.message = saved ? "已将原账本迁移到桌面版，原始数据仍保留。" :
      "迁移未完成，请先导出备份，检查本地存储权限、剩余空间和账本目录。";
    view.messageTone = saved ? "good" : "bad";
  }
  let snapshot = buildModel();

  function getSnapshot() {
    return snapshot;
  }

  function refresh() {
    snapshot = buildModel();
    for (const listener of listeners) listener();
  }

  function subscribe(listener) {
    if (!listeners.size) events?.addEventListener("storage", syncStorage);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) events?.removeEventListener("storage", syncStorage);
    };
  }

  function mount(render) {
    const unsubscribe = subscribe(() => render(snapshot));
    render(snapshot);
    return unsubscribe;
  }

  function showMore(all = false) {
    view.visibleLimit = all ? Infinity : view.visibleLimit + PAGE_SIZE;
    refresh();
  }

  function setMetric(metric) {
    if (!["profit", "sold", "revenue"].includes(metric)) return;
    view.metric = metric;
    refresh();
  }

  function setCostMethod(method) {
    if (!["all", "moving"].includes(method)) return;
    view.costMethod = method;
    refresh();
  }

  function setAccountsView(next) {
    if (view.accountsView === "statement") view.statementCustomer = view.statementDraft;
    view.accountsView = next;
    view.statementStatus = null;
    view.message = "";
    refresh();
  }

  function exportCsv(kind) {
    const label = labelFor(kind);
    const accounts = view.tab === "accounts";
    const filter = accounts ? view.range : view.filters[kind] ?? {};
    const legacyFilter = view.filters.legacy ?? {};
    const filters = [[accounts ? "账目" : `${label}记录`, filter]];
    if (!filter.owedOnly && recordsFor(kind).some(isLegacyCount)) filters.push(["待补录旧记录", legacyFilter]);

    const scopes = [];
    let filtered = false;
    for (const [source, { customer, query, from, to, owedOnly }] of filters) {
      if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) {
        setDataMessage(`${source}的筛选日期无效，请重新选择后再导出。`, "bad");
        return;
      }
      if (from && to && from > to) {
        setDataMessage(`${source}的开始日期不能晚于结束日期，请调整后再导出。`, "bad");
        return;
      }
      const parts = [];
      if (customer) parts.push(`仅客户「${customer}」`);
      if (owedOnly) parts.push("只看欠款");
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
    if (kind !== "legacy") view.visibleLimit = PAGE_SIZE;
    view.filters[kind] = { ...view.filters[kind], ...changes };
    view.flashId = null;
    refresh();
  }

  function selectCustomer(customer) {
    if (undo?.rename) undo.rename.statement = false;
    view.statementStatus = null;
    view.statementDraft = customer;
    view.statementCustomer = customer;
    refresh();
  }

  function setRange(range, customer) {
    view.statementStatus = null;
    view.range = range;
    if (customer !== undefined) view.statementCustomer = customer;
    setMessage("");
  }

  function cancelEdit() {
    if (undo?.rename) undo.rename.form = false;
    view.editing = null;
    setMessage("已取消修改。", "info", { keepForm: false });
  }

  function changeField(name, value) {
    view.form = { ...view.form, [name]: value };
    if (undo?.rename?.field === name) undo.rename.form = false;
    view.error = "";
    refresh();
  }

  function setTab(tab) {
    if (tab !== "purchase" && tab !== "sale" && tab !== "inventory" && tab !== "accounts" && tab !== "stats") return;
    if (tab === view.tab) return;
    if (undo?.rename) undo.rename.form = false;
    view.visibleLimit = PAGE_SIZE;
    view.statementStatus = null;
    view.tab = tab;
    view.dataMessage = "";
    if (view.backupStatus?.phase !== "pending") view.backupStatus = null;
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
    view.confirm?.onCancel?.();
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

  function saveSale(record) {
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

  function clearUndo() {
    clearTimeout(undoTimer);
    undo = null;
  }

  function rememberUndo(previous) {
    undo = { previous, expires: Date.now() + UNDO_MS };
    undoTimer = setTimeout(() => {
      clearUndo();
      refresh();
    }, UNDO_MS);
    undoTimer.unref?.();
  }

  function undoChange() {
    if (!undo || Date.now() >= undo.expires) {
      clearUndo();
      refresh();
      return;
    }
    const { previous, rename } = undo;
    const current = view.editing && valuesFromRecord(view.editing);
    const saved = replaceLedger(previous, { restoring: true });
    if (current) {
      // Rebase only fields that have not been edited since opening this row.
      const restored = valuesFromRecord(view.editing);
      const form = { ...view.form };
      for (const key of Object.keys(current)) {
        if (form[key] === current[key]) form[key] = restored[key];
      }
      view.form = form;
    }
    if (rename) {
      const { field, name, target } = rename;
      if (rename.form && view.form?.[field] === target) view.form = { ...view.form, [field]: name };
      if (rename.statement && view.statementCustomer === target) {
        view.statementCustomer = name;
        view.statementDraft = name;
      }
      if (rename.filter && view.filters.sale?.customer === target) {
        view.filters.sale = { ...view.filters.sale, customer: name };
      }
    }
    setMessage(saved ? "已撤销上一步。" : "已在页面撤销，但本地没能存下来。", saved ? "good" : "bad");
  }

  /** External updates are already on disk and must not echo back to other windows. */
  function commitState(next, { keepOnFailure = true, undoable = false, external = false } = {}) {
    if (external) {
      clearUndo();
      state = next;
      view.unsaved = false;
      return true;
    }
    if (view.quarantinePending) view.quarantinePending = !protectCorrupt(view.corruptRaw);
    // Consecutive commits within the same millisecond must have distinct backup versions.
    const now = Date.now();
    const previous = Date.parse(view.lastModified);
    const lastModified = new Date(previous >= now && previous - now < 60000 ? previous + 1 : now).toISOString();
    const raw = JSON.stringify({ ...next, lastModified, lastPayment: view.lastPayment });
    const result = !lockUnavailable && !view.readError && !view.conflict && !view.missing && !view.quarantinePending &&
      saveState(raw, expectedRaw, storage, desktop);
    const saved = result === true;
    if (result === "conflict") view.conflict = true;
    if (saved) {
      if (desktop && expectedRaw === null) markMigrated(storage, directory);
      expectedRaw = raw;
    }
    if (saved || keepOnFailure) {
      clearUndo();
      if (undoable) rememberUndo(state);
      view.statementStatus = null;
      view.lastModified = lastModified;
      view.unsaved = !saved;
      state = next;
    }
    return saved;
  }

  function replaceLedger(next, { restoring = false, ...options } = {}) {
    const saved = commitState(next, options);
    view.flashId = null;
    if (restoring) return saved;
    view.visibleLimit = PAGE_SIZE;
    view.confirm = null;
    view.clear = null;
    view.contact = null;
    view.repayment = null;
    view.statementStatus = null;
    view.editing = null;
    view.error = "";
    view.form = null;
    view.specDraft = "";
    view.range = { from: "", to: "" };
    view.filters = {};
    view.statementCustomer = "";
    view.statementDraft = "";
    view.ledgerRevision += 1;
    return saved;
  }

  function syncStorage(event) {
    if (desktop || (event.storageArea && event.storageArea !== storage)) return;
    if (event.key === backupKey || event.key === null) {
      backup = loadBackupInfo(storage, backupKey);
      refresh();
    }
    if (event.key === STORAGE_KEY || event.key === null) {
      if (view.saving) storageChanged = true;
      else syncLatest();
    }
  }

  function syncLatest(force = false) {
    let raw;
    try {
      raw = loadRaw(storage, desktop);
    } catch {
      view.readError = true;
      refresh();
      return;
    }
    if (!force && raw === expectedRaw) return;
    const result = raw === null ? { ok: true, data: emptyState() } : readLedger(raw);
    if (!result.ok) {
      view.corruptRaw = raw;
      view.quarantinePending = !protectCorrupt(raw);
      view.conflict = true;
      setMessage("其他窗口的账本读不出来，请先下载原始损坏数据。", "bad");
      return;
    }
    if (!force && (view.unsaved || view.editing || dialogOpen())) {
      view.conflict = true;
      refresh();
      return;
    }
    const editing = view.editing;
    // Entries created on this page may list fields in a different order from
    // the same normalized records read from storage.
    const original = editing && recordsFor(editing.type).find(r => r.id === editing.id);
    const latest = editing && result.data[listKey(editing.type)].find(r => r.id === editing.id);
    const unchanged = !editing || (original && latest && Object.keys(original).length === Object.keys(latest).length &&
      Object.keys(original).every(key => original[key] === latest[key]));
    const draft = unchanged && view.form;
    const specDraft = view.specDraft;
    expectedRaw = raw;
    view.conflict = false;
    view.readError = false;
    view.lastModified = result.lastModified ?? null;
    view.lastPayment = result.lastPayment ?? "unpaid";
    replaceLedger(result.data, { external: true });
    if (draft) {
      view.form = draft;
      view.editing = editing;
    }
    view.specDraft = specDraft;
    view.dataMessage = "";
    view.backupStatus = null;
    setMessage("已同步其他窗口的最新账本。");
  }

  function reloadLatest() {
    requestConfirm({
      title: "读取最新账本",
      message: "未保存的账目将被最新账本替换。页面备份只含已提交的账目，不含表单草稿。" +
        (view.editing ? "若正在编辑的记录已被改动或删除，草稿将被清除，请先下载草稿。" : ""),
      confirmLabel: "读取最新账本",
      onConfirm: () => syncLatest(true),
    });
  }

  function retryRead() {
    if (!view.readError) return;
    requestConfirm({
      title: "重新读取账本",
      message: "将重新加载页面。未保存的记录和草稿会丢失。请先下载需要保留的页面备份和草稿。",
      confirmLabel: "重新加载",
      onConfirm: () => window.location.reload(),
    });
  }

  function exportDraft() {
    if (!view.form) return;
    const kind = kindForTab(view.tab);
    const { date, supplier, customer, spec, quantity, unitPrice, payment, amountReceived, amountPaid, note } = view.form;
    const lines = [`${labelFor(kind)}草稿（未提交）`, date, supplier || customer, spec, `数量 ${quantity}`];
    if (kind !== "loss") {
      lines.push(`单价 ${unitPrice}`, payment === "paid" ? "已结清" :
        kind === "sale" ? `已收 ${amountReceived || "0"}` : `已付 ${amountPaid || "0"}`);
    }
    lines.push(`备注 ${note}`);
    download(lines.join("\n"), "text/plain;charset=utf-8", `螃蟹账本-未提交草稿-${todayISO()}.txt`);
  }

  function commitRecords(key, next, record, message) {
    const editing = !!view.editing;
    const previous = editing && recordsFor(view.editing.type).find(row => row.id === record.id);
    let book = state;
    if (record.customer && record.customer !== previous?.customer) book = addContact(book, "customer", record.customer);
    if (record.supplier && record.supplier !== previous?.supplier) book = addContact(book, "supplier", record.supplier);
    if (record.spec && record.spec !== previous?.spec) book = addSavedSpec(book, record.spec);
    if (!editing && key === "sales") view.lastPayment = view.form.payment;
    const saved = commitState({
      ...book,
      [key]: next,
    }, { undoable: editing });
    if (editing && next.length > view.visibleLimit) {
      const select = { purchases, sales, losses }[key];
      const rows = select(next, view.filters[view.editing.type] ?? EMPTY_FILTER);
      const index = rows.findIndex(row => row.id === record.id);
      if (index >= view.visibleLimit) view.visibleLimit = Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE;
    }
    view.editing = null;
    view.error = "";
    view.form = null;
    view.flashId = record.id;
    setMessage(saved ? message : "账记在页面上了，但浏览器没能存下来。先别刷新。", saved ? "good" : "bad", { keepForm: false });
  }

  function dialogOpen() {
    return !!(view.confirm || view.clear || view.contact || view.repayment);
  }

  function openRepayment(id) {
    const sale = state.sales.find(row => row.id === id);
    if (!sale || !isWeighed(sale) || view.editing?.id === id || amountOwed(sale) <= 0) return;
    view.repayment = { sale, owed: amountOwed(sale), value: "", error: "" };
    refresh();
  }

  function typeRepayment(value) {
    view.repayment = { ...view.repayment, value, error: "" };
    refresh();
  }

  function cancelRepayment() {
    view.repayment = null;
    refresh();
  }

  function submitRepayment() {
    if (!view.repayment) return;
    const { sale, owed, value } = view.repayment;
    const amount = parseNumber(value);
    if (amount === null || toCents(amount) <= 0 || roundMoney(amount) !== amount || toCents(amount) > toCents(owed)) {
      view.repayment = { ...view.repayment, error: `回款金额须大于 0，不超过 ${formatMoney(owed)}，最多两位小数。` };
      refresh();
      return;
    }
    view.repayment = null;
    settle("sale", sale.id, amount);
  }

  function settle(kind, id, amount) {
    if (!["sale", "purchase"].includes(kind) || view.editing?.id === id) return;
    const key = listKey(kind);
    const record = state[key].find(row => row.id === id);
    if (!record || !isWeighed(record)) return;
    const updated = settleRecord(kind, record, amount);
    if (!updated) return;
    const saved = commitState({ ...state, [key]: replaceRecord(state[key], updated) }, { undoable: true });
    view.flashId = id;
    const text = amount ? `已记回款 ${formatMoney(amount)}，还欠 ${formatMoney(amountOwed(updated))}。` :
      kind === "sale" ? "已收齐这笔货款。" : "已付清这笔货款。";
    setMessage(saved ? text : "页面已更新，但本地没能存下来。请导出备份。", saved ? "good" : "bad");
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
    const saved = commitState({ ...state, [key]: state[key].filter((row) => row.id !== id) }, { undoable: true });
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
    if (view.tab !== tabForEditing(type)) view.visibleLimit = PAGE_SIZE;
    if (undo?.rename) undo.rename.form = false;
    view.tab = tabForEditing(type);
    view.editing = { type, id };
    view.error = "";
    view.form = null;
    view.message = "";
    view.flashId = null;
    refresh();
  }

  function loadSample() {
    if (!hasUserData()) return applySample();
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
      ...state,
      exportedAt: now.toISOString(),
    };
    try {
      download(`${JSON.stringify(payload, null, 2)}\n`, "application/json", `螃蟹账本-${todayISO()}.json`);
    } catch {
      setDataMessage("无法开始下载备份，请重试。", "bad", { backupAction: "export" });
      return;
    }
    let current = false;
    try {
      current = !view.readError && !view.missing && !view.unsaved && !view.conflict && !view.quarantinePending &&
        !(view.corruptRaw !== null && (expectedRaw === null || view.corruptRaw === expectedRaw)) &&
        loadRaw(storage, desktop) === expectedRaw;
    } catch {
      view.readError = true;
    }
    if (!current) {
      setDataMessage("已开始下载当前页面的临时副本，不含未提交的表单草稿。未更新正式备份时间。", "info");
      return;
    }
    const saved = saveLastBackup(payload.exportedAt, storage, backupKey, view.lastModified);
    if (saved) backup = { date: payload.exportedAt, modified: view.lastModified };
    setDataMessage(saved ? "已开始下载备份。" : "已开始下载备份，但备份日期没能存下。", saved ? "good" : "bad",
      { backupAction: "export" });
  }

  function download(content, type, filename) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    try {
      link.click();
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
  }

  async function importBackup(file) {
    if (view.backupStatus?.phase === "pending") return;
    const pending = { action: "import", phase: "pending" };
    view.backupStatus = pending;
    view.dataMessage = "";
    refresh();
    const fail = (message) => setDataMessage(message, "bad", { backupAction: "import" });
    let text = "";
    try {
      text = await file.text();
    } catch {
      if (view.backupStatus === pending) fail("这个文件读不了。");
      return;
    }
    // A newer data operation may have superseded this file while it was being read.
    if (view.backupStatus !== pending) return;
    const result = readLedger(text);
    if (!result.ok) {
      fail(result.error);
      return;
    }
    if (dialogOpen() || view.saving) {
      fail("还有操作等待确认或保存。请处理完毕后重新导入备份。");
      return;
    }
    if (!hasUserData() && !view.missing) return writeAction(applyBackup)(result.data);
    requestConfirm({
      title: "导入备份",
      message: view.missing ? "当前目录没有主账本。确认用所选备份恢复到账本文件？" :
        "导入会用文件里的账替换当前账本。确定导入吗？",
      confirmLabel: "确认导入",
      onConfirm: () => applyBackup(result.data),
      onCancel: () => { view.backupStatus = null; },
    });
  }

  function applyBackup(data) {
    view.missing = false;
    const saved = replaceLedger(data);
    const count = `已导入 ${state.purchases.length} 笔进货、${state.sales.length} 笔卖货、${state.losses.length} 笔损耗。`;
    setDataMessage(saved ? count : `${count}不过浏览器没能存下来，先别刷新。`, saved ? "good" : "bad",
      { keepForm: false, backupAction: "import" });
  }

  function newDesktopLedger() {
    if (!view.missing) return;
    requestConfirm({
      title: "新建空账本",
      message: "将从空账本开始，当前页面的临时记录会被替换。若要恢复旧账，请取消并导入备份。",
      confirmLabel: "确认新建",
      onConfirm() {
        view.missing = false;
        const saved = replaceLedger(emptyState(), { keepOnFailure: false });
        view.missing = !saved;
        setMessage(saved ? "已在此目录新建空账本。" : "新建失败，请检查目录后重试。", saved ? "good" : "bad");
      },
    });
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
      if (!commitState(addSavedSpec(state, spec), { keepOnFailure: false })) {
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
    const next = removeSavedSpec(state, spec);
    if (next === state) return;
    if (!commitState(next, { keepOnFailure: false })) {
      setMessage(`浏览器没能保存，未删除常用规格「${spec}」。`, "bad");
      return;
    }
    setMessage(`已从常用规格去掉「${spec}」。已经记下的账还在。`, "info");
  }

  function moveSpec(spec, target) {
    const from = state.specs.indexOf(spec);
    const to = state.specs.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    const specs = [...state.specs];
    specs.splice(from, 1);
    specs.splice(to, 0, spec);
    if (!commitState({ ...state, specs }, { keepOnFailure: false })) {
      setMessage("未能保存，常用规格的顺序没有改动。", "bad");
      return;
    }
    setMessage(`「${spec}」已移到第 ${to + 1} 位。`, "good");
  }

  function typeSpec(value) {
    view.specDraft = value;
    refresh();
  }

  function openContact(field, name = "") {
    if (field !== "customer" && field !== "supplier") return;
    view.contact = { field, name, value: name, error: "" };
    refresh();
  }

  function cancelContact() {
    view.contact = null;
    refresh();
  }

  function typeContact(value) {
    const { name, field } = view.contact;
    const target = value.trim();
    const merge = !!name && target !== name && hasContactHistory(state, field, target);
    view.contact = { ...view.contact, value, merge, error: "" };
    refresh();
  }

  function submitContact() {
    if (!view.contact) return;
    const { field, name, value } = view.contact;
    const target = value.trim();
    if (!target || target.length > 40) {
      view.contact = { ...view.contact, error: "请输入 1 至 40 个字的名称。" };
      refresh();
      return;
    }
    const next = name ? renameContact(state, field, name, target) : addContact(state, field, target);
    if (next === state) {
      view.contact = { ...view.contact, error: "名单中已有这个名字。" };
      refresh();
      return;
    }
    const merged = hasContactHistory(state, field, target);
    if (!commitState(next, { keepOnFailure: false, undoable: !!name })) {
      view.contact = { ...view.contact, error: "本地没能保存，名单没有改动。" };
      refresh();
      return;
    }
    if (name) {
      const rename = {
        field, name, target,
        form: view.form?.[field] === name,
        statement: field === "customer" && view.statementCustomer === name,
        filter: field === "customer" && view.filters.sale?.customer === name,
      };
      undo.rename = rename;
      if (rename.form) view.form = { ...view.form, [field]: target };
      if (rename.filter) view.filters.sale = { ...view.filters.sale, customer: target };
      if (field === "customer") {
        if (view.statementCustomer === name) view.statementCustomer = target;
        if (view.statementDraft === name) view.statementDraft = target;
      }
    }
    view.contact = null;
    setMessage(name ? (merged ? "已合并名单和关联记录。" : "已同步更新名单和关联记录。") : "已加入常用名单。", "good");
  }

  function deleteContact(field, name) {
    const next = removeContact(state, field, name);
    if (next === state) return;
    requestConfirm({
      title: "从常用名单移除",
      message: `移除「${name}」？已经记下的账目会保留。`,
      confirmLabel: "移除",
      onConfirm() {
        const saved = commitState(next, { keepOnFailure: false, undoable: true });
        setMessage(saved ? "已从名单移除。历史账目保留。" : "未能保存，名单没有改动。", saved ? "good" : "bad");
      },
    });
  }

  function openStatement(customer) {
    if (undo?.rename) undo.rename.statement = false;
    view.statementCustomer = customer;
    view.statementDraft = customer;
    setAccountsView("statement");
  }

  function openCustomerSales(customer, owedOnly = false) {
    if (undo?.rename) undo.rename.filter = false;
    view.filters = {
      ...view.filters,
      sale: {
        customer,
        query: "",
        from: view.range.from,
        to: view.range.to,
        owedOnly,
      },
    };
    setTab("sale");
  }

  async function shareStatement(pdf = false) {
    const { statement: data, statementCustomer: name, range } = snapshot;
    if (!data || !name || snapshot.accounts.invalidRange) return;
    if (pdf && !desktop?.exportStatementPdf) return;
    const action = pdf ? "pdf" : "copy";
    const pending = { action, phase: "pending" };
    view.statementStatus = pending;
    refresh();
    let status;
    if (pdf) {
      try {
        const saved = await desktop.exportStatementPdf(name);
        status = saved ? { phase: "success", message: "对账单 PDF 已保存。" }
          : { phase: "cancelled", message: "已取消导出。" };
      } catch {
        status = { phase: "error", message: "PDF 导出失败，请重试或使用打印。", error: true };
      }
    } else {
      const text = statementText(name, range, data);
      status = await copyText(text).catch(() => false)
        ? { phase: "success", message: "已复制微信对账单，可以粘贴给客户。" }
        : { phase: "error", message: "无法自动复制，请选中下方文字手动复制。", text, error: true };
    }
    if (view.statementStatus === pending && snapshot.statement === data) {
      view.statementStatus = { action, ...status };
      refresh();
    }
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
    if (String(data.note ?? "").trim().length > 80) return "备注写短一点，80 个字以内就好。";
    const unitPrice = parseNumber(data.unitPrice);
    if (kind !== "loss" && (unitPrice === null || unitPrice < 0)) return "单价要填 0 或者更大的数字。";
    if (kind !== "loss" && unitPrice > 1000000) return "单价太大了，请核对一下。";
    if (kind !== "loss" && data.payment !== "paid") {
      const amount = paymentAmount(kind, data);
      const label = kind === "sale" ? "已收" : "已付";
      if (amount === null || amount < 0) return `${label}金额要填 0 或者更大的数字。`;
      const total = lineTotal(roundQty(quantity), roundMoney(unitPrice));
      if (toCents(amount) > toCents(total)) return `${label}金额不能超过本笔合计。`;
    }
    return "";
  }

  function paymentAmount(kind, data) {
    const typed = String((kind === "sale" ? data.amountReceived : data.amountPaid) ?? "").trim();
    return typed === "" ? 0 : parseNumber(typed);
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
      note: String(data.note ?? "").trim(),
    };
    if (kind === "loss") return record;
    const unitPrice = parseNumber(data.unitPrice);
    const priced = { ...record, unitPrice: roundMoney(unitPrice) };
    const total = lineTotal(priced.quantity, priced.unitPrice);
    const amount = data.payment === "paid" ? total : roundMoney(paymentAmount(kind, data));
    if (kind === "purchase") return { ...priced, supplier: data.supplier.trim(), amountPaid: amount };
    return { ...priced, customer: data.customer.trim(), amountReceived: amount };
  }

  function defaultValues() {
    return {
      date: todayISO(),
      supplier: "",
      customer: "",
      spec: "",
      quantity: "",
      unitPrice: "",
      payment: view.tab === "purchase" ? "paid" : view.lastPayment,
      amountPaid: "",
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
    const purchase = editing.type === "purchase";
    const paid = purchase ? paidOf(record) >= total : !legacy && Number(record.amountReceived) >= total;
    return {
      date: record.date,
      supplier: record.supplier || "",
      customer: record.customer || "",
      spec: record.spec,
      quantity: legacy ? "" : String(record.quantity),
      unitPrice: legacy || editing.type === "loss" ? "" : String(record.unitPrice),
      payment: paid ? "paid" : "unpaid",
      amountPaid: purchase && !paid ? String(paidOf(record)) : "",
      amountReceived: editing.type === "sale" && !paid ? String(record.amountReceived ?? 0) : "",
      note: record.note || "",
    };
  }

  function preview(data) {
    const quantity = parseNumber(data.quantity);
    const unitPrice = parseNumber(data.unitPrice);
    const roundedQty = quantity === null ? null : roundQty(quantity);
    const total = roundedQty !== null && unitPrice !== null ? lineTotal(roundedQty, roundMoney(unitPrice)) : 0;
    const spec = data.spec.trim();
    const loss = view.tab === "inventory";
    const paid = !loss && data.payment !== "paid" ? paymentAmount(view.tab, data) : total;
    return {
      total: loss ? basis().lossPreview({
        id: view.editing?.id, date: data.date, spec, quantity: roundedQty ?? 0,
      }) : total,
      average: view.tab === "sale" && spec ? basis().average(spec, data.date, view.editing?.id) : undefined,
      owed: paid === null ? 0 : Math.max(0, sumMoney([total, -roundMoney(paid)])),
      hint: view.tab === "purchase" ? null : stockHint(spec, roundedQty, loss ? "损耗" : "卖掉"),
    };
  }

  function stockHint(spec, quantity, verb) {
    const hint = {};
    if (!spec || quantity === null || quantity <= 0) {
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

  function setDataMessage(text, tone, { keepForm = true, backupAction } = {}) {
    // An unrelated message (for example, a CSV export) must not cancel a file read.
    if (backupAction || view.backupStatus?.phase !== "pending") {
      view.backupStatus = backupAction ? { action: backupAction, phase: tone === "good" ? "success" : "error" } : null;
    }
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
    const editingId = view.editing?.type === kind ? view.editing.id : undefined;
    const before = stockBase(state, kind, editingId)(record.spec);
    return stockChange(before, { ...before, [key]: [...before[key], record] }, record.spec);
  }

  function hasLedgerRecords() {
    return state.purchases.length + state.sales.length + state.losses.length > 0;
  }

  function hasUserData() {
    if (hasLedgerRecords() || state.customers.length > 0 || state.suppliers.length > 0) return true;
    const defaults = emptyState().specs;
    return state.specs.length !== defaults.length || state.specs.some((spec, i) => spec !== defaults[i]);
  }

  // Keep reading, comparing and writing in one exclusive section. Never
  // refresh from a competing tab between a user's click and its version check.
  function writeAction(action) {
    if (!writeLock) return action;
    return async (...args) => {
      if (view.saving) return;
      view.saving = true;
      refresh();
      let entered = false;
      try {
        await writeLock(() => {
          entered = true;
          action(...args);
        });
      } catch (error) {
        if (entered) throw error;
        // Keep ordinary edits recoverable even when the browser blocks both
        // coordination and storage. Never fall back to an unlocked write.
        lockUnavailable = true;
        try {
          action(...args);
        } finally {
          lockUnavailable = false;
        }
      } finally {
        view.saving = false;
        if (storageChanged) {
          storageChanged = false;
          syncLatest();
        }
        refresh();
      }
    };
  }

  function recordsFor(kind) {
    return state[listKey(kind)];
  }

  const actions = {
    setTab, setAccountsView, filterList, setRange, selectCustomer, changeField, startEdit, cancelEdit,
    removeRecord, typeSpec, exportBackup, exportDraft, exportCorruptRaw, importBackup, exportCsv,
    clearAll, cancelClear, typeClear, newDesktopLedger, cancelConfirm, reloadLatest, retryRead, showMore,
    setMetric, setCostMethod, openStatement, openCustomerSales, shareStatement,
    openContact, cancelContact, typeContact, deleteContact,
    openRepayment, typeRepayment, cancelRepayment,
    saveEntry: writeAction(saveEntry), settle: writeAction(settle), undoChange: writeAction(undoChange),
    submitClear: writeAction(submitClear), acceptConfirm: writeAction(acceptConfirm),
    submitContact: writeAction(submitContact), submitRepayment: writeAction(submitRepayment),
    addSpec: writeAction(addSpec), removeSpec: writeAction(removeSpec), moveSpec: writeAction(moveSpec),
    loadSample: writeAction(loadSample),
  };
  return { actions, mount, saveSale: writeAction(saveSale), getSnapshot, subscribe };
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

export const ledgerStore = createLedgerStore();
export const { actions, mount, saveSale } = ledgerStore;
