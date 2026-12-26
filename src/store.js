export const STORAGE_KEY = "crab-trade-ledger-v1";
const CORRUPT_KEY = "crab-trade-ledger-corrupt";
export const LAST_BACKUP_KEY = "crab-trade-last-backup";
const MIGRATION_KEY = "crab-trade-desktop-migration";

// The legacy store belongs to the profile, not to any one portable directory.
// A missing source and a source we cannot read must remain distinguishable.
export function migrationSource(storage, hasBackups, directory) {
  if (hasBackups) return { missing: true };
  if (!storage) throw new Error("无法读取旧账本");
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return { raw };
  const marker = storage.getItem(MIGRATION_KEY);
  if (marker !== null && marker !== "pending:" + directory) return { missing: true };
  return { raw };
}

export function markMigrated(storage, id) {
  return writeRaw(MIGRATION_KEY, id, storage);
}

// A readwrite transaction is an origin-wide mutex on browsers without Web Locks.
// Only the synchronous controller action runs inside it. The ledger stays in
// localStorage so existing offline installations keep their data.
function transactionLock(action) {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(STORAGE_KEY + "-lock", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("writer");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction("writer", "readwrite");
        tx.onabort = () => reject(tx.error);
        tx.objectStore("writer").get(0).onsuccess = () => {
          try {
            resolve(action());
          } catch (error) {
            reject(error);
          }
        };
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export function browserWriteLock(action) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(STORAGE_KEY, action) : transactionLock(action);
}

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

export function loadBackupInfo(storage, key) {
  const raw = readRaw(key, storage);
  if (!raw) return null;
  try {
    // Before version-bound reminders, this key contained just an ISO timestamp.
    const info = raw.startsWith("{") ? JSON.parse(raw) : { date: raw };
    return typeof info.date === "string" && Number.isFinite(Date.parse(info.date)) ? info : null;
  } catch {
    return null;
  }
}

export function loadLastBackup(storage = browserStorage()) {
  return loadBackupInfo(storage, LAST_BACKUP_KEY)?.date ?? null;
}

export function saveLastBackup(date, storage = browserStorage(), key = LAST_BACKUP_KEY, modified) {
  return writeRaw(key, modified === undefined ? date : JSON.stringify({ date, modified }), storage);
}

export function backupReminder(modified, backup, hasRecords, now = Date.now()) {
  if (!backup) return hasRecords || modified ? "尚未备份，请导出账本" : "";
  if (modified && Date.parse(modified) > Date.parse(backup)) return "上次备份后有新改动";
  return now - Date.parse(backup) > 7 * 86400000 ? "已超过 7 天未备份" : "";
}

export function confirmsClear(value) {
  return value === "清空";
}
