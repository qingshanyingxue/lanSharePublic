const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  getServerInfo: () => ipcRenderer.invoke("get-server-info"),
  selectAndShareFile: () => ipcRenderer.invoke("select-and-share-file"),
  removeSharedFile: (token) => ipcRenderer.invoke("remove-shared-file", token),
  changeUploadDir: () => ipcRenderer.invoke("change-upload-dir"),
  onFileReceived: (cb) =>
    ipcRenderer.on("file-received", (_, data) => cb(data)),
  onUploadDirChanged: (cb) =>
    ipcRenderer.on("upload-dir-changed", (_, dir) => cb(dir)),
});
