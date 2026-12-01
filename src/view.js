import { LOW_STOCK_AT, lineTotal } from "./ledger.js";
import { formatDate, formatMoney, formatQty } from "./format.js";

const TABS = [
  { id: "purchase", label: "进货" },
  { id: "sale", label: "卖货" },
  { id: "inventory", label: "库存" },
  { id: "accounts", label: "账目" },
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
            <p>进货、卖货、库存、谁还欠钱，都记在这一页。</p>
          </div>
        </div>
        <p class="local-note">账只保存在这个浏览器里，不会上传。换手机、换电脑，或者清除浏览器记录之前，先点「导出备份」。</p>
      </header>
      <nav class="tabs" aria-label="账本分页">
        ${TABS.map((tab) => `
          <button type="button" class="tab" role="tab" data-tab="${tab.id}" data-testid="tab-${tab.id}" aria-selected="${model.tab === tab.id ? "true" : "false"}">${tab.label}</button>
        `).join("")}
      </nav>
      <div class="data-bar">
        <button type="button" id="load-sample">看看示例</button>
        <button type="button" id="export-backup">导出备份</button>
        <label class="file-btn">导入备份
          <input id="import-file" type="file" accept="application/json,.json">
        </label>
        <button type="button" id="clear-all" class="quiet-danger">清空全部</button>
      </div>
      ${model.message ? `<p id="status" class="status status-${esc(model.messageTone)}" role="status">${esc(model.message)}</p>` : ""}
      ${model.hasRecords ? "" : `<p class="guide">还没有你的账。先在「进货」里记下第一笔买入；想先熟悉页面，点「看看示例」。</p>`}
      <main id="panel">${panel(model)}</main>
    </div>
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
    default: {
      const unknown = model.tab;
      throw new Error(`未知分页: ${unknown}`);
    }
  }
}

