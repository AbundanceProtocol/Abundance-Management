// @ts-check
"use strict";
/** HTTP endpoint the phone syncs with. Started by the desktop app; also runnable for tests. */

const http = require("node:http");
const crypto = require("node:crypto");

const MAX_BODY = 64 * 1024 * 1024;

/**
 * @param {{ hub: ReturnType<typeof import("./syncCore.cjs").createHub>, getKey: () => string, port?: number, host?: string }} opts
 */
function startHubServer(opts) {
  const failures = new Map(); // ip -> { count, since }

  function keyOk(header) {
    const expected = Buffer.from(`Bearer ${opts.getKey()}`);
    const got = Buffer.from(String(header || ""));
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  }

  function limited(ip) {
    const f = failures.get(ip);
    if (!f) return false;
    if (Date.now() - f.since > 60_000) {
      failures.delete(ip);
      return false;
    }
    return f.count >= 10;
  }

  function fail(ip) {
    const f = failures.get(ip);
    if (!f || Date.now() - f.since > 60_000) failures.set(ip, { count: 1, since: Date.now() });
    else f.count++;
  }

  const server = http.createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return send(204, {});
    const url = new URL(req.url || "/", "http://hub");
    // Open reachability check: opening the address in the phone's browser shows whether the network
    // path (Wi-Fi, firewall) works. Reveals nothing about the data.
    if (req.method === "GET" && url.pathname === "/") {
      return send(200, { app: "Abundance Local", ok: true, message: "The PC is reachable. Connect from the phone app." });
    }
    if (!url.pathname.startsWith("/sync")) return send(404, { error: "Not found" });

    const ip = req.socket.remoteAddress || "?";
    if (limited(ip)) return send(429, { error: "Too many wrong keys. Wait a minute." });
    if (!keyOk(req.headers.authorization)) {
      fail(ip);
      return send(401, { error: "Wrong pairing key" });
    }

    if (req.method === "GET" && url.pathname === "/sync") return send(200, opts.hub.info());
    if (req.method !== "POST") return send(405, { error: "Method not allowed" });

    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        send(413, { error: "Too large" });
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      if (res.writableEnded) return;
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        return send(400, { error: "Invalid JSON" });
      }
      try {
        if (url.pathname === "/sync") return send(200, opts.hub.exchange(body));
        if (url.pathname === "/sync/replace") return send(200, opts.hub.replaceAll(body));
        return send(404, { error: "Not found" });
      } catch (e) {
        return send(500, { error: e instanceof Error ? e.message : String(e) });
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 8787, opts.host ?? "0.0.0.0", () => resolve(server));
  });
}

module.exports = { startHubServer };
