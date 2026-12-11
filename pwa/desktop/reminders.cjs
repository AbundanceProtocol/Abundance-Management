// @ts-check
"use strict";
/**
 * Windows notifications for task reminders. The app window computes the list from all tasks
 * (src/local/reminders.ts) and sends it here whenever data changes; this fires them on time,
 * also while the window is closed to the tray.
 */

const fs = require("node:fs");
const path = require("node:path");
const { Notification, shell } = require("electron");

const CHECK_MS = 20_000;
/** A reminder missed while the PC was asleep or off is still shown if at most this late. */
const GRACE_MS = 15 * 60_000;

/**
 * @typedef {{ key: string, taskId: string, at: number, title: string, body: string }} Reminder
 * @param {{ dataDir: string, iconPath: string, onOpen: (taskId: string) => void, fallback: (title: string, body: string) => void }} opts
 */
function createReminderService(opts) {
  const firedFile = path.join(opts.dataDir, "reminders-fired.json");
  /** @type {Reminder[]} */
  let list = [];
  /** `key@at` → when shown. Keyed with the time, so moving a due date gives a fresh reminder. */
  /** @type {Record<string, number>} */
  let fired = {};
  try {
    fired = JSON.parse(fs.readFileSync(firedFile, "utf8")) || {};
  } catch {
    fired = {};
  }
  /** Test hook: keys shown this session. */
  /** @type {string[]} */
  const shownThisSession = [];
  // @ts-ignore
  global.__abundanceFired = shownThisSession;

  function saveFired() {
    const cutoff = Date.now() - 3 * 86_400_000;
    for (const [k, t] of Object.entries(fired)) if (t < cutoff) delete fired[k];
    try {
      fs.mkdirSync(opts.dataDir, { recursive: true });
      fs.writeFileSync(firedFile, JSON.stringify(fired));
    } catch (e) {
      console.error("Saving reminder state failed", e);
    }
  }

  /** @param {Reminder} r */
  function show(r) {
    shownThisSession.push(r.key);
    if (Notification.isSupported()) {
      const n = new Notification({ title: r.title, body: r.body, icon: opts.iconPath, silent: false });
      n.on("click", () => opts.onOpen(r.taskId));
      n.show();
    } else {
      opts.fallback(r.title, r.body);
    }
  }

  function check() {
    const now = Date.now();
    let changed = false;
    for (const r of list) {
      const id = `${r.key}@${r.at}`;
      if (r.at > now || fired[id]) continue;
      fired[id] = now;
      changed = true;
      if (now - r.at <= GRACE_MS) show(r);
    }
    if (changed) saveFired();
  }

  const timer = setInterval(check, CHECK_MS);
  timer.unref?.();

  return {
    /** @param {unknown} incoming */
    set(incoming) {
      if (!Array.isArray(incoming)) return;
      list = incoming
        .filter((r) => r && typeof r.key === "string" && typeof r.taskId === "string" && Number.isFinite(r.at))
        .slice(0, 200)
        .map((r) => ({ key: r.key, taskId: r.taskId, at: r.at, title: String(r.title ?? "").slice(0, 200), body: String(r.body ?? "").slice(0, 200) }));
      // @ts-ignore test hook
      global.__abundanceReminders = list;
      // Soon-due reminders shouldn't wait for the next tick.
      setTimeout(check, 1000);
    },
    check,
    stop: () => clearInterval(timer),
  };
}

/**
 * Windows only shows notifications for apps with a Start-menu shortcut carrying their
 * AppUserModelID. The portable app has no installer, so make (or refresh) that shortcut here;
 * it also gives the app a Start-menu entry.
 * @param {{ appId: string, appDataDir: string }} o
 */
function ensureStartMenuShortcut(o) {
  if (process.platform !== "win32") return;
  const target = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const lnk = path.join(o.appDataDir, "Microsoft", "Windows", "Start Menu", "Programs", "Abundance Local.lnk");
  try {
    let current = null;
    try {
      current = shell.readShortcutLink(lnk);
    } catch {
      current = null;
    }
    if (current && current.target === target && current.appUserModelId === o.appId) return;
    shell.writeShortcutLink(lnk, current ? "replace" : "create", {
      target,
      appUserModelId: o.appId,
      description: "Abundance Local",
      icon: target,
      iconIndex: 0,
    });
  } catch (e) {
    console.error("Start menu shortcut failed", e);
  }
}

module.exports = { createReminderService, ensureStartMenuShortcut };
