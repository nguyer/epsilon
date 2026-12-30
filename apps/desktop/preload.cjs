const { contextBridge, ipcRenderer } = require("electron");
if (process.isMainFrame) {
  if (process.platform === "win32") {
    ipcRenderer.on("presentation-video", (_e, data) =>
      window.dispatchEvent(new CustomEvent("epsilon-video", { detail: data })),
    );
  }
  contextBridge.exposeInMainWorld("epsilonDesktop", {
    ...(process.platform === "win32"
      ? {
          video: {
            postMessage: (message) =>
              ipcRenderer.invoke("presentation-video", message),
          },
        }
      : {}),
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
