const { storageInfo, loadLedger, preserveLedger, saveLedger, atomicWrite } = require("./storage.cjs");

function registerLedgerIpc({ ipcMain, dialog }, getWindow, folder, entryUrl) {
  function trustedWindow(event) {
    const win = getWindow();
    const frame = event.senderFrame;
    if (!win || !frame || event.sender !== win.webContents || frame !== win.webContents.mainFrame ||
        frame.url.split("#")[0] !== entryUrl) {
      throw new Error("请求来源无效。");
    }
    return win;
  }

  function sync(channel, handler) {
    ipcMain.on(channel, (event, ...args) => {
      try {
        trustedWindow(event);
        event.returnValue = { ok: true, value: handler(...args) };
      } catch (error) {
        console.error(channel, error);
        event.returnValue = { ok: false };
      }
    });
  }
  sync("ledger:info", () => storageInfo(folder));
  sync("ledger:read", () => loadLedger(folder));
  sync("ledger:preserve", raw => preserveLedger(folder, raw));
  sync("ledger:write", (raw, expectedRaw) => saveLedger(folder, raw, expectedRaw));

  ipcMain.handle("statement:pdf", async (event, customer) => {
    const win = trustedWindow(event);
    if (typeof customer !== "string" || !customer.trim()) throw new Error("请选择客户。");
    const name = customer.slice(0, 60).replace(/[^\p{L}\p{N}（）()_-]/gu, "_");
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: "导出对账单",
      defaultPath: "对账单-" + name + ".pdf",
      filters: [{ name: "PDF", extensions: ["pdf"] }],
      properties: ["showOverwriteConfirmation"],
    });
    if (canceled || !filePath) return false;
    if (!/\.pdf$/i.test(filePath)) throw new Error("请使用 .pdf 文件名。");
    const pdf = await win.webContents.printToPDF({ pageSize: "A4", printBackground: true });
    atomicWrite(filePath, pdf);
    return true;
  });
}

module.exports = { registerLedgerIpc };
