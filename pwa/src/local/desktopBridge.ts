/** What the Windows app's preload script (desktop/preload.cjs) exposes. Absent in the browser and on Android. */

export type HubInfo = {
  hubId: string;
  hasData: boolean;
  taskCount: number;
  seq: number;
  clients: Record<string, { name: string; lastSeen: string }>;
};

export type HubExchangeResult = {
  hubId: string;
  accepted: number;
  rejected: { kind: string; id: string; doc: unknown; at: string }[];
  changes: { kind: string; id: string; doc: unknown; at: string }[];
  cursor: number;
  more: boolean;
};

export type DesktopSettings = {
  phoneSync: boolean;
  key: string;
  port: number;
  addresses: { label: string; url: string }[];
  closeToTray: boolean;
  startWithWindows: boolean;
  /** Set when the phone-sync server couldn't start (e.g. port in use). */
  serverError: string | null;
  /** Devices that have synced with this PC. */
  clients: Record<string, { name: string; lastSeen: string }>;
};

export type FirewallStatus = "allowed" | "missing" | "not-windows";

export type DesktopBridge = {
  hub: {
    info(): Promise<HubInfo>;
    exchange(body: unknown): Promise<HubExchangeResult>;
    replace(body: unknown): Promise<{ hubId: string; cursor: number }>;
  };
  settings: {
    get(): Promise<DesktopSettings>;
    set(patch: Partial<Pick<DesktopSettings, "phoneSync" | "closeToTray" | "startWithWindows">>): Promise<DesktopSettings>;
    regenerateKey(): Promise<DesktopSettings>;
  };
  /** Windows Firewall rule for the sync port. Older desktop builds don't have it. */
  firewall?: {
    status(): Promise<FirewallStatus>;
    allow(): Promise<{ status: FirewallStatus; message?: string }>;
  };
  backups: {
    location: string;
    write(filename: string, text: string): Promise<void>;
    list(): Promise<string[]>;
    remove(filename: string): Promise<void>;
  };
};

export const desktop: DesktopBridge | undefined =
  typeof window !== "undefined" ? (window as unknown as { abundanceDesktop?: DesktopBridge }).abundanceDesktop : undefined;

export const isDesktopApp = Boolean(desktop);
