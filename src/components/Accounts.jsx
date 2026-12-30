import { useState } from "react";
import { flushSync } from "react-dom";
import { Copy, FileDown, Printer } from "lucide-react";
import clsx from "clsx";
import { formatDate, formatMoney, formatQty } from "../format.js";
import { ActionFeedback, AnimatedTabs, SpotlightCard as Card, SlidingNumber, RippleButton as Button } from "./ui";
import { Dates } from "./Filters.jsx";
import { CostMethod } from "./Inventory.jsx";

const tabs = [
  ["profit", "利润"],
  ["customers", "客户"],
  ["suppliers", "供货人"],
  ["statement", "对账单"],
];

function Range({ model: m, actions }) {
  const [range, setRange] = useState(m.range);
  const customer = m.statementDraft;
  const statement = m.accountsView === "statement";
  function submit(e) {
    e.preventDefault();
    flushSync(() => actions.setRange(range, statement ? customer : undefined));
    if (!statement || !document.querySelector(".statement")) return;
    const button = e.nativeEvent.submitter?.id;
    if (button === "print-statement") window.print();
    if (button === "copy-statement" || button === "pdf-statement") actions.shareStatement(button === "pdf-statement");
  }
  return (
    <Card className="range-card">
      <div className="line p-0 border-none">
        <h2>看哪一段时间</h2>
        <span className="range-badge">{rangeLabel(m.range)}</span>
      </div>
      <form id="range-form" onSubmit={submit}>
        {statement && (
          <label>
            客户
            <select
              id="statement-customer"
              name="customer"
              required
              value={customer}
              onChange={(e) => actions.selectCustomer(e.target.value)}
            >
              <option value="">请选择客户</option>
              {m.statementCustomers.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Dates
          range={range}
          change={(patch) => {
            const next = { ...range, ...patch };
            setRange(next);
            if ("from" in patch && "to" in patch) actions.setRange(next, statement ? customer : undefined);
          }}
        />
        <Button type="submit" className="primary">
          {statement ? "查看对账单" : "按这段看"}
        </Button>
      </form>
      <p className="hint">可以只填开始或只填结束，两个都空着就是全部，起止当天都算在内。</p>
      {m.accounts.invalidRange && <p className="warn mt-1">开始日期要比结束日期早，或者选同一天。</p>}
    </Card>
  );
}

function Statement({ model: m }) {
  if (!m.statementCustomer || m.accounts.invalidRange) return null;
  const { rows, totals } = m.statement;
  const status = m.statementStatus;
  const busy = status?.phase === "pending";
  const labels = ["斤数", "金额", "已收", "还欠"];
  const figures = (row) => [
    formatQty(row.quantity),
    formatMoney(row.amount),
    formatMoney(row.paid),
    formatMoney(row.owed),
  ];
  const cells = (row) => figures(row).map((v, i) => <td key={labels[i]}>{v}</td>);
  return (
    <section className="card statement">
      <div className="line p-0 border-none mb-2">
        <h2>对账单 · {m.statementCustomer}</h2>
        <div className="screen-only flex flex-wrap gap-2">
          <Button type="submit" form="range-form" id="copy-statement" disabled={busy}>
            <ActionFeedback action="copy" status={status} icon={Copy} pending="复制中…" success="已复制" error="请手动复制">
              复制微信对账单
            </ActionFeedback>
          </Button>
          {m.canExportPdf && (
            <Button type="submit" form="range-form" id="pdf-statement" disabled={busy}>
              <ActionFeedback action="pdf" status={status} icon={FileDown} pending="导出中…" success="已保存" error="导出失败">
                导出 PDF
              </ActionFeedback>
            </Button>
          )}
          <Button type="submit" form="range-form" id="print-statement">
            <Printer size={16} />
            打印对账单
          </Button>
        </div>
      </div>
      {status?.message && (
        <div className="screen-only mb-2" role="status">
          <p className={clsx(status.error && "warn", status.phase === "success" && "ok")}>{status.message}</p>
          {status.text && (
            <textarea
              aria-label="微信对账单"
              className="w-full"
              rows={6}
              readOnly
              value={status.text}
              onFocus={(e) => e.target.select()}
            />
          )}
        </div>
      )}
      <p className="hint">{rangeLabel(m.range)}</p>
      <table aria-label="卖货明细">
        <thead>
          <tr>
            {["日期", "规格", ...labels].map((l) => (
              <th key={l}>{l}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map((row) => (
              <tr key={row.id}>
                <td>{formatDate(row.date)}</td>
                <td>{row.spec}</td>
                {cells(row)}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={6}>这段时间没有卖货。</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <th colSpan={2}>合计</th>
            {cells(totals)}
          </tr>
        </tfoot>
      </table>
      <div className="statement-cards">
        {!rows.length && <p>这段时间没有卖货。</p>}
        {[...rows, totals].map((row) => (
          <article key={row.id ?? "total"} className="stock">
            <h3>{row === totals ? "合计" : formatDate(row.date) + " · " + row.spec}</h3>
            <dl>
              {figures(row).map((v, i) => (
                <div key={labels[i]}>
                  <dt>{labels[i]}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}

function Profit({ a, actions, costMethod }) {
  const metrics = [
    ["profit", "毛利", "销售收入减去卖出成本和损耗"],
    ["revenue", "销售收入", "这段时间卖货的货款"],
    ["cogs", "卖出成本", "卖掉的部分，按平均进价"],
    ["loss", "损耗", "死掉或丢失的，按平均进价"],
  ];
  return (
    <>
      <section className="stats" aria-label="收支">
        {metrics.map(([key, title, description]) => (
          <Card className={clsx("stat", key === "profit" && "stat-featured")} key={key}>
            <span>{title}</span>
            <strong
              data-testid={"stat-" + key}
              data-value={a[key]}
              className={
                a[key] < 0 || (key === "loss" && a.loss > 0)
                  ? "warn"
                  : key === "profit" && a.profit > 0
                    ? "ok"
                    : ""
              }
            >
              <SlidingNumber>{formatMoney(a[key])}</SlidingNumber>
            </strong>
            <small>{description}</small>
          </Card>
        ))}
      </section>
      <section className="accounts-core" aria-label="往来与进货概览">
        <div className="core-tile">
          <span>应收欠款（客户未结）</span>
          <strong className={a.owed > 0 ? "owed-text" : "ok"}>
            <SlidingNumber>{formatMoney(a.owed)}</SlidingNumber>
          </strong>
          <small>{a.customers.length ? `${a.customers.length} 位客户尚未结清` : "当前全部结清"}</small>
        </div>
        <div className="core-tile">
          <span>应付货款（供货未结）</span>
          <strong className={a.supplierOwed > 0 ? "owed-text" : "ok"}>
            <SlidingNumber>{formatMoney(a.supplierOwed)}</SlidingNumber>
          </strong>
          <small>已付供货人 {formatMoney(a.supplierPaid)}</small>
        </div>
        <div className="core-tile" data-testid="stat-spending" data-value={a.purchaseSpending}>
          <span>期内进货总额</span>
          <strong>
            <SlidingNumber>{formatMoney(a.purchaseSpending)}</SlidingNumber>
          </strong>
          <small>还没卖掉的蟹留在库存里，不从毛利里扣</small>
        </div>
      </section>
      <CostMethod actions={actions} costMethod={costMethod} />
      <Card>
        <div className="line pt-0">
          <h2>还没结清的客户</h2>
          <p className="owed-summary" data-testid="owed-total" data-value={a.owed}>
            合计还欠 <strong>{formatMoney(a.owed)}</strong>
          </p>
        </div>
        {a.customers.length ? (
          a.customers.map((r) => (
            <article
              className="account-row"
              key={r.customer}
              data-testid="owed-row"
              data-customer={r.customer}
              data-owed={r.owed}
            >
              <div>
                <h3>{r.customer}</h3>
                <small>{r.saleCount} 笔还没结清</small>
              </div>
              <div className="account-money">
                <strong className="owed-pill">还欠 {formatMoney(r.owed)}</strong>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button className="primary btn-sm" onClick={() => actions.openCustomerSales(r.customer, true)}>
                  去核销
                </Button>
                <Button className="btn-sm" onClick={() => actions.openStatement(r.customer)}>
                  查看对账单
                </Button>
              </div>
            </article>
          ))
        ) : (
          <p className="mt-3">这段时间里没有人欠款。卖货时如果没收齐，客户和金额会出现在这里。</p>
        )}
      </Card>
    </>
  );
}

function Contacts({ a, customers, actions }) {
  const rows = customers ? a.customerTotals : a.supplierTotals;
  const totalAmount = customers ? a.revenue : a.purchaseSpending;
  const totalPaid = customers ? a.received : a.supplierPaid;
  const totalOwed = customers ? a.owed : a.supplierOwed;

  return (
    <Card>
      <h2>{customers ? "每位客户" : "每位供货人"}</h2>
      <div className="summary summary-metrics">
        <div className="metric-key">
          <span>
            {customers ? "销售合计" : "进货合计"} · 共 {rows.length} 位
          </span>
          <strong>
            <SlidingNumber>{formatMoney(totalAmount)}</SlidingNumber>
          </strong>
        </div>
        <div className="metric-sub">
          <span>{customers ? "已收合计" : "已付合计"}</span>
          <strong>
            <SlidingNumber>{formatMoney(totalPaid)}</SlidingNumber>
          </strong>
        </div>
        <div className={clsx("metric-sub", totalOwed > 0 ? "is-owed" : "is-settled")}>
          <span>{customers ? "应收合计" : "应付合计"}</span>
          <strong>
            <SlidingNumber>{formatMoney(totalOwed)}</SlidingNumber>
          </strong>
        </div>
      </div>
      {!rows.length ? (
        <p className="mt-4">
          {customers
            ? "这段时间没有卖货。记一笔卖货之后，这里会按客户分开算。"
            : "这段时间没有进货。记一笔进货之后，这里会按供货人分开算。"}
        </p>
      ) : (
        <>
          <div className={clsx("contact-head", !customers && "is-supplier")} aria-hidden="true">
            <span>{customers ? "客户" : "供货人"}</span>
            <span>{customers ? "一共买了" : "进货金额"}</span>
            <span>{customers ? "已经付了" : "已付"}</span>
            <span>还欠</span>
            {customers && <span>操作</span>}
          </div>
          {rows.map((r) =>
            customers ? (
              <article
                key={r.customer}
                className="contact-row"
                data-testid="customer-total"
                data-customer={r.customer}
                data-bought={r.bought}
                data-paid={r.paid}
                data-owed={r.owed}
              >
                <div>
                  <h3>{r.customer}</h3>
                  <small>{r.saleCount} 笔卖货</small>
                </div>
                <div className="money-cell">
                  <span className="cell-label">一共买了</span>
                  <strong>{formatMoney(r.bought)}</strong>
                </div>
                <div className="money-cell">
                  <span className="cell-label">已经付了</span>
                  <span>{formatMoney(r.paid)}</span>
                </div>
                <div className="money-cell">
                  <span className="cell-label">还欠</span>
                  <strong className={r.owed > 0 ? "owed-pill" : "settled-pill ok"}>
                    {r.owed > 0 ? formatMoney(r.owed) : "已结清"}
                  </strong>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    className={r.owed > 0 ? "primary btn-sm" : "btn-sm"}
                    onClick={() => actions.openCustomerSales(r.customer, r.owed > 0)}
                  >
                    {r.owed > 0 ? "去核销" : "查看卖货"}
                  </Button>
                  <Button className="btn-sm" onClick={() => actions.openStatement(r.customer)}>
                    查看对账单
                  </Button>
                </div>
              </article>
            ) : (
              <article
                className="contact-row is-supplier"
                key={r.supplier}
                data-testid="supplier-total"
                data-supplier={r.supplier}
                data-spent={r.spent}
                data-count={r.purchaseCount}
              >
                <div>
                  <h3>{r.supplier}</h3>
                  <small>{r.purchaseCount} 笔进货</small>
                </div>
                <div className="money-cell">
                  <span className="cell-label">进货金额</span>
                  <strong>{formatMoney(r.spent)}</strong>
                </div>
                <div className="money-cell">
                  <span className="cell-label">已付</span>
                  <span>{formatMoney(r.paid)}</span>
                </div>
                <div className="money-cell">
                  <span className="cell-label">还欠</span>
                  <strong className={r.owed > 0 ? "owed-pill" : "settled-pill ok"}>
                    {r.owed > 0 ? formatMoney(r.owed) : "已付清"}
                  </strong>
                </div>
              </article>
            ),
          )}
        </>
      )}
    </Card>
  );
}

export function Accounts({ model: m, actions }) {
  return (
    <>
      <AnimatedTabs items={tabs} accounts value={m.accountsView} onChange={actions.setAccountsView} />
      <Range key={m.accountsView + m.ledgerRevision} model={m} actions={actions} />
      {m.accountsView === "statement" ? (
        <Statement model={m} />
      ) : m.accountsView === "profit" ? (
        <Profit a={m.accounts} actions={actions} costMethod={m.costMethod} />
      ) : (
        <Contacts a={m.accounts} actions={actions} customers={m.accountsView === "customers"} />
      )}
    </>
  );
}

function rangeLabel(range) {
  if (!range.from && !range.to) return "全部日期";
  if (range.from && range.to) return `${formatDate(range.from)} 至 ${formatDate(range.to)}`;
  if (range.from) return `${formatDate(range.from)} 及以后`;
  return `${formatDate(range.to)} 及以前`;
}
