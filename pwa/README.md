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

### Pages

| Page | Shows |
|---|---|
| `/` | Projects, Recurring and To-do together (no links) |
| `/projects` | Project sections only |
| `/recurring` | Recurring sections only |
| `/todo` | To-do sections only |
| `/links` | Saved links |

Switch between them with the tabs under the heading. Older `/?view=…` addresses redirect to these pages.

### Saving links from other apps

In any browser or app, tap **Share** and choose **Abundance Local** (shown as "Save to Abundance"). A form opens with:
- the link and title filled in;
- a **Category** drop-down with your existing categories, or **+ New category…**;
- a **Comment** box.

Tap **Save** and you're taken back to the app you were in.

Links are saved on their own **Links** page (`/links`, in the top navigation), separate from your tasks:
- grouped under category headings, newest first;
- the comment is shown under each link;
- tap a link to edit it;
- tick it off when you've read it.

The installed web app also appears in Chrome's share sheet on Android. In a desktop browser, use the **Save to Abundance** bookmarklet in Settings → Backup.

### Updating the app

1. Ask for the change (for example in a Claude Code session) and get the new `AbundanceLocal-<version>.apk`.
2. Open it on the phone and tap **Update**. Don't uninstall first, because uninstalling deletes the app's data.
3. Open the app. Before it touches your data, the new version saves a full backup to **Documents/Abundance** (`backup-<date>-before-v<version>.json`). It keeps the newest 5 there. On Android 8–10 it asks for storage permission the first time. If Documents can't be written, the backup goes to the app's private storage instead.
4. **Settings → Backup** shows the installed version and where the last automatic backup went, or why it failed.

**Restoring from an automatic backup:** Settings → Backup → Restore, then pick the file from Documents/Abundance.

Updates install over the existing app because every build:
- keeps the app ID `org.abundanceprotocol.local`;
- is signed with `android/app/debug.keystore`;
- gets a higher `versionCode` (minutes since 2026-01-01).

An APK signed with any other key won't install over this one, so keep that keystore file.

In the Android app, **Download backup** and mind-map **Export** open the Android share sheet, so you can save the file to Drive or Files, or send it somewhere. Data is stored inside the app and is removed if you uninstall it or use **Clear storage** in Android's app settings.

## Windows app and syncing with the phone

The Windows app (`AbundanceLocal-<version>-portable.exe`) is the same app as a desktop program. It also keeps the shared copy of your data: the Android app syncs with it over Wi-Fi, or from anywhere with Tailscale. There's no cloud service or account. See **[SYNC_SETUP.md](SYNC_SETUP.md)** for setup, Tailscale and troubleshooting.

- Run it from source: `npm run desktop`.
- Build the Windows app: `npm run desktop:portable` → `release/AbundanceLocal-<version>-portable.exe`. `npm run desktop:win` builds an NSIS installer instead, but it needs a working Wine when run on Linux.
- Its data lives in `%APPDATA%\Abundance Local`. The IndexedDB copy is in the app's profile, and the hub copy is in `hub\hub.json` with daily copies. Backups go to `Documents\Abundance`. Replacing the `.exe` with a newer one keeps all of it.

### Saving links from Chrome on the PC

`chrome-extension/` is the **Save to Abundance** browser extension: the PC version of the phone's share button. It saves the current page, or a right-clicked link, into the Links section with a category and a comment. Install it with **Load unpacked**; see **[CHROME_EXTENSION.md](CHROME_EXTENSION.md)**.

It posts to `http://127.0.0.1:8787/share` on the Windows app. The hub server (`hub/server.cjs`) accepts that only from this PC, with a localhost Host header and a browser-extension Origin. The main process then passes the link to the app window (`src/local/desktopShare.ts`), which saves it through the same `/api/links` route as the phone's share page.

## Reminders

In a task's details, switch on **Remind me** under the due date. You can add reminders **1 day before** and **1 hour before** as well. Without a due time, 9:00 on the due date is used. The setting is saved on the task, so it syncs.

