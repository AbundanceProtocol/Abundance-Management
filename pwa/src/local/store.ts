import type { NewTask, Section, TaskItem } from "@/lib/types";
import { DEFAULT_PAGES_ENVIRONMENT, type PagesEnvironment } from "@/lib/pagesTypes";
import { DEFAULT_MIND_MAPS_ENVIRONMENT, type MindMapsEnvironment } from "@/lib/mindMapTypes";
import { ARTICLE_KEY_PREFIX, articleKey, emptyArticle, newArticleId, normalizeArticle, type Article } from "@/lib/articlesTypes";
import { normalizeUrlsFromDoc } from "@/lib/taskUrls";
import { subtreeNodesPreorder } from "@/lib/duplicateTaskTree";
import type { IDBPTransaction } from "idb";
import { emitLocalChange, getDB, notifyChange, type AbundanceDB, type KvRecord } from "./db";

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
  /** Added in 0.8.0; older backups have none. */
  articles?: Record<string, unknown>[];
};

const PAGES_KEY = "pagesEnvironment";
const MIND_MAPS_KEY = "mindMapsEnvironment";
/** kv records that sync between devices. */
export const SYNCED_KV_KEYS = [PAGES_KEY, MIND_MAPS_KEY];
/** Articles are kv records `article:<id>`, one per article, so each syncs on its own. */
const ARTICLE_RANGE = () => IDBKeyRange.bound(ARTICLE_KEY_PREFIX, ARTICLE_KEY_PREFIX + "\uffff");
/** Whether a kv record syncs between devices. */
export const isSyncedKv = (id: string) => KV_SYNCED.has(id) || id.startsWith(ARTICLE_KEY_PREFIX);

let lastStamp = 0;
/** ISO time, strictly increasing within this session (sync orders changes by it). */
const now = () => {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
};
const newId = () => crypto.randomUUID();
const byOrder = <T extends { order: number }>(a: T, b: T) => (a.order ?? 0) - (b.order ?? 0);

// ─── Sync outbox ──────────────────────────────────────────────────────────────
// Every write goes through `write()`, which also records "<kind>:<id> changed at <time>" in the
// sync store. sync.ts pushes those records' current state (or a deletion) to the hub.

export type SyncKind = "sections" | "tasks" | "kv";
type WriteTx = IDBPTransaction<AbundanceDB, ("sections" | "tasks" | "kv" | "sync")[], "readwrite">;
type Touch = (kind: SyncKind, id: string) => void;

export const outboxKey = (kind: SyncKind, id: string) => `out:${kind}:${id}`;

async function write<T>(
  stores: ("sections" | "tasks" | "kv")[],
  body: (tx: WriteTx, touch: Touch) => Promise<T>,
  notify: string
): Promise<T> {
  const db = await getDB();
  const tx = db.transaction([...stores, "sync"], "readwrite") as unknown as WriteTx;
  const touched = new Set<string>();
  const touch: Touch = (kind, id) => {
    touched.add(outboxKey(kind, id));
  };
  const result = await body(tx, touch);
  const at = now();
  const sync = tx.objectStore("sync");
  for (const key of touched) await sync.put({ key, at });
  await tx.done;
  notifyChange(notify);
  if (touched.size > 0) emitLocalChange();
  return result;
}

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
  // Check-and-seed in one readwrite transaction: IndexedDB serialises these, so concurrent
  // first-load requests can't each seed the defaults. Seeded sections use fixed ids, so two
  // devices that both seed end up with the same sections after syncing, not duplicates.
  return write(
    ["sections"],
    async (tx, touch) => {
      const store = tx.objectStore("sections");
      const sections = (await store.getAll()) as Section[];
      const base = { collapsed: false, isSequential: false, topLevelSort: "manual", groupByCategory: false } as const;
      const added: Section[] =
        sections.length > 0
          ? []
          : ([
              { ...base, _id: "section-project", title: "Product Launch", type: "project", order: 0 },
              { ...base, _id: "section-recurring", title: "Recurring", type: "recurring", order: 1 },
              { ...base, _id: "section-todo", title: "To Do List", type: "todo", order: 2 },
            ] as Section[]);
      const all = [...sections, ...added];
      if (!all.some((s) => s.role === "links")) {
        // Existing installs and older backups get the Links section on first load.
        const order = all.reduce((max, s) => Math.max(max, s.order ?? 0), -1) + 1;
        added.push({ ...base, _id: "section-links", title: "Links", type: "todo", order, groupByCategory: true, role: "links" });
      }
      for (const s of added) {
        await store.put(s);
        touch("sections", s._id);
      }
      return [...sections, ...added].map(mapSection).sort(byOrder);
    },
    "sections"
  );
}

