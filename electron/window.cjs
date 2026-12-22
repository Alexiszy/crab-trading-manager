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
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  },
};

function externalUrl(value) {
  const url = URL.parse(value);
  return url && ["http:", "https:"].includes(url.protocol) ? url.href : null;
}

module.exports = { windowOptions, externalUrl };
