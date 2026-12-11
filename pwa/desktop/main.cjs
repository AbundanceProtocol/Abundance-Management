// @ts-check
"use strict";
/**
 * Abundance Local for Windows.
 * Serves the built app (dist/) from app://abundance, keeps the shared database in the sync hub
 * (hub/), and lets the phone sync with it over the network on port 8787.
 */

const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, net, protocol, shell } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createHub, toBackupPayload } = require("../hub/syncCore.cjs");
const { createFileStore } = require("../hub/fileStore.cjs");
const { startHubServer } = require("../hub/server.cjs");
const { pickAddresses, firewallStatus, allowThroughFirewall } = require("./network.cjs");
const { createReminderService, ensureStartMenuShortcut } = require("./reminders.cjs");

const APP_URL = "app://abundance/";
const DIST = path.join(__dirname, "..", "dist");
const PORT = 8787;

// Test hooks: keep test runs away from real data.
if (process.env.ABUNDANCE_USER_DATA) app.setPath("userData", process.env.ABUNDANCE_USER_DATA);
const documentsDir = () =>
  path.join(process.env.ABUNDANCE_DOCUMENTS || app.getPath("documents"), "Abundance");

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// ─── Settings ────────────────────────────────────────────────────────────────

const settingsFile = () => path.join(app.getPath("userData"), "desktop-settings.json");

function newKey() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(20);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
  return chars.match(/.{5}/g).join("-");
}

/** @typedef {{ phoneSync: boolean, key: string, closeToTray: boolean, startWithWindows: boolean, trayHintShown?: boolean }} Settings */
/** @type {Settings} */
let settings;

function loadSettings() {
  const defaults = { phoneSync: true, key: newKey(), closeToTray: true, startWithWindows: false };
  try {
    settings = { ...defaults, ...JSON.parse(fs.readFileSync(settingsFile(), "utf8")) };
  } catch {
    settings = defaults;
  }
  saveSettings();
}

function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
}

function addresses() {
  return pickAddresses(os.networkInterfaces(), PORT);
}

// ─── Hub ─────────────────────────────────────────────────────────────────────

/** @type {ReturnType<typeof createFileStore>} */
let hubStore;
/** @type {ReturnType<typeof createHub>} */
let hub;
/** @type {import("node:http").Server | null} */
let server = null;
let serverError = null;

function writeBackupFile(filename, text) {
  if (!/^[\w.-]+\.json$/.test(filename)) throw new Error("Bad file name");
  fs.mkdirSync(documentsDir(), { recursive: true });
  fs.writeFileSync(path.join(documentsDir(), filename), text);
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function openHub() {
  hubStore = createFileStore(path.join(app.getPath("userData"), "hub"));
  hub = createHub(hubStore.state, hubStore.save, {
    // A device chose "keep this device's data": save the PC's copy first, restorable from Settings.
    beforeReplace: () => {
      try {
        writeBackupFile(`backup-${stamp()}-before-phone-replaced.json`, JSON.stringify(toBackupPayload(hubStore.state), null, 2));
      } catch (e) {
        console.error("Backup before replace failed", e);
      }
    },
  });
}

/**
 * Links saved from the browser extension go through the app window, so they use the same code
 * (and categories) as the phone's share sheet: see registerDesktopShare in src/local/desktopShare.ts.
 * @type {import("../hub/server.cjs").ShareHandler}
 */
async function handleShare(req) {
  if (!win || win.isDestroyed()) return { status: 503, body: { error: "Open Abundance Local and try again." } };
  if (win.webContents.isLoading()) await new Promise((r) => win.webContents.once("did-finish-load", () => r(null)));
  const arg = JSON.stringify(JSON.stringify(req));
  const result = await win.webContents.executeJavaScript(
    `window.__abundanceShare ? window.__abundanceShare(${arg}) : { status: 503, body: { error: "Abundance Local is still starting." } }`
  );
  if (req.method === "POST" && result && result.status === 201) showSavedNotice(req.link);
  return result;
}

function showSavedNotice(link) {
  if (process.platform === "win32" && tray && (!win || !win.isVisible())) {
    tray.displayBalloon({ title: "Link saved", content: link.title || link.url, iconType: "info" });
  }
}

async function applyPhoneSync() {
  if (server) {
    await new Promise((r) => server.close(() => r(null)));
    server = null;
  }
  serverError = null;
  // Always listen on this PC (the browser extension saves links through it); on the network only
  // while phone sync is on.
  const host = settings.phoneSync ? "0.0.0.0" : "127.0.0.1";
  try {
    server = await startHubServer({ hub, getKey: () => settings.key, port: PORT, host, onShare: handleShare });
  } catch (e) {
    serverError =
      e && e.code === "EADDRINUSE"
        ? `Port ${PORT} is already in use by another program, so the phone and the browser extension can't reach this app.`
        : `Phone sync couldn't start: ${e instanceof Error ? e.message : String(e)}`;
  }
  refreshTrayMenu();
}

function publicSettings() {
  return {
    phoneSync: settings.phoneSync,
    key: settings.key,
    port: PORT,
    addresses: addresses(),
    closeToTray: settings.closeToTray,
    startWithWindows: settings.startWithWindows,
    serverError,
    clients: hub.info().clients,
  };
}

// ─── Window and tray ─────────────────────────────────────────────────────────

/** @type {BrowserWindow | null} */
let win = null;
/** @type {Tray | null} */
let tray = null;
let quitting = false;

const iconPath = () => path.join(DIST, "icon-512.png");

/** @type {ReturnType<typeof createReminderService> | null} */
let reminders = null;

function openTaskFromReminder(taskId) {
  showWindow();
  const send = () => win?.webContents.send("reminders:open", String(taskId));
  if (win?.webContents.isLoading()) win.webContents.once("did-finish-load", send);
  else send();
}

function showWindow() {
  if (!win) createWindow();
  else {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 360,
    minHeight: 500,
    backgroundColor: "#1a1d23",
    title: "Abundance Local",
    icon: iconPath(),
    autoHideMenuBar: true,
    show: !process.argv.includes("--hidden"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  // Task links open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(APP_URL)) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });
  win.on("close", (e) => {
    if (quitting || !settings.closeToTray || !tray) return;
    e.preventDefault();
    win?.hide();
    if (!settings.trayHintShown && process.platform === "win32") {
      tray.displayBalloon({
        title: "Abundance is still running",
        content: "It stays in the tray so your phone can sync. Right-click the icon to quit.",
        iconType: "info",
      });
      settings.trayHintShown = true;
      saveSettings();
    }
  });
  win.on("closed", () => {
    win = null;
  });
  void win.loadURL(APP_URL);
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Abundance", click: showWindow },
      {
        label: "Phone sync",
        type: "checkbox",
        checked: settings.phoneSync,
        click: (item) => {
          settings.phoneSync = item.checked;
          saveSettings();
          void applyPhoneSync();
        },
      },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ])
  );
}

