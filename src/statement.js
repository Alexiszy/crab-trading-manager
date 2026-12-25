import { formatDate, formatMoney, formatQty } from "./format.js";

export function statementText(customer, range, { rows, totals }) {
  const from = formatDate(range.from);
  const to = formatDate(range.to);
  const period = from && to ? `${from} 至 ${to}` : from ? `${from} 起` : to ? `截至 ${to}` : "全部日期";
  const detail = row => `${formatQty(row.quantity)} 斤，金额 ${formatMoney(row.amount)}，已收 ${formatMoney(row.paid)}，还欠 ${formatMoney(row.owed)}`;
  return [
    `螃蟹对账单 · ${customer}`,
    period,
    "",
    ...rows.map(row => `${formatDate(row.date)} · ${row.spec}\n${detail(row)}`),
    "",
    `合计 ${rows.length} 笔，${detail(totals)}`,
  ].join("\n");
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Local files and HTTP sites may lack permission for the Clipboard API.
    const field = document.createElement("textarea");
    const previous = document.activeElement;
    try {
      field.value = text;
      field.readOnly = true;
      field.className = "sr-only";
      document.body.appendChild(field);
      field.select();
      return !!document.execCommand?.("copy");
    } catch {
      return false;
    } finally {
      field.remove();
      previous?.focus({ preventScroll: true });
    }
  }
}
