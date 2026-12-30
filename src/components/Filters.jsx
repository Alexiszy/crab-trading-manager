import { CalendarDays, Search } from "lucide-react";
import { formatDate, matchesQuickDateRange, quickDateRange } from "../format.js";

function openDatePicker(event) {
  const input = event.currentTarget;
  if (!input.showPicker) return;
  try {
    input.showPicker();
    event.preventDefault();
  } catch {
    // Keep the browser's native date editing when the picker is unavailable.
  }
}

export function DateField({ label, name, value = "", onChange, required }) {
  return (
    <label className="date-field">
      {label}
      <span className="date-control">
        <span data-date-display="" aria-hidden="true">
          {formatDate(value) || "选日期"}
        </span>
        <CalendarDays size={17} className="calendar-icon" />
        <input
          type="date"
          name={name}
          required={required}
          value={value}
          onClick={openDatePicker}
          onChange={(e) => onChange(e.target.value)}
        />
      </span>
    </label>
  );
}
export function Dates({ range, change }) {
  const now = new Date();
  return (
    <>
      <div className="quick" role="group" aria-label="快捷日期">
        {Object.entries({ "this-month": "本月", "last-month": "上月", all: "全部" }).map(
          ([period, label]) => (
            <button
              type="button"
              key={period}
              data-period={period}
              aria-pressed={matchesQuickDateRange(period, range, now)}
              onClick={() => change(quickDateRange(period))}
            >
              {label}
            </button>
          ),
        )}
      </div>
      <div className="dates">
        {["from", "to"].map((name, i) => (
          <DateField
            key={name}
            label={i ? "到" : "从"}
            name={name}
            value={range[name]}
            onChange={(value) => change({ [name]: value })}
          />
        ))}
      </div>
    </>
  );
}
export function Filter({ kind, range, actions }) {
  const change = (patch) => actions.filterList(kind, patch);
  return (
    <>
      <form
        className="filters"
        data-list-filter={kind}
        role="search"
        aria-label="筛选记录"
        onSubmit={(e) => e.preventDefault()}
      >
        {kind === "sale" && range.customer && (
          <button type="button" onClick={() => change({ customer: "" })}
            aria-label={`清除客户筛选：${range.customer}`}>
            仅客户「{range.customer}」 ×
          </button>
        )}
        <label className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" size={16} />
          <input
            type="search"
            aria-label="搜索"
            name="query"
            defaultValue={range.query ?? ""}
            placeholder="名字、规格或备注"
            onCompositionEnd={(e) => change({ query: e.currentTarget.value })}
            onChange={(e) => {
              if (!e.nativeEvent.isComposing) change({ query: e.currentTarget.value });
            }}
          />
        </label>
        {kind === "sale" && (
          <label className="owed-only">
            <input
              type="checkbox"
              role="switch"
              name="owedOnly"
              checked={!!range.owedOnly}
              onChange={(e) => change({ owedOnly: e.target.checked })}
            />
            只看欠款
          </label>
        )}
        <Dates range={range} change={change} />
      </form>
      {range.from && range.to && range.from > range.to && (
        <p className="warn" role="alert">
          开始日期不能晚于结束日期。
        </p>
      )}
    </>
  );
}
