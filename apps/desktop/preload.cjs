const { contextBridge, ipcRenderer } = require("electron");
if (process.isMainFrame) {
  contextBridge.exposeInMainWorld("epsilonDesktop", {
    slidesV2: {
      send: (message) => ipcRenderer.invoke("local-slides", message),
      subscribe: (callback) => {
        const listener = (_event, data) => callback(data);
        ipcRenderer.on("local-slides", listener);
        return () => ipcRenderer.removeListener("local-slides", listener);
      },
    },
    storage: {
      postMessage: (message) => ipcRenderer.invoke("storage", message),
    },
    accounts: {
      postMessage: (message) => ipcRenderer.invoke("accounts", message),
    },
  });
}
