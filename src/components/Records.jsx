import { memo, useEffect, useRef } from "react";
import { motion } from "motion/react";
import { ListFilter } from "lucide-react";
import clsx from "clsx";
import { amountOwed, lineTotal } from "../ledger.js";
import { formatMoney, formatQty, formatDate } from "../format.js";
import { Filter } from "./Filters.jsx";
import { spring, SpotlightCard as Card, SlidingNumber } from "./ui";

function Controls({ kind, id, editing, actions, legacy }) {
  return (
    <div className="controls">
      <button
        type="button"
        disabled={editing?.type === kind && editing.id === id}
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
export function Legacy({ model: m, actions }) {
  if (!m.legacyCount) return null;
  return (
    <Card>
      <h2 id="legacy-heading">待补录斤数（{m.legacyCount} 笔旧记录）</h2>
      <p className="hint">
        这些记录原来按「只」记账，暂未计入库存和账目。请逐笔填写实际斤数，进货和卖货还需填写每斤单价。
      </p>
      <Filter key={m.ledgerRevision} kind="legacy" range={m.legacyFilter} actions={actions} />
      <div data-filter-results="legacy">
        {m.legacyRecords.length
          ? m.legacyRecords.map(({ kind, label, record: r }) => (
              <article className="line" key={r.id}>
                <p>
                  {label} · {formatDate(r.date)} · {r.spec} · {formatQty(r.quantity)} 只
                  {r.supplier || r.customer ? " · " + (r.supplier || r.customer) : ""}
                  {r.unitPrice === undefined ? "" : " · 原单价 " + formatMoney(r.unitPrice) + "/只"}
                  {kind === "sale" ? " · 原已收 " + formatMoney(r.amountReceived) : ""}
                  {r.note ? " · " + r.note : ""}
                </p>
                <Controls legacy kind={kind} id={r.id} editing={m.editing} actions={actions} />
              </article>
            ))
          : "没有找到记录。"}
      </div>
    </Card>
  );
}

const Row = memo(function Row({ r, kind, editing, fresh, actions }) {
  const ref = useRef(null);
  useEffect(() => {
    if (fresh) ref.current.scrollIntoView({ block: "nearest" });
  }, [fresh]);
  const loss = kind === "loss",
    owed = kind === "sale" && amountOwed(r);
  return (
    <motion.article
      ref={ref}
      initial={{ y: 8 }}
      animate={{ y: 0 }}
      layout="position"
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
      </div>
      <div className="text-right">
        {loss ? (
          <strong data-testid="loss-cost" data-value={r.cost}>
            {formatMoney(r.cost)}
          </strong>
        ) : (
          <strong>{formatMoney(lineTotal(r.quantity, r.unitPrice))}</strong>
        )}
        {kind === "sale" && (
          <p className={owed > 0 ? "warn" : "ok"}>{owed > 0 ? "欠 " + formatMoney(owed) : "已收齐"}</p>
        )}
      </div>
      <Controls kind={kind} id={r.id} editing={editing} actions={actions} />
    </motion.article>
  );
});

export function Records({ model: m, actions, kind, noun }) {
  const rows = m.purchases ?? m.sales ?? m.losses,
    total = m.purchaseTotal ?? m.saleTotal;
  const { query, from, to } = m.filter,
    filtered = query?.trim() || from || to;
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
            "金额按平均进价"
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
          rows.map((r) => (
            <Row
              key={r.id}
              r={r}
              kind={kind}
              editing={m.editing}
              fresh={m.flashId === r.id}
              actions={actions}
            />
          ))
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
