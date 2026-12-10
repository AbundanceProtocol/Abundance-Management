import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { isNativeApp } from "./local/saveFile";
import { runNativePreUpdateBackup } from "./local/autoBackup";
import "./globals.css";

async function start() {
  if (isNativeApp) {
    // Back up before anything opens the database, so a new version's migrations can't touch the data first.
    await runNativePreUpdateBackup().catch((e) => console.error("Automatic backup failed", e));
  } else {
    // The Android app ships its files inside the APK, so it doesn't need the offline service worker.
    registerSW({ immediate: true });
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}

void start();
