const path = require("node:path");
const { productName } = require("../package.json");

const windowOptions = {
  title: productName,
  width: 1200,
  height: 800,
  minWidth: 900,
  minHeight: 600,
  autoHideMenuBar: true,
  icon: path.join(__dirname, "..", "build", "icon.png"),
  webPreferences: {
    preload: path.join(__dirname, "preload.cjs"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  },
};

function externalUrl(value) {
  const url = URL.parse(value);
  return url && ["http:", "https:"].includes(url.protocol) ? url.href : null;
}

function restoredSize(saved, workArea) {
  const clamp = (value, fallback, min, max) =>
    Math.max(min, Math.min(Number.isSafeInteger(value) ? value : fallback, max));
  return {
    width: clamp(saved?.width, windowOptions.width, windowOptions.minWidth, workArea.width),
    height: clamp(saved?.height, windowOptions.height, windowOptions.minHeight, workArea.height),
  };
}

function editMenu({ isEditable, selectionText, editFlags }) {
  if (!isEditable && !selectionText) return [];
  const items = [];
  if (isEditable) items.push({ role: "cut", label: "剪切", enabled: editFlags.canCut });
  items.push({ role: "copy", label: "复制", enabled: editFlags.canCopy });
  if (isEditable) items.push({ role: "paste", label: "粘贴", enabled: editFlags.canPaste });
  items.push({ type: "separator" }, { role: "selectAll", label: "全选", enabled: editFlags.canSelectAll });
  return items;
}

module.exports = { windowOptions, externalUrl, restoredSize, editMenu };
