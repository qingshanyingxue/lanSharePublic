const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const {
  startServer,
  updateUploadDir,
  addSharedFile,
  removeSharedFile,
  setFileReceivedCallback,
} = require("./server");

const PORT = 3721;
const CONFIG_PATH = path.join(app.getPath("userData"), "config.json");
const DEFAULT_UPLOAD_DIR = path.join(os.homedir(), "LanShare", "received");

let mainWindow;
let serverInfo;
let uploadDir = DEFAULT_UPLOAD_DIR;
let receivedFilePaths = []; // 本次会话收到的文件路径

// 读取/写入配置
function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
      if (cfg.uploadDir) uploadDir = cfg.uploadDir;
    }
  } catch (e) {}
}

function saveConfig() {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify({ uploadDir }), "utf8");
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 720,
    height: 620,
    title: "LanShare",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
    },
  });
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const downloadWin = new BrowserWindow({
      width: 420,
      height: 180,
      title: "下载文件",
      parent: mainWindow,
      modal: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      webPreferences: { contextIsolation: true },
    });
    downloadWin.loadURL(url);
    downloadWin.webContents.session.on("will-download", (event, item) => {
      item.on("done", () => {
        if (!downloadWin.isDestroyed()) downloadWin.close();
      });
    });
    return { action: "deny" };
  });

  mainWindow.on("close", (e) => {
    if (isQuitting) return;
    if (receivedFilePaths.length === 0) return;
    e.preventDefault();
    dialog
      .showMessageBox(mainWindow, {
        type: "question",
        buttons: ["删除", "保留"],
        defaultId: 0,
        cancelId: 1,
        title: "退出 LanShare",
        message: `本次共收到 ${receivedFilePaths.length} 个文件，是否删除接收文件夹中的这些文件？`,
      })
      .then(({ response }) => {
        if (response === 0) {
          receivedFilePaths.forEach((fp) => {
            try {
              fs.rmSync(fp, { force: true });
            } catch (err) {}
          });
        }
        isQuitting = true;
        app.quit();
      });
  });
}

app.whenReady().then(() => {
  loadConfig();
  ensureDir(uploadDir);

  serverInfo = startServer(uploadDir, PORT);

  setFileReceivedCallback((filePath, fileName, token) => {
    const displayName = fileName.replace(/^\d+-/, "");
    receivedFilePaths.push(filePath); // 记录收到的文件
    if (mainWindow) {
      mainWindow.webContents.send("file-received", {
        token,
        fileName: displayName,
        downloadUrl: `http://${serverInfo.ip}:${serverInfo.port}/download/${token}`,
      });
    }
  });

  createWindow();

  // 首次启动若无配置，弹出选择目录对话框
  app.whenReady().then(async () => {
    if (!fs.existsSync(CONFIG_PATH)) {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: "选择文件保存位置",
        properties: ["openDirectory"],
        buttonLabel: "选择此文件夹",
      });
      if (!result.canceled && result.filePaths.length) {
        uploadDir = result.filePaths[0];
        saveConfig();
        ensureDir(uploadDir);
        updateUploadDir(uploadDir);
        mainWindow.webContents.send("upload-dir-changed", uploadDir);
      }
    }
  });
});

let isQuitting = false;

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {});

ipcMain.handle("get-server-info", () => ({
  ip: serverInfo.ip,
  port: serverInfo.port,
  uploadUrl: `http://${serverInfo.ip}:${serverInfo.port}`,
  uploadDir,
}));

// 打开设置：选择新的存储目录
ipcMain.handle("change-upload-dir", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "选择文件保存位置",
    defaultPath: uploadDir,
    properties: ["openDirectory"],
    buttonLabel: "选择此文件夹",
  });
  if (result.canceled || !result.filePaths.length) return null;
  uploadDir = result.filePaths[0];
  saveConfig();
  ensureDir(uploadDir);
  updateUploadDir(uploadDir);
  return uploadDir;
});

ipcMain.handle("select-and-share-file", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openFile", "multiSelections"],
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths.map((filePath) => {
    const fileName = path.basename(filePath);
    const token = crypto.randomBytes(8).toString("hex");
    addSharedFile(token, filePath, fileName);
    return {
      token,
      fileName,
      downloadUrl: `http://${serverInfo.ip}:${serverInfo.port}/download/${token}`,
    };
  });
});

ipcMain.handle("remove-shared-file", (_, token) => {
  removeSharedFile(token);
});
