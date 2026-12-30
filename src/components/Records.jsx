import { memo, useEffect, useRef } from "react";
import { LayoutGroup, m as motion } from "motion/react";
import { Ellipsis, ListFilter } from "lucide-react";
import clsx from "clsx";
import { amountOwed, amountPayable, lineTotal } from "../ledger.js";
import { formatMoney, formatQty, formatDate } from "../format.js";
import { Filter } from "./Filters.jsx";
import { spring, SpotlightCard as Card, SlidingNumber } from "./ui";
import { useStaticMotion } from "./ui/useStaticMotion.js";

function Controls({ kind, id, editing, actions, legacy, owed }) {
  const isEditing = editing?.type === kind && editing.id === id;
  if (legacy) {
    return (
      <div className="controls">
        <button
          type="button"
          disabled={isEditing}
          data-edit={kind}
          data-id={id}
          onClick={() => actions.startEdit(kind, id)}
        >
          补录斤数
        </button>
        <button
          type="button"
          className="danger"
          onClick={() => actions.removeRecord(kind, id)}
          data-delete={kind}
          data-id={id}
        >
          删除
        </button>
      </div>
    );
  }
  return (
    <div className="controls">
      {owed > 0 && kind === "sale" && (
        <button
          type="button"
          data-repayment={id}
          disabled={isEditing}
          onClick={() => actions.openRepayment(id)}
        >
          记回款
        </button>
      )}
      {owed > 0 && (
        <button
          type="button"
          className="settle"
          data-settle={kind}
          data-id={id}
          disabled={isEditing}
          onClick={() => actions.settle(kind, id)}
        >
          {kind === "sale" ? "收齐" : "付清"}
        </button>
      )}
      <details
        className="more-menu"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            e.currentTarget.open = false;
          }
        }}
      >
        <summary aria-label="更多操作" title="更多操作">
          <Ellipsis size={16} />
        </summary>
        <div className="more-popover">
          <button
            type="button"
            disabled={isEditing}
            data-edit={kind}
            data-id={id}
            onClick={(e) => {
              e.currentTarget.closest("details").open = false;
              actions.startEdit(kind, id);
            }}
          >
            修改
          </button>
          <button
            type="button"
            className="danger"
            onClick={(e) => {
              e.currentTarget.closest("details").open = false;
              actions.removeRecord(kind, id);
            }}
            data-delete={kind}
            data-id={id}
          >
            删除
          </button>
        </div>
      </details>
    </div>
  );
}

export function Legacy({ model, actions }) {
  if (!model.legacyCount) return null;
  return (
    <LegacyList
      count={model.legacyCount}
      records={model.legacyRecords}
      revision={model.ledgerRevision}
      range={model.legacyFilter}
      editing={model.editing}
      actions={actions}
    />
  );
}

const LegacyList = memo(function LegacyList({ count, records, revision, range, editing, actions }) {
  return (
    <Card>
      <h2 id="legacy-heading">待补录斤数（{count} 笔旧记录）</h2>
      <p className="hint">
        这些记录原来按「只」记账，暂未计入库存和账目。请逐笔填写实际斤数，进货和卖货还需填写每斤单价。
      </p>
      <Filter key={revision} kind="legacy" range={range} actions={actions} />
      <div data-filter-results="legacy">
        {records.length
          ? records.map(({ kind, label, record: r }) => (
              <article className="line" key={r.id}>
                <p>
                  {label} · {formatDate(r.date)} · {r.spec} · {formatQty(r.quantity)} 只
                  {r.supplier || r.customer ? " · " + (r.supplier || r.customer) : ""}
                  {r.unitPrice === undefined ? "" : " · 原单价 " + formatMoney(r.unitPrice) + "/只"}
                  {kind === "sale" ? " · 原已收 " + formatMoney(r.amountReceived) : ""}
                  {r.note ? " · " + r.note : ""}
                </p>
                <Controls legacy kind={kind} id={r.id} editing={editing} actions={actions} />
              </article>
            ))
          : "没有找到记录。"}
      </div>
    </Card>
  );
});

const Row = memo(function Row({ r, kind, editing, fresh, actions, position }) {
  const ref = useRef(null);
  useEffect(() => {
    if (fresh) ref.current.scrollIntoView({ block: "nearest" });
  }, [fresh]);
  const loss = kind === "loss";
  const sale = kind === "sale";
  const Article = position == null ? "article" : motion.article;
  const owed = loss ? 0 : sale ? amountOwed(r) : amountPayable(r);
  return (
    <Article
      ref={ref}
      {...(position != null && { layout: "position", transition: spring })}
      className={clsx(
        "record",
        kind === "purchase" && "is-purchase",
        loss && "is-loss",
        { "is-fresh": fresh, "is-editing": editing?.id === r.id },
      )}
      data-id={r.id}
      {...(loss && { "data-testid": "loss-row", "data-spec": r.spec, "data-quantity": r.quantity })}
    >
      {loss ? (
        <>
          <div>
            <h3>{r.spec}</h3>
            <small className="record-meta">{formatDate(r.date)}</small>
          </div>
          <div>
            <p className="hint">
              {formatQty(r.quantity)} {r.unit}
            </p>
            {r.note && <p className="record-note">{r.note}</p>}
          </div>
          <div className="record-amount">
            <strong data-testid="loss-cost" data-value={r.cost}>
              {formatMoney(r.cost)}
            </strong>
          </div>
        </>
      ) : (
        <>
          <div>
            <h3>{r.supplier || r.customer}</h3>
            <small className="record-meta">
              {formatDate(r.date)} · {r.spec}
            </small>
            <p className="hint">
              {formatQty(r.quantity)} {r.unit} × {formatMoney(r.unitPrice)}
            </p>
            {r.note && <p className="record-note">{r.note}</p>}
          </div>
          <div className="record-amount">
            <span className="record-money">{formatMoney(lineTotal(r.quantity, r.unitPrice))}</span>
          </div>
          <div className="record-balance">
            {owed > 0 ? (
              <strong className="owed-pill">{(sale ? "还欠 " : "欠付 ") + formatMoney(owed)}</strong>
            ) : (
              <span className="settled-pill ok">{sale ? "已收齐" : "已付清"}</span>
            )}
          </div>
        </>
      )}
      <Controls kind={kind} id={r.id} editing={editing} actions={actions} owed={owed} />
    </Article>
  );
});

