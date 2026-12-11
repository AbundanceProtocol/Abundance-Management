# Using Abundance on your PC and phone (one shared database)

The Windows app keeps the main copy of your data and runs a small sync service. The phone app syncs with it over your Wi-Fi, or from anywhere if you use Tailscale. There's no cloud service and no account.

Each device keeps a full copy, so both keep working when they can't reach each other. Changes made in the meantime sync the next time they can. If the same task was changed on both devices, the most recent change is kept.

## 1. Set up the Windows app

1. Download `AbundanceLocal-<version>-windows.zip`, right-click it and choose **Extract All**. Move `AbundanceLocal-<version>-portable.exe` from the extracted folder somewhere permanent, for example `Documents` or `C:\Apps`. It runs without installing.
2. Double-click it. Windows SmartScreen may say it "protected your PC", because the app isn't signed. Click **More info → Run anyway**. This happens once for each new version.
3. Windows Firewall may ask whether to allow **Abundance Local**. Click **Allow**, but this alone isn't always enough: do step 4 as well.
4. Open **Settings → Sync** and click **Allow phone sync through firewall**, then **Yes** in the Windows prompt. This adds a lasting rule that lets in only devices on your home network and Tailscale. Without it, the phone can't reach the PC. The Sync tab shows "Windows Firewall: phone sync allowed ✓" when it's done.
5. Optional: right-click the app on the taskbar and pin it, or create a shortcut on the desktop.

Closing the window keeps the app running in the system tray (by the clock), so the phone can still sync. To quit it fully, right-click the tray icon and choose **Quit**. In **Settings → Sync** you can turn on **Start with Windows** so it's always ready.

The PC's data is stored in `%APPDATA%\Abundance Local`. Backups go to `Documents\Abundance`. To update the app, replace the `.exe` with the new version: your data stays.

## 2. Connect the phone

1. In the Windows app, open **Settings → Sync**. It shows this PC's address (like `192.168.1.20:8787`, labelled Wi-Fi or Ethernet) and a **pairing key**.
2. On the phone (Android app 0.5.2 or later), open **Settings → Sync**. Enter the address and the pairing key, then tap **Connect**. The phone must be on the same Wi-Fi as the PC.
   - On Android 17 and later, Android asks whether Abundance may find and connect to **nearby devices**. Tap **Allow**: without it, Android blocks the app from reaching the PC.
3. If both devices already have tasks, the phone asks which data to keep:
   - **Keep this phone's data**: the PC's copy is replaced. Choose this the first time if your tasks are on the phone.
   - **Keep the PC's data**: the phone's copy is replaced.

   Whichever side is replaced gets a backup file first.

From now on, the two sync automatically:
- when the app opens;
- a couple of seconds after each change;
- every 30 seconds while the app is open.

The dot next to **Settings** shows the status. Green means synced, amber means waiting for the PC, and red means a problem: tap it for details.

## 3. Optional: sync away from home with Tailscale

Tailscale is a free app that links your own devices securely over the internet.

1. Install Tailscale on the PC and the phone, and sign in to the same account on both.
2. In the Windows app, **Settings → Sync** now also shows a **Tailscale** address (starting `100.`).
3. On the phone, **Disconnect**, then connect again using the Tailscale address and the same pairing key. Nothing is lost.

That address works at home too, so you can always use it.

## Troubleshooting

- **First, the browser test:** on the phone, open the PC's address (for example `http://192.168.1.20:8787`) in Chrome.
  - If the page shows `"app":"Abundance Local","ok":true`, the network is fine; check the pairing key.
  - If it doesn't load, the problem is the network or the firewall. Work through the next points.
- **The browser test works, but the app says "No answer" or asks for Nearby devices:** Android 17 blocks apps from the local network until you allow it. Tap **Open app settings** in the app (or go to Android Settings → Apps → Abundance Local → Permissions), set **Nearby devices** to **Allow**, then tap **Connect** again. Needs app 0.5.2 or later.
- **"No answer from …" and the browser test doesn't load either:** almost always Windows Firewall. In the Windows app, open **Settings → Sync** and click **Allow phone sync through firewall**. If that button isn't there (older version), open PowerShell as administrator and run:
  ```
  New-NetFirewallRule -DisplayName "Abundance Local sync" -Direction Inbound -Protocol TCP -LocalPort 8787 -Action Allow -Profile Any -RemoteAddress LocalSubnet,100.64.0.0/10
  ```
- **"No way to reach …":** the phone isn't on the same network as the PC (it's on mobile data, a guest Wi-Fi or a different router), or the address belongs to a virtual adapter. Use the address labelled **Wi-Fi** or **Ethernet**, not one from WSL, Hyper-V (`vEthernet`), VirtualBox or VMware. Some routers isolate Wi-Fi devices from each other ("AP isolation" or "client isolation"); turn that off or use Tailscale.
- **"… refused the connection":** the Windows app isn't running, or **Let my phone sync with this PC** is off in its Settings → Sync.
- **"PC not reachable" after it worked before:** the PC is off or asleep, the Windows app was quit, or the phone left the Wi-Fi. Your changes are kept and sync once the PC can be reached.
- **"Wrong pairing key":** copy it again from the PC. If you click **New key** on the PC, every phone has to reconnect with the new key.
- **The PC's address changed:** home routers sometimes hand out new addresses. Disconnect on the phone and connect with the new address, or use the Tailscale address, which doesn't change.
- **Port 8787 is busy:** another program is using it. The Sync tab says so; close that program and restart Abundance.

## Good to know

- **Security:** on your home Wi-Fi, changes travel between phone and PC unencrypted; only someone with your pairing key can read or change your data through the app. On shared or public Wi-Fi, use Tailscale, which encrypts everything.
- **Pages and mind maps:** these each sync as one unit. If you edit pages on both devices before they sync, the later save wins for the pages. Tasks and sections merge one by one.
- **The browser version** (opened from a web address) can't sync. Use the Android app on the phone and the Windows app on the PC.
