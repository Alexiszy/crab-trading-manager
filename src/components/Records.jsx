import { memo, useEffect, useRef } from "react";
import { m as motion } from "motion/react";
import { ListFilter } from "lucide-react";
import clsx from "clsx";
import { amountOwed, amountPayable, lineTotal } from "../ledger.js";
import { formatMoney, formatQty, formatDate } from "../format.js";
import { Filter } from "./Filters.jsx";
import { spring, SpotlightCard as Card, SlidingNumber } from "./ui";

function Controls({ kind, id, editing, actions, legacy, owed }) {
  const isEditing = editing?.type === kind && editing.id === id;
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
      <button
        type="button"
        disabled={isEditing}
        data-edit={kind}
        data-id={id}
        onClick={() => actions.startEdit(kind, id)}
      >
        {legacy ? "补录斤数" : "修改"}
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

const Row = memo(function Row({ r, kind, editing, fresh, actions, animate }) {
  const ref = useRef(null);
  useEffect(() => {
    if (fresh) ref.current.scrollIntoView({ block: "nearest" });
  }, [fresh]);
  const loss = kind === "loss";
  const sale = kind === "sale";
  const owed = loss ? 0 : sale ? amountOwed(r) : amountPayable(r);
  return (
    <motion.article
      ref={ref}
      initial={animate ? { y: 8 } : false}
      animate={{ y: 0 }}
      layout={animate && "position"}
      transition={spring}
      className={clsx("record", { "is-fresh": fresh, "is-editing": editing?.id === r.id })}
      data-id={r.id}
      {...(loss && { "data-testid": "loss-row", "data-spec": r.spec, "data-quantity": r.quantity })}
    >
      <div>
        <h3>{loss ? r.spec : r.supplier || r.customer}</h3>
        <small>{formatDate(r.date)}</small>
      </div>
      <div>
        {loss ? r.note : r.spec}
        <p className="hint">
          {formatQty(r.quantity)} {r.unit}
          {!loss && " × " + formatMoney(r.unitPrice)}
        </p>
        {!loss && r.note && <p className="record-note">{r.note}</p>}
      </div>
      <div className="record-amount">
        {loss ? (
          <strong data-testid="loss-cost" data-value={r.cost}>
            {formatMoney(r.cost)}
          </strong>
        ) : (
          <strong>{formatMoney(lineTotal(r.quantity, r.unitPrice))}</strong>
        )}
        {!loss && (
          <p className={owed > 0 ? "warn" : "ok"}>
            {owed > 0 ? (sale ? "还欠 " : "欠付 ") + formatMoney(owed) : sale ? "已收齐" : "已付清"}
          </p>
        )}
      </div>
      <Controls kind={kind} id={r.id} editing={editing} actions={actions} owed={owed} />
    </motion.article>
  );
});

const VisibleRows = memo(function VisibleRows({ rows, limit, kind, editing, flashId, actions }) {
  const visible = rows.slice(0, limit);
  return (
    <>
      {visible.map((r) => (
        <Row
          key={r.id}
          r={r}
          animate={visible.length <= 50}
          kind={kind}
          editing={editing}
          fresh={flashId === r.id}
          actions={actions}
        />
      ))}
      {visible.length < rows.length && (
        <div className="list-paging">
          <span className="hint" role="status">已显示 {visible.length} / {rows.length} 笔</span>
          <button type="button" onClick={() => actions.showMore(false)}>显示更多</button>
          <button type="button" onClick={() => actions.showMore(true)}>展开全部</button>
        </div>
      )}
    </>
  );
});

export function Records({ model: m, actions, kind, noun }) {
  const rows = m.purchases ?? m.sales ?? m.losses,
    total = m.purchaseTotal ?? m.saleTotal;
  const { customer, query, from, to, owedOnly } = m.filter,
    filtered = customer || query?.trim() || from || to || owedOnly;
  const loss = kind === "loss";
  return (
    <Card className="list-card">
      <h2>
        <ListFilter />
        {noun}记录
      </h2>
      <Filter key={m.ledgerRevision} kind={kind} range={m.filter} actions={actions} />
      <div data-filter-results={kind}>
        <div className="summary" data-testid={loss ? "loss-count" : kind + "-total"} data-value={total}>
          <span>
            {filtered ? "找到" : "共"} {rows.length} 笔
          </span>
          {loss ? (
            m.costMethod === "moving" ? "按移动加权平均进价" : "按全周期平均进价"
          ) : (
            <span>
              合计{" "}
              <strong>
                <SlidingNumber>{formatMoney(total)}</SlidingNumber>
              </strong>
            </span>
          )}
        </div>
        {rows.length ? (
          <VisibleRows
            rows={rows}
            limit={m.visibleLimit}
            kind={kind}
            editing={m.editing}
            flashId={m.flashId}
            actions={actions}
          />
        ) : (
          <div className="empty">
            <img src="./lake.svg" alt="" width="268" height="128" />
            <h3>{filtered ? "没有找到记录。" : "还没有" + noun + "。"}</h3>
            {!filtered && (
              <p>
                {loss
                  ? "蟹死了或丢了，在表单里填日期、规格和数量，再点按钮记下来。"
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
