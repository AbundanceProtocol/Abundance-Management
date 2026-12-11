import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { desktop, type DesktopBridge, type DesktopSettings, type FirewallStatus } from "@/local/desktopBridge";
import { canOpenAppSettings, LOCAL_NETWORK_HELP, openAppSettings } from "@/local/localNetwork";
import {
  connect,
  disconnect,
  normalizeAddress,
  probe,
  subscribeSync,
  syncNow,
  type ConnectChoice,
  type ConnectProbe,
  type SyncStatus,
} from "@/local/sync";

const text: CSSProperties = { margin: 0, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 };
const small: CSSProperties = { margin: 0, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 };
const input: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "8px 10px",
  fontSize: 14,
  borderRadius: 8,
  border: "1px solid var(--border-color)",
  background: "var(--bg-tertiary)",
  color: "var(--text-primary)",
};
const button: CSSProperties = {
  padding: "8px 12px",
  fontSize: 13,
  borderRadius: 8,
  border: "1px solid var(--border-color)",
  background: "var(--bg-secondary)",
  color: "var(--text-primary)",
  cursor: "pointer",
};
const primary: CSSProperties = { ...button, background: "var(--accent-blue)", borderColor: "var(--accent-blue)", color: "#fff", fontWeight: 600 };

export function ago(iso?: string): string {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function statusLine(s: SyncStatus): string {
  if (!s.configured) return "Not syncing.";
  if (s.state === "syncing") return "Syncing…";
  const pending = s.pending > 0 ? ` · ${s.pending} change${s.pending === 1 ? "" : "s"} waiting` : "";
  if (s.state === "offline") return `${s.message ?? "Not reachable."}${pending}`;
  if (s.state === "error") return s.message ?? "Sync failed.";
  return `Synced ${ago(s.lastSyncAt)}${pending}`;
}

export function useSyncStatus(): SyncStatus {
  const [s, setS] = useState<SyncStatus>({ state: "off", configured: false, pending: 0 });
  useEffect(() => subscribeSync(setS), []);
  // Re-render every 30 s so "x min ago" stays current.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  return s;
}

function Heading({ children }: { children: ReactNode }) {
  return <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>{children}</h3>;
}

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      style={{ ...button, padding: "4px 10px", fontSize: 12 }}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? "Copied ✓" : label}
    </button>
  );
}

function StatusBox({ status }: { status: SyncStatus }) {
  const color =
    status.state === "error" ? "var(--accent-red)" : status.state === "offline" ? "var(--accent-amber)" : "var(--text-secondary)";
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <p style={{ ...text, color, flex: "1 1 200px" }} data-testid="sync-status">
        {statusLine(status)}
      </p>
      {status.configured ? (
        <button type="button" style={button} onClick={() => void syncNow()} disabled={status.state === "syncing"}>
          Sync now
        </button>
      ) : null}
    </div>
  );
}

// ─── Windows app: this PC is the hub ─────────────────────────────────────────

function FirewallRow() {
  const fw = desktop?.firewall;
  const [status, setStatus] = useState<FirewallStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (fw) void fw.status().then(setStatus).catch(() => setStatus("missing"));
  }, [fw]);
  if (!fw || !status || status === "not-windows") return null;
  if (status === "allowed") {
    return (
      <p style={{ ...small, color: "var(--accent-green)" }} data-testid="firewall-status">
        Windows Firewall: phone sync allowed ✓
      </p>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }} data-testid="firewall-status">
      <p style={{ ...text, color: "var(--accent-amber)" }}>
        Windows Firewall may be blocking your phone. Allow it once; Windows will ask for permission.
      </p>
      <div>
        <button
          type="button"
          style={primary}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setMessage(null);
            void fw
              .allow()
              .then((r) => {
                setStatus(r.status);
                setMessage(r.message ?? null);
              })
              .catch((e: unknown) => setMessage(e instanceof Error ? e.message : String(e)))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? "Waiting for Windows…" : "Allow phone sync through firewall"}
        </button>
      </div>
      {message ? <p style={{ ...small, color: "var(--accent-red)" }}>{message}</p> : null}
    </div>
  );
}

