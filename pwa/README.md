# Abundance Local (offline PWA)

A standalone, installable version of the Abundance Strategy task manager that runs entirely in your browser. There is no server or database to set up: tasks, pages and mind maps are stored in IndexedDB on the device you use it on, and it keeps working with no network connection.

## Run it

Requires Node 20+.

```bash
cd pwa
npm install
npm run build
npm run preview        # http://localhost:4173
```

Open http://localhost:4173 in Chrome, Edge or Safari and use the browser's **Install** option (Chrome/Edge: the install icon in the address bar; Safari on macOS: File → Add to Dock). After that it opens in its own window and works offline.

For development with hot reload: `npm run dev` (http://localhost:5173).

### On a phone

Browsers only enable installing and offline mode on `https://` sites or `localhost`. To install on a phone, serve the built `dist/` folder over HTTPS (for example behind a reverse proxy with a certificate, or a tunnel such as Tailscale Serve), then open that URL on the phone and choose **Add to Home Screen**. `npm run serve` exposes the preview on your LAN, but over plain `http://` the phone will open it without installing or working offline.

## Android app (APK)

The same app is also packaged as a native Android app with [Capacitor](https://capacitorjs.com), so you can install it directly, with no server, HTTPS or browser setup.

**Installing:** copy `app-debug.apk` to the phone and open it. Android will ask you to allow installs from that source (the app you opened it with, such as Files, Chrome or Drive); allow it, then tap **Install**. Play Protect may warn that the app is from an unknown developer: choose **Install anyway**. Requires Android 8.0 or newer.

**Building the APK** (needs Node 24+, JDK 21 and the Android SDK with `ANDROID_HOME` set, or Android Studio):

```bash
cd pwa
npm install
npm run apk     # → android/app/build/outputs/apk/debug/app-debug.apk
```

**Updating:** install a newer APK over the old one; your data is kept. Every build is signed with the key in `android/app/debug.keystore`, so updates install over the existing app. An APK signed with any other key won't, and uninstalling the app to get round that **deletes its data**, so keep that file and download a backup before updating.

In the Android app, **Download backup** and mind-map **Export** open the Android share sheet, so you can save the file to Drive or Files, or send it somewhere. Data is stored inside the app and is removed if you uninstall it or use **Clear storage** in Android's app settings.

## Your data

- Data lives only in this browser on this device. Different browsers, devices or browser profiles each have their own separate data.
- **Settings → Backup** downloads everything as a JSON file and restores from one. Use it to move data between devices, or between this app and the server version: the backup format is the same.
- Clearing site data for this address in your browser settings deletes your data. The app asks the browser for persistent storage so it isn't cleared automatically when space runs low.

## What's different from the server app

Not included, because they need a server: sign-in and setup, Google Calendar sync, pushing mind maps to Google Docs, and view-only shared links. The rest of the app (tasks, critical path, recurring tasks, calendar view, pages, mind maps, workspaces) is the same.

## How it's built

Vite, React and TypeScript, with `vite-plugin-pwa` for the service worker and manifest, and `idb` for IndexedDB.

- `src/components` and `src/lib` are copies of the server app's `src/components` and browser-safe `src/lib` modules, changed only to remove the server-only features above.
- `src/local/apiFetch.ts` answers the app's `/api/...` requests from IndexedDB with the same request and response shapes as the server's API routes, so the copied components work unchanged. The storage logic is in `src/local/store.ts`.
- `src/shims/` stands in for `next/navigation` and `next/link` using `react-router-dom`.
- `npm run icons` regenerates the icons in `public/`.

To bring later UI changes from the server app across, copy the changed files from `../src` and re-apply the `fetch(` → `apiFetch(` replacement.
