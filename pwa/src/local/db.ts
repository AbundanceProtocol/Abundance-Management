import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Section, TaskItem } from "@/lib/types";

export type KvRecord = { key: string; value: unknown; updatedAt: string };

interface AbundanceDB extends DBSchema {
  sections: { key: string; value: Section };
  tasks: {
    key: string;
    value: TaskItem & { url?: string };
    indexes: { parentId: string; sectionId: string };
  };
  kv: { key: string; value: KvRecord };
}

export type LocalDB = IDBPDatabase<AbundanceDB>;

let dbPromise: Promise<LocalDB> | null = null;

export function getDB(): Promise<LocalDB> {
  if (!dbPromise) {
    // Schema changes: bump the version and migrate additively in upgrade(db, oldVersion); never delete or clear stores.
    dbPromise = openDB<AbundanceDB>("abundance-local", 1, {
      upgrade(db) {
        db.createObjectStore("sections", { keyPath: "_id" });
        const tasks = db.createObjectStore("tasks", { keyPath: "_id" });
        tasks.createIndex("parentId", "parentId");
        tasks.createIndex("sectionId", "sectionId");
        db.createObjectStore("kv", { keyPath: "key" });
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

export function onRemoteChange(cb: (kind: string) => void): () => void {
  if (!channel) return () => {};
  const handler = (e: MessageEvent) => cb(String(e.data?.kind ?? ""));
  channel.addEventListener("message", handler);
  return () => channel.removeEventListener("message", handler);
}
