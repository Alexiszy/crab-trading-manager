import { memo } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { ChartColumn, Boxes } from "lucide-react";
import { LOW_STOCK_AT } from "../ledger.js";
import { formatQty, formatMonth, formatMoney } from "../format.js";
import { SpotlightCard as Card, SlidingNumber, spring } from "./ui";

const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 });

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
      <div>
        <dt>估算货值</dt>
        <dd>{formatMoney(row.value)}</dd>
      </div>
      <div>
        <dt>损耗率</dt>
        <dd>{row.lossRate == null ? "—" : percent.format(row.lossRate)}</dd>
      </div>
    </dl>
  );
}
export const Inventory = memo(function Inventory({ inventory, costMethod }) {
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
      <p className="hint">
        货值按各规格剩余斤数乘以{costMethod === "moving" ? "移动" : "全周期"}加权平均进价估算，超卖规格按零计。
        损耗率为损耗斤数除以进货斤数，无进货时不计算。
      </p>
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
});

export function CostMethod({ costMethod, actions }) {
  return (
    <div className="cost-method">
      <div className="quick" role="group" aria-label="成本口径">
        {Object.entries({ all: "全周期加权平均", moving: "移动加权平均" }).map(([method, label]) => (
          <button
            type="button"
            key={method}
            data-cost-method={method}
            aria-pressed={method === costMethod}
            onClick={() => actions.setCostMethod(method)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="hint">
        {costMethod === "moving"
          ? "每次进货后重算库存均价，按出库时的均价算成本。同日先算进货，再算卖货和损耗。没有进价时成本按零计，后续进货不追溯。"
          : "同一规格的全部按斤进货金额除以进货斤数，得到全周期平均进价。新进货会改变历史均价和毛利。"}
      </p>
    </div>
  );
}

const metrics = { profit: "利润", revenue: "销售额", sold: "卖出斤数" };

function Chart({ months, metric, actions }) {
  const reduce = useReducedMotion();
  const high = months.reduce((v, r) => Math.max(v, r[metric]), 0),
    low = months.reduce((v, r) => Math.min(v, r[metric]), 0);
  const scale = 118 / (high - low || 1),
    zero = high || low ? 16 + high * scale : 75;
  return (
    <>
      <div className="quick" role="group" aria-label="月度图表指标">
        {Object.entries(metrics).map(([key, label]) => (
          <button
            type="button"
            key={key}
            data-metric={key}
            aria-pressed={key === metric}
            onClick={() => actions.setMetric(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="chart" tabIndex={0} role="region" aria-label={`月${metrics[metric]}图`}>
        <div style={{ minWidth: months.length * 134 }}>
          <span className="axis" style={{ top: zero }}>0</span>
          {months.slice().reverse().map((row) => {
            const value = row[metric];
            const height = Math.max(2, Math.abs(value) * scale);
            const month = formatMonth(row.month);
            const label = metric === "sold" ? `${formatQty(value)} 斤` : formatMoney(value);
            return (
              <div key={row.month} className="column" title={`${month} ${metrics[metric]} ${label}`}>
                <motion.div
                  className={value < 0 ? "loss-bar" : value === 0 ? "zero-bar" : "profit-bar"}
                  style={{
                    top: value < 0 ? zero : zero - height,
                    height,
                    transformOrigin: value < 0 ? "top" : "bottom",
                  }}
                  initial={reduce ? false : { scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={spring}
                />
                {month}
                <strong className={value < 0 ? "warn" : ""}>{label}</strong>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
export function Stats({ months, metric = "profit", costMethod = "all", actions }) {
  return (
    <Card>
      <h2>
        <ChartColumn />
        月度统计
      </h2>
      <p className="hint">
        只统计按斤记的记录。卖出和损耗都计入发生月份，与账目口径相同。
      </p>
      <CostMethod costMethod={costMethod} actions={actions} />
      {months.length ? (
        <Chart months={months} metric={metric} actions={actions} />
      ) : (
        <p className="summary">还没有按斤记的记录。</p>
      )}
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
