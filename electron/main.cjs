const path = require("node:path");
const { app, BrowserWindow, Menu, shell } = require("electron");
const { windowOptions, externalUrl } = require("./window.cjs");

app.setName(windowOptions.title);
let mainWindow;

function showWindow() {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }

  const win = new BrowserWindow(windowOptions);
  mainWindow = win;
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
  win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    showWindow();
    app.on("activate", showWindow);
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
