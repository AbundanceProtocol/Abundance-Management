/**
 * Android 17+ only lets an app reach devices on the local network (the PC running the sync hub)
 * with the "Nearby devices" permission (ACCESS_LOCAL_NETWORK). Without it, connections to the PC
 * silently time out. Native side: android/.../LocalNetworkPlugin.java. Elsewhere these are no-ops.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";

type State = "granted" | "prompt" | "denied";

type LocalNetworkPlugin = {
  status(): Promise<{ state: State }>;
  request(): Promise<{ state: State }>;
  openSettings(): Promise<void>;
};

const plugin = registerPlugin<LocalNetworkPlugin>("LocalNetwork");
const available = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("LocalNetwork");

export const LOCAL_NETWORK_HELP =
  'Abundance needs the "Nearby devices" permission to reach your PC. Tap "Open app settings", then Permissions → Nearby devices → Allow.';

export class LocalNetworkDenied extends Error {
  constructor() {
    super(LOCAL_NETWORK_HELP);
  }
}

/** Ask for the permission if needed (shows Android's prompt); throws LocalNetworkDenied if refused. */
export async function ensureLocalNetwork(): Promise<void> {
  if (!available()) return;
  let { state } = await plugin.status();
  if (state === "prompt") ({ state } = await plugin.request());
  if (state !== "granted") throw new LocalNetworkDenied();
}

/** Whether the app may reach the local network, without prompting. */
export async function localNetworkGranted(): Promise<boolean> {
  if (!available()) return true;
  try {
    return (await plugin.status()).state === "granted";
  } catch {
    return true;
  }
}

export const canOpenAppSettings = () => available();

export async function openAppSettings(): Promise<void> {
  if (available()) await plugin.openSettings();
}
