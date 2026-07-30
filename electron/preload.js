"use strict";
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  getOpenFile: () => ipcRenderer.invoke("get-open-file"),
  savePdf: (payload) => ipcRenderer.invoke("save-pdf", payload),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  // Vollständiger Dateipfad einer aus Dateidialog/Drag&Drop stammenden Datei
  // (Electron 32+: File.path entfernt, Ersatz ist webUtils.getPathForFile)
  getPathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch (e) { return null; } },
});

// Claude-Assistent: alle API-Aufrufe laufen im Hauptprozess, hier nur die Bridge.
contextBridge.exposeInMainWorld("claudeAPI", {
  keyStatus: () => ipcRenderer.invoke("claude:keyStatus"),
  setKey: (key) => ipcRenderer.invoke("claude:setKey", key),
  clearKey: () => ipcRenderer.invoke("claude:clearKey"),
  chat: (payload) => ipcRenderer.invoke("claude:chat", payload),
  abort: (reqId) => ipcRenderer.send("claude:abort", reqId),
  onDelta: (cb) => { const l = (e, d) => cb(d); ipcRenderer.on("claude:delta", l); return () => ipcRenderer.removeListener("claude:delta", l); },
  onError: (cb) => { const l = (e, d) => cb(d); ipcRenderer.on("claude:error", l); return () => ipcRenderer.removeListener("claude:error", l); },
});

// Auto-Update: Pruefen / Herunterladen / Setup starten. Netzzugriff nur beim Pruefen.
contextBridge.exposeInMainWorld("updateAPI", {
  getInfo: () => ipcRenderer.invoke("update:getInfo"),
  check: () => ipcRenderer.invoke("update:check"),
  download: (url) => ipcRenderer.invoke("update:download", url),
  run: (filePath) => ipcRenderer.invoke("update:run", filePath),
  onProgress: (cb) => { const l = (e, d) => cb(d); ipcRenderer.on("update:progress", l); return () => ipcRenderer.removeListener("update:progress", l); },
});