function tradePanel(model, kind) {
  const isPurchase = kind === "purchase";
  const records = isPurchase ? model.purchases : model.sales;
  const total = isPurchase ? model.purchaseTotal : model.saleTotal;
  const editing = model.editing?.type === kind;
  const title = isPurchase
    ? (editing ? "修改这笔进货" : "记一笔进货")
    : (editing ? "修改这笔卖货" : "记一笔卖货");
  const whoLabel = isPurchase ? "供货人" : "客户";
  const whoName = isPurchase ? "supplier" : "customer";
  const whoPlaceholder = isPurchase ? "例如：阳澄湖老王" : "例如：张记酒店";
  const submitLabel = editing ? "保存修改" : (isPurchase ? "记下这笔进货" : "记下这笔卖货");
  const listTitle = isPurchase ? "进货记录" : "卖货记录";
  const totalTestId = isPurchase ? "purchase-total" : "sale-total";

  return `
    <div class="workspace">
      <section class="card form-card">
        <h2>${title}</h2>
        <form id="entry-form" autocomplete="off">
          <div class="fields">
            <label>日期
              <input name="date" type="date" required>
            </label>
            <label>${whoLabel}
              <input name="${whoName}" type="text" maxlength="40" placeholder="${whoPlaceholder}" required>
            </label>
            <label>规格
              <input name="spec" type="text" list="spec-list" maxlength="30" placeholder="例如：公蟹4两" required>
            </label>
            <div class="split">
              <label>数量
                <input name="quantity" type="text" inputmode="decimal" placeholder="例如：20" required>
              </label>
              <label>单位
                <select name="unit">
                  <option value="只">只</option>
                  <option value="斤">斤</option>
                </select>
              </label>
            </div>
            <label>单价（元）
              <input name="unitPrice" type="text" inputmode="decimal" placeholder="例如：45" required>
            </label>
            ${isPurchase ? "" : paymentFields()}
          </div>
          ${specChoices(model.specs, isPurchase)}
          <p class="total-line">本笔合计 <strong id="total-preview">${formatMoney(0)}</strong></p>
          ${isPurchase ? `<p class="hint">按只卖和按斤卖要分开记，库存才不会算到一起。</p>` : `<p id="stock-hint" class="hint">写好规格和数量后，这里会告诉你卖完还剩多少。</p>`}
          <p id="form-error" class="form-error" hidden></p>
          <div class="form-actions">
            <button type="submit" class="primary">${submitLabel}</button>
            ${editing ? `<button type="button" id="cancel-edit" class="secondary">取消</button>` : ""}
          </div>
        </form>
        <datalist id="spec-list">
          ${model.specs.map((spec) => `<option value="${esc(spec)}"></option>`).join("")}
        </datalist>
      </section>
      <section class="card list-card">
        <div class="list-head">
          <h2>${listTitle}</h2>
          <p data-testid="${totalTestId}" data-value="${total}">共 ${records.length} 笔，合计 ${formatMoney(total)}</p>
        </div>
        ${records.length === 0 ? emptyList(isPurchase) : records.map((record) => recordCard(record, kind, model.flashId, editing && model.editing.id === record.id)).join("")}
      </section>
      ${isPurchase ? specManager(model.specs) : ""}
    </div>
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
  const total = lineTotal(sale.quantity, sale.unitPrice);
  const received = Math.min(Math.max(Number(sale.amountReceived) || 0, 0), total);
  const owed = Math.round((total - received) * 100) / 100;
  if (owed <= 0) return `<p class="pay pay-done record-pay">已收齐</p>`;
  if (received <= 0) return `<p class="pay pay-due record-pay">未收款，欠 ${formatMoney(owed)}</p>`;
  return `<p class="pay pay-part record-pay">已收 ${formatMoney(received)}，还欠 ${formatMoney(owed)}</p>`;
}

function inventoryPanel(model) {
  const rows = model.inventory;
  if (rows.length === 0) {
    return `
      <section class="card">
        <h2>当前库存</h2>
        <div class="empty">
          <p>还没有进出记录，库存是空的。</p>
          <p>先去「进货」记一笔。卖出之后，这里会用进货减去卖货，算出每种规格还剩多少。</p>
        </div>
      </section>
    `;
  }
  const negative = rows.filter((row) => row.level === "negative").length;
  const low = rows.filter((row) => row.level === "low").length;
  const summary = negative || low
    ? `共 ${rows.length} 种。其中 ${negative} 种已经超卖，${low} 种库存偏低。`
    : `共 ${rows.length} 种，都在正常范围。`;
  return `
    <section class="card">
      <h2>当前库存</h2>
      <p class="hint">按「规格 + 单位」计算：进货数量减去卖货数量。同一种蟹，按只和按斤会分成两行。剩余不超过 ${LOW_STOCK_AT} 会标成偏低，卖超了会标成已超卖。</p>
      <p class="summary" data-testid="inventory-summary">${summary}</p>
      <div class="stock-grid">
        ${rows.map((row) => `
          <article class="stock stock-${row.level}" data-testid="stock-row" data-spec="${esc(row.spec)}" data-unit="${esc(row.unit)}" data-remaining="${row.remaining}">
            <div class="stock-top">
              <h3>${esc(row.spec)}</h3>
              <span class="badge">${LEVEL_TEXT[row.level]}</span>
            </div>
            <p class="stock-unit">单位：${esc(row.unit)}</p>
            <dl class="stock-nums">
              <div><dt>进货</dt><dd>${formatQty(row.purchased)}</dd></div>
              <div><dt>卖出</dt><dd>${formatQty(row.sold)}</dd></div>
              <div><dt>剩余</dt><dd>${formatQty(row.remaining)}</dd></div>
            </dl>
          </article>
        `).join("")}
      </div>
    </section>
  `;
}

function accountsPanel(model) {
  const accounts = model.accounts;
  const profitClass = accounts.profit < 0 ? "is-negative" : accounts.profit > 0 ? "is-positive" : "";
  return `
    <section class="card range-card">
      <h2>看哪一段时间</h2>
      <form id="range-form" class="range-form">
        <label>从
          <input name="from" type="date" value="${esc(model.range.from)}">
        </label>
        <label>到
          <input name="to" type="date" value="${esc(model.range.to)}">
        </label>
        <button type="submit" class="primary">按这段看</button>
        <button type="button" id="range-all" class="secondary">看全部</button>
      </form>
      <p class="hint">可以只填开始，或只填结束。两个都空着就是全部。开始和结束这两天都算在内。</p>
      <p class="summary">${rangeLabel(model.range)}</p>
      ${accounts.invalidRange ? `<p class="form-error">开始日期要比结束日期早，或者选同一天。</p>` : ""}
    </section>
    <section class="stats" aria-label="收支">
      <article class="card stat">
        <span>销售收入</span>
        <strong data-testid="stat-revenue" data-value="${accounts.revenue}">${formatMoney(accounts.revenue)}</strong>
        <small>这段时间卖货的货款</small>
      </article>
      <article class="card stat">
        <span>进货成本</span>
        <strong data-testid="stat-cost" data-value="${accounts.cost}">${formatMoney(accounts.cost)}</strong>
        <small>这段时间进货花的钱</small>
      </article>
      <article class="card stat stat-profit ${profitClass}">
        <span>毛利</span>
        <strong data-testid="stat-profit" data-value="${accounts.profit}">${formatMoney(accounts.profit)}</strong>
        <small>销售收入减去进货成本</small>
      </article>
    </section>
    <p class="hint profit-note">毛利把这段时间全部进货都算进成本了，包括还在手里、没卖掉的蟹。货没卖完时，毛利会少一截，甚至是负数。不是算错了。</p>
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