const VisibleRows = memo(function VisibleRows({ rows, limit, kind, editing, flashId, actions }) {
  const visible = rows.slice(0, limit);
  const reduce = useStaticMotion();
  // Include position in memo comparisons so existing rows measure before a new row pushes them down.
  const animate = !reduce && visible.length <= 50;
  return (
    <LayoutGroup>
      {visible.map((r, index) => (
        <Row
          key={r.id}
          r={r}
          position={animate ? index : null}
          kind={kind}
          editing={editing}
          fresh={flashId === r.id}
          actions={actions}
        />
      ))}
      {visible.length < rows.length && (
        <div className="list-paging">
          <span className="hint" role="status">
            已显示 {visible.length} / {rows.length} 笔
          </span>
          <button type="button" onClick={() => actions.showMore(false)}>
            显示更多
          </button>
          <button type="button" onClick={() => actions.showMore(true)}>
            展开全部
          </button>
        </div>
      )}
    </LayoutGroup>
  );
});

export function Records({ model: m, actions, kind, noun }) {
  const rows = m.purchases ?? m.sales ?? m.losses,
    total = m.purchaseTotal ?? m.saleTotal;
  const { customer, query, from, to, owedOnly } = m.filter,
    filtered = customer || query?.trim() || from || to || owedOnly;
  const loss = kind === "loss";
  const sale = kind === "sale";
  const owedTotal = (sale ? m.saleOwed : m.purchaseOwed) ?? 0;
  const paidTotal = (sale ? m.saleReceived : m.purchasePaid) ?? total;
  const countLabel = `${filtered ? "找到" : "共"} ${rows.length} 笔`;

  return (
    <Card className="list-card">
      <h2>
        <ListFilter />
        {noun}记录
      </h2>
      <Filter key={m.ledgerRevision} kind={kind} range={m.filter} actions={actions} />
      <div data-filter-results={kind}>
        {loss ? (
          <div className="summary" data-testid="loss-count" data-value={total}>
            <span>{countLabel}</span>
            <span>{m.costMethod === "moving" ? "按移动加权平均进价" : "按全周期平均进价"}</span>
          </div>
        ) : (
          <div
            className="summary summary-metrics"
            data-testid={kind + "-total"}
            data-value={total}
          >
            {sale && owedOnly ? (
              <>
                <div className="metric-key is-owed">
                  <span>还欠合计 · {countLabel}</span>
                  <strong>
                    <SlidingNumber>{formatMoney(owedTotal)}</SlidingNumber>
                  </strong>
                </div>
                <div className="metric-sub">
                  <span>货款总额</span>
                  <strong>
                    <SlidingNumber>{formatMoney(total)}</SlidingNumber>
                  </strong>
                </div>
                <div className="metric-sub">
                  <span>已收</span>
                  <strong>
                    <SlidingNumber>{formatMoney(paidTotal)}</SlidingNumber>
                  </strong>
                </div>
              </>
            ) : (
              <>
                <div className="metric-key">
                  <span>
                    {sale ? "货款合计" : "进货合计"} · {countLabel}
                  </span>
                  <strong>
                    <SlidingNumber>{formatMoney(total)}</SlidingNumber>
                  </strong>
                </div>
                <div className="metric-sub">
                  <span>{sale ? "已收" : "已付"}</span>
                  <strong>
                    <SlidingNumber>{formatMoney(paidTotal)}</SlidingNumber>
                  </strong>
                </div>
                <div className={clsx("metric-sub", owedTotal > 0 ? "is-owed" : "is-settled")}>
                  <span>{sale ? "未收欠款" : "应付欠款"}</span>
                  <strong>
                    <SlidingNumber>{formatMoney(owedTotal)}</SlidingNumber>
                  </strong>
                </div>
              </>
            )}
          </div>
        )}
        {rows.length ? (
          <>
            {!loss && (
              <div className={clsx("record-head", kind === "purchase" && "is-purchase")} aria-hidden="true">
                <span>{sale ? "客户与规格" : "供货人与规格"}</span>
                <span>{sale ? "货款" : "金额"}</span>
                <span>{sale ? "未收 / 状态" : "欠付 / 状态"}</span>
                <span>操作</span>
              </div>
            )}
            <VisibleRows
              rows={rows}
              limit={m.visibleLimit}
              kind={kind}
              editing={m.editing}
              flashId={m.flashId}
              actions={actions}
            />
          </>
        ) : (
          <div className="empty">
            <img src="./lake.svg" alt="" width="268" height="128" />
            <h3>{filtered ? "没有找到记录。" : "还没有" + noun + "。"}</h3>
            {!filtered && (
              <p>
                {loss
                  ? "蟹死了或丢了，点上方「记损耗」填好日期、规格和数量记下来。"
                  : "在表单里填好日期、" +
                    (kind === "purchase" ? "供货人" : "客户") +
                    "、规格、数量和单价，再点按钮记下来。"}
              </p>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
