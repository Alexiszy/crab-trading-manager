import { LOW_STOCK_AT, amountOwed, isLegacyCount, lineTotal, parseIsoDate } from "./ledger.js";
import { formatDate, formatMoney, formatQty, formatMonthDay, matchesQuickDateRange } from "./format.js";

const TABS = [
  { id: "purchase", label: "进货" },
  { id: "sale", label: "卖货" },
  { id: "inventory", label: "库存" },
  { id: "accounts", label: "账目" },
  { id: "stats", label: "统计" },
];

const LEVEL_TEXT = {
  negative: "已超卖",
  low: "偏低",
  empty: "已售完",
  ok: "充足",
};

export function renderApp(model) {
  return `
    <div class="page">
      <header class="mast">
        <div class="brand">
          ${crabMark()}
          <div>
            <h1>螃蟹交易管理</h1>
          </div>
        </div>
        <p class="local-note">数据只存在这台手机上，记得常导出备份。<br>上次备份：${model.lastBackup ? formatDate(model.lastBackup) : "还没备份"} <a class="data-link" href="#data-section">数据/备份</a></p>
      </header>
      <nav class="tabs" aria-label="账本分页">
        ${TABS.map((tab) => `
          <button type="button" class="tab" data-tab="${tab.id}" data-testid="tab-${tab.id}" aria-pressed="${model.tab === tab.id ? "true" : "false"}">${tab.label}</button>
        `).join("")}
      </nav>
      ${model.message ? status(model.message, model.messageTone, "status") : ""}
      <main id="panel">${panel(model)}</main>
      ${legacySection(model)}
      <section id="data-section" class="card data-section" tabindex="-1">
        <h2>数据</h2>
        <div class="data-bar">
          <button type="button" id="load-sample">看看示例</button>
          <button type="button" id="export-backup">导出备份</button>
          <label class="file-btn">导入备份
            <input id="import-file" type="file" accept="application/json,.json">
          </label>
          <details class="csv-menu">
            <summary>导出 CSV</summary>
            <div class="form-actions">
              <button type="button" data-csv="purchase">进货 CSV</button>
              <button type="button" data-csv="sale">卖货 CSV</button>
              <button type="button" data-csv="loss">损耗 CSV</button>
            </div>
          </details>
          <button type="button" id="clear-all" class="quiet-danger">清空全部</button>
        </div>
        ${model.dataMessage ? status(model.dataMessage, model.dataMessageTone, "data-status") : ""}
      </section>
    </div>
  `;
}

function status(message, tone, id) {
  return `<p id="${id}" class="status status-${esc(tone)}" role="status">${esc(message)}</p>`;
}

function legacySection(model) {
  if (!model.legacyCount) return "";
  return `
    <section class="card" aria-labelledby="legacy-heading">
      <h2 id="legacy-heading">待补录斤数（${model.legacyCount} 笔旧记录）</h2>
      <p class="hint">这些记录原来按「只」记账，暂未计入库存和账目。请逐笔填写实际斤数，进货和卖货还需填写每斤单价。</p>
      ${listFilter("legacy", model.legacyFilter)}
      <div data-filter-results="legacy">
        ${legacyResults(model)}
      </div>
    </section>
  `;
}

function legacyResults({ legacyRecords: records, legacyFilter, editing }) {
  return `
      ${rangeError(legacyFilter)}
      ${records.length ? `<ul>
        ${records.map(({ kind, label, record }) => `
          <li>
            ${label} · ${formatDate(record.date)} · ${esc(record.spec)} · ${formatQty(record.quantity)} 只
            ${record.supplier || record.customer ? ` · ${esc(record.supplier || record.customer)}` : ""}
            ${record.unitPrice === undefined ? "" : ` · 原单价 ${formatMoney(record.unitPrice)}/只`}
            ${kind === "sale" ? ` · 原已收 ${formatMoney(record.amountReceived)}` : ""}
            ${record.note ? ` · ${esc(record.note)}` : ""}
            <button type="button" data-edit="${kind}" data-id="${esc(record.id)}"${editing?.type === kind && editing.id === record.id ? " disabled" : ""}>补录斤数</button>
            <button type="button" class="quiet-danger" data-delete="${kind}" data-id="${esc(record.id)}">删除</button>
          </li>
        `).join("")}
      </ul>` : noMatches()}
  `;
}

