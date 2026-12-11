/**
 * Two-way sync with the hub that runs inside the Windows app.
 *
 * Push: pending local changes (the outbox, see store.ts) go to the hub in ~1 MB batches.
 * Pull: everything the hub received after our cursor comes back and is applied in one transaction.
 * The newest change to a record wins. Transport: IPC in the Windows app, native HTTP on Android
 * (CapacitorHttp, so the WebView's mixed-content rules don't block http://<pc>:8787), fetch elsewhere.
 */
import { CapacitorHttp } from "@capacitor/core";
import { DATA_CHANGED_EVENT, LOCAL_CHANGE_EVENT } from "./db";
import { desktop, type HubExchangeResult, type HubInfo } from "./desktopBridge";
import { isNativeApp } from "./saveFile";
import { saveSafetyBackup } from "./autoBackup";
import { ensureLocalNetwork, localNetworkGranted, LOCAL_NETWORK_HELP } from "./localNetwork";
import * as store from "./store";

export type SyncConfig = {
  mode: "desktop" | "http";
  /** e.g. http://192.168.1.20:8787 (http mode only) */
  address?: string;
  key?: string;
  clientId: string;
  hubId: string;
  cursor: number;
  lastSyncAt?: string;
};

export type SyncState = "off" | "idle" | "syncing" | "offline" | "error";

export type SyncStatus = {
  state: SyncState;
  configured: boolean;
  address?: string;
  lastSyncAt?: string;
  pending: number;
  /** Plain-language problem, when state is "error" (or a hint when "offline"). */
  message?: string;
};

export type ConnectProbe = {
  hubHasData: boolean;
  hubTasks: number;
  localTasks: number;
  /** Both sides have data: the user must choose which to keep. */
  needsChoice: boolean;
};

const CONFIG_KEY = "config";
const BATCH_BYTES = 1024 * 1024;
const PERIOD_MS = 30_000;

class SyncHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
class HubUnreachable extends Error {}

/**
 * Turn the network error from a failed connect into advice. Android's error text names the cause
 * (timeout, refused, no route); a browser's fetch only says "Failed to fetch".
 */
export function unreachableMessage(address: string, detail: string): string {
  const d = detail.toLowerCase();
  const test = ` To test, open ${address} in this phone's browser: it should say "Abundance Local … ok".`;
  if (d.includes("cleartext")) return `This app version can't use plain http:// addresses. Update the Android app.`;
  if (d.includes("eperm") || d.includes("operation not permitted") || d.includes("permission")) return LOCAL_NETWORK_HELP;
  if (d.includes("refused")) {
    return `${address} refused the connection. The Windows app isn't running, or phone sync is turned off in its Settings → Sync.`;
  }
  if (d.includes("unable to resolve") || d.includes("unknownhost") || d.includes("enotfound")) {
    return `Couldn't find ${address}. Check the address: copy it from the Windows app's Settings → Sync.`;
  }
  if (d.includes("unreach") || d.includes("no route")) {
    return `No way to reach ${address} from this phone. Make sure the phone is on the same Wi-Fi as the PC (not mobile data or a guest network), or use the Tailscale address.${test}`;
  }
  if (d.includes("timeout") || d.includes("timed out") || d.includes("after ")) {
    const nearby = isNativeApp ? ` If that page loads but the app still gets no answer, allow "Nearby devices" for Abundance in Android's app settings.` : "";
    return `No answer from ${address}. Usually Windows Firewall is blocking it: in the Windows app, open Settings → Sync and click "Allow phone sync through firewall". Also check the phone is on the same Wi-Fi as the PC.${test}${nearby}`;
  }
  return `Couldn't reach ${address}. Check the PC is on, the Windows app is open, Windows Firewall allows it (Settings → Sync on the PC), and both are on the same Wi-Fi (or Tailscale).${test}`;
}

const clientName = () => (desktop ? "This PC" : isNativeApp ? "Android phone" : "Browser");

