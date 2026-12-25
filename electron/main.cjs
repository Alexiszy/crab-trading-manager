const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, screen } = require("electron");
const { windowOptions, externalUrl, restoredSize, editMenu } = require("./window.cjs");
const { dataDirectory, readText, atomicWrite } = require("./storage.cjs");
const { registerLedgerIpc } = require("./ipc.cjs");

app.setName(windowOptions.title);
const entry = path.join(__dirname, "..", "dist", "index.html");
const folder = dataDirectory(app.getPath("userData"), process.env.PORTABLE_EXECUTABLE_DIR);
const windowFile = path.join(folder, "window.json");
let mainWindow;

function showWindow() {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  let saved;
  try {
    saved = JSON.parse(readText(windowFile));
  } catch (error) {
    console.warn("无法读取窗口大小", error);
  }
  const size = restoredSize(saved, screen.getPrimaryDisplay().workAreaSize);
  const win = new BrowserWindow({ ...windowOptions, ...size });
  mainWindow = win;
  if (saved?.maximized === true) win.maximize();
  win.on("close", () => {
    try {
      const { width, height } = win.getNormalBounds();
      atomicWrite(windowFile, JSON.stringify({ width, height, maximized: win.isMaximized() }));
    } catch (error) {
      console.warn("无法保存窗口大小", error);
    }
  });
  win.on("closed", () => {
    mainWindow = null;
  });
  win.on("page-title-updated", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    const link = externalUrl(url);
    if (link) shell.openExternal(link).catch(console.error);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.on("context-menu", (_event, params) => {
    const items = editMenu(params);
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.loadFile(entry);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    registerLedgerIpc({ ipcMain, dialog }, () => mainWindow, folder, pathToFileURL(entry).href);
    showWindow();
    app.on("activate", showWindow);
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
