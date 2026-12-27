const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const Module = require("node:module");
const assert = require("node:assert/strict");
const profile = process.env.HOME;
const root = path.resolve(__dirname, "../..");
Object.defineProperty(process, "platform", { value: "darwin" });
process.resourcesPath = path.join(profile, "fake-resources");
fs.mkdirSync(process.resourcesPath, { recursive: true });
const app = Object.assign(new EventEmitter(), {
  isPackaged: true,
  isReady: () => true,
  whenReady: () => Promise.resolve(),
  getPath: name => (name === "exe" ? process.execPath : path.join(profile, name)),
  setAsDefaultProtocolClient: () => true,
  requestSingleInstanceLock: () => true,
  setActivationPolicy: () => {},
  setLoginItemSettings: () => {},
  commandLine: { hasSwitch: () => false, appendSwitch: () => {} },
  getVersion: () => "12.4.2",
  exit: code => process.exit(code),
  quit: () => process.exit(0),
});
for (const name of ["appData", "userData", "home", "downloads", "documents", "temp"])
  fs.mkdirSync(app.getPath(name), { recursive: true });
const handlers = new Map();
const ipcMain = Object.assign(new EventEmitter(), {
  handle: (name, cb) => {
    if (handlers.has(name)) throw Error("duplicate channel: " + name);
    handlers.set(name, cb);
  },
  removeHandler: name => handlers.delete(name),
});
const windows = [];
class BrowserWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    windows.push(this);
    this.webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: () => {},
      setBackgroundThrottling: () => {},
      invalidate: () => {},
      send: () => {},
    });
  }
  setMinimumSize() {}
  isDestroyed() {
    return false;
  }
  show() {
    this.visible = true;
    this.emit("show");
  }
  focus() {}
  isVisible() {
    return !!this.visible;
  }
  loadURL(url) {
    assert.ok(handlers.has("has-admin"));
    assert.ok(handlers.has("get-settings"));
    assert.ok(handlers.has("open-folder-dialog"));
    this.url = url;
    setImmediate(() => this.emit("ready-to-show"));
    return Promise.resolve();
  }
}
BrowserWindow.getAllWindows = () => windows;
const fake = {
  app,
  ipcMain,
  BrowserWindow,
  Tray: class extends EventEmitter {
    setToolTip() {}
    setContextMenu() {}
  },
  Menu: { buildFromTemplate: () => ({}) },
  nativeImage: { createFromPath: () => ({ isEmpty: () => false, resize: () => ({}) }) },
  powerMonitor: new EventEmitter(),
  session: { defaultSession: { webRequest: { onBeforeRequest: () => {} } } },
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }) },
  safeStorage: { isEncryptionAvailable: () => false },
  dialog: {},
  protocol: { registerSchemesAsPrivileged: () => {}, handle: () => {} },
  shell: {},
  net: {},
  Notification: class {},
};
// Do not bind the real app's port in a test. Keep actual IPC and window construction.
const localServer = require("../../electron/modules/core/local-server-security");
localServer.holdAppPort = async factory => ({ owned: true, servers: [factory()] });
const old = Module._load;
Module._load = function (request, ...args) {
  if (request === "electron") return fake;
  return old.call(this, request, ...args);
};
(async () => {
  try {
    await require("../../electron/main-process");
    await new Promise(r => setTimeout(r, 50));
    assert.equal(windows.length, 1);
    assert.equal(windows[0].visible, true);
    assert.match(windows[0].url, /localhost:46859/);
    assert.ok(handlers.has("has-admin"));
    assert.ok(handlers.has("get-settings"));
    console.log("MOCK MAC STARTUP PASS", handlers.size, "IPC handlers");
    app.emit("will-quit");
    process.exit(0);
  } catch (e) {
    console.error("MOCK MAC STARTUP FAIL", e.stack);
    process.exit(1);
  }
})();
