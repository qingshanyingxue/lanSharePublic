const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const os = require("os");
const discovery = require("./discovery");

let app = null;
let server = null;
let sharedFiles = {};
let onFileReceived = null;
let currentUploadDir = null;

function getLocalIP() {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(interfaces)) {
    if (
      /vmware|virtualbox|vethernet|wsl|hyper.v|loopback|bluetooth|pseudo|tap|tun/i.test(
        name,
      )
    )
      continue;
    for (const iface of interfaces[name]) {
      if (iface.family !== "IPv4" || iface.internal) continue;
      const ip = iface.address;
      if (/^192\.168\./.test(ip)) candidates.unshift(ip);
      else if (/^10\./.test(ip)) candidates.push(ip);
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) candidates.push(ip);
    }
  }
  return candidates[0] || "127.0.0.1";
}

function startServer(uploadDir, port = 3721) {
  currentUploadDir = uploadDir;
  app = express();

  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, currentUploadDir),
    filename: (req, file, cb) => {
      const safeName = `${Date.now()}-${Buffer.from(file.originalname, "latin1").toString("utf8")}`;
      cb(null, safeName);
    },
  });
  const upload = multer({ storage });

  // 手机端页面：上传 + 查看电脑共享文件列表
  app.get("/", (req, res) => {
    res.send(`<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>LanShare</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, sans-serif; background: #f0f2f5; padding: 16px; }
    h1 { font-size: 20px; margin-bottom: 4px; }
    .subtitle { color: #888; font-size: 13px; margin-bottom: 20px; }
    .card { background: white; border-radius: 12px; padding: 20px; margin-bottom: 16px; box-shadow: 0 2px 8px rgba(0,0,0,0.06); }
    .card h2 { font-size: 14px; color: #555; margin-bottom: 14px; }
    .drop-zone { border: 2px dashed #d0d0d0; border-radius: 12px; cursor: pointer; transition: all 0.2s; margin-bottom: 12px; display: block; width: 100%; }
    .drop-zone.dragover { border-color: #4f8ef7; background: #f0f5ff; }
    .drop-zone input { display: none; }
    .drop-zone-inner { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 32px 16px; gap: 8px; }
    .drop-zone-icon { font-size: 36px; }
    .drop-zone-text { color: #4f8ef7; font-size: 15px; font-weight: 500; }
    .drop-zone-hint { color: #bbb; font-size: 12px; }
    .btn { width: 100%; padding: 12px; background: #4f8ef7; color: white; border: none; border-radius: 8px; font-size: 15px; cursor: pointer; }
    .btn:disabled { background: #aaa; cursor: not-allowed; }
    .upload-list { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
    .upload-item { background: #f8f9fa; border-radius: 8px; padding: 10px 12px; }
    .upload-item .uname { font-size: 13px; color: #333; margin-bottom: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .progress-bar-wrap { height: 6px; background: #e0e0e0; border-radius: 3px; overflow: hidden; }
    .progress-bar { height: 100%; background: #4f8ef7; border-radius: 3px; transition: width 0.1s; width: 0%; }
    .upload-item .ustatus { font-size: 12px; margin-top: 4px; color: #888; }
    .file-item { display: flex; align-items: center; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #f0f0f0; gap: 10px; }
    .file-item:last-child { border-bottom: none; }
    .file-item .name { font-size: 14px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .file-item a { font-size: 13px; color: white; background: #4f8ef7; padding: 6px 14px; border-radius: 6px; text-decoration: none; white-space: nowrap; }
    .dl-btn { font-size: 13px; color: white; background: #4f8ef7; padding: 6px 14px; border-radius: 6px; border: none; cursor: pointer; white-space: nowrap; }
    .empty { color: #bbb; font-size: 13px; text-align: center; padding: 16px 0; }
  </style>
</head>
<body>
  <h1>📡 LanShare</h1>
  <p class="subtitle">局域网文件快传</p>

  <div class="card">
    <h2>📤 发送文件给局域网</h2>
    <div class="drop-zone" id="drop-zone">
      <label class="drop-zone-inner" for="file-input">
        <input type="file" id="file-input" multiple />
        <span class="drop-zone-icon">📂</span>
        <span class="drop-zone-text">点击选择文件（支持多选）</span>
        <span class="drop-zone-hint">或将文件拖拽到此处</span>
      </label>
    </div>
    <div class="upload-list" id="upload-list"></div>
    <button class="btn" id="upload-btn" disabled>发送</button>
  </div>

  <div class="card">
    <h2>📥 所有共享文件</h2>
    <div id="file-list"><div class="empty">暂无共享文件</div></div>
  </div>

  <script>
    const input = document.getElementById('file-input');
    const btn = document.getElementById('upload-btn');
    const dropZone = document.getElementById('drop-zone');
    const uploadListEl = document.getElementById('upload-list');
    const fileListEl = document.getElementById('file-list');
    let selectedFiles = [];

    function renderUploadList() {
      uploadListEl.innerHTML = selectedFiles.map((f, i) => \`
        <div class="upload-item" id="upload-item-\${i}">
          <div class="uname">\${f.name}</div>
          <div class="progress-bar-wrap"><div class="progress-bar" id="prog-\${i}"></div></div>
          <div class="ustatus" id="ustatus-\${i}">等待上传</div>
        </div>\`).join('');
    }

    function setFiles(files) {
      selectedFiles = Array.from(files);
      renderUploadList();
      btn.disabled = selectedFiles.length === 0;
    }

    input.addEventListener('change', () => setFiles(input.files));
    dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', e => {
      e.preventDefault(); dropZone.classList.remove('dragover');
      setFiles(e.dataTransfer.files);
    });

    function uploadFile(file, index) {
      return new Promise((resolve) => {
        const fd = new FormData();
        fd.append('file', file);
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/upload');
        xhr.upload.addEventListener('progress', e => {
          if (e.lengthComputable) {
            const pct = Math.round(e.loaded / e.total * 100);
            document.getElementById('prog-' + index).style.width = pct + '%';
            document.getElementById('ustatus-' + index).textContent = pct + '%';
          }
        });
        xhr.addEventListener('load', () => {
          try {
            const data = JSON.parse(xhr.responseText);
            if (data.success) {
              document.getElementById('prog-' + index).style.background = '#52c41a';
              document.getElementById('prog-' + index).style.width = '100%';
              document.getElementById('ustatus-' + index).textContent = '✅ 成功';
            } else {
              document.getElementById('ustatus-' + index).textContent = '❌ 失败';
            }
          } catch(e) {
            document.getElementById('ustatus-' + index).textContent = '❌ 失败';
          }
          resolve();
        });
        xhr.addEventListener('error', () => {
          document.getElementById('ustatus-' + index).textContent = '❌ 网络错误';
          resolve();
        });
        xhr.send(fd);
      });
    }

    btn.addEventListener('click', async () => {
      if (!selectedFiles.length) return;
      btn.disabled = true;
      for (let i = 0; i < selectedFiles.length; i++) {
        document.getElementById('ustatus-' + i).textContent = '上传中...';
        await uploadFile(selectedFiles[i], i);
      }
    });

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

    async function downloadFile(url, fileName) {
      try {
        const res = await fetch(url);
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl; a.download = fileName;
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(blobUrl); a.remove(); }, 1000);
      } catch(e) { window.open(url, '_blank'); }
    }

    async function fetchFilesFromHost(host) {
      try {
        const res = await fetch(host + '/files', { signal: AbortSignal.timeout(3000) });
        return await res.json();
      } catch(e) { return []; }
    }

    async function loadFiles() {
      try {
        const [selfFiles, peers] = await Promise.all([
          fetchFilesFromHost(''),
          fetch('/peers').then(r => r.json()).catch(() => [])
        ]);
        const peerFiles = await Promise.all(peers.map(h => fetchFilesFromHost(h)));
        const allFiles = [...selfFiles, ...peerFiles.flat()];

        if (allFiles.length === 0) {
          fileListEl.innerHTML = '<div class="empty">暂无共享文件</div>';
          return;
        }
        fileListEl.innerHTML = allFiles.map(f => {
          const dlUrl = (f.host || '') + '/download/' + f.token;
          const dlBtn = isIOS
            ? \`<a href="\${dlUrl}" target="_blank">下载</a>\`
            : \`<button class="dl-btn" onclick="downloadFile('\${dlUrl}','\${f.fileName}')">下载</button>\`;
          return \`<div class="file-item">
            <span class="name" title="\${f.fileName}">\${f.fileName}</span>\${dlBtn}
          </div>\`;
        }).join('');
      } catch(e) {}
    }

    loadFiles();
    setInterval(loadFiles, 3000);
  </script>
</body>
</html>`);
  });

  // 返回当前共享文件列表（供手机端轮询）
  app.get("/files", (req, res) => {
    const list = Object.entries(sharedFiles).map(([token, { fileName }]) => ({
      token,
      fileName,
      host: `http://${getLocalIP()}:${port}`,
    }));
    res.json(list);
  });

  // 返回局域网内其他节点列表
  app.get("/peers", (req, res) => {
    res.json(discovery.getPeers().map((p) => `http://${p.ip}:${p.port}`));
  });

  // 接收上传，自动加入共享列表（手机/电脑都能下载）
  app.post("/upload", upload.single("file"), (req, res) => {
    if (!req.file) return res.json({ success: false });
    const displayName = req.file.filename.replace(/^\d+-/, "");
    const crypto = require("crypto");
    const token = crypto.randomBytes(8).toString("hex");
    // 文件完全写入磁盘后才加入共享列表
    sharedFiles[token] = { filePath: req.file.path, fileName: displayName };
    if (onFileReceived) onFileReceived(req.file.path, req.file.filename, token);
    res.json({ success: true, token });
  });

  // 下载共享文件
  app.get("/download/:token", (req, res) => {
    const entry = sharedFiles[req.params.token];
    if (!entry || !fs.existsSync(entry.filePath)) {
      return res.status(404).send("文件不存在或已被移除");
    }
    res.download(entry.filePath, entry.fileName);
  });

  server = app.listen(port, "0.0.0.0", () => {
    discovery.start(port);
  });
  return { ip: getLocalIP(), port };
}

function stopServer() {
  discovery.stop();
  if (server) {
    server.close();
    server = null;
  }
}

function addSharedFile(token, filePath, fileName) {
  sharedFiles[token] = { filePath, fileName };
}

function removeSharedFile(token) {
  delete sharedFiles[token];
}

function setFileReceivedCallback(cb) {
  onFileReceived = cb;
}

// 动态更新上传目录（设置变更时调用）
function updateUploadDir(newDir) {
  currentUploadDir = newDir;
}

module.exports = {
  startServer,
  stopServer,
  updateUploadDir,
  addSharedFile,
  removeSharedFile,
  setFileReceivedCallback,
  getLocalIP,
};