function panel(model) {
  switch (model.tab) {
    case "purchase":
      return tradePanel(model, "purchase");
    case "sale":
      return tradePanel(model, "sale");
    case "inventory":
      return inventoryPanel(model);
    case "accounts":
      return accountsPanel(model);
    case "stats":
      return statsPanel(model.months);
    default: {
      const unknown = model.tab;
      throw new Error(`未知分页: ${unknown}`);
    }
  }
}

function tradePanel(model, kind) {
  const isPurchase = kind === "purchase";
  const editing = model.editing?.type === kind;
  const title = isPurchase
    ? (editing ? "修改这笔进货" : "记一笔进货")
    : (editing ? "修改这笔卖货" : "记一笔卖货");
  const whoLabel = isPurchase ? "供货人" : "客户";
  const whoName = isPurchase ? "supplier" : "customer";
  const whoPlaceholder = isPurchase ? "例如：阳澄湖老王" : "例如：张记酒店";
  const submitLabel = editing ? "保存修改" : (isPurchase ? "记下这笔进货" : "记下这笔卖货");
  const listTitle = isPurchase ? "进货记录" : "卖货记录";

  return `
    <div class="workspace">
      <section class="card form-card${editing ? " editing-form" : ""}"${editing ? ' tabindex="-1"' : ""}>
        <h2>${title}</h2>
        ${editBanner(model)}
        <form id="entry-form" autocomplete="off">
          <div class="fields">
            ${dateField("日期", "date", "", true)}
            <label>${whoLabel}
              <input name="${whoName}" type="text" list="${whoName}-list" maxlength="40" placeholder="${whoPlaceholder}" required>
            </label>
            ${contactChoices(isPurchase ? model.suppliers : model.customers, whoName)}
            <label>规格
              <input name="spec" type="text" list="spec-list" maxlength="30" placeholder="例如：公蟹4两" required>
            </label>
            ${specChoices(model.specs, isPurchase)}
            <label>数量（斤）
              <input name="quantity" type="text" inputmode="decimal" placeholder="例如：20" required>
            </label>
            <label>单价（元/斤）
              <input name="unitPrice" type="text" inputmode="decimal" placeholder="例如：45" required>
            </label>
            ${isPurchase ? "" : paymentFields()}
          </div>
          <p class="total-line">本笔合计 <strong id="total-preview">${formatMoney(0)}</strong></p>
          ${isPurchase ? "" : `<p id="stock-hint" class="hint">写好规格和数量后，这里会告诉你卖完还剩多少。</p>`}
          <p id="form-error" class="form-error" hidden></p>
          <div class="form-actions">
            <button type="submit" class="primary">${submitLabel}</button>
            ${editing ? `<button type="button" id="cancel-edit" class="secondary">取消</button>` : ""}
          </div>
        </form>
        <datalist id="spec-list">
          ${model.specs.map((spec) => `<option value="${esc(spec)}"></option>`).join("")}
        </datalist>
        <datalist id="${whoName}-list">
          ${(isPurchase ? model.suppliers : model.customers).map((name) => `<option value="${esc(name)}"></option>`).join("")}
        </datalist>
      </section>
      <section class="card list-card">
        <h2>${listTitle}</h2>
        ${listFilter(kind, model.filter)}
        <div data-filter-results="${kind}">
          ${tradeResults(model, kind)}
        </div>
      </section>
      ${isPurchase ? specManager(model.specs) : ""}
    </div>
  `;
}

function tradeResults(model, kind) {
  const isPurchase = kind === "purchase";
  const editing = model.editing?.type === kind;
  const records = isPurchase ? model.purchases : model.sales;
  const total = isPurchase ? model.purchaseTotal : model.saleTotal;
  const totalTestId = isPurchase ? "purchase-total" : "sale-total";
  return `
          ${rangeError(model.filter)}
          <p class="summary" data-testid="${totalTestId}" data-value="${total}">${hasFilter(model.filter) ? "找到" : "共"} ${records.length} 笔，合计 ${formatMoney(total)}</p>
        ${records.length === 0 ? (hasFilter(model.filter) ? noMatches() : emptyList(isPurchase)) : records.map((record) => recordCard(record, kind, model.flashId, editing && model.editing.id === record.id)).join("")}
  `;
}


