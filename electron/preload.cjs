const { contextBridge, ipcRenderer } = require("electron");

// The controller commits synchronously. A read error must never look like a missing file.
function request(channel, ...args) {
  const result = ipcRenderer.sendSync(channel, ...args);
  if (!result?.ok) throw new Error("无法访问本地账本文件。");
  return result.value;
}

contextBridge.exposeInMainWorld("crabDesktop", {
  storageInfo: () => request("ledger:info"),
  loadLedger: () => request("ledger:read"),
  preserveLedger: (raw) => request("ledger:preserve", raw),
  saveLedger: (raw, expectedRaw) => request("ledger:write", raw, expectedRaw),
  exportStatementPdf: async (customer) => {
    if (!document.querySelector("main > .statement")) throw new Error("请先查看对账单。");
    return ipcRenderer.invoke("statement:pdf", customer);
  },
});
