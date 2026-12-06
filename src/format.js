const moneyFormatter = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const quantityFormatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 3 });

export function formatMoney(value) {
  return moneyFormatter.format(Number(value) || 0);
}

export function formatQty(value) {
  return quantityFormatter.format(Number(value) || 0);
}

export function todayISO(now = new Date()) {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function formatDate(iso) {
  const [year, month, day] = String(iso ?? "").split("-");
  if (!year || !month || !day) return "";
  return `${year}年${Number(month)}月${Number(day)}日`;
}

export function formatMonthDay(iso) {
  const [, month, day] = String(iso).split("-");
  return `${Number(month)}月${Number(day)}日`;
}

export function quickDateRange(period, now = new Date()) {
  if (period === "all") return { from: "", to: "" };
  const year = now.getFullYear();
  const month = now.getMonth() - (period === "last-month" ? 1 : 0);
  return {
    from: todayISO(new Date(year, month, 1)),
    to: todayISO(new Date(year, month + 1, 0)),
  };
}
