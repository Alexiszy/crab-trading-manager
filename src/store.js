export const STORAGE_KEY = "crab-trade-ledger-v1";
const CORRUPT_KEY = "crab-trade-ledger-corrupt";
export const LAST_BACKUP_KEY = "crab-trade-last-backup";

export function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function readRaw(key, storage) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeRaw(key, raw, storage) {
  try {
    storage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

// A missing desktop file and a read error must never be treated alike.
export function loadRaw(storage = browserStorage(), desktop = globalThis.crabDesktop) {
  return desktop ? desktop.loadLedger() : storage?.getItem(STORAGE_KEY) ?? null;
}

export function loadCorruptRaw(storage = browserStorage()) {
  return readRaw(CORRUPT_KEY, storage);
}

export function saveCorruptRaw(raw, storage = browserStorage()) {
  return writeRaw(CORRUPT_KEY, raw, storage);
}

// Compare the exact document read at startup or at the last sync, including
// legacy files that do not yet have a timestamp.
export function saveState(next, expected, storage = browserStorage(), desktop = globalThis.crabDesktop) {
  try {
    const raw = typeof next === "string" ? next : JSON.stringify(next);
    if (desktop) return desktop.saveLedger(raw, expected);
    if (expected !== undefined && loadRaw(storage, null) !== expected) return "conflict";
    return writeRaw(STORAGE_KEY, raw, storage);
  } catch {
    return false;
  }
}

export function loadLastBackup(storage = browserStorage()) {
  const date = readRaw(LAST_BACKUP_KEY, storage);
  return date && Number.isFinite(Date.parse(date)) ? date : null;
}

export function saveLastBackup(date, storage = browserStorage()) {
  return writeRaw(LAST_BACKUP_KEY, date, storage);
}

export function backupReminder(modified, backup, hasRecords, now = Date.now()) {
  if (!backup) return hasRecords || modified ? "尚未备份，请导出账本" : "";
  if (modified && Date.parse(modified) > Date.parse(backup)) return "上次备份后有新改动";
  return now - Date.parse(backup) > 7 * 86400000 ? "已超过 7 天未备份" : "";
}

export function confirmsClear(value) {
  return value === "清空";
}
