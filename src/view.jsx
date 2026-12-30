import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, m as motion, useIsPresent } from "motion/react";
import {
  PackagePlus,
  ShoppingBag,
  Boxes,
  BookOpen,
  ChartColumn,
  Database,
  Download,
  Upload,
  FileSpreadsheet,
  Trash2,
  BookOpenCheck,
  ShieldCheck,
  Undo2,
  Check,
} from "lucide-react";
import { formatDate, formatMoney } from "./format.js";
import { ActionFeedback, AnimatedTabs, SpotlightCard as Card, RippleButton as Button, easeOut, spring } from "./components/ui";
import { useStaticMotion } from "./components/ui/useStaticMotion.js";
import { ContactList, Entry, Specs } from "./components/Entry.jsx";
import { Records, Legacy } from "./components/Records.jsx";
import { Inventory, Stats } from "./components/Inventory.jsx";
import { Accounts } from "./components/Accounts.jsx";

const tabs = [
  ["purchase", "进货", PackagePlus],
  ["sale", "卖货", ShoppingBag],
  ["inventory", "库存", Boxes],
  ["accounts", "账目", BookOpen],
  ["stats", "统计", ChartColumn],
];
const labels = { purchase: "进货", sale: "卖货", loss: "损耗" };

function ConfirmDialog({ id = "confirm", title, message, confirmLabel, onSubmit, onCancel, children }) {
  const ref = useRef(null);
  const reduce = useStaticMotion();
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    // Close while the dialog is still mounted so the browser can restore focus.
    return () => dialog.close();
  }, []);
  return (
    <dialog
      id={id + "-dialog"}
      ref={ref}
      onCancel={onCancel}
      aria-labelledby={id + "-title"}
      aria-describedby={id + "-description"}
    >
      <motion.form
        initial={reduce ? false : { scale: 0.98, y: 8 }}
        animate={{ scale: 1, y: 0 }}
        transition={spring}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <h2 id={id + "-title"}>{title}</h2>
        <p id={id + "-description"}>{message}</p>
        {children}
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>取消</Button>
          <Button type="submit" className="primary">
            {confirmLabel}
          </Button>
        </div>
      </motion.form>
    </dialog>
  );
}

function ClearDialog({ clear, actions }) {
  const input = useRef(null);
  useEffect(() => {
    if (clear.error) input.current?.focus();
  }, [clear]);
  return (
    <ConfirmDialog
      id="clear"
      title="清空全部"
      message="清空进货、卖货和损耗，无法撤销。客户、供货人和规格会保留。请输入「清空」确认。"
      confirmLabel="确认清空"
      onSubmit={actions.submitClear}
      onCancel={actions.cancelClear}
    >
      <label>
        请输入「清空」
        <input
          ref={input}
          id="clear-input"
          autoComplete="off"
          autoFocus
          aria-invalid={!!clear.error}
          aria-describedby="clear-error"
          value={clear.value}
          onChange={(e) => actions.typeClear(e.target.value)}
        />
      </label>
      <p id="clear-error" className="warn" role="alert">
        {clear.error}
      </p>
    </ConfirmDialog>
  );
}

function RepaymentDialog({ repayment, actions }) {
  const { sale, owed, value, error } = repayment;
  const field = useRef(null);
  useEffect(() => {
    if (error) field.current?.focus();
  }, [repayment, error]);
  return (
    <ConfirmDialog
      id="repayment"
      title={`记回款 · ${sale.customer}`}
      message={`${formatDate(sale.date)}，${sale.spec}。本笔还欠 ${formatMoney(owed)}。`}
      confirmLabel="记下回款"
      onSubmit={actions.submitRepayment}
      onCancel={actions.cancelRepayment}
    >
      <label>
        本次收到（元）
        <input
          id="repayment-amount"
          ref={field}
          autoFocus
          autoComplete="off"
          inputMode="decimal"
          value={value}
          onChange={(e) => actions.typeRepayment(e.target.value)}
          aria-invalid={!!error}
          aria-describedby="repayment-error"
        />
      </label>
      <p id="repayment-error" className="warn" role="alert">
        {error}
      </p>
    </ConfirmDialog>
  );
}

function ContactDialog({ model, actions }) {
  const { field, value, name, error, merge } = model.contact;
  const customer = field === "customer";
  return (
    <ConfirmDialog
      id="contact"
      title={(name ? "重命名" : "添加") + (customer ? "客户" : "供货人")}
      message={name ? `「${name}」的历史账目也会同步更新。` : "添加后可在记账时直接选择。"}
      confirmLabel={merge ? "确认合并" : "保存"}
      onSubmit={actions.submitContact}
      onCancel={actions.cancelContact}
    >
      <label>
        名称
        <input
          id="contact-name"
          autoFocus
          maxLength={40}
          value={value}
          onChange={(e) => actions.typeContact(e.target.value)}
          aria-describedby="contact-feedback"
        />
      </label>
      <p id="contact-feedback" role="alert" className="warn">
        {error || (merge && `名单或历史账目中已有「${value.trim()}」。合并后，两边的账目会一起统计。`)}
      </p>
    </ConfirmDialog>
  );
}