function createTray() {
  try {
    const img = nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip("Abundance Local");
    tray.on("click", showWindow);
    refreshTrayMenu();
  } catch (e) {
    tray = null; // No tray available (e.g. some Linux desktops): closing the window quits.
  }
}

// ─── IPC ─────────────────────────────────────────────────────────────────────

function registerIpc() {
  ipcMain.handle("hub:info", () => hub.info());
  ipcMain.handle("hub:exchange", (_e, body) => hub.exchange(body ?? {}));
  ipcMain.handle("hub:replace", (_e, body) => hub.replaceAll(body ?? {}));
  ipcMain.handle("settings:get", () => publicSettings());
  ipcMain.handle("reminders:set", (_e, list) => reminders?.set(list));
  ipcMain.handle("firewall:status", () => firewallStatus());
  ipcMain.handle("firewall:allow", () => allowThroughFirewall(PORT));
  ipcMain.handle("settings:set", async (_e, patch) => {
    const p = patch ?? {};
    if (typeof p.closeToTray === "boolean") settings.closeToTray = p.closeToTray;
    if (typeof p.startWithWindows === "boolean") {
      settings.startWithWindows = p.startWithWindows;
      if (process.platform === "win32") {
        // The portable build unpacks to a temp folder on each launch; point Windows at the real .exe.
        const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
        app.setLoginItemSettings({
          openAtLogin: p.startWithWindows,
          args: ["--hidden"],
          ...(portableExe ? { path: portableExe } : {}),
        });
      }
    }
    if (typeof p.phoneSync === "boolean" && p.phoneSync !== settings.phoneSync) {
      settings.phoneSync = p.phoneSync;
      saveSettings();
      await applyPhoneSync();
    }
    saveSettings();
    return publicSettings();
  });
  ipcMain.handle("settings:regenerateKey", () => {
    settings.key = newKey();
    saveSettings();
    return publicSettings();
  });
  ipcMain.on("backups:location", (e) => {
    e.returnValue = documentsDir();
  });
  ipcMain.handle("backups:write", (_e, filename, text) => writeBackupFile(String(filename), String(text)));
  ipcMain.handle("backups:list", () => {
    try {
      return fs.readdirSync(documentsDir());
    } catch {
      return [];
    }
  });
  ipcMain.handle("backups:remove", (_e, filename) => {
    const name = String(filename);
    if (!/^[\w.-]+\.json$/.test(name)) throw new Error("Bad file name");
    fs.rmSync(path.join(documentsDir(), name), { force: true });
  });
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

app.on("second-instance", showWindow);

app.whenReady().then(async () => {
  app.setAppUserModelId("org.abundanceprotocol.local");
  protocol.handle("app", (req) => {
    const { pathname } = new URL(req.url);
    const rel = decodeURIComponent(pathname).replace(/^\/+/, "");
    let file = path.join(DIST, rel);
    if (!file.startsWith(DIST)) return new Response("Not found", { status: 404 });
    // In-app routes like /links aren't files: serve the app's index.html for them.
    if (!rel || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
    return net.fetch(pathToFileURL(file).toString());
  });
  ensureStartMenuShortcut({ appId: "org.abundanceprotocol.local", appDataDir: app.getPath("appData") });
  reminders = createReminderService({
    dataDir: app.getPath("userData"),
    iconPath: iconPath(),
    onOpen: openTaskFromReminder,
    fallback: (title, body) => tray?.displayBalloon({ title, content: body, iconType: "info" }),
  });
  loadSettings();
  openHub();
  registerIpc();
  createTray();
  await applyPhoneSync();
  createWindow();
});

app.on("before-quit", () => {
  quitting = true;
  try {
    hubStore?.flush();
  } catch (e) {
    console.error(e);
  }
  server?.close();
});

app.on("window-all-closed", () => {
  // With the tray, the app keeps running for phone sync; without it, closing quits.
  if (!tray || !settings.closeToTray) app.quit();
});
