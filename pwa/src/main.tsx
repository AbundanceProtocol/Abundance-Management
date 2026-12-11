import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { isNativeApp } from "./local/saveFile";
import { isDesktopApp } from "./local/desktopBridge";
import { runPlatformPreUpdateBackup } from "./local/autoBackup";
import { startSync } from "./local/sync";
import { registerDesktopShare } from "./local/desktopShare";
import { startReminders } from "./local/reminders";
import "./globals.css";

async function start() {
  if (isNativeApp || isDesktopApp) {
    // Back up before anything opens the database, so a new version's migrations can't touch the data first.
    await runPlatformPreUpdateBackup().catch((e: unknown) => console.error("Automatic backup failed", e));
  } else {
    // The Android and Windows apps ship their files inside the app, so they don't need the offline service worker.
    registerSW({ immediate: true });
  }
  if (isDesktopApp) registerDesktopShare();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
  void startSync().catch((e: unknown) => console.error("Sync failed to start", e));
  void startReminders().catch((e: unknown) => console.error("Reminders failed to start", e));
}

void start();