export function normalizeAddress(raw: string): string {
  let a = raw.trim().replace(/\/+$/, "");
  if (!a) return a;
  if (!/^https?:\/\//i.test(a)) a = `http://${a}`;
  const u = new URL(a);
  if (!u.port && u.protocol === "http:") u.port = "8787";
  return `${u.protocol}//${u.host}`;
}

type Transport = {
  info(): Promise<HubInfo>;
  exchange(body: unknown): Promise<HubExchangeResult>;
  replace(body: unknown): Promise<{ hubId: string; cursor: number }>;
};

function httpTransport(address: string, key: string): Transport {
  const call = async <T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> => {
    const url = `${address}${path}`;
    const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    let status: number;
    let data: unknown;
    try {
      if (isNativeApp) {
        const r = await CapacitorHttp.request({ url, method, headers, data: body, connectTimeout: 8000, readTimeout: 60000 });
        status = r.status;
        data = typeof r.data === "string" ? JSON.parse(r.data || "{}") : r.data;
      } else {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 60000);
        try {
          const r = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
          status = r.status;
          data = await r.json().catch(() => ({}));
        } finally {
          clearTimeout(timer);
        }
      }
    } catch (e) {
      throw new HubUnreachable(e instanceof Error ? e.message : String(e));
    }
    if (status === 401) throw new SyncHttpError(401, "Wrong pairing key. Copy it again from the PC (Settings → Sync).");
    if (status === 429) throw new SyncHttpError(429, "Too many wrong keys. Wait a minute and try again.");
    if (status < 200 || status >= 300) {
      throw new SyncHttpError(status, (data as { error?: string })?.error ?? `The PC answered with error ${status}.`);
    }
    return data as T;
  };
  return {
    info: () => call<HubInfo>("GET", "/sync"),
    exchange: (body) => call<HubExchangeResult>("POST", "/sync", body),
    replace: (body) => call<{ hubId: string; cursor: number }>("POST", "/sync/replace", body),
  };
}

function transportFor(cfg: Pick<SyncConfig, "mode" | "address" | "key">): Transport {
  if (cfg.mode === "desktop") {
    if (!desktop) throw new Error("Not running in the Windows app");
    return desktop.hub;
  }
  return httpTransport(cfg.address ?? "", cfg.key ?? "");
}

// ─── Status ───────────────────────────────────────────────────────────────────

let status: SyncStatus = { state: "off", configured: false, pending: 0 };
const listeners = new Set<(s: SyncStatus) => void>();

function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  for (const l of listeners) l(status);
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function subscribeSync(fn: (s: SyncStatus) => void): () => void {
  listeners.add(fn);
  fn(status);
  return () => listeners.delete(fn);
}

async function refreshPending() {
  setStatus({ pending: await store.countOutbox() });
}

export async function getSyncConfig(): Promise<SyncConfig | undefined> {
  return store.getSyncValue<SyncConfig>(CONFIG_KEY);
}

async function saveConfig(cfg: SyncConfig | undefined) {
  await store.setSyncValue(CONFIG_KEY, cfg);
}

async function describe(e: unknown): Promise<Partial<SyncStatus>> {
  if (e instanceof HubUnreachable && !desktop && !(await localNetworkGranted())) {
    return { state: "error", message: LOCAL_NETWORK_HELP };
  }
  if (e instanceof HubUnreachable) {
    return {
      state: "offline",
      message: desktop ? "The sync hub isn't responding." : "PC not reachable. Changes are kept and will sync when it is.",
    };
  }
  return { state: "error", message: e instanceof Error ? e.message : String(e) };
}

// ─── Sync run ─────────────────────────────────────────────────────────────────

let running: Promise<void> | null = null;
let askedLocalNetwork = false;
let again = false;

/** Push pending changes and pull new ones. Safe to call any time; overlapping calls coalesce. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await runOnce();
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

async function runOnce(): Promise<void> {
  const cfg = await getSyncConfig();
  if (!cfg) {
    setStatus({ state: "off", configured: false, message: undefined });
    return;
  }
  setStatus({ state: "syncing", configured: true, address: cfg.address, message: undefined });
  try {
    if (cfg.mode === "http" && !askedLocalNetwork) {
      // Android 17+: ask for "Nearby devices" once per app session; describe() explains a refusal.
      askedLocalNetwork = true;
      await ensureLocalNetwork().catch(() => undefined);
    }
    const t = transportFor(cfg);
    const base = { clientId: cfg.clientId, clientName: clientName() };

    // Push in batches.
    const outbox = await store.readOutbox();
    const incoming: store.SyncChange[] = [];
    let batch: store.SyncChange[] = [];
    let bytes = 0;
    const flush = async () => {
      if (batch.length === 0) return;
      const r = await t.exchange({ ...base, since: cfg.cursor, changes: batch, pull: false });
      if (r.hubId !== cfg.hubId) throw new HubReset();
      incoming.push(...(r.rejected as store.SyncChange[]));
      await store.clearOutbox(batch);
      batch = [];
      bytes = 0;
    };
    for (const c of outbox) {
      const size = JSON.stringify(c.doc ?? null).length + 200;
      if (batch.length > 0 && bytes + size > BATCH_BYTES) await flush();
      batch.push(c);
      bytes += size;
    }
    await flush();

    // Pull until caught up, then apply everything at once.
    let cursor = cfg.cursor;
    for (;;) {
      const r = await t.exchange({ ...base, since: cursor, changes: [], pull: true });
      if (r.hubId !== cfg.hubId) throw new HubReset();
      incoming.push(...(r.changes as store.SyncChange[]));
      cursor = r.cursor;
      if (!r.more) break;
    }
    const applied = await store.applyRemote(incoming);
    const lastSyncAt = new Date().toISOString();
    await saveConfig({ ...cfg, cursor, lastSyncAt });
    if (applied > 0) window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
    setStatus({ state: "idle", lastSyncAt, message: undefined });
  } catch (e) {
    if (e instanceof HubReset) {
      if (desktop && cfg.mode === "desktop") {
        // The Windows app's own hub was reset or replaced: reconnect to it automatically.
        await saveConfig(undefined);
        await autoConnectDesktop();
        return;
      }
      setStatus({
        state: "error",
        message: "The PC's sync data was reset or replaced. Disconnect and connect again (Settings → Sync).",
      });
    } else {
      setStatus(await describe(e));
    }
  } finally {
    await refreshPending();
  }
}

class HubReset extends Error {}

// ─── Connecting ───────────────────────────────────────────────────────────────

/** Step 1 for the phone: check the address and key, and see what's on each side. */
export async function probe(addressRaw: string, key: string): Promise<ConnectProbe & { address: string }> {
  const address = normalizeAddress(addressRaw);
  if (!address) throw new Error("Enter the PC's address.");
  if (!key.trim()) throw new Error("Enter the pairing key.");
  await ensureLocalNetwork();
  let info: HubInfo;
  try {
    info = await httpTransport(address, key.trim()).info();
  } catch (e) {
    if (e instanceof HubUnreachable) {
      throw new Error(unreachableMessage(address, e.message));
    }
    throw e;
  }
  const localTasks = await store.countLocalTasks();
  return { address, hubHasData: info.hasData, hubTasks: info.taskCount, localTasks, needsChoice: info.hasData && localTasks > 0 };
}

