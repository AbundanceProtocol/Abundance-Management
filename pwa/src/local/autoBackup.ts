import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { isNativeApp, saveTextFile } from "./saveFile";
import { desktop } from "./desktopBridge";

const DB_NAME = "abundance-local";
const LAST_BUILD_KEY = "abundance-last-build";
const LAST_BACKUP_KEY = "abundance-last-auto-backup";
const FOLDER = "Abundance";
const KEEP = 5;

export type BackupWriter = {
  /** Human-readable place the files go, e.g. "Documents/Abundance". */
  location: string;
  write(filename: string, text: string): Promise<void>;
  list(): Promise<string[]>;
  remove(filename: string): Promise<void>;
};

export type AutoBackupRecord = {
  at: string;
  version: string;
  file?: string;
  location?: string;
  error?: string;
};

type Snapshot = {
  sections: Record<string, unknown>[];
  tasks: Record<string, unknown>[];
  kv: Map<string, unknown>;
};

/**
 * Reads every store without passing a version, so opening can never run a schema upgrade: the
 * backup always captures data exactly as the previous version left it. Returns null when there is
 * no database yet (and aborts the open, so we don't create an empty, store-less database).
 */
export function snapshotDatabase(): Promise<Snapshot | null> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME);
    let created = false;
    req.onupgradeneeded = () => {
      created = true;
      req.transaction?.abort();
    };
    req.onerror = () => (created ? resolve(null) : reject(req.error));
    req.onsuccess = () => {
      const db = req.result;
      const names = ["sections", "tasks", "kv"].filter((n) => db.objectStoreNames.contains(n));
      if (names.length === 0) {
        db.close();
        resolve(null);
        return;
      }
      const tx = db.transaction(names, "readonly");
      const out: Snapshot = { sections: [], tasks: [], kv: new Map() };
      const readAll = (name: string, onDone: (rows: Record<string, unknown>[]) => void) => {
        if (!names.includes(name)) return;
        const r = tx.objectStore(name).getAll();
        r.onsuccess = () => onDone(r.result as Record<string, unknown>[]);
      };
      readAll("sections", (rows) => (out.sections = rows));
      readAll("tasks", (rows) => (out.tasks = rows));
      readAll("kv", (rows) => rows.forEach((row) => out.kv.set(String(row.key), row.value)));
      tx.oncomplete = () => {
        db.close();
        resolve(out);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

const byOrder = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  Number(a.order ?? 0) - Number(b.order ?? 0);

/** Same shape as Settings → Download backup, so Settings → Restore accepts it. */
function toBackupJson(s: Snapshot): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      sections: [...s.sections].sort(byOrder),
      tasks: [...s.tasks].sort(byOrder),
      pagesEnvironment: s.kv.get("pagesEnvironment") ?? null,
      mindMapsEnvironment: s.kv.get("mindMapsEnvironment") ?? null,
      articles: [...s.kv.entries()]
        .filter(([key]) => key.startsWith("article:"))
        .map(([, value]) => value as Record<string, unknown>)
        .sort(byOrder),
    },
    null,
    2
  );
}

function backupFilename(version: string, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `backup-${stamp}-before-v${version}.json`;
}

export function readLastAutoBackup(storage: Storage = localStorage): AutoBackupRecord | null {
  try {
    const raw = storage.getItem(LAST_BACKUP_KEY);
    return raw ? (JSON.parse(raw) as AutoBackupRecord) : null;
  } catch {
    return null;
  }
}

/**
 * Saves a full backup the first time a new build runs, before the app touches the database.
 * Returns the record written to storage, or null when no backup was needed.
 */
export async function runPreUpdateBackup(opts: {
  buildId: string;
  version: string;
  writers: BackupWriter[];
  storage?: Storage;
  keep?: number;
}): Promise<AutoBackupRecord | null> {
  const storage = opts.storage ?? localStorage;
  if (storage.getItem(LAST_BUILD_KEY) === opts.buildId) return null;

  const snap = await snapshotDatabase();
  if (!snap || (snap.sections.length === 0 && snap.tasks.length === 0 && snap.kv.size === 0)) {
    storage.setItem(LAST_BUILD_KEY, opts.buildId);
    return null;
  }

  const text = toBackupJson(snap);
  const file = backupFilename(opts.version);
  const errors: string[] = [];
  for (const writer of opts.writers) {
    try {
      await writer.write(file, text);
      const record: AutoBackupRecord = { at: new Date().toISOString(), version: opts.version, file, location: writer.location };
      storage.setItem(LAST_BACKUP_KEY, JSON.stringify(record));
      storage.setItem(LAST_BUILD_KEY, opts.buildId);
      await prune(writer, opts.keep ?? KEEP).catch(() => {});
      return record;
    } catch (e) {
      errors.push(`${writer.location}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // Leave the build id unrecorded so the next launch tries again.
  const record: AutoBackupRecord = { at: new Date().toISOString(), version: opts.version, error: errors.join("; ") };
  storage.setItem(LAST_BACKUP_KEY, JSON.stringify(record));
  return record;
}

async function prune(writer: BackupWriter, keep: number): Promise<void> {
  const files = (await writer.list()).filter((f) => /^backup-.*\.json$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) await writer.remove(f);
}

function capacitorWriter(directory: Directory, location: string, before?: () => Promise<void>): BackupWriter {
  return {
    location,
    async write(filename, text) {
      await before?.();
      await Filesystem.writeFile({ path: `${FOLDER}/${filename}`, data: text, directory, encoding: Encoding.UTF8, recursive: true });
    },
    async list() {
      try {
        return (await Filesystem.readdir({ path: FOLDER, directory })).files.map((f) => f.name);
      } catch {
        return [];
      }
    },
    async remove(filename) {
      await Filesystem.deleteFile({ path: `${FOLDER}/${filename}`, directory });
    },
  };
}

/**
 * Where this platform keeps backup files, best first.
 * Android: Documents/Abundance (survives uninstall), then app-private storage.
 * Windows app: Documents\Abundance. Browser: none (it can only download).
 */
export function platformBackupWriters(): BackupWriter[] {
  if (desktop) return [desktop.backups];
  if (!isNativeApp) return [];
  const documents = capacitorWriter(Directory.Documents, `Documents/${FOLDER}`, async () => {
    // Needed on Android 8–10 only; newer versions report it as granted.
    const { publicStorage } = await Filesystem.requestPermissions();
    if (publicStorage !== "granted") throw new Error("storage permission not granted");
  });
  const appPrivate = capacitorWriter(Directory.Data, "app storage (removed if the app is uninstalled)");
  return [documents, appPrivate];
}

/** Android and Windows apps: back up before a new version first runs. */
export async function runPlatformPreUpdateBackup(): Promise<void> {
  const writers = platformBackupWriters();
  if (writers.length === 0) return;
  await runPreUpdateBackup({ buildId: __BUILD_ID__, version: __APP_VERSION__, writers });
}

/**
 * Saves this device's current data before sync replaces it. Returns where it went.
 * Falls back to a download in the browser.
 */
export async function saveSafetyBackup(reason: string): Promise<string> {
  const snap = await snapshotDatabase();
  if (!snap) return "nothing to back up";
  const text = toBackupJson(snap);
  const p = (n: number) => String(n).padStart(2, "0");
  const d = new Date();
  const filename = `backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${reason}.json`;
  for (const w of platformBackupWriters()) {
    try {
      await w.write(filename, text);
      return `${w.location}/${filename}`;
    } catch {
      /* try the next place */
    }
  }
  await saveTextFile(filename, text);
  return `downloaded ${filename}`;
}