export type SharedLink = { url: string; title: string; category: string; comment: string };

/** Distinct categories already used in the Links section, for the share form's drop-down. */
export async function getLinkCategories(): Promise<string[]> {
  const links = (await getSections()).find((s) => s.role === "links");
  if (!links) return [];
  const tasks = await getTasks(links._id);
  const set = new Set(tasks.map((t) => (t.category ?? "").trim()).filter(Boolean));
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** Saves a shared link as a task at the top of the Links section. */
export async function saveSharedLink(link: SharedLink): Promise<TaskItem> {
  const links = (await getSections()).find((s) => s.role === "links");
  if (!links) throw new Error("Links section missing");
  const url = link.url.trim();
  const title = link.title.trim() || url;
  return write(
    ["tasks"],
    async (tx, touch) => {
      const store = tx.objectStore("tasks");
      const siblings = ((await store.index("sectionId").getAll(links._id)) as TaskItem[]).filter((t) => t.parentId === null);
      for (const t of siblings) {
        await store.put({ ...t, order: (t.order ?? 0) + 1 });
        touch("tasks", t._id);
      }
      const stamp = now();
      const doc: TaskItem = {
        _id: newId(),
        sectionId: links._id,
        parentId: null,
        title,
        completed: false,
        depth: 0,
        order: 0,
        priority: "medium",
        timeEstimate: null,
        timeUnit: "days",
        notes: link.comment.trim(),
        urls: url ? [url] : [],
        startDate: null,
        dueDate: null,
        dueTime: null,
        isCriticalPath: false,
        isSequential: false,
        collapsed: false,
        hideSubtasksOnMainBoard: false,
        tags: [],
        category: link.category.trim(),
        createdAt: stamp,
        updatedAt: stamp,
      };
      await store.put(doc);
      touch("tasks", doc._id);
      return doc;
    },
    "tasks"
  );
}

export async function updateSection(id: string, patch: Partial<Section>): Promise<void> {
  await write(
    ["sections"],
    async (tx, touch) => {
      const store = tx.objectStore("sections");
      const existing = (await store.get(id)) as Section | undefined;
      if (existing) {
        await store.put({ ...existing, ...patch, _id: id });
        touch("sections", id);
      }
    },
    "sections"
  );
}

export async function getTasks(sectionId?: string | null): Promise<TaskItem[]> {
  const db = await getDB();
  const raw = sectionId
    ? await db.getAllFromIndex("tasks", "sectionId", sectionId)
    : await db.getAll("tasks");
  return raw.map(mapTask).sort(byOrder);
}

export async function createTask(task: NewTask): Promise<TaskItem> {
  return write(
    ["tasks"],
    async (tx, touch) => {
      const stamp = now();
      const doc = { ...task, _id: newId(), createdAt: stamp, updatedAt: stamp } as TaskItem;
      await tx.objectStore("tasks").put(doc);
      touch("tasks", doc._id);
      return doc;
    },
    "tasks"
  );
}

export async function updateTask(id: string, patch: Partial<TaskItem>): Promise<void> {
  await write(
    ["tasks"],
    async (tx, touch) => {
      const store = tx.objectStore("tasks");
      const existing = (await store.get(id)) as (TaskItem & { url?: string }) | undefined;
      if (existing) {
        const next = { ...existing, ...patch, _id: id, updatedAt: now() };
        if (Object.prototype.hasOwnProperty.call(patch, "urls")) delete next.url;
        await store.put(next);
        touch("tasks", id);
      }
    },
    "tasks"
  );
}

/** Deletes the task and every descendant (the server versions only remove direct children). */
export async function deleteTaskCascade(id: string): Promise<void> {
  await write(
    ["tasks"],
    async (tx, touch) => {
      const store = tx.objectStore("tasks");
      const parentIndex = store.index("parentId");
      const queue = [id];
      while (queue.length > 0) {
        const current = queue.shift()!;
        const childKeys = (await parentIndex.getAllKeys(current)) as string[];
        queue.push(...childKeys);
        await store.delete(current);
        touch("tasks", current);
      }
    },
    "tasks"
  );
}

export async function reorderTasks(items: ReorderItem[]): Promise<void> {
  if (items.length === 0) return;
  await write(
    ["tasks"],
    async (tx, touch) => {
      const store = tx.objectStore("tasks");
      const stamp = now();
      for (const item of items) {
        const existing = (await store.get(item._id)) as TaskItem | undefined;
        if (!existing) continue;
        await store.put({
          ...existing,
          order: item.order,
          parentId: item.parentId,
          depth: item.depth,
          sectionId: item.sectionId,
          updatedAt: stamp,
        });
        touch("tasks", item._id);
      }
    },
    "tasks"
  );
}

export async function duplicateTaskSubtree(taskId: string): Promise<{ rootId: string; count: number }> {
  return write(
    ["tasks"],
    async (tx, touch) => {
      const store = tx.objectStore("tasks");
      const rootRaw = (await store.get(taskId)) as TaskItem | undefined;
      if (!rootRaw) throw new Error("Task not found");
      const root = mapTask(rootRaw);
      const sectionTasks = ((await store.index("sectionId").getAll(root.sectionId)) as TaskItem[]).map(mapTask);
      const preorder = subtreeNodesPreorder(sectionTasks, root._id);
      if (preorder.length === 0) throw new Error("Nothing to duplicate");
      const stamp = now();

      for (const t of sectionTasks) {
        if ((t.parentId ?? null) === (root.parentId ?? null) && t.order > root.order) {
          const raw = (await store.get(t._id)) as TaskItem | undefined;
          if (raw) {
            await store.put({ ...raw, order: raw.order + 1 });
            touch("tasks", t._id);
          }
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
        await store.put({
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
        touch("tasks", id);
      }
      return { rootId: idMap.get(root._id)!, count: preorder.length };
    },
    "tasks"
  );
}

async function getKv<T>(key: string, fallback: T): Promise<T> {
  const db = await getDB();
  const rec = await db.get("kv", key);
  return (rec?.value as T | undefined) ?? fallback;
}

async function setKv(key: string, value: unknown): Promise<void> {
  await write(
    ["kv"],
    async (tx, touch) => {
      await tx.objectStore("kv").put({ key, value, updatedAt: now() });
      touch("kv", key);
    },
    key
  );
}

export const getPagesEnvironment = () => getKv<PagesEnvironment>(PAGES_KEY, DEFAULT_PAGES_ENVIRONMENT);
export const setPagesEnvironment = (env: PagesEnvironment) => setKv(PAGES_KEY, env);
export const getMindMapsEnvironment = () => getKv<MindMapsEnvironment>(MIND_MAPS_KEY, DEFAULT_MIND_MAPS_ENVIRONMENT);
export const setMindMapsEnvironment = (env: MindMapsEnvironment) => setKv(MIND_MAPS_KEY, env);

// ─── Articles ─────────────────────────────────────────────────────────────────

export async function listArticles(): Promise<Article[]> {
  const db = await getDB();
  const recs = await db.getAll("kv", ARTICLE_RANGE());
  return recs.map((r) => normalizeArticle(r.value, r.key.slice(ARTICLE_KEY_PREFIX.length))).sort(byOrder);
}

export async function getArticle(id: string): Promise<Article | null> {
  const db = await getDB();
  const rec = await db.get("kv", articleKey(id));
  return rec ? normalizeArticle(rec.value, id) : null;
}

/** Creates an empty article at the top of the list. */
export async function createArticle(): Promise<Article> {
  const existing = await listArticles();
  const order = existing.length ? Math.min(...existing.map((a) => a.order)) - 1 : 0;
  const a = emptyArticle(newArticleId(), order, now());
  await setKv(articleKey(a.id), a);
  return a;
}

/** Articles deleted on this device this session: a late autosave must not bring them back. */
const deletedArticles = new Set<string>();

export async function saveArticle(a: Article): Promise<Article> {
  const saved = { ...a, updatedAt: now() };
  if (deletedArticles.has(a.id)) return saved;
  await setKv(articleKey(a.id), saved);
  return saved;
}

export async function deleteArticle(id: string): Promise<void> {
  deletedArticles.add(id);
  await write(
    ["kv"],
    async (tx, touch) => {
      await tx.objectStore("kv").delete(articleKey(id));
      touch("kv", articleKey(id));
    },
    articleKey(id)
  );
}

/** Saves the new order (array order) of all articles in one transaction. */
export async function reorderArticles(ids: string[]): Promise<void> {
  await write(
    ["kv"],
    async (tx, touch) => {
      const kv = tx.objectStore("kv");
      for (let i = 0; i < ids.length; i++) {
        const rec = await kv.get(articleKey(ids[i]));
        if (!rec) continue;
        const a = normalizeArticle(rec.value, ids[i]);
        if (a.order === i) continue;
        await kv.put({ key: rec.key, value: { ...a, order: i, updatedAt: now() }, updatedAt: now() });
        touch("kv", rec.key);
      }
    },
    "articles"
  );
}

async function clearArticles(tx: WriteTx, touch: Touch): Promise<void> {
  const kv = tx.objectStore("kv");
  for (const key of (await kv.getAllKeys(ARTICLE_RANGE())) as string[]) {
    await kv.delete(key);
    touch("kv", key);
  }
}

export async function backupExport(): Promise<BackupPayload> {
  const db = await getDB();
  const [sections, tasks, pages, maps, articles] = await Promise.all([
    db.getAll("sections"),
    db.getAll("tasks"),
    db.get("kv", PAGES_KEY),
    db.get("kv", MIND_MAPS_KEY),
    db.getAll("kv", ARTICLE_RANGE()),
  ]);
  return {
    version: 1,
    exportedAt: now(),
    sections: sections.sort(byOrder) as unknown as Record<string, unknown>[],
    tasks: tasks.sort(byOrder) as unknown as Record<string, unknown>[],
    pagesEnvironment: pages?.value ?? null,
    mindMapsEnvironment: maps?.value ?? null,
    articles: articles.map((r) => r.value as Record<string, unknown>),
  };
}

/** Clears sections and tasks, recording every removed id as a deletion for sync. */
async function clearAll(tx: WriteTx, touch: Touch): Promise<void> {
  for (const kind of ["sections", "tasks"] as const) {
    const store = tx.objectStore(kind);
    for (const id of (await store.getAllKeys()) as string[]) touch(kind, id);
    await store.clear();
  }
}

export async function backupImport(body: {
  sections: Record<string, unknown>[];
  tasks: Record<string, unknown>[];
  pagesEnvironment?: unknown | null;
  mindMapsEnvironment?: unknown | null;
  articles?: unknown;
}): Promise<void> {
  await write(
    ["sections", "tasks", "kv"],
    async (tx, touch) => {
      await clearAll(tx, touch);
      const sections = tx.objectStore("sections");
      const tasks = tx.objectStore("tasks");
      const kv = tx.objectStore("kv");
      const withId = (d: Record<string, unknown>) => ({ ...d, _id: d._id ? String(d._id) : newId() });
      for (const s of body.sections) {
        const doc = withId(s) as unknown as Section;
        await sections.put(doc);
        touch("sections", doc._id);
      }
      for (const t of body.tasks) {
        const doc = withId(t) as unknown as TaskItem;
        await tasks.put(doc);
        touch("tasks", doc._id);
      }
      if (body.pagesEnvironment != null) {
        await kv.put({ key: PAGES_KEY, value: body.pagesEnvironment, updatedAt: now() });
        touch("kv", PAGES_KEY);
      }
      if (body.mindMapsEnvironment != null) {
        await kv.put({ key: MIND_MAPS_KEY, value: body.mindMapsEnvironment, updatedAt: now() });
        touch("kv", MIND_MAPS_KEY);
      }
      if (Array.isArray(body.articles)) {
        // Backups from before 0.8.0 have no articles; those leave the current articles alone.
        await clearArticles(tx, touch);
        for (const raw of body.articles) {
          const a = normalizeArticle(raw);
          if (!a.id) a.id = newId();
          await kv.put({ key: articleKey(a.id), value: a, updatedAt: now() });
          touch("kv", articleKey(a.id));
        }
      }
    },
    "all"
  );
}

export async function resetApplicationData(): Promise<void> {
  await write(
    ["sections", "tasks", "kv"],
    async (tx, touch) => {
      await clearAll(tx, touch);
      const kv = tx.objectStore("kv");
      await kv.put({ key: PAGES_KEY, value: DEFAULT_PAGES_ENVIRONMENT, updatedAt: now() });
      await kv.put({ key: MIND_MAPS_KEY, value: DEFAULT_MIND_MAPS_ENVIRONMENT, updatedAt: now() });
      touch("kv", PAGES_KEY);
      touch("kv", MIND_MAPS_KEY);
      await clearArticles(tx, touch);
    },
    "all"
  );
}

// ─── Used by sync.ts ──────────────────────────────────────────────────────────

export type SyncChange = { kind: SyncKind; id: string; doc: unknown; at: string };

const KV_SYNCED = new Set(SYNCED_KV_KEYS);

/** Pending local changes, with each record's current state (doc null = deleted). */
export async function readOutbox(): Promise<SyncChange[]> {
  const db = await getDB();
  const tx = db.transaction(["sync", "sections", "tasks", "kv"], "readonly");
  const entries = await tx.objectStore("sync").getAll(IDBKeyRange.bound("out:", "out:￿"));
  const out: SyncChange[] = [];
  for (const e of entries) {
    const [, kind, ...rest] = e.key.split(":");
    const id = rest.join(":");
    if (kind === "kv" && !isSyncedKv(id)) continue;
    if (kind !== "sections" && kind !== "tasks" && kind !== "kv") continue;
    const rec = await tx.objectStore(kind).get(id);
    const doc = kind === "kv" ? ((rec as KvRecord | undefined)?.value ?? null) : (rec ?? null);
    out.push({ kind, id, doc, at: e.at ?? now() });
  }
  await tx.done;
  return out;
}

/** Drop outbox entries the hub has taken (only if not changed again since). */
export async function clearOutbox(sent: SyncChange[]): Promise<void> {
  const db = await getDB();
  const tx = db.transaction("sync", "readwrite");
  for (const c of sent) {
    const key = outboxKey(c.kind, c.id);
    const cur = await tx.store.get(key);
    if (cur && cur.at === c.at) await tx.store.delete(key);
  }
  await tx.done;
}

/** Queue every record (first upload to an empty hub). */
export async function queueEverything(): Promise<void> {
  await write(
    ["sections", "tasks", "kv"],
    async (tx, touch) => {
      for (const id of (await tx.objectStore("sections").getAllKeys()) as string[]) touch("sections", id);
      for (const id of (await tx.objectStore("tasks").getAllKeys()) as string[]) touch("tasks", id);
      for (const key of SYNCED_KV_KEYS) if (await tx.objectStore("kv").get(key)) touch("kv", key);
      for (const key of (await tx.objectStore("kv").getAllKeys(ARTICLE_RANGE())) as string[]) touch("kv", key);
    },
    "sync"
  );
}

/** Every record as sync changes (for "keep this device's data"). */
export async function readEverything(): Promise<SyncChange[]> {
  const db = await getDB();
  const at = now();
  const [sections, tasks] = await Promise.all([db.getAll("sections"), db.getAll("tasks")]);
  const out: SyncChange[] = [
    ...sections.map((d) => ({ kind: "sections" as const, id: d._id, doc: d, at })),
    ...tasks.map((d) => ({ kind: "tasks" as const, id: d._id, doc: d, at })),
  ];
  for (const key of SYNCED_KV_KEYS) {
    const rec = await db.get("kv", key);
    if (rec) out.push({ kind: "kv", id: key, doc: rec.value, at });
  }
  for (const rec of await db.getAll("kv", ARTICLE_RANGE())) out.push({ kind: "kv", id: rec.key, doc: rec.value, at });
  return out;
}

/**
 * Apply changes from the hub in one transaction (so the board never sees a half-applied state).
 * A change is skipped when this device has a newer pending edit of the same record.
 * With `replace`, this device's data is cleared first (used for "keep the PC's data").
 * Returns how many records changed.
 */
export async function applyRemote(changes: SyncChange[], opts: { replace?: boolean } = {}): Promise<number> {
  if (changes.length === 0 && !opts.replace) return 0;
  const db = await getDB();
  const tx = db.transaction(["sections", "tasks", "kv", "sync"], "readwrite");
  const sync = tx.objectStore("sync");
  if (opts.replace) {
    await tx.objectStore("sections").clear();
    await tx.objectStore("tasks").clear();
    for (const key of SYNCED_KV_KEYS) await tx.objectStore("kv").delete(key);
    await tx.objectStore("kv").delete(ARTICLE_RANGE());
    for (const key of await sync.getAllKeys(IDBKeyRange.bound("out:", "out:￿"))) await sync.delete(key);
  }
  let applied = 0;
  for (const c of changes) {
    if (c.kind === "kv" && !isSyncedKv(c.id)) continue;
    const key = outboxKey(c.kind, c.id);
    const pending = await sync.get(key);
    if (pending?.at && pending.at > c.at) continue; // our newer edit will be pushed
    if (pending) await sync.delete(key);
    if (c.kind === "kv") {
      if (c.doc === null) await tx.objectStore("kv").delete(c.id);
      else await tx.objectStore("kv").put({ key: c.id, value: c.doc, updatedAt: c.at });
    } else if (c.kind === "sections") {
      if (c.doc === null) await tx.objectStore("sections").delete(c.id);
      else await tx.objectStore("sections").put({ ...(c.doc as Section), _id: c.id });
    } else {
      if (c.doc === null) await tx.objectStore("tasks").delete(c.id);
      else await tx.objectStore("tasks").put({ ...(c.doc as TaskItem), _id: c.id });
    }
    applied++;
  }
  await tx.done;
  if (applied > 0 || opts.replace) notifyChange("all");
  return applied;
}

const OUTBOX_RANGE = () => IDBKeyRange.bound("out:", "out:￿");

export async function countOutbox(): Promise<number> {
  const db = await getDB();
  return db.count("sync", OUTBOX_RANGE());
}

export async function clearAllOutbox(): Promise<void> {
  const db = await getDB();
  const tx = db.transaction("sync", "readwrite");
  for (const key of await tx.store.getAllKeys(OUTBOX_RANGE())) await tx.store.delete(key);
  await tx.done;
}

export async function getSyncValue<T>(key: string): Promise<T | undefined> {
  const db = await getDB();
  return (await db.get("sync", key))?.value as T | undefined;
}

export async function setSyncValue(key: string, value: unknown): Promise<void> {
  const db = await getDB();
  if (value === undefined) await db.delete("sync", key);
  else await db.put("sync", { key, value });
}

export async function countLocalTasks(): Promise<number> {
  const db = await getDB();
  return db.count("tasks");
}
