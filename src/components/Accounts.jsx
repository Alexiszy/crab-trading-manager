import { useState } from "react";
import { flushSync } from "react-dom";
import { Printer } from "lucide-react";
import { formatDate, formatMoney, formatQty } from "../format.js";
import { AnimatedTabs, SpotlightCard as Card, SlidingNumber, RippleButton as Button } from "./ui";
import { Dates } from "./Filters.jsx";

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
    if (e.nativeEvent.submitter?.id === "print-statement" && document.querySelector(".statement"))
      window.print();
  }
  return (
    <Card className="range-card">
      <h2>看哪一段时间</h2>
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
              {m.customers.map((name) => (
                <option key={name}>{name}</option>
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
      <p className="hint">可以只填开始，或只填结束。两个都空着就是全部。开始和结束这两天都算在内。</p>
      <p>{rangeLabel(m.range)}</p>
      {m.accounts.invalidRange && <p className="warn">开始日期要比结束日期早，或者选同一天。</p>}
    </Card>
  );
}
function Statement({ model: m }) {
  if (!m.statementCustomer || m.accounts.invalidRange) return null;
  const { rows, totals } = m.statement;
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
      <div className="line">
        <h2>对账单 · {m.statementCustomer}</h2>
        <Button type="submit" form="range-form" id="print-statement">
          <Printer size={16} />
          打印对账单
        </Button>
      </div>
      <p>{rangeLabel(m.range)}</p>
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

function Profit({ a }) {
  const metrics = [
    ["revenue", "销售收入", "这段时间卖货的货款"],
    ["cogs", "卖出成本", "卖掉的部分，按平均进价"],
    ["loss", "损耗", "死掉或丢失的，按平均进价"],
    ["profit", "毛利", "销售收入减去卖出成本和损耗"],
  ];
  return (
    <>
      <section className="stats" aria-label="收支">
        {metrics.map(([key, title, description]) => (
          <Card className="stat" key={key}>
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
      <div>
        <p className="hint" data-testid="profit-method">
          同一规格用全部按斤进货金额除以进货斤数得到平均进价，毛利只扣掉卖掉的和损耗的成本，库存里的蟹不扣。
        </p>
        <p data-testid="stat-spending" data-value={a.purchaseSpending}>
          这段时间进货一共花了 <strong>{formatMoney(a.purchaseSpending)}</strong>
          。还没卖掉的蟹留在库存里，不从毛利里扣。
        </p>
      </div>
      <Card>
        <div className="line">
          <h2>还没结清的客户</h2>
          <p data-testid="owed-total" data-value={a.owed}>
            合计还欠 {formatMoney(a.owed)}
          </p>
        </div>
        {a.customers.length ? (
          a.customers.map((r) => (
            <article
              className="line"
              key={r.customer}
              data-testid="owed-row"
              data-customer={r.customer}
              data-owed={r.owed}
            >
              <h3>{r.customer}</h3>
              {r.saleCount} 笔还没结清<strong className="warn">还欠 {formatMoney(r.owed)}</strong>
            </article>
          ))
        ) : (
          <p>这段时间里没有人欠款。卖货时如果没收齐，客户和金额会出现在这里。</p>
        )}
      </Card>
    </>
  );
}
function Contacts({ a, customers }) {
  const rows = customers ? a.customerTotals : a.supplierTotals;
  return (
    <Card>
      <h2>{customers ? "每位客户" : "每位供货人"}</h2>
      <p className="hint">{customers ? "一共买了多少、付了多少、还欠多少" : "这段时间向他进了多少钱的货"}</p>
      {!rows.length &&
        (customers
          ? "这段时间没有卖货。记一笔卖货之后，这里会按客户分开算。"
          : "这段时间没有进货。记一笔进货之后，这里会按供货人分开算。")}
      {rows.map((r) =>
        customers ? (
          <article
            key={r.customer}
            className="stock"
            data-testid="customer-total"
            data-customer={r.customer}
            data-bought={r.bought}
            data-paid={r.paid}
            data-owed={r.owed}
          >
            <h3>
              {r.customer} <small>{r.saleCount} 笔卖货</small>
            </h3>
            <dl>
              <div>
                <dt>一共买了</dt>
                <dd>{formatMoney(r.bought)}</dd>
              </div>
              <div>
                <dt>已经付了</dt>
                <dd>{formatMoney(r.paid)}</dd>
              </div>
              <div>
                <dt>还欠</dt>
                <dd className={r.owed > 0 ? "warn" : ""}>{formatMoney(r.owed)}</dd>
              </div>
            </dl>
          </article>
        ) : (
          <article
            className="line"
            key={r.supplier}
            data-testid="supplier-total"
            data-supplier={r.supplier}
            data-spent={r.spent}
            data-count={r.purchaseCount}
          >
            <h3>{r.supplier}</h3>
            {r.purchaseCount} 笔进货<strong>进货金额 {formatMoney(r.spent)}</strong>
          </article>
        ),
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
        <Profit a={m.accounts} />
      ) : (
        <Contacts a={m.accounts} customers={m.accountsView === "customers"} />
      )}
    </>
  );
}
function rangeLabel(range) {
  if (!range.from && !range.to) return "正在看全部日期。";
  if (range.from && range.to)
    return `正在看 ${formatDate(range.from)} 至 ${formatDate(range.to)}，两天都算在内。`;
  if (range.from) return `正在看 ${formatDate(range.from)} 及以后。`;
  return `正在看 ${formatDate(range.to)} 及以前。`;
}