function paymentFields() {
  return `
    <fieldset class="pay-field">
      <legend>收款情况</legend>
      <div class="segmented">
        <label><input type="radio" name="payment" value="unpaid" checked> 未收款</label>
        <label><input type="radio" name="payment" value="paid"> 已收款</label>
      </div>
      <label>已经收到（元）
        <input name="amountReceived" type="text" inputmode="decimal" placeholder="没收就填 0">
      </label>
    </fieldset>
  `;
}

function contactChoices(names, field) {
  const label = field === "supplier" ? "点一下填入供货人" : "点一下填入客户";
  const attr = field === "supplier" ? "data-fill-supplier" : "data-fill-customer";
  if (!names || names.length === 0) {
    return `<p class="hint">名字直接打。记下来之后会进名单，下次可以点选。</p>`;
  }
  return `
    <div class="choice-block">
      <p class="choice-label">${label}</p>
      <div class="chips">
        ${names.map((name) => `<button type="button" class="chip-fill" ${attr}="${esc(name)}">${esc(name)}</button>`).join("")}
      </div>
    </div>
  `;
}

function specChoices(specs, manageable) {
  if (specs.length === 0) {
    return `<p class="hint">${manageable ? "下面可以添加常用规格，下次直接点选。" : "常用规格在「进货」页添加。这里也可以直接打字。"}</p>`;
  }
  return `
    <div class="choice-block">
      <p class="choice-label">点一下填入规格</p>
      <div class="chips">
        ${specs.map((spec) => `
          <button type="button" class="chip-fill" data-fill-spec="${esc(spec)}">${esc(spec)}</button>
        `).join("")}
      </div>
    </div>
  `;
}

function specManager(specs) {
  return `
    <section class="card specs-card">
      <h2>常用规格</h2>
      <p class="hint">这里只是方便下次点选，例如公蟹4两、母蟹3两。去掉规格不会删除已经记下的账。</p>
      ${specs.length === 0 ? `<p class="empty-inline">还没有常用规格。</p>` : `
        <div class="chips">
          ${specs.map((spec) => `
            <div class="chip">
              <span>${esc(spec)}</span>
              <button type="button" class="chip-remove" data-remove-spec="${esc(spec)}" aria-label="去掉规格${esc(spec)}">×</button>
            </div>
          `).join("")}
        </div>
      `}
      <form id="spec-form" class="spec-form" autocomplete="off">
        <label class="grow">新规格
          <input name="spec" type="text" maxlength="30" placeholder="例如：母蟹5两">
        </label>
        <button type="submit" class="secondary">添加规格</button>
      </form>
    </section>
  `;
}

function hasFilter({ query, from, to } = {}) {
  return Boolean(query?.trim() || from || to);
}

function noMatches() {
  return '<div class="empty"><p>没有找到记录。</p></div>';
}

function dateField(label, name, value = "", required = false) {
  return `<label class="date-field">${label}
    <span class="date-control">
      <span data-date-display aria-hidden="true">${esc(formatDate(value) || "选日期")}</span>
      <svg class="calendar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <rect x="3" y="5" width="18" height="16" rx="2"/>
        <path d="M7 3v4m10-4v4M3 10h18"/>
      </svg>
      <input type="date" name="${name}" value="${esc(value)}"${required ? " required" : ""}>
    </span>
  </label>`;
}

function quickDates(range) {
  const now = new Date();
  const periods = [["this-month", "本月"], ["last-month", "上月"], ["all", "全部"]];
  return `
    <div class="quick-dates" role="group" aria-label="快捷日期">
      ${periods.map(([period, label]) => `
        <button type="button" class="secondary" data-period="${period}" aria-pressed="${matchesQuickDateRange(period, range, now)}">${label}</button>
      `).join("")}
    </div>
  `;
}

function rangeError({ from, to } = {}) {
  return from && to && from > to ? '<p class="form-error" role="alert">开始日期不能晚于结束日期。</p>' : "";
}

function editBanner(model) {
  const record = model.editRecord;
  if (!record) return "";
  const mode = isLegacyCount(record) ? "正在补录" : "正在修改";
  return `<p class="edit-banner" role="status">${mode} ${formatMonthDay(record.date)} ${esc(record.supplier || record.customer || record.spec)} 这一笔</p>`;
}

