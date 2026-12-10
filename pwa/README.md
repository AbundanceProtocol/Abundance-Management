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