function DesktopHubSettings() {
  const status = useSyncStatus();
  const [s, setS] = useState<DesktopSettings | null>(null);
  const reload = useCallback(() => void desktop!.settings.get().then(setS), []);
  useEffect(() => {
    reload();
    const t = setInterval(reload, 10_000);
    return () => clearInterval(t);
  }, [reload]);
  if (!s) return <p style={text}>Loading…</p>;
  const set = (patch: Parameters<DesktopBridge["settings"]["set"]>[0]) => void desktop!.settings.set(patch).then(setS);
  const phones = Object.values(s.clients).filter((c) => c.name !== "This PC");

  return (
    <>
      <Heading>This PC is the sync hub</Heading>
      <p style={text}>
        Your data on this PC is the shared copy. Your phone syncs with it whenever it can reach this PC: on the same
        Wi-Fi, or from anywhere with Tailscale.
      </p>
      <StatusBox status={status} />

      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--text-primary)" }}>
        <input type="checkbox" checked={s.phoneSync} onChange={(e) => set({ phoneSync: e.target.checked })} />
        Let my phone sync with this PC
      </label>
      {s.serverError ? <p style={{ ...text, color: "var(--accent-red)" }}>{s.serverError}</p> : null}

      {s.phoneSync ? (
        <>
          <Heading>Connect your phone</Heading>
          <p style={small}>On the phone: Settings → Sync, then enter one of these addresses and the pairing key.</p>
          {s.addresses.length === 0 ? (
            <p style={{ ...text, color: "var(--accent-amber)" }}>This PC isn't connected to a network.</p>
          ) : (
            s.addresses.map((a) => (
              <div key={a.url} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <code style={{ fontSize: 14, color: "var(--text-primary)" }} data-testid="hub-address">
                  {a.url}
                </code>
                <span style={small}>{a.label}</span>
                <CopyButton value={a.url} />
              </div>
            ))
          )}
          <FirewallRow />
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={small}>Pairing key</span>
            <code style={{ fontSize: 15, letterSpacing: 1, color: "var(--text-primary)" }} data-testid="hub-key">
              {s.key}
            </code>
            <CopyButton value={s.key} />
            <button
              type="button"
              style={{ ...button, padding: "4px 10px", fontSize: 12 }}
              onClick={() => {
                if (window.confirm("Make a new pairing key? Your phone will need the new key to keep syncing."))
                  void desktop!.settings.regenerateKey().then(setS);
              }}
            >
              New key
            </button>
          </div>
          <p style={small}>
            {phones.length === 0
              ? "No phone has synced yet."
              : phones.map((p) => `${p.name}: last synced ${ago(p.lastSeen)}`).join(" · ")}
          </p>
          <p style={small}>
            Phone can't connect? Open the address above in the phone's browser. If the page says "Abundance Local … ok",
            the network is fine and you only need the right key. If it doesn't load, the phone is on a different Wi-Fi
            (or mobile data), or Windows Firewall is blocking it.
          </p>
        </>
      ) : null}

      <Heading>While the window is closed</Heading>
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--text-primary)" }}>
        <input type="checkbox" checked={s.closeToTray} onChange={(e) => set({ closeToTray: e.target.checked })} />
        Keep running in the tray so the phone can sync
      </label>
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--text-primary)" }}>
        <input type="checkbox" checked={s.startWithWindows} onChange={(e) => set({ startWithWindows: e.target.checked })} />
        Start with Windows (in the tray)
      </label>

      <Heading>Save links from Chrome</Heading>
      <p style={small}>
        The "Save to Abundance" extension saves the page you're on, or a right-clicked link, into Links with a category
        and comment, like the phone's share button. It's in the chrome-extension folder of the Windows download; see
        CHROME_EXTENSION.md there for the 1-minute setup. It works while this app is open or in the tray.
      </p>
    </>
  );
}

// ─── Phone (or browser): sync with the PC ────────────────────────────────────

/** Shown when Android blocks the app from the local network ("Nearby devices" permission). */
function AppSettingsButton({ message }: { message?: string | null }) {
  if (message !== LOCAL_NETWORK_HELP || !canOpenAppSettings()) return null;
  return (
    <div>
      <button type="button" style={primary} onClick={() => void openAppSettings()}>
        Open app settings
      </button>
    </div>
  );
}

