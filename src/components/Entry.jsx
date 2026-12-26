import { memo, useEffect, useRef, useState } from "react";
import { Plus, PenLine, Tags, Users } from "lucide-react";
import { formatMoney, formatMonthDay } from "../format.js";
import { isLegacyCount } from "../ledger.js";
import { SpotlightCard as Card, SlidingNumber, RippleButton as Button } from "./ui";
import { DateField } from "./Filters.jsx";

const Choices = memo(function Choices({ values, name, actions, empty }) {
  return (
    <>
      <datalist id={name + "-list"}>
        {values.map((value) => (
          <option key={value} value={value} />
        ))}
      </datalist>
      {values.length ? (
        <div
          className="chips"
          aria-label={"点一下填入" + { supplier: "供货人", customer: "客户", spec: "规格" }[name]}
        >
          {values.map((value) => (
            <button
              type="button"
              key={value}
              {...{ ["data-fill-" + name]: value }}
              onClick={(e) => {
                actions.changeField(name, value);
                e.currentTarget.form.elements[name].focus();
              }}
            >
              {value}
            </button>
          ))}
        </div>
      ) : (
        <p className="hint">{empty}</p>
      )}
    </>
  );
});

export function Entry({ model: m, actions, kind, noun, onCollapse }) {
  const { form: f, editRecord: record, preview } = m;
  const purchase = kind === "purchase",
    loss = kind === "loss",
    amountField = purchase ? "amountPaid" : "amountReceived",
    who = purchase ? "supplier" : "customer";
  const card = useRef(null);
  const noteInput = useRef(null);
  const [noteOpen, setNoteOpen] = useState(Boolean(f.note));

  useEffect(() => {
    setNoteOpen(Boolean(f.note));
  }, [record?.id, kind]);

  useEffect(() => {
    if (m.flashId && !f.note) setNoteOpen(false);
  }, [m.flashId, f.note]);

  useEffect(() => {
    if (record) {
      card.current.focus({ preventScroll: true });
      card.current.scrollIntoView({ block: "start" });
    }
  }, [record]);

  const field = (name) => ({
    name,
    value: f[name],
    onChange: (e) => actions.changeField(name, e.target.value),
  });

  return (
    <Card ref={card} tabIndex={-1} className={record ? "editing-form" : ""}>
      {onCollapse ? (
        <div className="line mb-3 border-none p-0">
          <h2 className="mb-0">
            <PenLine />
            {record ? "修改这笔" : "记一笔"}
            {noun}
          </h2>
          <Button className="btn-sm" onClick={onCollapse}>
            收起
          </Button>
        </div>
      ) : (
        <h2>
          <PenLine />
          {record ? "修改这笔" : "记一笔"}
          {noun}
        </h2>
      )}
      {record && (
        <p className="status">
          {isLegacyCount(record) ? "正在补录" : "正在修改"} {formatMonthDay(record.date)}{" "}
          {record.supplier || record.customer || record.spec} 这一笔
        </p>
      )}
      <form
        id="entry-form"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          actions.saveEntry();
        }}
      >
        <div className="pair">
          <DateField
            label="日期"
            name="date"
            value={f.date}
            onChange={(value) => actions.changeField("date", value)}
            required
          />
          {!loss && (
            <label>
              {purchase ? "供货人" : "客户"}
              <input
                {...field(who)}
                list={who + "-list"}
                maxLength={40}
                placeholder={purchase ? "例如：阳澄湖老王" : "例如：张记酒店"}
                required
              />
            </label>
          )}
        </div>
        {!loss && (
          <Choices
            actions={actions}
            name={who}
            values={purchase ? m.suppliers : m.customers}
            empty="名字直接打。记下来之后会进名单，下次可以点选。"
          />
        )}
        <label>
          规格
          <input {...field("spec")} list="spec-list" maxLength={30} placeholder="例如：公蟹4两" required />
        </label>
        <Choices
          actions={actions}
          name="spec"
          values={m.specs}
          empty={
            purchase
              ? "下面可以添加常用规格，下次直接点选。"
              : "常用规格在「进货」页添加。这里也可以直接打字。"
          }
        />
        <div className="pair">
          <label>
            数量（斤）
            <input
              {...field("quantity")}
              inputMode="decimal"
              placeholder={loss ? "例如：2" : "例如：20"}
              required
            />
          </label>
          {loss ? (
            <label>
              备注（可以不填）
              <input {...field("note")} maxLength={80} placeholder="例如：运输途中死了" />
            </label>
          ) : (
            <label>
              单价（元/斤）
              <input {...field("unitPrice")} inputMode="decimal" placeholder="例如：45" required />
            </label>
          )}
        </div>
        {preview.average !== undefined && (
          <p className="hint" id="average-price">
            {preview.average == null ? "暂无进货均价" : `参考平均进价 ${formatMoney(preview.average)} / 斤`}
            {m.costMethod === "moving" && "（按卖货当日）"}
          </p>
        )}
        {!loss && (
          <div className="pair payment">
            <fieldset>
              <legend>{purchase ? "付款情况" : "收款情况"}</legend>
              <div className="payment-options">
                {["unpaid", "paid"].map((value, i) => (
                  <label key={value}>
                    <input type="radio" {...field("payment")} value={value} checked={f.payment === value} />{" "}
                    {purchase ? (i ? "已付清" : "未付清") : i ? "已收款" : "未收款"}
                  </label>
                ))}
              </div>
            </fieldset>
            <label>
              {purchase ? "已经支付（元）" : "已经收到（元）"}
              <input
                {...field(amountField)}
                value={f.payment === "paid" ? preview.total : f[amountField]}
                readOnly={f.payment === "paid"}
                inputMode="decimal"
                placeholder={purchase ? "没付就填 0" : "没收就填 0"}
              />
            </label>
          </div>
        )}
        {!loss && (
          <details
            className="note-fold"
            open={noteOpen || Boolean(f.note)}
            onToggle={(e) => {
              const open = e.currentTarget.open;
              setNoteOpen(open);
              if (open && !f.note) noteInput.current?.focus();
            }}
          >
            <summary>{f.note ? "备注" : "＋ 添加备注（选填）"}</summary>
            <label>
              <span className="sr-only">备注（可以不填）</span>
              <input
                ref={noteInput}
                {...field("note")}
                maxLength={80}
                placeholder="例如：送货地点、批次"
              />
            </label>
          </details>
        )}
        <div className="total-box">
          <div className="total-line">
            <span>{loss ? "按平均进价" : "本笔合计"}</span>
            <strong id="total-preview">
              <SlidingNumber>{formatMoney(preview.total)}</SlidingNumber>
            </strong>
          </div>
          {preview.owed > 0 && (
            <p className="hint" role="status" id="balance-preview">
              {purchase ? "本笔将记为应付 " : "本笔将记为欠款 "}
              {formatMoney(preview.owed)}
            </p>
          )}
        </div>
        {loss && (
          <p className="hint">
            {m.costMethod === "moving"
              ? "按损耗当日的移动加权平均进价计算。还没进过时按 0 元计。"
              : "按全周期平均进价计算。还没进过时先是 0 元，以后补上进货会重算。"}
          </p>
        )}
        {preview.hint && (
          <p id="stock-hint" className={preview.hint.className}>
            {preview.hint.textContent}
          </p>
        )}
        <p id="form-error" role="alert" className="warn" hidden={!m.error}>
          {m.error}
        </p>
        <div className="flex gap-2">
          <Button type="submit" className="primary grow">
            <Plus size={18} />
            {record ? "保存修改" : "记下这笔" + noun}
          </Button>
          {record && (
            <Button id="cancel-edit" onClick={actions.cancelEdit}>
              取消
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}

export const ContactList = memo(function ContactList({ names, actions, kind }) {
  const [expanded, setExpanded] = useState(false);
  const purchase = kind === "purchase";
  const field = purchase ? "supplier" : "customer";
  const label = purchase ? "供货人" : "客户";
  return (
    <Card>
      <div className="line p-0 border-none">
        <h2 className="mb-0">
          <Users />
          {label}名单 <small>共 {names.length} 位</small>
        </h2>
        <Button onClick={() => actions.openContact(field)}>
          <Plus size={16} />
          添加{label}
        </Button>
      </div>
      {names.length > 0 && (
        <details className="contact-manage mt-3" onToggle={(e) => setExpanded(e.currentTarget.open)}>
          <summary className="w-fit">管理名单</summary>
          <p className="hint mt-3">重命名会同步更新历史账目。改成已有的名字可合并，移除只影响名单。</p>
          {expanded &&
            names.map((name) => (
              <div className="line" key={name}>
                <strong>{name}</strong>
                <div className="controls">
                  <button type="button" onClick={() => actions.openContact(field, name)}>
                    重命名 / 合并
                  </button>
                  <button type="button" className="danger" onClick={() => actions.deleteContact(field, name)}>
                    移除
                  </button>
                </div>
              </div>
            ))}
        </details>
      )}
    </Card>
  );
});

export function Specs({ model: m, actions }) {
  return (
    <Card className="specs">
      <h2>
        <Tags />
        常用规格
      </h2>
      <p className="hint">这里只是方便下次点选，例如公蟹4两、母蟹3两。去掉规格不会删除已经记下的账。</p>
      <div className="chips">
        {m.specs.length
          ? m.specs.map((spec) => (
              <span key={spec}>
                {spec}
                <button
                  type="button"
                  data-remove-spec={spec}
                  aria-label={"去掉规格" + spec}
                  onClick={() => actions.removeSpec(spec)}
                >
                  ×
                </button>
              </span>
            ))
          : "还没有常用规格。"}
      </div>
      <form
        id="spec-form"
        className="flex gap-2 items-end"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          actions.addSpec(m.specDraft);
        }}
      >
        <label className="grow">
          新规格
          <input
            name="spec"
            value={m.specDraft}
            onChange={(e) => actions.typeSpec(e.target.value)}
            maxLength={30}
            placeholder="例如：母蟹5两"
          />
        </label>
        <Button type="submit">添加规格</Button>
      </form>
    </Card>
  );
}
