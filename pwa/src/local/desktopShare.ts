/**
 * Windows app: receives links from the browser extension. The desktop main process (handleShare
 * in desktop/main.cjs) calls window.__abundanceShare with a JSON string; this answers it with the
 * same /api/links route the phone's share page uses, so links land in the Links section and sync.
 */
import { apiFetch } from "./apiFetch";
import { DATA_CHANGED_EVENT } from "./db";

type ShareRequest =
  | { method: "GET" }
  | { method: "POST"; link: { url: string; title: string; category: string; comment: string } };

type ShareResult = { status: number; body: unknown };

async function handle(json: string): Promise<ShareResult> {
  try {
    const req = JSON.parse(json) as ShareRequest;
    const res =
      req.method === "POST"
        ? await apiFetch("/api/links", { method: "POST", body: JSON.stringify(req.link) })
        : await apiFetch("/api/links");
    const body: unknown = await res.json();
    // Show the new link if the Links page is open.
    if (req.method === "POST" && res.ok) window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
    return { status: res.status, body };
  } catch (e) {
    return { status: 500, body: { error: e instanceof Error ? e.message : String(e) } };
  }
}

export function registerDesktopShare(): void {
  (window as unknown as { __abundanceShare?: (json: string) => Promise<ShareResult> }).__abundanceShare = handle;
}
