// @ts-check
"use strict";
/** Keeps the hub's state in one JSON file: atomic writes (temp + rename), plus daily copies. */

const fs = require("node:fs");
const path = require("node:path");
const { emptyState } = require("./syncCore.cjs");

const KEEP_DAILY = 7;

/** @param {string} dir */
function createFileStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "hub.json");

  /** @type {NodeJS.Timeout | null} */
  let timer = null;

  /** @type {import("./syncCore.cjs").HubState} */
  let state;
  try {
    state = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!state || typeof state !== "object" || !state.hubId || typeof state.docs !== "object") throw new Error("bad");
    state.clients ??= {};
  } catch (e) {
    if (fs.existsSync(file)) {
      // Never silently lose a damaged file: keep it beside the new one.
      fs.renameSync(file, path.join(dir, `hub-damaged-${Date.now()}.json`));
    }
    state = emptyState();
    writeNow();
  }

  function writeNow() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const tmp = `${file}.tmp`;
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeSync(fd, JSON.stringify(state));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
    dailyCopy();
  }

  function dailyCopy() {
    const day = new Date().toISOString().slice(0, 10);
    const copy = path.join(dir, `hub-${day}.json`);
    if (fs.existsSync(copy)) return;
    fs.copyFileSync(file, copy);
    const old = fs
      .readdirSync(dir)
      .filter((f) => /^hub-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    for (const f of old.slice(0, Math.max(0, old.length - KEEP_DAILY))) fs.rmSync(path.join(dir, f), { force: true });
  }

  return {
    state,
    file,
    /** Debounced save after a change. */
    save() {
      if (timer) return;
      timer = setTimeout(writeNow, 400);
    },
    flush: writeNow,
  };
}

module.exports = { createFileStore };
