import type { NewTask, Section, TaskItem } from "@/lib/types";
import { DEFAULT_PAGES_ENVIRONMENT, type PagesEnvironment } from "@/lib/pagesTypes";
import { DEFAULT_MIND_MAPS_ENVIRONMENT, type MindMapsEnvironment } from "@/lib/mindMapTypes";
import { normalizeUrlsFromDoc } from "@/lib/taskUrls";
import { subtreeNodesPreorder } from "@/lib/duplicateTaskTree";
import { getDB, notifyChange } from "./db";

export type ReorderItem = {
  _id: string;
  order: number;
  parentId: string | null;
  depth: number;
  sectionId: string;
};

export type BackupPayload = {
  version: number;
  exportedAt: string;
  sections: Record<string, unknown>[];
  tasks: Record<string, unknown>[];
  pagesEnvironment: unknown | null;
  mindMapsEnvironment: unknown | null;
};

const PAGES_KEY = "pagesEnvironment";
const MIND_MAPS_KEY = "mindMapsEnvironment";

const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();
const byOrder = <T extends { order: number }>(a: T, b: T) => (a.order ?? 0) - (b.order ?? 0);

function mapSection(s: Section): Section {
  return {
    ...s,
    isSequential: s.isSequential ?? false,
    topLevelSort:
      (s as { topLevelSort?: string }).topLevelSort === "category" ? "manual" : (s.topLevelSort ?? "manual"),
    groupByCategory: s.groupByCategory ?? false,
  };
}

function mapTask(t: TaskItem & { url?: string }): TaskItem {
  const urls = normalizeUrlsFromDoc(t);
  const { url: _legacy, ...rest } = t;
  return { ...rest, urls } as TaskItem;
}

export async function getSections(): Promise<Section[]> {
  const db = await getDB();
  // Check-and-seed in one readwrite transaction: IndexedDB serialises these, so concurrent
  // first-load requests can't each seed the defaults.
  const tx = db.transaction("sections", "readwrite");
  const sections = await tx.store.getAll();
  if (sections.length > 0) {
    await tx.done;
    return sections.map(mapSection).sort(byOrder);
  }
  const base = { collapsed: false, isSequential: false, topLevelSort: "manual", groupByCategory: false } as const;
  const defaults: Section[] = [
    { ...base, _id: newId(), title: "Product Launch", type: "project", order: 0 },
    { ...base, _id: newId(), title: "Recurring", type: "recurring", order: 1 },
    { ...base, _id: newId(), title: "To Do List", type: "todo", order: 2 },
  ] as Section[];
  await Promise.all([...defaults.map((s) => tx.store.put(s)), tx.done]);
  return defaults;
}

export async function updateSection(id: string, patch: Partial<Section>): Promise<void> {
  const db = await getDB();
  const tx = db.transaction("sections", "readwrite");
  const existing = await tx.store.get(id);
  if (existing) await tx.store.put({ ...existing, ...patch, _id: id });
  await tx.done;
  notifyChange("sections");
}

export async function getTasks(sectionId?: string | null): Promise<TaskItem[]> {
  const db = await getDB();
  const raw = sectionId
    ? await db.getAllFromIndex("tasks", "sectionId", sectionId)
    : await db.getAll("tasks");
  return raw.map(mapTask).sort(byOrder);
}

export async function createTask(task: NewTask): Promise<TaskItem> {
  const db = await getDB();
  const stamp = now();
  const doc = { ...task, _id: newId(), createdAt: stamp, updatedAt: stamp } as TaskItem;
  await db.put("tasks", doc);
  notifyChange("tasks");
  return doc;
}

export async function updateTask(id: string, patch: Partial<TaskItem>): Promise<void> {
  const db = await getDB();
  const tx = db.transaction("tasks", "readwrite");
  const existing = await tx.store.get(id);
  if (existing) {
    const next = { ...existing, ...patch, _id: id, updatedAt: now() };
    if (Object.prototype.hasOwnProperty.call(patch, "urls")) delete next.url;
    await tx.store.put(next);
  }
  await tx.done;
  notifyChange("tasks");
}

/** Deletes the task and every descendant (the server versions only remove direct children). */
export async function deleteTaskCascade(id: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction("tasks", "readwrite");
  const parentIndex = tx.store.index("parentId");
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const childKeys = await parentIndex.getAllKeys(current);
    queue.push(...childKeys);
    await tx.store.delete(current);
  }
  await tx.done;
  notifyChange("tasks");
}

export async function reorderTasks(items: ReorderItem[]): Promise<void> {
  if (items.length === 0) return;
  const db = await getDB();
  const tx = db.transaction("tasks", "readwrite");
  const stamp = now();
  for (const item of items) {
    const existing = await tx.store.get(item._id);
    if (!existing) continue;
    await tx.store.put({
      ...existing,
      order: item.order,
      parentId: item.parentId,
      depth: item.depth,
      sectionId: item.sectionId,
      updatedAt: stamp,
    });
  }
  await tx.done;
  notifyChange("tasks");
}