function listFilter(kind, { query = "", from = "", to = "" } = {}) {
  return `
    <form class="list-filter" data-list-filter="${kind}" role="search" aria-label="筛选记录">
      <label>搜索
        <input type="search" name="query" value="${esc(query)}" placeholder="名字、规格或备注">
      </label>
      ${quickDates({ from, to })}
      <div class="filter-dates">
        ${dateField("从", "from", from)}
        ${dateField("到", "to", to)}
      </div>
    </form>
  `;
}

function emptyList(isPurchase) {
  const noun = isPurchase ? "进货" : "卖货";
  return `<div class="empty"><p>还没有${noun}。</p><p>在上面填好日期、${isPurchase ? "供货人" : "客户"}、规格、数量和单价，再点按钮记下来。</p></div>`;
}

function recordCard(record, kind, flashId, isEditing) {
  const total = lineTotal(record.quantity, record.unitPrice);
  const who = kind === "purchase" ? record.supplier : record.customer;
  const classes = ["record", isEditing ? "is-editing" : "", flashId === record.id ? "is-fresh" : ""].filter(Boolean).join(" ");
  return `
    <article class="${classes}" data-id="${esc(record.id)}">
      <div>
        <p class="record-date">${esc(formatDate(record.date))}</p>
        <h3>${esc(who)}</h3>
      </div>
      <p class="record-spec">${esc(record.spec)} · ${formatQty(record.quantity)} ${esc(record.unit)} × ${formatMoney(record.unitPrice)}</p>
      <strong class="record-total">${formatMoney(total)}</strong>
      <div class="record-actions">
        <button type="button" data-edit="${kind}" data-id="${esc(record.id)}">修改</button>
        <button type="button" class="quiet-danger" data-delete="${kind}" data-id="${esc(record.id)}">删除</button>
      </div>
      ${kind === "sale" ? paymentBadge(record) : ""}
    </article>
  `;
}

function paymentBadge(sale) {
  const owed = amountOwed(sale);
  if (owed <= 0) return `<p class="pay pay-done record-pay">已收齐</p>`;
  return `<p class="pay pay-due record-pay">欠 ${formatMoney(owed)}</p>`;
}

function inventoryPanel(model) {
  const editing = model.editing?.type === "loss";
  return `
    <div class="workspace">
      ${lossForm(model, editing)}
      ${lossList(model)}
    </div>
    ${stockSection(model)}
  `;
}

function lossForm(model, editing) {
  return `
    <section class="card form-card${editing ? " editing-form" : ""}"${editing ? ' tabindex="-1"' : ""}>
      <h2>${editing ? "修改这笔损耗" : "记一笔损耗"}</h2>
      ${editBanner(model)}
      <form id="entry-form" autocomplete="off">
        <div class="fields">
          ${dateField("日期", "date", "", true)}
          <label>规格
            <input name="spec" type="text" list="spec-list" maxlength="30" placeholder="例如：公蟹4两" required>
          </label>
          ${specChoices(model.specs, false)}
          <label>数量（斤）
            <input name="quantity" type="text" inputmode="decimal" placeholder="例如：2" required>
          </label>
          <label>备注（可以不填）
            <input name="note" type="text" maxlength="80" placeholder="例如：运输途中死了">
          </label>
        </div>
        <p class="total-line">按平均进价 <strong id="total-preview">${formatMoney(0)}</strong></p>
        <p class="hint">金额用这种规格的全部按斤进货平均价来算。还没进过时先是 0 元，以后补上进货会重算。</p>
        <p id="stock-hint" class="hint">写好规格和数量后，这里会告诉你损耗之后还剩多少。</p>
        <p id="form-error" class="form-error" hidden></p>
        <div class="form-actions">
          <button type="submit" class="primary">${editing ? "保存修改" : "记下这笔损耗"}</button>
          ${editing ? `<button type="button" id="cancel-edit" class="secondary">取消</button>` : ""}
        </div>
      </form>
      <datalist id="spec-list">
        ${model.specs.map((spec) => `<option value="${esc(spec)}"></option>`).join("")}
      </datalist>
    </section>
  `;
}

function lossList(model) {
  return `
    <section class="card list-card">
      <h2>损耗记录</h2>
      ${listFilter("loss", model.filter)}
      <div data-filter-results="loss">
          ${lossResults(model)}
      </div>
    </section>
  `;
}

