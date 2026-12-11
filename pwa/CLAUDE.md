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

## Rules

- Never change `appId` in `capacitor.config.json` or replace `android/app/debug.keystore`; either one stops updates from installing over the existing app.
- IndexedDB schema changes: bump the version in `src/local/db.ts` and migrate additively in `upgrade(db, oldVersion)`. Never delete or clear stores.
- Keep `version: 1` backup files importable (`backupImport` in `src/local/store.ts`); the automatic pre-update backups (`src/local/autoBackup.ts`) use that format.
- `npm run build` runs `tsc --noEmit`; keep it clean.
- The share-sheet target is native: `ShareReceiverPlugin.java`, registered in `MainActivity.java`, plus the SEND intent filter in `AndroidManifest.xml`. It feeds `src/local/shareIntake.ts` → `/share` (`ShareLinkPage.tsx`), which saves into the section with `role: "links"`.
