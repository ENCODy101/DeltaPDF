"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  getOpenFile: () => ipcRenderer.invoke("get-open-file"),
  savePdf: (payload) => ipcRenderer.invoke("save-pdf", payload),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
});