function lossResults(model) {
  const losses = model.losses;
  const editing = model.editing?.type === "loss";
  return `
        ${rangeError(model.filter)}
        <p class="summary" data-testid="loss-count">${hasFilter(model.filter) ? "找到" : "共"} ${losses.length} 笔，金额按平均进价</p>
      ${losses.length === 0
        ? (hasFilter(model.filter) ? noMatches() : `<div class="empty"><p>还没有损耗。</p><p>蟹死了或丢了，在表单里填日期、规格和数量，再点按钮记下来。</p></div>`)
        : losses.map((loss) => lossCard(loss, model.flashId, editing && model.editing.id === loss.id)).join("")}
  `;
}


function lossCard(loss, flashId, isEditing) {
  const classes = ["record", isEditing ? "is-editing" : "", flashId === loss.id ? "is-fresh" : ""].filter(Boolean).join(" ");
  return `
    <article class="${classes}" data-id="${esc(loss.id)}" data-testid="loss-row" data-spec="${esc(loss.spec)}" data-quantity="${loss.quantity}">
      <div>
        <p class="record-date">${esc(formatDate(loss.date))}</p>
        <h3>${esc(loss.spec)}</h3>
      </div>
      <p class="record-spec">${formatQty(loss.quantity)} ${esc(loss.unit)}${loss.note ? ` · ${esc(loss.note)}` : ""}</p>
      <strong class="record-total" data-testid="loss-cost" data-value="${loss.cost}">${formatMoney(loss.cost)}</strong>
      <div class="record-actions">
        <button type="button" data-edit="loss" data-id="${esc(loss.id)}">修改</button>
        <button type="button" class="quiet-danger" data-delete="loss" data-id="${esc(loss.id)}">删除</button>
      </div>
    </article>
  `;
}

function stockNumbers(row) {
  return `
    <dl class="stock-nums">
      <div><dt>进货</dt><dd>${formatQty(row.purchased)}</dd></div>
      <div><dt>卖出</dt><dd>${formatQty(row.sold)}</dd></div>
      <div><dt>损耗</dt><dd>${formatQty(row.lost)}</dd></div>
      <div class="remain"><dt>剩余</dt><dd>${formatQty(row.remaining)}</dd></div>
    </dl>
  `;
}

function stockSection(model) {
  const { rows, totals, oversold, legacyCount } = model.inventory;
  const negative = rows.filter((row) => row.level === "negative").length;
  const low = rows.filter((row) => row.level === "low").length;
  return `
    <section class="card">
      <h2>当前库存</h2>
      <p class="hint">单位为斤。剩余 = 进货 − 卖出 − 损耗。剩余不超过 ${LOW_STOCK_AT} 斤时标为偏低。</p>
      ${legacyCount ? `<p class="hint">有 ${legacyCount} 笔旧记录未计入库存。<a href="#legacy-heading">待补录斤数</a></p>` : ""}
      ${oversold ? '<p class="hint warn">卖出和损耗超过进货，可能漏记了进货。</p>' : ""}
      <p class="summary" data-testid="inventory-summary">${rows.length
        ? `共 ${rows.length} 种，${negative} 种超卖，${low} 种偏低。`
        : "还没有按斤记的库存记录。"}</p>
      <div class="stock-grid">
        ${rows.map((row) => `
          <article class="stock stock-${row.level}" data-testid="stock-row" data-spec="${esc(row.spec)}" data-unit="${esc(row.unit)}" data-remaining="${row.remaining}" data-lost="${row.lost}">
            <div class="stock-top">
              <h3>${esc(row.spec)}</h3>
              <span class="badge">${LEVEL_TEXT[row.level]}</span>
            </div>
            ${stockNumbers(row)}
          </article>
        `).join("")}
      </div>
      <div class="stock stock-total${totals.remaining < 0 ? " stock-negative" : ""}" data-testid="stock-total">
        <h3>合计</h3>
        ${stockNumbers(totals)}
      </div>
    </section>
  `;
}

