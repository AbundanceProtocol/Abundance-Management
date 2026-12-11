/**
 * Task reminders. Recomputed from all tasks whenever data changes (local edits or sync), and handed
 * to the platform: Android local notifications on the phone, the main process in the Windows app.
 * Plain browsers show none. Times and wording: reminderTimes.ts.
 */
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { DATA_CHANGED_EVENT, LOCAL_CHANGE_EVENT } from "./db";
import { desktop } from "./desktopBridge";
import { computeReminders, reminderId, type Reminder } from "./reminderTimes";
import * as store from "./store";

const CHANNEL = "task-reminders";
/** Matches GRACE_MS in desktop/reminders.cjs. */
const DESKTOP_GRACE_MS = 15 * 60_000;
const isPhone = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("LocalNotifications");

/** Whether this device can show reminders at all (phone or Windows app). */
export const remindersSupported = () => isPhone() || Boolean(desktop?.reminders);

export type ReminderPermission = "granted" | "denied" | "prompt" | "unsupported";

export async function reminderPermission(): Promise<ReminderPermission> {
  if (!isPhone()) return desktop?.reminders ? "granted" : "unsupported";
  const { display } = await LocalNotifications.checkPermissions();
  return display === "granted" ? "granted" : display === "denied" ? "denied" : "prompt";
}

/** Ask Android for permission to post notifications (Android 13+ shows a prompt). */
export async function requestReminderPermission(): Promise<ReminderPermission> {
  if (!isPhone()) return reminderPermission();
  const { display } = await LocalNotifications.requestPermissions();
  scheduleRefresh();
  return display === "granted" ? "granted" : display === "denied" ? "denied" : "prompt";
}

// ─── Phone ───────────────────────────────────────────────────────────────────

let channelReady = false;
let lastPhoneSignature = "";

async function scheduleOnPhone(list: Reminder[]): Promise<void> {
  if ((await LocalNotifications.checkPermissions()).display !== "granted") return;
  const signature = JSON.stringify(list.map((r) => [r.key, r.at, r.title, r.body]));
  if (signature === lastPhoneSignature) return;
  if (!channelReady) {
    await LocalNotifications.createChannel({
      id: CHANNEL,
      name: "Task reminders",
      description: "Reminders for tasks with a due date",
      importance: 4,
      visibility: 1,
      vibration: true,
    }).catch(() => undefined);
    channelReady = true;
  }
  // All pending notifications are this app's reminders: replace them with the current list.
  const pending = await LocalNotifications.getPending();
  if (pending.notifications.length) {
    await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
  }
  if (list.length) {
    // Exact timing is granted at install (USE_EXACT_ALARM). If not, schedule inexact rather than
    // letting the plugin open Android's "Alarms & reminders" screen on every update.
    const exact = await LocalNotifications.checkExactNotificationSetting()
      .then((s) => s.exact_alarm === "granted")
      .catch(() => true);
    await LocalNotifications.schedule({
      notifications: list.map((r) => ({
        id: reminderId(r.key),
        title: r.title,
        body: r.body,
        channelId: CHANNEL,
        smallIcon: "ic_stat_reminder",
        autoCancel: true,
        isExactNotification: exact,
        schedule: { at: new Date(r.at), allowWhileIdle: true },
        extra: { taskId: r.taskId },
      })),
    });
  }
  lastPhoneSignature = signature;
}

// ─── Refresh ─────────────────────────────────────────────────────────────────

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;

async function refresh(): Promise<void> {
  const tasks = await store.getTasks();
  // The phone replaces all scheduled reminders each time, so it only takes future ones; the Windows
  // app remembers what it has shown and can take slightly late ones (see desktop/reminders.cjs).
  if (isPhone()) await scheduleOnPhone(computeReminders(tasks));
  else if (desktop?.reminders) await desktop.reminders.set(computeReminders(tasks, Date.now(), DESKTOP_GRACE_MS));
}

/** Recompute soon (debounced). */
export function scheduleRefresh(delay = 1000): void {
  if (!remindersSupported()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const run = () => refresh().catch((e: unknown) => console.error("Reminders", e));
    running = (running ?? Promise.resolve()).then(run).finally(() => {
      running = null;
    });
  }, delay);
}

let started = false;

export async function startReminders(): Promise<void> {
  if (started || !remindersSupported()) return;
  started = true;
  window.addEventListener(LOCAL_CHANGE_EVENT, () => scheduleRefresh());
  window.addEventListener(DATA_CHANGED_EVENT, () => scheduleRefresh());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") scheduleRefresh(300);
  });
  if (isPhone()) {
    // Ask once at start if reminders exist but Android hasn't been asked yet (e.g. set on the PC).
    const tasks = await store.getTasks();
    if (tasks.some((t) => t.notify && !t.completed) && (await reminderPermission()) === "prompt") {
      await requestReminderPermission().catch(() => undefined);
    }
  }
  scheduleRefresh(0);
}

/** Open the task when a reminder is tapped (phone) or clicked (Windows). Returns a cleanup function. */
export function onReminderOpened(open: (taskId: string) => void): () => void {
  if (isPhone()) {
    const handle = LocalNotifications.addListener("localNotificationActionPerformed", (a) => {
      const taskId = (a.notification.extra as { taskId?: string } | undefined)?.taskId;
      if (taskId) open(taskId);
    });
    return () => void handle.then((h) => h.remove());
  }
  if (desktop?.reminders) return desktop.reminders.onOpen(open);
  return () => undefined;
}