function Data({ model: m, actions }) {
  const status = useRef(null);
  const busy = m.backupStatus?.phase === "pending";
  useEffect(() => {
    status.current?.scrollIntoView({ block: "nearest" });
  }, [m.dataMessage]);
  return (
    <Card id="data-section" tabIndex={-1}>
      <div className="data-bar">
        <h2>
          <Database />
          数据与备份
        </h2>
        <Button id="load-sample" onClick={actions.loadSample}>
          <BookOpenCheck />
          看看示例
        </Button>
        <Button id="export-backup" disabled={busy} onClick={actions.exportBackup}>
          <ActionFeedback action="export" status={m.backupStatus} icon={Download} success="已开始下载" error="查看提示">
            导出备份
          </ActionFeedback>
        </Button>
        {m.hasCorruptData && (
          <Button id="export-corrupt" onClick={actions.exportCorruptRaw}>
            <Download />
            下载原始损坏数据
          </Button>
        )}
        <label className="file-btn">
          <ActionFeedback action="import" status={m.backupStatus} icon={Upload} pending="导入中…" success="已导入" error="查看提示">
            导入备份
          </ActionFeedback>
          <input
            className="sr-only"
            id="import-file"
            type="file"
            disabled={busy}
            accept="application/json,.json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) actions.importBackup(file);
            }}
          />
        </label>
        <details className="csv-menu">
          <summary>
            <FileSpreadsheet />
            导出 CSV
          </summary>
          <div>
            {Object.entries(labels).map(([kind, label]) => (
              <button
                key={kind}
                data-csv={kind}
                onClick={(e) => {
                  actions.exportCsv(kind);
                  e.currentTarget.closest("details").open = false;
                }}
              >
                {label} CSV
              </button>
            ))}
          </div>
        </details>
        <Button className="danger" id="clear-all" onClick={actions.clearAll}>
          <Trash2 />
          清空全部
        </Button>
      </div>
      {m.dataMessage && (
        <p ref={status} className={"status status-" + m.dataMessageTone} id="data-status" role="status">
          {m.dataMessage}
        </p>
      )}
    </Card>
  );
}

