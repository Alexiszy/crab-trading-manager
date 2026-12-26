const fs = require("node:fs");
const path = require("node:path");
const { isUtf8 } = require("node:buffer");
const { createHash, randomBytes } = require("node:crypto");
const { normalizeState } = require("../src/ledger.js");

const BACKUP_LIMIT = 10;
const BACKUP_NAME = /^ledger-(\d{13})\.bak\.json$/;
const ORIGINAL_NAME = /^ledger-[a-f0-9]{64}\.original$/;

function dataDirectory(userData, portableDir) {
  return portableDir ? path.join(portableDir, "data") : userData;
}

function readBytes(filename) {
  try {
    return fs.readFileSync(filename);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function readText(filename) {
  return readBytes(filename)?.toString("utf8") ?? null;
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function hasFiles(directory, pattern) {
  try {
    return fs.readdirSync(directory, { withFileTypes: true })
      .some((item) => item.isFile() && pattern.test(item.name));
  } catch (error) {
    // An inaccessible archive cannot establish a first run. Suppress automatic
    // migration but still let the user read an intact primary file.
    return error.code !== "ENOENT";
  }
}

// Do not create a directory or expose the user's path while probing for old data.
function storageInfo(folder) {
  const target = path.resolve(folder);
  return {
    id: digest(process.platform === "win32" ? target.toLowerCase() : target),
    hasBackups: hasFiles(path.join(folder, "backups"), BACKUP_NAME) ||
      hasFiles(path.join(folder, "recovery"), ORIGINAL_NAME),
  };
}

// A sibling temporary file keeps the rename on the same volume, including USB drives.
function atomicWrite(filename, contents) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temp = `${filename}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, contents, { flag: "wx", flush: true, mode: 0o600 });
    fs.renameSync(temp, filename);
  } catch (error) {
    if (error.code !== "EEXIST") fs.rmSync(temp, { force: true });
    throw error;
  }
}

// An original is independent of backup rotation. Repeated attempts to open a
// damaged ledger must not create a new copy on every launch.
function preserveOriginal(folder, bytes) {
  const filename = path.join(folder, "recovery", `ledger-${digest(bytes)}.original`);
  const existing = readBytes(filename);
  if (existing === null) atomicWrite(filename, bytes);
  if (!(existing ?? readBytes(filename))?.equals(bytes)) {
    throw new Error("无法验证原始账本副本。");
  }
}

function readDocument(folder) {
  const bytes = readBytes(path.join(folder, "ledger.json"));
  if (bytes === null) return null;
  if (!isUtf8(bytes)) {
    preserveOriginal(folder, bytes);
    throw new Error("账本不是有效的 UTF-8 文件，原件已保存在 recovery 目录。");
  }
  return { bytes, raw: bytes.toString("utf8") };
}

function loadLedger(folder) {
  return readDocument(folder)?.raw ?? null;
}

function preserveLedger(folder, raw) {
  if (typeof raw !== "string") return false;
  try {
    const original = readDocument(folder);
    if (original?.raw !== raw) return false;
    preserveOriginal(folder, original.bytes);
    return true;
  } catch {
    return false;
  }
}

function validLedger(raw, writing) {
  if (typeof raw !== "string") return false;
  try {
    const source = JSON.parse(raw);
    if (!source || typeof source !== "object") return false;
    const { ok, data } = normalizeState(source);
    if (!ok || !writing) return ok;
    // Imported v1/v2 documents are normalized by the renderer before saving.
    // A write should not silently regenerate IDs, truncate or clamp values.
    if (source.version !== undefined && ![1, 2].includes(source.version)) return false;
    for (const key of ["specs", "customers", "suppliers", "hiddenSpecs", "hiddenCustomers", "hiddenSuppliers"]) {
      const names = source[key];
      if (names !== undefined && (!Array.isArray(names) || names.some(name => typeof name !== "string"))) return false;
    }
    const optional = ["note", "amountReceived", "amountPaid"];
    return ["purchases", "sales", "losses"].every((key) =>
      data[key].every((row, i) => {
        const input = source[key][i];
        return Object.entries(row).every(([field, value]) =>
          input[field] === value || (input[field] === undefined && optional.includes(field)));
      }));
  } catch {
    return false;
  }
}

function saveLedger(folder, raw, expectedRaw) {
  if (!validLedger(raw, true)) return false;
  const previous = readDocument(folder);
  if ((previous?.raw ?? null) !== expectedRaw) return "conflict";
  if (previous && !validLedger(previous.raw, false)) preserveOriginal(folder, previous.bytes);

  const backups = path.join(folder, "backups");
  fs.mkdirSync(backups, { recursive: true });
  const names = fs.readdirSync(backups).filter((name) => BACKUP_NAME.test(name)).sort();
  // Keep previous versions ordered even when writes share a millisecond.
  const latest = names.length ? Number(names.at(-1).match(BACKUP_NAME)[1]) : 0;
  const name = `ledger-${Math.max(Date.now(), latest + 1)}.bak.json`;
  const backup = path.join(backups, name);
  atomicWrite(backup, previous?.bytes ?? raw);
  try {
    atomicWrite(path.join(folder, "ledger.json"), raw);
  } catch (error) {
    // Failed saves must not fill the backup folder or evict real revisions.
    fs.rmSync(backup, { force: true });
    throw error;
  }
  names.push(name);
  for (const obsolete of names.slice(0, -BACKUP_LIMIT)) {
    try {
      fs.unlinkSync(path.join(backups, obsolete));
    } catch (error) {
      // The primary write has already succeeded. Retry pruning on the next save.
      console.warn("无法清理旧备份", error);
    }
  }
  return true;
}

module.exports = { dataDirectory, readText, atomicWrite, storageInfo, loadLedger, preserveLedger, saveLedger };