function profitChart(months) {
  const highest = months.reduce((max, row) => Math.max(max, row.profit), 0);
  const lowest = months.reduce((min, row) => Math.min(min, row.profit), 0);
  const scale = 104 / (highest - lowest || 1);
  const zero = highest || lowest ? 12 + highest * scale : 64;
  const width = 28 + months.length * 84;
  return `
    <div class="profit-chart" tabindex="0" role="region" aria-label="月利润图">
      <svg width="${width}" height="146" viewBox="0 0 ${width} 146" role="img" aria-label="月利润，亏损显示在零线下方">
        <text x="6" y="${zero}" dominant-baseline="middle">0</text>
        <line x1="22" x2="${width}" y1="${zero}" y2="${zero}"/>
        ${months.map(({ month, profit }, index) => {
          const center = 64 + index * 84;
          const height = Math.abs(profit) * scale;
          return `
            <rect class="${profit < 0 ? "loss-bar" : "profit-bar"}" x="${center - 17}" y="${profit < 0 ? zero : zero - height}" width="34" height="${height}"/>
            <text x="${center}" y="138" text-anchor="middle">${month}</text>
          `;
        }).join("")}
      </svg>
    </div>
  `;
}

function statsPanel(months) {
  return `
    <section class="card">
      <h2>月度统计</h2>
      <p class="hint">只统计按斤记的记录。成本按各规格全部进货的加权平均价计算，卖出和损耗都计入发生月份，与账目口径相同。</p>
      ${months.length ? profitChart(months) : '<p class="summary">还没有按斤记的记录。</p>'}
      ${months.map((row) => {
        const { year, month } = parseIsoDate(`${row.month}-01`);
        return `
          <article class="month-stats">
            <h3>${year}年${month}月</h3>
            <dl class="stock-nums">
              <div><dt>进货（斤）</dt><dd>${formatQty(row.purchased)}</dd></div>
              <div><dt>卖出（斤）</dt><dd>${formatQty(row.sold)}</dd></div>
              <div><dt>销售额</dt><dd>${formatMoney(row.revenue)}</dd></div>
              <div><dt>成本</dt><dd>${formatMoney(row.cost)}</dd></div>
              <div><dt>利润</dt><dd class="${row.profit < 0 ? "negative-profit" : ""}">${formatMoney(row.profit)}</dd></div>
            </dl>
          </article>
        `;
      }).join("")}
    </section>
  `;
}

function accountsPanel(model) {
  const accounts = model.accounts;
  const statement = model.accountsView === "statement";
  return `
    <div class="subtabs" role="group" aria-label="账目内容">
      ${accountButton(model, "profit", "利润")}
      ${accountButton(model, "customers", "客户")}
      ${accountButton(model, "suppliers", "供货人")}
      ${accountButton(model, "statement", "对账单")}
    </div>
    <section class="card range-card">
      <h2>看哪一段时间</h2>
      <form id="range-form" class="range-form">
        ${statement ? `
          <label class="statement-customer">客户
            <select id="statement-customer" name="customer" required>
              <option value="">请选择客户</option>
              ${model.customers.map((name) => `<option value="${esc(name)}"${name === model.statementCustomer ? " selected" : ""}>${esc(name)}</option>`).join("")}
            </select>
          </label>
        ` : ""}
        ${quickDates(model.range)}
        ${dateField("从", "from", model.range.from)}
        ${dateField("到", "to", model.range.to)}
        <button type="submit" class="primary">${statement ? "查看对账单" : "按这段看"}</button>
      </form>
      <p class="hint">可以只填开始，或只填结束。两个都空着就是全部。开始和结束这两天都算在内。</p>
      <p class="summary">${rangeLabel(model.range)}</p>
      ${accounts.invalidRange ? `<p class="form-error">开始日期要比结束日期早，或者选同一天。</p>` : ""}
    </section>
    ${accountsBody(model)}
  `;
}

function accountButton(model, id, label) {
  const pressed = model.accountsView === id;
  return `<button type="button" class="subtab" data-accounts="${id}" aria-pressed="${pressed ? "true" : "false"}" data-testid="accounts-${id}">${label}</button>`;
}

function accountsBody(model) {
  switch (model.accountsView) {
    case "profit":
      return profitSection(model);
    case "customers":
      return customersSection(model);
    case "suppliers":
      return suppliersSection(model);
    case "statement":
      return statementSection(model);
    default: {
      const unknown = model.accountsView;
      throw new Error(`未知账目: ${unknown}`);
    }
  }
}

