import { useEffect, useState, type CSSProperties } from "react";
import type { TaskItem } from "@/lib/types";
import { Bell } from "./Icons";
import { describeReminders } from "@/local/reminderTimes";
import { reminderPermission, requestReminderPermission, type ReminderPermission } from "@/local/reminders";
import { canOpenAppSettings, openAppSettings } from "@/local/localNetwork";

const small: CSSProperties = { fontSize: 11, color: "var(--text-muted)", margin: 0, lineHeight: 1.4 };
const check: CSSProperties = { display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-primary)", cursor: "pointer" };

/**
 * "Remind me" toggle for a task's due date, with optional reminders 1 day and 1 hour before.
 * The settings live on the task, so they sync; the Android and Windows apps show the reminders.
 */
export default function ReminderControls({
  task,
  dueDate,
  dueTime,
  onChange,
}: {
  task: TaskItem;
  dueDate: string;
  dueTime: string;
  onChange: (patch: Partial<TaskItem>) => void;
}) {
  const [notify, setNotify] = useState(Boolean(task.notify));
  const [dayBefore, setDayBefore] = useState(Boolean(task.notifyDayBefore));
  const [hourBefore, setHourBefore] = useState(Boolean(task.notifyHourBefore));
  const [permission, setPermission] = useState<ReminderPermission>("granted");

  useEffect(() => {
    setNotify(Boolean(task.notify));
    setDayBefore(Boolean(task.notifyDayBefore));
    setHourBefore(Boolean(task.notifyHourBefore));
  }, [task.notify, task.notifyDayBefore, task.notifyHourBefore]);

  useEffect(() => {
    if (notify) void reminderPermission().then(setPermission).catch(() => undefined);
  }, [notify]);

  const hasDate = Boolean(dueDate.trim());
  const summary = hasDate
    ? describeReminders({
        ...task,
        dueDate,
        dueTime: dueTime || null,
        notify,
        notifyDayBefore: dayBefore,
        notifyHourBefore: hourBefore,
      })
    : "";

  const toggle = () => {
    const next = !notify;
    setNotify(next);
    onChange({ notify: next });
    if (next) void requestReminderPermission().then(setPermission).catch(() => undefined);
  };

  return (
    <div data-testid="reminder-controls" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-secondary)" }}>
          <Bell size={14} /> Remind me
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={notify}
          aria-label="Remind me"
          disabled={!hasDate}
          onClick={toggle}
          style={{
            width: 40,
            height: 22,
            borderRadius: 11,
            border: "1px solid var(--border-color)",
            background: notify && hasDate ? "var(--accent-blue)" : "var(--bg-tertiary)",
            position: "relative",
            cursor: hasDate ? "pointer" : "default",
            opacity: hasDate ? 1 : 0.5,
            padding: 0,
            flexShrink: 0,
          }}
        >
          <span
            style={{
              position: "absolute",
              top: 2,
              left: notify && hasDate ? 20 : 2,
              width: 16,
              height: 16,
              borderRadius: "50%",
              background: "#fff",
              transition: "left 120ms",
            }}
          />
        </button>
      </div>

      {!hasDate ? (
        <p style={small}>Set a due date to get reminders.</p>
      ) : notify ? (
        <>
          <label style={check}>
            <input
              type="checkbox"
              checked={dayBefore}
              onChange={(e) => {
                setDayBefore(e.target.checked);
                onChange({ notifyDayBefore: e.target.checked });
              }}
            />
            Also 1 day before
          </label>
          <label style={check}>
            <input
              type="checkbox"
              checked={hourBefore}
              onChange={(e) => {
                setHourBefore(e.target.checked);
                onChange({ notifyHourBefore: e.target.checked });
              }}
            />
            Also 1 hour before
          </label>
          <p style={small} data-testid="reminder-summary">
            {summary}
          </p>
          {permission === "denied" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <p style={{ ...small, color: "var(--accent-amber)" }}>
                Notifications are turned off for Abundance on this phone, so reminders can't show.
              </p>
              {canOpenAppSettings() ? (
                <div>
                  <button
                    type="button"
                    onClick={() => void openAppSettings()}
                    style={{
                      padding: "6px 10px",
                      fontSize: 12,
                      borderRadius: 6,
                      border: "1px solid var(--border-color)",
                      background: "var(--bg-secondary)",
                      color: "var(--text-primary)",
                      cursor: "pointer",
                    }}
                  >
                    Open app settings
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <p style={small}>Shown by the Abundance app on your phone and on your PC.</p>
          )}
        </>
      ) : null}
    </div>
  );
}