export async function duplicateTaskSubtree(taskId: string): Promise<{ rootId: string; count: number }> {
  const db = await getDB();
  const tx = db.transaction("tasks", "readwrite");
  const rootRaw = await tx.store.get(taskId);
  if (!rootRaw) throw new Error("Task not found");
  const root = mapTask(rootRaw);
  const sectionTasks = (await tx.store.index("sectionId").getAll(root.sectionId)).map(mapTask);
  const preorder = subtreeNodesPreorder(sectionTasks, root._id);
  if (preorder.length === 0) throw new Error("Nothing to duplicate");
  const stamp = now();

  for (const t of sectionTasks) {
    if ((t.parentId ?? null) === (root.parentId ?? null) && t.order > root.order) {
      const raw = await tx.store.get(t._id);
      if (raw) await tx.store.put({ ...raw, order: raw.order + 1 });
    }
  }

  const idMap = new Map<string, string>();
  for (const t of preorder) {
    const id = newId();
    idMap.set(t._id, id);
    const isRoot = t._id === root._id;
    let parentId: string | null;
    if (isRoot) parentId = root.parentId;
    else {
      const p = idMap.get(t.parentId!);
      if (!p) throw new Error("Invalid subtree parent chain");
      parentId = p;
    }
    const baseTitle = (t.title ?? "").trim() || "Untitled";
    const { createdAt: _ca, updatedAt: _ua, ...rest } = t;
    await tx.store.put({
      ...rest,
      _id: id,
      parentId,
      order: isRoot ? root.order + 1 : t.order,
      title: isRoot ? `${baseTitle} (copy)` : (t.title ?? ""),
      notes: t.notes ?? "",
      recurringNotesPageId: null,
      recurringCompletionUntilIso: null,
      urls: [...(t.urls ?? [])],
      tags: [...(t.tags ?? [])],
      completionHistory: [...(t.completionHistory ?? [])],
      createdAt: stamp,
      updatedAt: stamp,
    } as TaskItem);
  }
  await tx.done;
  notifyChange("tasks");
  return { rootId: idMap.get(root._id)!, count: preorder.length };
}

async function getKv<T>(key: string, fallback: T): Promise<T> {
  const db = await getDB();
  const rec = await db.get("kv", key);
  return (rec?.value as T | undefined) ?? fallback;
}

async function setKv(key: string, value: unknown): Promise<void> {
  const db = await getDB();
  await db.put("kv", { key, value, updatedAt: now() });
  notifyChange(key);
}

export const getPagesEnvironment = () => getKv<PagesEnvironment>(PAGES_KEY, DEFAULT_PAGES_ENVIRONMENT);
export const setPagesEnvironment = (env: PagesEnvironment) => setKv(PAGES_KEY, env);
export const getMindMapsEnvironment = () => getKv<MindMapsEnvironment>(MIND_MAPS_KEY, DEFAULT_MIND_MAPS_ENVIRONMENT);
export const setMindMapsEnvironment = (env: MindMapsEnvironment) => setKv(MIND_MAPS_KEY, env);

export async function backupExport(): Promise<BackupPayload> {
  const db = await getDB();
  const [sections, tasks, pages, maps] = await Promise.all([
    db.getAll("sections"),
    db.getAll("tasks"),
    db.get("kv", PAGES_KEY),
    db.get("kv", MIND_MAPS_KEY),
  ]);
  return {
    version: 1,
    exportedAt: now(),
    sections: sections.sort(byOrder) as unknown as Record<string, unknown>[],
    tasks: tasks.sort(byOrder) as unknown as Record<string, unknown>[],
    pagesEnvironment: pages?.value ?? null,
    mindMapsEnvironment: maps?.value ?? null,
  };
}

export async function backupImport(body: {
  sections: Record<string, unknown>[];
  tasks: Record<string, unknown>[];
  pagesEnvironment?: unknown | null;
  mindMapsEnvironment?: unknown | null;
}): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(["sections", "tasks", "kv"], "readwrite");
  const sections = tx.objectStore("sections");
  const tasks = tx.objectStore("tasks");
  const kv = tx.objectStore("kv");
  await sections.clear();
  await tasks.clear();
  const withId = (d: Record<string, unknown>) => ({ ...d, _id: d._id ? String(d._id) : newId() });
  for (const s of body.sections) await sections.put(withId(s) as unknown as Section);
  for (const t of body.tasks) await tasks.put(withId(t) as unknown as TaskItem);
  if (body.pagesEnvironment != null) await kv.put({ key: PAGES_KEY, value: body.pagesEnvironment, updatedAt: now() });
  if (body.mindMapsEnvironment != null) await kv.put({ key: MIND_MAPS_KEY, value: body.mindMapsEnvironment, updatedAt: now() });
  await tx.done;
  notifyChange("all");
}

export async function resetApplicationData(): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(["sections", "tasks", "kv"], "readwrite");
  await tx.objectStore("sections").clear();
  await tx.objectStore("tasks").clear();
  await tx.objectStore("kv").put({ key: PAGES_KEY, value: DEFAULT_PAGES_ENVIRONMENT, updatedAt: now() });
  await tx.objectStore("kv").put({ key: MIND_MAPS_KEY, value: DEFAULT_MIND_MAPS_ENVIRONMENT, updatedAt: now() });
  await tx.done;
  notifyChange("all");
}
