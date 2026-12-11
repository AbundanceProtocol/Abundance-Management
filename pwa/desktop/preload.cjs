"use strict";
/** Bridge between the app (renderer) and the Windows app's main process. See src/local/desktopBridge.ts. */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("abundanceDesktop", {
  hub: {
    info: () => ipcRenderer.invoke("hub:info"),
    exchange: (body) => ipcRenderer.invoke("hub:exchange", body),
    replace: (body) => ipcRenderer.invoke("hub:replace", body),
  },
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    set: (patch) => ipcRenderer.invoke("settings:set", patch),
    regenerateKey: () => ipcRenderer.invoke("settings:regenerateKey"),
  },
  reminders: {
    set: (list) => ipcRenderer.invoke("reminders:set", list),
    onOpen: (cb) => {
      const listener = (_e, taskId) => cb(taskId);
      ipcRenderer.on("reminders:open", listener);
      return () => ipcRenderer.removeListener("reminders:open", listener);
    },
  },
  firewall: {
    status: () => ipcRenderer.invoke("firewall:status"),
    allow: () => ipcRenderer.invoke("firewall:allow"),
  },
  backups: {
    location: ipcRenderer.sendSync("backups:location"),
    write: (filename, text) => ipcRenderer.invoke("backups:write", filename, text),
    list: () => ipcRenderer.invoke("backups:list"),
    remove: (filename) => ipcRenderer.invoke("backups:remove", filename),
  },
});