function PhoneSyncSettings() {
  const status = useSyncStatus();
  const [address, setAddress] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [choice, setChoice] = useState<(ConnectProbe & { address: string }) | null>(null);

  const testUrl = (() => {
    try {
      return normalizeAddress(address) || null;
    } catch {
      return null;
    }
  })();

  const finish = async (addr: string, pick?: ConnectChoice) => {
    const msg = await connect({ mode: "http", address: addr, key, choice: pick });
    setChoice(null);
    setNote(msg);
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (status.configured) {
    return (
      <>
        <Heading>Syncing with your PC</Heading>
        <p style={text}>
          <code style={{ color: "var(--text-primary)" }}>{status.address}</code>
        </p>
        <StatusBox status={status} />
        <AppSettingsButton message={status.message} />
        {note ? <p style={small}>{note}</p> : null}
        <p style={small}>
          Changes sync about every 30 seconds while the app is open, and whenever you come back to it. Everything keeps
          working offline; changes wait here until the PC is reachable.
        </p>
        <div>
          <button
            type="button"
            style={button}
            onClick={() => {
              if (window.confirm("Stop syncing with the PC? Your data stays on this device.")) void disconnect();
            }}
          >
            Disconnect
          </button>
        </div>
      </>
    );
  }

  if (choice) {
    const suggestDevice = choice.localTasks >= choice.hubTasks;
    const deviceLabel = `Keep this device's data (${choice.localTasks} tasks)`;
    const hubLabel = `Keep the PC's data (${choice.hubTasks} tasks)`;
    return (
      <>
        <Heading>Both have data: which should be kept?</Heading>
        <p style={text}>
          This device and the PC each have their own tasks. Choose the copy to keep; the other side is replaced by it. A
          backup of the replaced copy is saved first, so nothing is lost.
        </p>
        {error ? <p style={{ ...text, color: "var(--accent-red)" }}>{error}</p> : null}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <button type="button" style={suggestDevice ? primary : button} disabled={busy} onClick={() => void run(() => finish(choice.address, "keep-device"))}>
            {deviceLabel}
            {suggestDevice ? " — suggested" : ""}
          </button>
          <button type="button" style={suggestDevice ? button : primary} disabled={busy} onClick={() => void run(() => finish(choice.address, "keep-hub"))}>
            {hubLabel}
            {suggestDevice ? "" : " — suggested"}
          </button>
          <button type="button" style={{ ...button, background: "transparent" }} disabled={busy} onClick={() => setChoice(null)}>
            Cancel
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <Heading>Sync with your PC</Heading>
      <p style={text}>
        Install Abundance Local on your Windows PC, open its Settings → Sync, and enter the address and pairing key it
        shows. Your data stays on both devices and syncs whenever they can reach each other.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const p = await probe(address, key);
            if (p.needsChoice) setChoice(p);
            else await finish(p.address);
          });
        }}
        style={{ display: "flex", flexDirection: "column", gap: 10 }}
      >
        <label style={{ ...small, display: "flex", flexDirection: "column", gap: 4 }}>
          PC address
          <input
            style={input}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="http://192.168.1.20:8787"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            aria-label="PC address"
          />
        </label>
        <label style={{ ...small, display: "flex", flexDirection: "column", gap: 4 }}>
          Pairing key
          <input
            style={{ ...input, letterSpacing: 1 }}
            value={key}
            onChange={(e) => setKey(e.target.value.toUpperCase())}
            placeholder="ABCDE-FGHJK-LMNPQ-RSTUV"
            autoCapitalize="characters"
            autoCorrect="off"
            aria-label="Pairing key"
          />
        </label>
        {error ? <p style={{ ...text, color: "var(--accent-red)" }}>{error}</p> : null}
        <AppSettingsButton message={error} />
        {error && testUrl && error !== LOCAL_NETWORK_HELP ? (
          <p style={small}>
            <a href={testUrl} target="_blank" rel="noreferrer" style={{ color: "var(--accent-blue)" }}>
              Test: open {testUrl} in the browser
            </a>
          </p>
        ) : null}
        <div>
          <button type="submit" style={primary} disabled={busy}>
            {busy ? "Connecting…" : "Connect"}
          </button>
        </div>
      </form>
    </>
  );
}

export default function SyncSettings() {
  return desktop ? <DesktopHubSettings /> : <PhoneSyncSettings />;
}

/** Small status dot for the board header; hidden until sync is set up. Opens Settings → Sync. */
export function SyncIndicator({ onOpen, showLabel = false }: { onOpen: () => void; showLabel?: boolean }) {
  const s = useSyncStatus();
  if (!s.configured) return null;
  const color =
    s.state === "error"
      ? "var(--accent-red)"
      : s.state === "offline"
        ? "var(--accent-amber)"
        : s.state === "syncing"
          ? "var(--accent-blue)"
          : "var(--accent-green)";
  const label = s.state === "offline" ? "Offline" : s.state === "error" ? "Sync problem" : s.state === "syncing" ? "Syncing" : "Synced";
  return (
    <button
      type="button"
      onClick={onOpen}
      title={statusLine(s)}
      aria-label={`Sync: ${statusLine(s)}`}
      data-testid="sync-indicator"
      data-state={s.state}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: showLabel ? "6px 10px" : 8,
        borderRadius: 8,
        border: "1px solid var(--border-color)",
        background: "var(--bg-tertiary)",
        color: "var(--text-secondary)",
        fontSize: 12,
        cursor: "pointer",
      }}
    >
      <span style={{ width: 8, height: 8, borderRadius: 99, background: color, display: "inline-block" }} />
      {showLabel ? label : null}
      {s.pending > 0 && s.state !== "syncing" ? <span style={{ fontSize: 11 }}>{s.pending}</span> : null}
    </button>
  );
}
