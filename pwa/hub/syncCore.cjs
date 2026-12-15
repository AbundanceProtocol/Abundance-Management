// @ts-check
"use strict";
/**
 * Sync hub merge logic (runs in the desktop app; no dependencies).
 *
 * Every record is one entry keyed "<kind>:<id>" (kind = sections | tasks | kv). Writers send
 * { kind, id, doc, at } where `at` is when the device made the change and doc === null means
 * deleted. The newest `at` wins. Each stored change gets an increasing `seq`, and devices pull
 * "everything after the seq I last saw".
 */

const crypto = require("node:crypto");

/**
 * @typedef {{ kind: string, id: string, doc: unknown, at: string }} Change
 * @typedef {Change & { seq: number, origin: string }} Stored
 * @typedef {{ hubId: string, seq: number, docs: Record<string, Stored>, clients: Record<string, { name: string, lastSeen: string }> }} HubState
 */

const KINDS = new Set(["sections", "tasks", "kv"]);
const PAGE_BYTES = 2 * 1024 * 1024;

/** @returns {HubState} */
function emptyState() {
  return { hubId: crypto.randomUUID(), seq: 0, docs: {}, clients: {} };
}

/** @param {unknown} c @returns {c is Change} */
function isChange(c) {
  if (!c || typeof c !== "object") return false;
  const o = /** @type {Record<string, unknown>} */ (c);
  return KINDS.has(String(o.kind)) && typeof o.id === "string" && o.id.length > 0 && typeof o.at === "string" && "doc" in o;
}

/**
 * @param {HubState} state
 * @param {() => void} onChange called after every mutation (the file store saves then)
 * @param {{ beforeReplace?: () => void }} [hooks] beforeReplace runs before a device replaces the hub's data
 */
function createHub(state, onChange, hooks = {}) {
  const key = (/** @type {{kind:string,id:string}} */ c) => `${c.kind}:${c.id}`;

  function touchClient(clientId, name) {
    if (!clientId) return;
    state.clients[clientId] = { name: String(name || "Device").slice(0, 60), lastSeen: new Date().toISOString() };
  }

  function taskCount() {
    let n = 0;
    for (const s of Object.values(state.docs)) if (s.kind === "tasks" && s.doc !== null) n++;
    return n;
  }

  function hasData() {
    return Object.values(state.docs).some((s) => s.doc !== null);
  }

  /** Changes after `since`, skipping ones this client sent; paged by size. */
  function pull(since, clientId) {
    const list = Object.values(state.docs)
      .filter((s) => s.seq > since && s.origin !== clientId)
      .sort((a, b) => a.seq - b.seq);
    const out = [];
    let bytes = 0;
    let cursor = since;
    for (const s of list) {
      const size = JSON.stringify(s.doc ?? null).length + 200;
      if (out.length > 0 && bytes + size > PAGE_BYTES) {
        return { changes: out, cursor, more: true };
      }
      out.push({ kind: s.kind, id: s.id, doc: s.doc, at: s.at });
      bytes += size;
      cursor = s.seq;
    }
    // Nothing left after this page: jump the cursor to the hub's latest seq (covers own changes).
    return { changes: out, cursor: Math.max(cursor, state.seq), more: false };
  }

  return {
    info() {
      return { hubId: state.hubId, hasData: hasData(), taskCount: taskCount(), seq: state.seq, clients: state.clients };
    },

    /**
     * Push the client's changes and/or pull what's new.
     * @param {{ clientId?: string, clientName?: string, since?: number, changes?: unknown[], pull?: boolean }} body
     */
    exchange(body) {
      const clientId = String(body.clientId || "");
      touchClient(clientId, body.clientName);
      const rejected = [];
      let accepted = 0;
      let mutated = false;
      for (const raw of Array.isArray(body.changes) ? body.changes : []) {
        if (!isChange(raw)) continue;
        const k = key(raw);
        const cur = state.docs[k];
        if (cur && cur.at >= raw.at) {
          // Hub already has this or something newer: tell the client what's current.
          if (cur.at > raw.at) rejected.push({ kind: cur.kind, id: cur.id, doc: cur.doc, at: cur.at });
          continue;
        }
        state.seq += 1;
        state.docs[k] = { kind: raw.kind, id: raw.id, doc: raw.doc ?? null, at: raw.at, seq: state.seq, origin: clientId };
        accepted++;
        mutated = true;
      }
      if (mutated || clientId) onChange();
      const since = Number.isFinite(body.since) ? Number(body.since) : 0;
      const pulled = body.pull === false ? { changes: [], cursor: since, more: false } : pull(since, clientId);
      return { hubId: state.hubId, accepted, rejected, ...pulled };
    },

    /**
     * Make the hub hold exactly `docs` (a device chose "keep this device's data").
     * New docs get seqs before the tombstones, so a device mid-pull never sees an empty board.
     * @param {{ clientId?: string, clientName?: string, docs?: unknown[] }} body
     */
    replaceAll(body) {
      const clientId = String(body.clientId || "");
      touchClient(clientId, body.clientName);
      if (hasData()) hooks.beforeReplace?.();
      const now = new Date().toISOString();
      const keep = new Set();
      for (const raw of Array.isArray(body.docs) ? body.docs : []) {
        if (!isChange(raw) || raw.doc === null) continue;
        const k = key(raw);
        keep.add(k);
        state.seq += 1;
        // Stamp "now" so these beat any older copy still pending on another device.
        state.docs[k] = { kind: raw.kind, id: raw.id, doc: raw.doc, at: now, seq: state.seq, origin: clientId };
      }
      for (const [k, s] of Object.entries(state.docs)) {
        if (keep.has(k) || s.doc === null) continue;
        state.seq += 1;
        state.docs[k] = { ...s, doc: null, at: now, seq: state.seq, origin: clientId };
      }
      onChange();
      return { hubId: state.hubId, cursor: state.seq };
    },
  };
}

/**
 * The hub's current data as a normal backup file (Settings → Restore accepts it).
 * @param {HubState} state
 */
function toBackupPayload(state) {
  const live = Object.values(state.docs).filter((s) => s.doc !== null);
  const of = (kind) =>
    live
      .filter((s) => s.kind === kind)
      .map((s) => /** @type {Record<string, unknown>} */ (s.doc))
      .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
  const kv = (id) => live.find((s) => s.kind === "kv" && s.id === id)?.doc ?? null;
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    sections: of("sections"),
    tasks: of("tasks"),
    pagesEnvironment: kv("pagesEnvironment"),
    mindMapsEnvironment: kv("mindMapsEnvironment"),
    articles: live
      .filter((s) => s.kind === "kv" && String(s.id).startsWith("article:"))
      .map((s) => /** @type {Record<string, unknown>} */ (s.doc))
      .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0)),
  };
}

module.exports = { createHub, emptyState, isChange, toBackupPayload };