- **Android app:** reminders are scheduled on the phone and appear even when the app is closed. Android asks for permission to show notifications the first time. A reminder set on the PC reaches the phone the next time the phone syncs (when you open the app), so open it after planning on the PC.
- **Windows app:** reminders appear as Windows notifications while the app is open or in the tray. The app adds itself to the Start menu, which Windows needs before it will show them. Clicking a reminder opens the task.
- **Browser version:** shows no reminders.

How it works: `src/local/reminderTimes.ts` computes the reminders from all tasks. `src/local/reminders.ts` recomputes them after every change and hands them to `@capacitor/local-notifications` on the phone or to `desktop/reminders.cjs` on Windows.

## Articles

**Articles** (in the top bar) plans persuasive pieces backward from the conclusion. Everything is typed by you; nothing is generated. Tap an article to open its planner:

1. **Destination**: the one sentence the reader should believe by the end, and the question it leaves open.
2. **Blocking belief**: whether it's a misconception or a knowledge gap, what the reader believes (in their words) and why they hold it.
3. **Chain**: starting from the destination, press **Add the step before** to add the step the reader needs just before it, and repeat until you reach the opening. Steps are shown in reading order, and each one keeps its "built #" (the order you wrote it). Each step has the question it answers, the belief the reader ends with, why it's needed, a role, an escalation and the evidence needed. The opening (concrete problem and hook question) sits at the top.
4. **Check**: say whether the chain connects; if not, list the breaks (between which steps, the problem, detail and a suggested fix). A checklist shows the rules from the method (3–7 loops, one step that confronts the blocking belief, ending on resolution, and so on).

In the list, each article has a number for its place (drag to reorder) and a tag for its stage: **Not started**, **Conclusion**, **Belief** or **Chain**, the furthest step you have written anything in.

**Copy as outline** copies the plan as Markdown. Articles save as you type, sync between the phone and the PC, and are included in backups. Each article is stored and synced as its own record, so editing different articles on two devices never overwrites either.

## Your data

- Without sync, data lives only on the device (and in the browser) where you entered it. Different browsers, devices or browser profiles each have their own separate data. The Windows and Android apps can share one database through sync (above).
- **Settings → Backup** downloads everything as a JSON file and restores from one. Use it to move data between devices, or between this app and the server version: the backup format is the same.
- Clearing site data for this address in your browser settings deletes your data. The app asks the browser for persistent storage so it isn't cleared automatically when space runs low.

## What's different from the server app

Not included, because they need a server: sign-in and setup, Google Calendar sync, pushing mind maps to Google Docs, and view-only shared links. The rest of the app (tasks, critical path, recurring tasks, calendar view, pages, mind maps, workspaces) is the same.

## How it's built

Vite, React and TypeScript, with `vite-plugin-pwa` for the service worker and manifest, and `idb` for IndexedDB.

- `src/components` and `src/lib` are copies of the server app's `src/components` and browser-safe `src/lib` modules, changed only to remove the server-only features above.
- `src/local/apiFetch.ts` answers the app's `/api/...` requests from IndexedDB with the same request and response shapes as the server's API routes, so the copied components work unchanged. The storage logic is in `src/local/store.ts`.
- `src/local/sync.ts` syncs with the hub: it pushes the outbox that every write in `store.ts` records, then pulls newer changes. The newest edit wins for each section, task, pages set and mind-map set. The hub is `hub/` (plain Node: merge logic, JSON file store and HTTP server on port 8787). `desktop/` is the Electron shell that runs it and talks to the page over IPC (`src/local/desktopBridge.ts`).
- `src/shims/` stands in for `next/navigation` and `next/link` using `react-router-dom`.
- `npm run icons` regenerates the icons in `public/`.

To bring later UI changes from the server app across, copy the changed files from `../src` and re-apply the `fetch(` → `apiFetch(` replacement.
