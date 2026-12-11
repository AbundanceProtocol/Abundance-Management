import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { isNativeApp } from "./saveFile";

export type SharedPayload = { text?: string; title?: string };

type ShareReceiver = {
  getPending(): Promise<SharedPayload>;
  goBack(): Promise<void>;
  addListener(event: "shared", fn: (p: SharedPayload) => void): Promise<PluginListenerHandle>;
};

/** Native plugin in android/app/src/main/java/.../ShareReceiverPlugin.java. */
const ShareReceiver = registerPlugin<ShareReceiver>("ShareReceiver");

export const LAST_CATEGORY_KEY = "abundance-share-last-category";

export function shareUrl(p: { text?: string; title?: string; url?: string }): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) q.set(k, v);
  return `/share?${q.toString()}`;
}

/** Splits what another app shared into a URL and a title. Apps often send "Page title https://…" as one text. */
export function parseShared(p: { text?: string | null; title?: string | null; url?: string | null }): { url: string; title: string } {
  const text = (p.text ?? "").trim();
  const match = /https?:\/\/[^\s<>"]+/i.exec(text);
  const url = (p.url ?? "").trim() || (match ? match[0].replace(/[).,;!?'"]+$/, "") : "");
  const rest = match ? (text.slice(0, match.index) + text.slice(match.index + match[0].length)).trim() : text;
  const title = (p.title ?? "").trim() || rest.replace(/[\s\-–—:|]+$/, "").trim();
  return { url, title };
}

/** Android app only: opens the share form for shares that started or resumed the app. */
export function startShareIntake(navigate: (to: string) => void): () => void {
  if (!isNativeApp) return () => {};
  const open = (p: SharedPayload) => {
    if (p?.text || p?.title) navigate(shareUrl({ text: p.text, title: p.title }));
  };
  let handle: PluginListenerHandle | null = null;
  let stopped = false;
  void ShareReceiver.addListener("shared", open).then((h) => {
    if (stopped) void h.remove();
    else handle = h;
  });
  void ShareReceiver.getPending().then(open).catch(() => {});
  return () => {
    stopped = true;
    void handle?.remove();
  };
}

/** Android app only: send the user back to the app they shared from. */
export async function returnToSourceApp(): Promise<boolean> {
  if (!isNativeApp) return false;
  try {
    await ShareReceiver.goBack();
    return true;
  } catch {
    return false;
  }
}
