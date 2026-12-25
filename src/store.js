const STORAGE_KEY = "crab-trade-ledger-v1";
const CORRUPT_KEY = "crab-trade-ledger-corrupt";

function readRaw(key) {
  try {
    return localStorage.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function loadRaw() {
  return readRaw(STORAGE_KEY);
}

export function loadCorruptRaw() {
  return readRaw(CORRUPT_KEY);
}

export function saveCorruptRaw(raw) {
  try {
    localStorage.setItem(CORRUPT_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

const LAST_BACKUP_KEY = "crab-trade-last-backup";

export function loadLastBackup(storage) {
  try {
    const date = (storage ?? globalThis.localStorage).getItem(LAST_BACKUP_KEY);
    return date && Number.isFinite(Date.parse(date)) ? date : null;
  } catch {
    return null;
  }
}

export function saveLastBackup(date, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(LAST_BACKUP_KEY, date);
    return true;
  } catch {
    return false;
  }
}

export function confirmsClear(value) {
  return value === "清空";
}
