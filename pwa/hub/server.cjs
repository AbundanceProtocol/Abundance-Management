// @ts-check
"use strict";
/** HTTP endpoint the phone syncs with. Started by the desktop app; also runnable for tests. */

const http = require("node:http");
const crypto = require("node:crypto");

const MAX_BODY = 64 * 1024 * 1024;

/**
 * @typedef {{ url: string, title: string, category: string, comment: string }} SharedLink
 * @typedef {(req: { method: "GET" } | { method: "POST", link: SharedLink }) => Promise<{ status: number, body: unknown }>} ShareHandler
 * @param {{ hub: ReturnType<typeof import("./syncCore.cjs").createHub>, getKey: () => string, port?: number, host?: string, onShare?: ShareHandler }} opts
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

  /**
   * Browser extension on this PC saving a link (like the phone's share sheet). No key, so it is
   * limited to: requests from this PC (loopback), addressed to localhost (blocks DNS rebinding),
   * and, for saving, sent by a browser extension: browsers always send Origin on POST, and web
   * pages can't claim a chrome-extension:// origin.
   */
  function handleShare(req, res, send) {
    const remote = req.socket.remoteAddress || "";
    const loopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    const origin = String(req.headers.origin || "");
    const fromExtension = /^(chrome|moz|edge)-extension:\/\//.test(origin);
    if (!opts.onShare) return send(404, { error: "Not found" });
    if (!loopback || !["127.0.0.1", "localhost", "[::1]"].includes(host)) {
      return send(403, { error: "Saving links only works from a browser on this PC." });
    }
    if (req.method === "GET") {
      if (origin && !fromExtension) return send(403, { error: "Only the Abundance browser extension can use this." });
      return opts.onShare({ method: "GET" }).then((r) => send(r.status, r.body), (e) => send(500, { error: String(e) }));
    }
    if (req.method !== "POST") return send(405, { error: "Method not allowed" });
    if (!fromExtension) return send(403, { error: "Only the Abundance browser extension can use this." });
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 64 * 1024) {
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
      const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
      const link = { url: str(body.url, 4096).trim(), title: str(body.title, 500), category: str(body.category, 100), comment: str(body.comment, 5000) };
      if (!/^https?:\/\//i.test(link.url)) return send(400, { error: "Only web addresses (http/https) can be saved." });
      opts.onShare({ method: "POST", link }).then((r) => send(r.status, r.body), (e) => send(500, { error: String(e) }));
    });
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
    if (url.pathname === "/share") return handleShare(req, res, send);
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
