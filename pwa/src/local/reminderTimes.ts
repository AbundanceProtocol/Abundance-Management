/**
 * When a task's reminders fire. Pure (no platform code) so the phone, the Windows app and tests
 * share it. Scheduling is always recomputed from all tasks: see reminders.ts.
 */
import type { TaskItem } from "@/lib/types";

export type ReminderKind = "due" | "day" | "hour";

export type Reminder = {
  /** Stable per task and kind: `taskId:kind`. */
  key: string;
  taskId: string;
  kind: ReminderKind;
  /** Epoch ms. */
  at: number;
  title: string;
  body: string;
};

export const DEFAULT_REMINDER_TIME = "09:00";
export const MAX_REMINDERS = 100;

type ReminderTask = Pick<
  TaskItem,
  "_id" | "title" | "completed" | "dueDate" | "dueTime" | "notify" | "notifyDayBefore" | "notifyHourBefore" | "recurringCompletionUntilIso"
>;

function parseTime(t: string | null | undefined): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(t?.trim() ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? [h, min] : null;
}

/** The due moment a reminder is based on: due date at due time, or at 09:00 without a time. */
export function reminderBase(task: Pick<TaskItem, "dueDate" | "dueTime">): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(task.dueDate?.trim() ?? "");
  if (!m) return null;
  const [h, min] = parseTime(task.dueTime) ?? parseTime(DEFAULT_REMINDER_TIME)!;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, min, 0, 0);
}

/** Every reminder for this task (past ones included), in time order. */
export function reminderTimes(task: ReminderTask): { kind: ReminderKind; at: Date }[] {
  if (!task.notify) return [];
  const base = reminderBase(task);
  if (!base) return [];
  const out: { kind: ReminderKind; at: Date }[] = [];
  if (task.notifyDayBefore) {
    // Previous calendar day, same clock time (correct across daylight-saving changes).
    const d = new Date(base);
    d.setDate(d.getDate() - 1);
    out.push({ kind: "day", at: d });
  }
  if (task.notifyHourBefore) out.push({ kind: "hour", at: new Date(base.getTime() - 60 * 60 * 1000) });
  out.push({ kind: "due", at: base });
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

const hhmm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;

function body(task: ReminderTask, kind: ReminderKind, base: Date): string {
  const hasTime = Boolean(parseTime(task.dueTime));
  if (kind === "hour") return hasTime ? `Due in 1 hour (${hhmm(base)})` : "Due today";
  if (kind === "day") return hasTime ? `Due tomorrow at ${hhmm(base)}` : "Due tomorrow";
  return hasTime ? "Due now" : "Due today";
}

/**
 * Upcoming reminders for all tasks, soonest first, at most MAX_REMINDERS. `graceMs` also keeps
 * reminders that are up to that late: for the Windows app, which remembers what it has shown, so a
 * reminder that arrives by sync just after its time still appears.
 */
export function computeReminders(tasks: ReminderTask[], now: number = Date.now(), graceMs = 0): Reminder[] {
  const out: Reminder[] = [];
  for (const t of tasks) {
    if (!t.notify || t.completed) continue;
    // Recurring task already done for this period.
    if (t.recurringCompletionUntilIso && Date.parse(t.recurringCompletionUntilIso) > now) continue;
    const base = reminderBase(t);
    if (!base) continue;
    for (const r of reminderTimes(t)) {
      if (r.at.getTime() <= now - graceMs) continue;
      out.push({
        key: `${t._id}:${r.kind}`,
        taskId: t._id,
        kind: r.kind,
        at: r.at.getTime(),
        title: t.title?.trim() || "Task due",
        body: body(t, r.kind, base),
      });
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, MAX_REMINDERS);
}

/** Stable positive 31-bit id for Android notifications (FNV-1a). */
export function reminderId(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 1) || 1;
}

/** Plain-language summary for the task panel, e.g. "Today at 9:00 (no due time set)". */
export function describeReminders(task: ReminderTask, now: Date = new Date()): string {
  const times = reminderTimes(task);
  if (!times.length) return "";
  const day = (d: Date) => {
    const a = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const b = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diff = Math.round((b - a) / 86_400_000);
    if (diff === 0) return "today";
    if (diff === 1) return "tomorrow";
    if (diff === -1) return "yesterday";
    return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  };
  const list = times.map((r) => `${day(r.at)} at ${hhmm(r.at)}`).join(", ");
  const note = parseTime(task.dueTime) ? "" : " (no due time set, so 9:00 is used)";
  return `Reminders: ${list}${note}.`;
}