export type ConnectChoice = "keep-device" | "keep-hub";

/**
 * Step 2: connect. When both sides have data, `choice` says which copy wins; the losing side is
 * backed up first. Returns a note about any backup made.
 */
export async function connect(
  opts: { mode: "http"; address: string; key: string; choice?: ConnectChoice } | { mode: "desktop"; choice?: ConnectChoice }
): Promise<string | null> {
  const partial =
    opts.mode === "http"
      ? { mode: "http" as const, address: normalizeAddress(opts.address), key: opts.key.trim() }
      : { mode: "desktop" as const };
  const t = transportFor(partial);
  const info = await t.info();
  const localTasks = await store.countLocalTasks();
  const clientId = crypto.randomUUID();
  const base = { clientId, clientName: clientName() };
  let note: string | null = null;

  let choice: ConnectChoice | "upload";
  if (!info.hasData) choice = "upload";
  else if (localTasks === 0) choice = "keep-hub";
  else if (opts.choice) choice = opts.choice;
  else throw new Error("Both this device and the PC have data: choose which to keep.");

  let cursor = 0;
  if (choice === "upload") {
    await store.queueEverything();
  } else if (choice === "keep-device") {
    const r = await t.replace({ ...base, docs: await store.readEverything() });
    cursor = r.cursor;
    await store.clearAllOutbox();
  } else {
    if (localTasks > 0) note = `This device's previous data was saved to ${await saveSafetyBackup("before-sync")}.`;
    const all: store.SyncChange[] = [];
    for (;;) {
      const r = await t.exchange({ ...base, since: cursor, changes: [], pull: true });
      all.push(...(r.changes as store.SyncChange[]));
      cursor = r.cursor;
      if (!r.more) break;
    }
    await store.applyRemote(all, { replace: true });
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
  }

  await saveConfig({ ...partial, clientId, hubId: info.hubId, cursor });
  setStatus({ configured: true, address: partial.mode === "http" ? partial.address : undefined });
  await syncNow();
  return note;
}

export async function disconnect(): Promise<void> {
  await saveConfig(undefined);
  setStatus({ state: "off", configured: false, address: undefined, lastSyncAt: undefined, message: undefined });
}

/** The Windows app syncs with its own hub with no setup. The hub's copy wins if both have data. */
async function autoConnectDesktop(): Promise<void> {
  if (!desktop) return;
  try {
    await connect({ mode: "desktop", choice: "keep-hub" });
  } catch (e) {
    setStatus(await describe(e));
  }
}

// ─── Scheduler ────────────────────────────────────────────────────────────────

let started = false;

export async function startSync(): Promise<void> {
  if (started) return;
  started = true;
  const cfg = await getSyncConfig();
  if (!cfg && desktop) await autoConnectDesktop();
  else if (cfg) {
    setStatus({ configured: true, address: cfg.address, lastSyncAt: cfg.lastSyncAt });
    void syncNow();
  }
  await refreshPending();

  let debounce: ReturnType<typeof setTimeout> | null = null;
  window.addEventListener(LOCAL_CHANGE_EVENT, () => {
    void refreshPending();
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => void syncNow(), 2000);
  });
  window.addEventListener("online", () => void syncNow());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === "visible" || desktop) void syncNow();
  }, PERIOD_MS);
}
