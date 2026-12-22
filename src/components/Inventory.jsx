import { motion, useReducedMotion } from "motion/react";
import { ChartColumn, Boxes } from "lucide-react";
import { LOW_STOCK_AT } from "../ledger.js";
import { formatQty, formatMonth, formatMoney } from "../format.js";
import { SpotlightCard as Card, SlidingNumber, spring } from "./ui";

function StockNumbers({ row }) {
  return (
    <dl>
      {Object.entries({ purchased: "进货", sold: "卖出", lost: "损耗", remaining: "剩余" }).map(
        ([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              <SlidingNumber>{formatQty(row[key])}</SlidingNumber>
            </dd>
          </div>
        ),
      )}
    </dl>
  );
}
export function Inventory({ inventory }) {
  const { rows, totals, oversold, legacyCount } = inventory;
  const count = (level) => rows.filter((row) => row.level === level).length;
  const labels = { negative: "已超卖", low: "偏低", empty: "已售完", ok: "充足" };
  return (
    <Card>
      <h2>
        <Boxes />
        当前库存
      </h2>
      <p className="hint">单位为斤。剩余 = 进货 − 卖出 − 损耗。剩余不超过 {LOW_STOCK_AT} 斤时标为偏低。</p>
      {!!legacyCount && (
        <p>
          有 {legacyCount} 笔旧记录未计入库存。<a href="#legacy-heading">待补录斤数</a>
        </p>
      )}
      {oversold && <p className="warn">卖出和损耗超过进货，可能漏记了进货。</p>}
      <p className="summary" data-testid="inventory-summary">
        {rows.length
          ? `共 ${rows.length} 种，${count("negative")} 种超卖，${count("low")} 种偏低。`
          : "还没有按斤记的库存记录。"}
      </p>
      <div className="stock-grid">
        {rows.map((r) => (
          <article
            key={r.spec}
            className={"stock stock-" + r.level}
            data-testid="stock-row"
            data-spec={r.spec}
            data-unit={r.unit}
            data-remaining={r.remaining}
            data-lost={r.lost}
          >
            <h3>
              {r.spec} <span className="badge">{labels[r.level]}</span>
            </h3>
            <StockNumbers row={r} />
          </article>
        ))}
      </div>
      <div
        className={"stock stock-total" + (totals.remaining < 0 ? " stock-negative" : "")}
        data-testid="stock-total"
      >
        <h3>合计</h3>
        <StockNumbers row={totals} />
      </div>
    </Card>
  );
}
function Chart({ months }) {
  const reduce = useReducedMotion();
  const high = months.reduce((v, r) => Math.max(v, r.profit), 0),
    low = months.reduce((v, r) => Math.min(v, r.profit), 0);
  const scale = 118 / (high - low || 1),
    zero = high || low ? 16 + high * scale : 75;
  return (
    <div className="chart" tabIndex={0} role="region" aria-label="月利润图">
      <div style={{ minWidth: months.length * 134 }}>
        <span className="axis" style={{ top: zero }}>
          0
        </span>
        {months.map(({ month, profit }) => {
          const height = Math.abs(profit) * scale;
          return (
            <div key={month} className="column">
              <motion.div
                className={profit < 0 ? "loss-bar" : "profit-bar"}
                style={{
                  top: profit < 0 ? zero : zero - height,
                  height,
                  transformOrigin: profit < 0 ? "top" : "bottom",
                }}
                initial={reduce ? false : { scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={spring}
              />
              {formatMonth(month)}
              <strong className={profit < 0 ? "warn" : ""}>{formatMoney(profit)}</strong>
            </div>
          );
        })}
      </div>
    </div>
  );
}
export function Stats({ months }) {
  return (
    <Card>
      <h2>
        <ChartColumn />
        月度统计
      </h2>
      <p className="hint">
        只统计按斤记的记录。成本按各规格全部进货的加权平均价计算，卖出和损耗都计入发生月份，与账目口径相同。
      </p>
      {months.length ? <Chart months={months} /> : <p className="summary">还没有按斤记的记录。</p>}
      {months.map((row) => (
        <article className="stock month" key={row.month}>
          <h3>{formatMonth(row.month)}</h3>
          <dl>
            {Object.entries({
              purchased: "进货（斤）",
              sold: "卖出（斤）",
              revenue: "销售额",
              cost: "成本",
              profit: "利润",
            }).map(([key, label], i) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd className={row[key] < 0 ? "warn" : ""}>
                  {i < 2 ? formatQty(row[key]) : formatMoney(row[key])}
                </dd>
              </div>
            ))}
          </dl>
        </article>
      ))}
    </Card>
  );
}
