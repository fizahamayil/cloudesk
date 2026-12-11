// For the app's own small windows (first-run setup, screen picker, control bar).
const { contextBridge, ipcRenderer } = require("electron");

const CHANNELS = new Set(["ui:setup-info", "ui:save-server", "ui:retry", "ui:picker-info", "ui:picked", "ui:overlay-pause", "ui:overlay-stop"]);
contextBridge.exposeInMainWorld("ui", {
  call: (channel, data) => (CHANNELS.has(channel) ? ipcRenderer.invoke(channel, data) : Promise.reject(new Error("Unknown call"))),
  onOverlay: callback => ipcRenderer.on("ui:overlay-state", (_e, data) => callback(data))
});
