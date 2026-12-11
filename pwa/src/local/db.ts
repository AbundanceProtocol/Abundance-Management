import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Section, TaskItem } from "@/lib/types";

export type KvRecord = { key: string; value: unknown; updatedAt: string };

export interface AbundanceDB extends DBSchema {
  sections: { key: string; value: Section };
  tasks: {
    key: string;
    value: TaskItem & { url?: string };
    indexes: { parentId: string; sectionId: string };
  };
  kv: { key: string; value: KvRecord };
  /** Sync bookkeeping: outbox entries ("out:<kind>:<id>") and settings ("config", "cursor"). Never synced or backed up. */
  sync: { key: string; value: SyncRecord };
}

export type SyncRecord = { key: string; at?: string; value?: unknown };

export type LocalDB = IDBPDatabase<AbundanceDB>;

let dbPromise: Promise<LocalDB> | null = null;

export function getDB(): Promise<LocalDB> {
  if (!dbPromise) {
    // Schema changes: bump the version and migrate additively in upgrade(db, oldVersion); never delete or clear stores.
    dbPromise = openDB<AbundanceDB>("abundance-local", 2, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          db.createObjectStore("sections", { keyPath: "_id" });
          const tasks = db.createObjectStore("tasks", { keyPath: "_id" });
          tasks.createIndex("parentId", "parentId");
          tasks.createIndex("sectionId", "sectionId");
          db.createObjectStore("kv", { keyPath: "key" });
        }
        if (oldVersion < 2) db.createObjectStore("sync", { keyPath: "key" });
      },
    });
    // Ask the browser not to evict our data under storage pressure.
    navigator.storage?.persist?.().catch(() => {});
  }
  return dbPromise;
}

const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("abundance-local") : null;

export function notifyChange(kind: string): void {
  channel?.postMessage({ kind, at: Date.now() });
}

/** A write made on this device (sync schedules a push). */
export const LOCAL_CHANGE_EVENT = "abundance:local-change";
/** Data changed underneath the UI (sync applied changes from another device). */
export const DATA_CHANGED_EVENT = "abundance:data-changed";

export function emitLocalChange(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LOCAL_CHANGE_EVENT));
}

export function onRemoteChange(cb: (kind: string) => void): () => void {
  if (!channel) return () => {};
  const handler = (e: MessageEvent) => cb(String(e.data?.kind ?? ""));
  channel.addEventListener("message", handler);
  return () => channel.removeEventListener("message", handler);
}
