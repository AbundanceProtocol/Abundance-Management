import * as store from "./store";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

async function readBody<T>(init?: RequestInit): Promise<T> {
  const body = init?.body;
  if (typeof body !== "string") throw new Error("Expected a JSON string body");
  return JSON.parse(body) as T;
}

type Handler = (url: URL, init?: RequestInit) => Promise<Response>;

const routes: Record<string, Partial<Record<string, Handler>>> = {
  "/api/sections": {
    GET: async () => json(await store.getSections()),
    PUT: async (_u, init) => {
      const { _id, ...patch } = await readBody<{ _id: string }>(init);
      await store.updateSection(_id, patch);
      return json({ success: true });
    },
  },
  "/api/links": {
    GET: async () => json({ categories: await store.getLinkCategories() }),
    POST: async (_u, init) => {
      const body = await readBody<Partial<store.SharedLink>>(init).catch(() => null);
      if (!body || typeof body.url !== "string" || !body.url.trim()) return json({ error: "url is required" }, 400);
      const task = await store.saveSharedLink({
        url: body.url,
        title: body.title ?? "",
        category: body.category ?? "",
        comment: body.comment ?? "",
      });
      return json(task, 201);
    },
  },
  "/api/tasks": {
    GET: async (url) => json(await store.getTasks(url.searchParams.get("sectionId"))),
    POST: async (_u, init) => json(await store.createTask(await readBody(init)), 201),
    PUT: async (_u, init) => {
      const { _id, ...patch } = await readBody<{ _id: string }>(init);
      await store.updateTask(_id, patch);
      return json({ success: true });
    },
    DELETE: async (_u, init) => {
      const { id } = await readBody<{ id: string }>(init);
      await store.deleteTaskCascade(id);
      return json({ success: true });
    },
  },
  "/api/tasks/reorder": {
    PUT: async (_u, init) => {
      await store.reorderTasks(await readBody(init));
      return json({ success: true });
    },
  },
  "/api/tasks/duplicate": {
    POST: async (_u, init) => {
      const body = await readBody<{ taskId?: unknown }>(init);
      const taskId = typeof body.taskId === "string" ? body.taskId.trim() : "";
      if (!taskId) return json({ error: "Invalid task id" }, 400);
      try {
        return json(await store.duplicateTaskSubtree(taskId));
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Failed";
        if (msg === "Task not found") return json({ error: msg }, 404);
        if (msg === "Nothing to duplicate") return json({ error: msg }, 400);
        throw e;
      }
    },
  },
  "/api/pages": {
    GET: async () => json(await store.getPagesEnvironment()),
    PUT: async (_u, init) => {
      await store.setPagesEnvironment(await readBody(init));
      return json({ success: true });
    },
  },
  "/api/mind-maps": {
    GET: async () => json(await store.getMindMapsEnvironment()),
    PUT: async (_u, init) => {
      await store.setMindMapsEnvironment(await readBody(init));
      return json({ success: true });
    },
  },
  "/api/backup/export": {
    GET: async () => json(await store.backupExport()),
  },
  "/api/backup/import": {
    POST: async (_u, init) => {
      const body = await readBody<Record<string, unknown>>(init);
      if (!body || typeof body.version !== "number") {
        return json({ error: "Invalid backup file: missing version" }, 400);
      }
      if (!Array.isArray(body.sections) || !Array.isArray(body.tasks)) {
        return json({ error: "Invalid backup file: missing sections or tasks array" }, 400);
      }
      await store.backupImport(body as Parameters<typeof store.backupImport>[0]);
      return json({ success: true, sections: body.sections.length, tasks: body.tasks.length });
    },
  },
  "/api/settings/reset-application-data": {
    POST: async (_u, init) => {
      const body = await readBody<{ confirm?: string }>(init).catch(() => null);
      if (!body) return json({ error: "Invalid JSON" }, 400);
      if (body.confirm !== "RESET_APPLICATION_DATA") {
        return json({ error: 'Type "RESET_APPLICATION_DATA" in the confirm field' }, 400);
      }
      await store.resetApplicationData();
      return json({ ok: true });
    },
  },
};

/** Drop-in replacement for `fetch("/api/...")` that serves the app's API from IndexedDB. */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input, window.location.origin);
  const method = (init?.method ?? "GET").toUpperCase();
  const handler = routes[url.pathname]?.[method];
  if (!handler) return json({ error: `Not available offline: ${method} ${url.pathname}` }, 404);
  try {
    return await handler(url, init);
  } catch (e) {
    console.error(`apiFetch ${method} ${url.pathname}`, e);
    return json({ error: e instanceof Error ? e.message : "Local storage error" }, 500);
  }
}
