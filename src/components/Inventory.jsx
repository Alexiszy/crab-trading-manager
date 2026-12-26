import { memo } from "react";
import { m as motion, useReducedMotion } from "motion/react";
import { ChartColumn, Boxes, Plus } from "lucide-react";
import clsx from "clsx";
import { LOW_STOCK_AT, roundMoney, roundQty, sumMoney } from "../ledger.js";
import { formatQty, formatMonth, formatMoney } from "../format.js";
import { SpotlightCard as Card, RippleButton as Button, SlidingNumber, spring } from "./ui";

const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 });

function StockNumbers({ row }) {
  return (
    <dl className="stock-dl">
      <div className="stock-hero">
        <dt>剩余</dt>
        <dd className="stock-remaining">
          <SlidingNumber>{formatQty(row.remaining)}</SlidingNumber>
          <span className="stock-unit">斤</span>
        </dd>
      </div>
      {Object.entries({ purchased: "进货", sold: "卖出", lost: "损耗" }).map(([key, label]) => (
        <div key={key}>
          <dt>{label}</dt>
          <dd>
            <SlidingNumber>{formatQty(row[key])}</SlidingNumber>
          </dd>
        </div>
      ))}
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

export const Inventory = memo(function Inventory({ inventory, costMethod, lossOpen, onToggleLoss }) {
  const { rows, totals, oversold, legacyCount } = inventory;
  const count = (level) => rows.filter((row) => row.level === level).length;
  const negativeCount = count("negative");
  const lowCount = count("low");
  const emptyCount = count("empty");
  const labels = { negative: "已超卖", low: "偏低", empty: "已售完", ok: "充足" };
  return (
    <Card>
      <div className="line stock-toolbar">
        <h2>
          <Boxes />
          当前库存
        </h2>
        {onToggleLoss && (
          <Button
            id="toggle-loss-entry"
            className={lossOpen ? "" : "primary"}
            aria-expanded={!!lossOpen}
            onClick={onToggleLoss}
          >
            {lossOpen ? (
              "收起记损耗"
            ) : (
              <>
                <Plus size={16} />
                记损耗
              </>
            )}
          </Button>
        )}
      </div>
      {!!legacyCount && (
        <p className="status">
          有 {legacyCount} 笔旧记录未计入库存。<a href="#legacy-heading">待补录斤数</a>
        </p>
      )}
      {oversold && <p className="status status-bad">卖出和损耗超过进货，可能漏记了进货，请核对进货记录。</p>}
      <div className="inventory-bar" data-testid="inventory-summary">
        {rows.length ? (
          <>
            <span>
              共 <strong>{rows.length}</strong> 种规格
            </span>
            {negativeCount > 0 && <span className="badge badge-negative">{negativeCount} 种超卖</span>}
            {lowCount > 0 && <span className="badge badge-low">{lowCount} 种偏低</span>}
            {emptyCount > 0 && <span className="badge badge-empty">{emptyCount} 种已售完</span>}
            {negativeCount === 0 && lowCount === 0 && <span className="badge">库存正常</span>}
          </>
        ) : (
          "还没有按斤记的库存记录。"
        )}
      </div>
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
            <div className="stock-head">
              <h3>{r.spec}</h3>
              <span className="badge">{labels[r.level]}</span>
            </div>
            <StockNumbers row={r} />
          </article>
        ))}
      </div>
      <div
        className={"stock stock-total" + (totals.remaining < 0 ? " stock-negative" : "")}
        data-testid="stock-total"
      >
        <div className="stock-head">
          <h3>全部规格合计</h3>
        </div>
        <StockNumbers row={totals} />
      </div>
      <p className="hint mt-3">
        单位为斤（剩余 = 进货 − 卖出 − 损耗，不超过 {LOW_STOCK_AT} 斤标为偏低）。货值按各规格剩余斤数乘以
        {costMethod === "moving" ? "移动" : "全周期"}加权平均进价估算，超卖规格按零计；损耗率 = 损耗 ÷ 进货，无进货时不计算。
      </p>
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

function buildOverview(months) {
  return {
    profit: sumMoney(months.map((r) => r.profit)),
    revenue: sumMoney(months.map((r) => r.revenue)),
    cost: sumMoney(months.map((r) => r.cost)),
    sold: roundQty(months.reduce((sum, r) => sum + r.sold, 0)),
    purchased: roundQty(months.reduce((sum, r) => sum + r.purchased, 0)),
  };
}

function Chart({ months, summary, metric, actions }) {
  const reduce = useReducedMotion();
  const high = months.reduce((v, r) => Math.max(v, r[metric]), 0),
    low = months.reduce((v, r) => Math.min(v, r[metric]), 0);
  const scale = 124 / (high - low || 1),
    zero = high || low ? 28 + high * scale : 96;
  const ticks = [{ value: 0, top: zero, zero: true }];
  if (high > 0) {
    ticks.push({ value: high, top: 28 });
    if (high * scale >= 54) ticks.push({ value: high / 2, top: 28 + (high / 2) * scale });
  }
  if (low < 0) {
    ticks.push({ value: low, top: zero + Math.abs(low) * scale });
    if (high === 0 && Math.abs(low) * scale >= 54) {
      ticks.push({ value: low / 2, top: zero + (Math.abs(low) / 2) * scale });
    }
  }
  const formatTick = (v) =>
    v === 0 ? "0" : metric === "sold" ? `${formatQty(roundQty(v))} 斤` : formatMoney(roundMoney(v));
  const totals = summary ?? buildOverview(months);
  const compact = months.length <= 2;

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
      <div className={clsx("chart-stage", compact && "is-compact")}>
        <div className="chart" tabIndex={0} role="region" aria-label={`月${metrics[metric]}图`}>
          <div className="chart-canvas" style={{ minWidth: months.length > 2 ? months.length * 124 : undefined }}>
            {ticks.map((t, i) => (
              <span key={i} className={t.zero ? "axis axis-zero" : "axis"} style={{ top: t.top }}>
                <em>{formatTick(t.value)}</em>
              </span>
            ))}
            {months
              .slice()
              .reverse()
              .map((row) => {
                const value = row[metric];
                const height = Math.max(2, Math.abs(value) * scale);
                const month = formatMonth(row.month);
                const label = metric === "sold" ? `${formatQty(value)} 斤` : formatMoney(value);
                return (
                  <div key={row.month} className="column" title={`${month} ${metrics[metric]} ${label}`}>
                    <span
                      className={clsx("bar-tag", value < 0 && "warn")}
                      style={{ top: value < 0 ? zero + height + 5 : zero - height - 21 }}
                    >
                      {label}
                    </span>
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
                    <span className="column-month">{month}</span>
                  </div>
                );
              })}
          </div>
        </div>
        <div className="stats-overview">
          <div>
            <h3>{months.length === 1 ? `${formatMonth(months[0].month)}经营概览` : `近 ${months.length} 个月累计`}</h3>
            <div className="overview-hero mt-2">
              <span>累计利润</span>
              <strong className={totals.profit < 0 ? "warn" : totals.profit > 0 ? "ok" : ""}>
                {formatMoney(totals.profit)}
              </strong>
            </div>
          </div>
          <div className="overview-grid">
            <div>
              <span>销售额</span>
              <strong>{formatMoney(totals.revenue)}</strong>
            </div>
            <div>
              <span>总成本</span>
              <strong>{formatMoney(totals.cost)}</strong>
            </div>
            <div>
              <span>卖出斤数</span>
              <strong>{formatQty(totals.sold)} 斤</strong>
            </div>
            <div>
              <span>进货斤数</span>
              <strong>{formatQty(totals.purchased)} 斤</strong>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function Stats({ months, statsSummary, metric = "profit", costMethod = "all", actions }) {
  return (
    <Card>
      <h2>
        <ChartColumn />
        月度统计
      </h2>
      <p className="hint">只统计按斤记的记录。卖出和损耗都计入发生月份，与账目口径相同。</p>
      <CostMethod costMethod={costMethod} actions={actions} />
      {months.length ? (
        <Chart months={months} summary={statsSummary} metric={metric} actions={actions} />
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
                <dd className={row[key] < 0 ? "warn" : key === "profit" && row[key] > 0 ? "ok" : ""}>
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
