# Abundance Local (pwa/)

Offline copy of the app. Data lives in IndexedDB (`src/local/`); `apiFetch` stands in for the server's `/api` routes.

## Cutting an Android release

The user installs each new APK over the old one, so it must update in place without losing data.

1. Bump `version` in `package.json` (this becomes the APK's `versionName`; `versionCode` is computed from the build time).
2. Build:
   ```
   export PATH=/opt/node24/bin:$PATH ANDROID_HOME=/opt/android-sdk   # Capacitor CLI needs Node 24
   echo "sdk.dir=$ANDROID_HOME" > android/local.properties           # gitignored
   npm run apk
   ```
   Output: `android/app/build/outputs/apk/debug/app-debug.apk`.
3. Check: `$ANDROID_HOME/build-tools/37.0.0/aapt2 dump badging <apk> | head -1` shows the new versionName, and
   `apksigner verify --print-certs <apk>` shows SHA-256 `d9f9396fcf44aeffe5311f4b05bbc51f2f3be78f18e9a793ec5b877c4a13728b`.
4. Send it to the user as `AbundanceLocal-<version>.apk`.

## Cutting a Windows release

Same version as the APK. `npm run desktop:portable` → `release/AbundanceLocal-<version>-portable.exe`. The Claude app refuses `.exe` downloads, so zip it with `SYNC_SETUP.md`, `CHROME_EXTENSION.md` and the `chrome-extension/` folder as `AbundanceLocal-<version>-windows.zip` and send the zip. When the extension changes, bump `version` in `chrome-extension/manifest.json`. The NSIS installer (`npm run desktop:win`) needs Wine to run on Linux, and Wine crashes in this container, so ship the portable build. Never change `appId`/`productName` in `electron-builder.yml`: the data folder `%APPDATA%\Abundance Local` comes from the product name.

The phone reaches the hub through Windows Firewall only via the port rule "Abundance Local sync" (TCP 8787, local subnet and Tailscale, any profile), which the Sync tab adds through `desktop/network.cjs` with a UAC prompt. Don't rely on the per-program firewall prompt: it is tied to the exe path. `portable.unpackDirName` keeps that path stable. `GET /` on the hub is an open reachability check, so keep it free of data. `/share` (browser extension) has no key; keep its three guards: loopback socket, localhost Host header (against DNS rebinding), and an extension Origin on POST. The hub server always runs, bound to 127.0.0.1 when phone sync is off, so the extension works either way.

Before release, run the desktop app under `xvfb-run` (`ABUNDANCE_USER_DATA` and `ABUNDANCE_DOCUMENTS` redirect its data and backup folders for tests).

## Rules

- Never change `appId` in `capacitor.config.json` or replace `android/app/debug.keystore`; either one stops updates from installing over the existing app.
- IndexedDB schema changes: bump the version in `src/local/db.ts` and migrate additively in `upgrade(db, oldVersion)`. Never delete or clear stores.
- Keep `version: 1` backup files importable (`backupImport` in `src/local/store.ts`); the automatic pre-update backups (`src/local/autoBackup.ts`) use that format.
- Sync: every IndexedDB write must go through `write()` in `src/local/store.ts`, so it records an outbox entry. A write that skips it never reaches other devices. Changes that come from sync are applied with `applyRemote`, which records nothing. Record ids that both devices create on their own (the seeded sections) must be deterministic (`section-<role>`), or the user ends up with duplicates.
- The hub (`hub/*.cjs`) and the client must agree on the change shape `{kind, id, at, deleted?, data?}`. Keep the hub's `exchange` and `replace` backward compatible, because the phone and the PC may be on different versions.
- `npm run build` runs `tsc --noEmit`; keep it clean.
- Android 17+ (target SDK 37) blocks local-network connections unless the app holds `ACCESS_LOCAL_NETWORK` ("Nearby devices"). Without it, sync to the PC times out while Chrome on the same phone works. It is declared in `AndroidManifest.xml` and requested at runtime by `LocalNetworkPlugin.java` via `src/local/localNetwork.ts` (`ensureLocalNetwork()` in `probe()` and once per session in sync runs). Keep both if you raise the target SDK.
- Reminders: the settings are task fields (`notify`, `notifyDayBefore`, `notifyHourBefore`), so they sync with the task. Never schedule a notification on its own. `src/local/reminders.ts` recomputes the full list from all tasks (`computeReminders` in `reminderTimes.ts`) after any local or synced change.
  - **Phone:** replaces all pending notifications. Ids are FNV hashes of `taskId:kind`.
  - **Windows app** (`desktop/reminders.cjs`): fires them on a 20 s timer and remembers what it has shown in `reminders-fired.json`, keyed by `key@at`.
  - **Android exact timing:** keep `USE_EXACT_ALARM` in the manifest. Without it, the plugin opens the "Alarms & reminders" settings screen on schedule; `scheduleOnPhone` falls back to inexact alarms if it's ever missing.
  - **Windows notifications** need the Start-menu shortcut with the AppUserModelID that `ensureStartMenuShortcut` creates.
- Articles (`src/lib/articlesTypes.ts`, `ArticlesView.tsx`, `ArticlePlanner.tsx`) are kv records `article:<id>`, one per article, synced by prefix through `isSyncedKv` in `store.ts` (the hub stores any kv id; older clients ignore them). Any new kv-based feature must be added to `isSyncedKv`, `queueEverything`, `readEverything`, the `replace` path of `applyRemote`, the backup format and the hub's `toBackupPayload`. Read records through `normalizeArticle` so missing or new fields are safe. `backupImport` only touches articles when the file has an `articles` array.
- The share-sheet target is native: `ShareReceiverPlugin.java`, registered in `MainActivity.java`, plus the SEND intent filter in `AndroidManifest.xml`. It feeds `src/local/shareIntake.ts` → `/share` (`ShareLinkPage.tsx`), which saves into the section with `role: "links"`.