function statementSection(model) {
  if (!model.statementCustomer || model.accounts.invalidRange) return "";
  const { rows, totals } = model.statement;
  const figures = (row) => [
    ["斤数", formatQty(row.quantity)],
    ["金额", formatMoney(row.amount)],
    ["已收", formatMoney(row.paid)],
    ["还欠", formatMoney(row.owed)],
  ];
  const numbers = (row) => figures(row).map(([, value]) => `<td>${value}</td>`).join("");
  const statementCard = (title, row) => `
    <article class="statement-row">
      <h3>${title}</h3>
      <dl>
        ${figures(row).map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}
      </dl>
    </article>
  `;
  return `
    <section class="card statement">
      <div class="list-head">
        <h2>对账单 · ${esc(model.statementCustomer)}</h2>
        <button type="submit" form="range-form" id="print-statement" class="secondary">打印对账单</button>
      </div>
      <p>${rangeLabel(model.range)}</p>
      <div class="statement-table">
        <table aria-label="卖货明细">
          <thead><tr>
            <th scope="col">日期</th><th scope="col">规格</th><th scope="col">斤数</th>
            <th scope="col">金额</th><th scope="col">已收</th><th scope="col">还欠</th>
          </tr></thead>
          <tbody>
            ${rows.length ? rows.map((row) => `
              <tr><td>${formatDate(row.date)}</td><td>${esc(row.spec)}</td>${numbers(row)}</tr>
            `).join("") : '<tr><td colspan="6">这段时间没有卖货。</td></tr>'}
          </tbody>
          <tfoot><tr><th scope="row" colspan="2">合计</th>${numbers(totals)}</tr></tfoot>
        </table>
      </div>
      <div class="statement-cards">
        ${rows.length
          ? rows.map((row) => statementCard(`${formatDate(row.date)} · ${esc(row.spec)}`, row)).join("")
          : "<p>这段时间没有卖货。</p>"}
        ${statementCard("合计", totals)}
      </div>
    </section>
  `;
}

function profitSection(model) {
  const accounts = model.accounts;
  const profitClass = accounts.profit < 0 ? "is-negative" : accounts.profit > 0 ? "is-positive" : "";
  const lossClass = accounts.loss > 0 ? "is-loss" : "";
  return `
    <section class="stats" aria-label="收支">
      <article class="card stat">
        <span>销售收入</span>
        <strong data-testid="stat-revenue" data-value="${accounts.revenue}">${formatMoney(accounts.revenue)}</strong>
        <small>这段时间卖货的货款</small>
      </article>
      <article class="card stat">
        <span>卖出成本</span>
        <strong data-testid="stat-cogs" data-value="${accounts.cogs}">${formatMoney(accounts.cogs)}</strong>
        <small>卖掉的部分，按平均进价</small>
      </article>
      <article class="card stat stat-loss ${lossClass}">
        <span>损耗</span>
        <strong data-testid="stat-loss" data-value="${accounts.loss}">${formatMoney(accounts.loss)}</strong>
        <small>死掉或丢失的，按平均进价</small>
      </article>
      <article class="card stat stat-profit ${profitClass}">
        <span>毛利</span>
        <strong data-testid="stat-profit" data-value="${accounts.profit}">${formatMoney(accounts.profit)}</strong>
        <small>销售收入减去卖出成本和损耗</small>
      </article>
    </section>
    <p class="hint profit-note" data-testid="profit-method">同一规格用全部按斤进货金额除以进货斤数得到平均进价，毛利只扣掉卖掉的和损耗的成本，库存里的蟹不扣。</p>
    <p class="spending" data-testid="stat-spending" data-value="${accounts.purchaseSpending}">这段时间进货一共花了 <strong>${formatMoney(accounts.purchaseSpending)}</strong>。还没卖掉的蟹留在库存里，不从毛利里扣。</p>
    <section class="card">
      <div class="list-head">
        <h2>还没结清的客户</h2>
        <p data-testid="owed-total" data-value="${accounts.owed}">合计还欠 ${formatMoney(accounts.owed)}</p>
      </div>
      ${accounts.customers.length === 0
        ? `<div class="empty"><p>这段时间里没有人欠款。</p><p>卖货时如果没收齐，客户和金额会出现在这里。</p></div>`
        : `<div class="owed-list">${accounts.customers.map((row) => `
            <article class="owed" data-testid="owed-row" data-customer="${esc(row.customer)}" data-owed="${row.owed}">
              <div>
                <h3>${esc(row.customer)}</h3>
                <p>${row.saleCount} 笔还没结清</p>
              </div>
              <strong>还欠 ${formatMoney(row.owed)}</strong>
            </article>
          `).join("")}</div>`}
    </section>
  `;
}

