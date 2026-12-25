const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

const BACKUP_LIMIT = 10;
const BACKUP_NAME = /^ledger-(\d{13})\.bak\.json$/;

function dataDirectory(userData, portableDir) {
  return portableDir ? path.join(portableDir, "data") : userData;
}

function readText(filename) {
  try {
    return fs.readFileSync(filename, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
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

function loadLedger(folder) {
  return readText(path.join(folder, "ledger.json"));
}

function saveLedger(folder, raw, expectedRaw) {
  if (typeof raw !== "string") return false;
  const data = JSON.parse(raw);
  if (!Array.isArray(data?.purchases) || !Array.isArray(data?.sales)) return false;
  const previous = loadLedger(folder);
  if (previous !== expectedRaw) return "conflict";

  const backups = path.join(folder, "backups");
  fs.mkdirSync(backups, { recursive: true });
  const names = fs.readdirSync(backups).filter((name) => BACKUP_NAME.test(name)).sort();
  // Keep previous versions ordered even when writes share a millisecond.
  const latest = names.length ? Number(names.at(-1).match(BACKUP_NAME)[1]) : 0;
  const name = `ledger-${Math.max(Date.now(), latest + 1)}.bak.json`;
  const backup = path.join(backups, name);
  atomicWrite(backup, previous ?? raw);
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

module.exports = { dataDirectory, readText, atomicWrite, loadLedger, saveLedger };
