"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("arkServerDesktop", {
  session: () => ipcRenderer.invoke("ark-server-desktop-session"),
  network: () => ipcRenderer.invoke("ark-server-desktop-network"),
  setLan: enabled => ipcRenderer.invoke("ark-server-desktop-lan", enabled),
  copyAddress: address => ipcRenderer.invoke("ark-server-desktop-copy-address", address),
  openStorage: () => ipcRenderer.invoke("ark-server-desktop-open-storage"),
  addStorage: () => ipcRenderer.invoke("ark-server-desktop-add-storage"),
  removeStorage: dir => ipcRenderer.invoke("ark-server-desktop-remove-storage", dir),
  pickStorage: () => ipcRenderer.invoke("ark-server-desktop-pick-storage"),
  saveOrigins: origins => ipcRenderer.invoke("ark-server-desktop-origins", origins),
  copyAdmin: () => ipcRenderer.invoke("ark-server-desktop-copy-admin"),
});
