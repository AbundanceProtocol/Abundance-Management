// @ts-check
"use strict";
/** Which of this PC's addresses the phone can use, and the Windows Firewall rule that lets it in. */

const { execFile } = require("node:child_process");

const FIREWALL_RULE = "Abundance Local sync";

// Adapters that exist only inside this PC (WSL, Hyper-V, VMs, Docker, ...): a phone can't reach them.
const VIRTUAL = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|Docker|Loopback|Bluetooth|Npcap|vboxnet|virbr|veth|br-|docker/i;

/**
 * @param {NodeJS.Dict<import("node:os").NetworkInterfaceInfo[]>} interfaces from os.networkInterfaces()
 * @param {number} port
 * @returns {{ label: string, url: string }[]}
 */
function pickAddresses(interfaces, port) {
  /** @type {{ label: string, url: string, rank: number }[]} */
  const all = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const a of list || []) {
      if (a.family !== "IPv4" || a.internal) continue;
      const [x, y] = a.address.split(".").map(Number);
      const url = `http://${a.address}:${port}`;
      if (x === 100 && y >= 64 && y <= 127) {
        all.push({ label: "Tailscale (works away from home)", url, rank: 2 });
        continue;
      }
      const linkLocal = x === 169 && y === 254;
      const virtual = linkLocal || VIRTUAL.test(name);
      const kind = /wi-?fi|wlan|wireless/i.test(name) ? "Wi-Fi" : /ethernet|^eth|^en/i.test(name) ? "Ethernet" : name;
      all.push({ label: virtual ? `Internal only (${name})` : `Local network (${kind})`, url, rank: virtual ? 9 : kind === "Wi-Fi" ? 0 : 1 });
    }
  }
  const usable = all.filter((a) => a.rank < 9);
  return (usable.length ? usable : all).sort((a, b) => a.rank - b.rank).map(({ label, url }) => ({ label, url }));
}

/** @returns {Promise<{ code: number, out: string }>} */
function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 120_000 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve({ code, out: `${stdout}${stderr}` });
    });
  });
}

/** @returns {Promise<"allowed" | "missing" | "not-windows">} */
async function firewallStatus() {
  if (process.platform !== "win32") return "not-windows";
  // netsh's text is translated on non-English Windows, so go by the exit code only.
  const r = await run("netsh", ["advfirewall", "firewall", "show", "rule", `name=${FIREWALL_RULE}`]);
  return r.code === 0 ? "allowed" : "missing";
}

/**
 * Adds an inbound rule for the sync port (not for this .exe's path, which changes for the portable
 * build). Only devices on the local network and Tailscale are let in, on any network profile, since
 * Windows marks many home Wi-Fi networks as Public. Shows Windows' admin prompt.
 * @param {number} port
 * @returns {Promise<{ status: "allowed" | "missing" | "not-windows", message?: string }>}
 */
async function allowThroughFirewall(port) {
  if (process.platform !== "win32") return { status: "not-windows" };
  const name = `name="${FIREWALL_RULE}"`;
  const cmd =
    `/c netsh advfirewall firewall delete rule ${name} >nul 2>&1 & ` +
    `netsh advfirewall firewall add rule ${name} dir=in action=allow protocol=TCP localport=${Number(port)} ` +
    `profile=any remoteip=localsubnet,100.64.0.0/10`;
  const ps =
    `try { $p = Start-Process -FilePath cmd.exe -ArgumentList '${cmd}' -Verb RunAs -Wait -PassThru -WindowStyle Hidden; exit $p.ExitCode } ` +
    `catch { exit 1223 }`;
  const r = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps]);
  const status = await firewallStatus();
  if (status === "allowed") return { status };
  return {
    status,
    message:
      r.code === 1223
        ? "Windows didn't get permission. Click the button again and choose Yes in the Windows prompt."
        : `Couldn't add the firewall rule (code ${r.code}).`,
  };
}

module.exports = { pickAddresses, firewallStatus, allowThroughFirewall, FIREWALL_RULE };