function LossEntry({ onCollapse, ...props }) {
  const present = useIsPresent();
  const reduce = useStaticMotion();
  const panel = useRef(null);
  useEffect(() => {
    if (present && !props.model.editing && panel.current.getBoundingClientRect().top > window.innerHeight - 160) {
      panel.current.scrollIntoView({ block: "start", behavior: reduce ? "instant" : "smooth" });
    }
  }, [present, reduce, props.model.editing]);

  return (
    <motion.div
      className="loss-entry"
      ref={panel}
      inert={!present}
      initial={reduce ? false : { height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={reduce ? { duration: 0 } : { duration: present ? 0.3 : 0.2, ease: easeOut }}
    >
      <Entry {...props} onCollapse={onCollapse} />
    </motion.div>
  );
}

export function App({ model: m, actions }) {
  const kind = m.tab === "inventory" ? "loss" : m.tab;
  const props = { model: m, actions, kind, noun: labels[kind] };
  const [lossOpen, setLossOpen] = useState(false);
  const editingLoss = m.editing?.type === "loss";
  const showLossEntry = lossOpen || editingLoss;

  useEffect(() => {
    if (!m.editing) window.scrollTo(0, 0);
  }, [m.tab, m.accountsView]);

  return (
    <div className="page" aria-busy={m.saving} inert={m.saving}>
      <header className="topbar">
        <svg className="lake-horizon" viewBox="0 0 600 90" aria-hidden="true">
          <circle cx="352" cy="41" r="19" fill="#f9c579" />
          <path fill="#c4e7df" d="M0 72 Q52 70 99 48 T165 43 Q185 54 213 50 T299 58 Q371 64 429 34 T515 44 T600 66 V90 H0Z" />
          <path fill="#9ed4cd" d="M0 69 Q73 70 96 64 Q148 52 195 62 Q243 69 284 54 T364 58 T464 62 T600 64 V90 H0Z" />
          <path fill="#e0f4f0" d="M0 68 H600 V90 H0Z" />
          <g className="lake-ripples" fill="none" strokeLinecap="round" stroke="#81beb7">
            <path d="M70 73h60m12 0h10m36 6h78m39-6h48m21 8h36m22-6h52m11 0h28m-424 9h62m110 0h18"/>
            <path stroke="#fff" strokeWidth="2" d="M155 75h45m97 3h67m-31 6h43m88-4h70"/>
          </g>
          <path fill="none" stroke="#619d97" strokeWidth="1.7" strokeLinecap="round" d="M242 28q7-1 11 5 4-8 12-8m9-7q5-1 8 3 3-5 8-5"/>
        </svg>
        <div className="brand">
          <img width="42" height="42" src="./favicon.svg" alt="" />
          <div>
            <h1>螃蟹交易管理</h1>
            <p className="brand-sub">水产进销存与往来账本</p>
          </div>
        </div>
        <div className="backup">
          {m.backupReminder ? (
            <span className="backup-pill is-due" role="status">
              {m.backupReminder}
              {m.lastBackup ? ` · 上次 ${formatDate(m.lastBackup)}` : ""}
            </span>
          ) : (
            <span className={m.lastBackup ? "backup-pill is-ok" : "backup-pill"}>
              {m.lastBackup ? `已备份 · ${formatDate(m.lastBackup)}` : "本机保存"}
            </span>
          )}
          <a href="#data-section">
            <ShieldCheck size={16} />
            数据备份
          </a>
        </div>
      </header>
      <AnimatedTabs items={tabs} value={m.tab} onChange={actions.setTab} />
      {m.missing && (
        <div className="status status-bad flex flex-wrap items-center gap-3" role="alert">
          <span className="grow">
            当前目录缺少账本文件，已暂停写入。请核对原目录或从 backups 文件夹导入备份。原有旧账不会自动重复迁移。
          </span>
          <a href="#data-section">导入备份</a>
          <Button onClick={actions.newDesktopLedger}>新建空账本</Button>
        </div>
      )}
      {(m.conflict || m.readError || m.unsaved) && (
        <div className="status status-bad flex flex-wrap items-center gap-3" role="alert">
          <span className="grow">
            {m.readError
              ? "账本读取或迁移失败，已暂停写入。请检查存储权限和可用空间。桌面版还可检查数据目录中的 recovery 文件夹。"
              : m.conflict
                ? "其他窗口已更改账本。为防止覆盖，当前页面已暂停写入。"
                : "当前改动尚未存入本地。离开前请先导出备份。"}
          </span>
          <Button onClick={actions.exportBackup}>备份当前页面</Button>
          {m.form && <Button onClick={actions.exportDraft}>下载未提交草稿</Button>}
          {m.readError && <Button onClick={actions.retryRead}>重新读取</Button>}
          {m.conflict && <Button onClick={actions.reloadLatest}>读取最新账本</Button>}
        </div>
      )}
      {m.quarantinePending && (
        <p className="status status-bad" role="alert">
          原始数据未能单独保存，已暂停写入以免覆盖。请先<a href="#export-corrupt">下载原始损坏数据</a>，离开前也请导出新账本备份。
        </p>
      )}
      {m.message && (
        <p id="status" className={"status status-" + m.messageTone} role="status">
          {m.message}
        </p>
      )}
      <main id="panel" key={m.tab}>
        {m.tab === "accounts" ? (
          <Accounts {...props} />
        ) : m.tab === "stats" ? (
          <Stats
            months={m.months}
            statsSummary={m.statsSummary}
            metric={m.metric}
            costMethod={m.costMethod}
            actions={actions}
          />
        ) : m.tab === "inventory" ? (
          <>
            {m.inventory && (
              <Inventory
                inventory={m.inventory}
                costMethod={m.costMethod}
                lossOpen={showLossEntry}
                onToggleLoss={() => {
                  if (editingLoss) {
                    actions.cancelEdit();
                    setLossOpen(false);
                  } else {
                    setLossOpen((open) => !open);
                  }
                }}
              />
            )}
            <div>
              <div id="loss-entry">
                <AnimatePresence initial={false}>
                  {showLossEntry && (
                    <LossEntry
                      {...props}
                      onCollapse={editingLoss ? undefined : () => {
                        setLossOpen(false);
                        document.getElementById("toggle-loss-entry")?.focus();
                      }}
                    />
                  )}
                </AnimatePresence>
              </div>
              <Records {...props} />
            </div>
          </>
        ) : (
          <>
            <div className="workspace">
              <Entry {...props} />
              <Records {...props} />
            </div>
            <ContactList kind={kind} names={kind === "purchase" ? m.suppliers : m.customers} actions={actions} />
            {m.tab === "purchase" && <Specs {...props} />}
          </>
        )}
      </main>
      <Legacy {...props} />
      <Data {...props} />
      {m.canUndo && (
        <div role="status" className="undo-notice">
          <Check size={18} />
          已更新账本
          <Button id="undo-change" onClick={actions.undoChange}>
            <Undo2 />
            撤销
          </Button>
        </div>
      )}
      {m.contact && <ContactDialog {...props} />}
      {m.repayment && <RepaymentDialog repayment={m.repayment} actions={actions} />}
      {m.confirm && (
        <ConfirmDialog
          title={m.confirm.title}
          message={m.confirm.message}
          confirmLabel={m.confirm.confirmLabel}
          onSubmit={actions.acceptConfirm}
          onCancel={actions.cancelConfirm}
        />
      )}
      {m.clear && <ClearDialog clear={m.clear} actions={actions} />}
    </div>
  );
}
