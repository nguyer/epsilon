const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("switcher", {
  onUpdate: (callback) =>
    ipcRenderer.on("model", (_event, model) => callback(model)),
  postMessage: (value) => ipcRenderer.send("picker", JSON.parse(value)),
});