function customersSection(model) {
  const rows = model.accounts.customerTotals;
  return `
    <section class="card">
      <div class="list-head">
        <h2>每位客户</h2>
        <p>一共买了多少、付了多少、还欠多少</p>
      </div>
      ${rows.length === 0
        ? `<div class="empty"><p>这段时间没有卖货。</p><p>记一笔卖货之后，这里会按客户分开算。</p></div>`
        : rows.map((row) => `
            <article class="contact-card" data-testid="customer-total" data-customer="${esc(row.customer)}" data-bought="${row.bought}" data-paid="${row.paid}" data-owed="${row.owed}">
              <div class="contact-head">
                <h3>${esc(row.customer)}</h3>
                <p>${row.saleCount} 笔卖货</p>
              </div>
              <dl class="contact-nums">
                <div><dt>一共买了</dt><dd>${formatMoney(row.bought)}</dd></div>
                <div><dt>已经付了</dt><dd>${formatMoney(row.paid)}</dd></div>
                <div><dt>还欠</dt><dd class="${row.owed > 0 ? "is-due" : ""}">${formatMoney(row.owed)}</dd></div>
              </dl>
            </article>
          `).join("")}
    </section>
  `;
}

function suppliersSection(model) {
  const rows = model.accounts.supplierTotals;
  return `
    <section class="card">
      <div class="list-head">
        <h2>每位供货人</h2>
        <p>这段时间向他进了多少钱的货</p>
      </div>
      ${rows.length === 0
        ? `<div class="empty"><p>这段时间没有进货。</p><p>记一笔进货之后，这里会按供货人分开算。</p></div>`
        : rows.map((row) => `
            <article class="contact-card" data-testid="supplier-total" data-supplier="${esc(row.supplier)}" data-spent="${row.spent}" data-count="${row.purchaseCount}">
              <div class="contact-head">
                <h3>${esc(row.supplier)}</h3>
                <p>${row.purchaseCount} 笔进货</p>
              </div>
              <dl class="contact-nums contact-nums-one">
                <div><dt>进货金额</dt><dd>${formatMoney(row.spent)}</dd></div>
              </dl>
            </article>
          `).join("")}
    </section>
  `;
}

function rangeLabel(range) {
  if (!range.from && !range.to) return "正在看全部日期。";
  if (range.from && range.to) return `正在看 ${formatDate(range.from)} 至 ${formatDate(range.to)}，两天都算在内。`;
  if (range.from) return `正在看 ${formatDate(range.from)} 及以后。`;
  return `正在看 ${formatDate(range.to)} 及以前。`;
}

function crabMark() {
  return `
    <svg class="crab-mark" viewBox="0 0 72 72" aria-hidden="true">
      <rect width="72" height="72" rx="20" fill="#8d2b24"/>
      <g fill="none" stroke="#fff7ea" stroke-width="3" stroke-linecap="round">
        <path d="M20 32c-7 1-10 9-6 14M18 40c-8 3-9 11-5 15M52 32c7 1 10 9 6 14M54 40c8 3 9 11 5 15"/>
      </g>
      <ellipse cx="36" cy="40" rx="15" ry="12" fill="#fff7ea"/>
      <circle cx="30" cy="38" r="1.8" fill="#8d2b24"/>
      <circle cx="42" cy="38" r="1.8" fill="#8d2b24"/>
      <path d="M16 30c3-8 10-10 13-4" fill="none" stroke="#fff7ea" stroke-width="3" stroke-linecap="round"/>
      <path d="M56 30c-3-8-10-10-13-4" fill="none" stroke="#fff7ea" stroke-width="3" stroke-linecap="round"/>
    </svg>
  `;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[char]));
}


export function renderListResults(model, kind) {
  if (kind === "legacy") return legacyResults(model);
  if (kind === "loss") return lossResults(model);
  return tradeResults(model, kind);
}
