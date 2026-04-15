const dgram = require("dgram");
const os = require("os");

const BROADCAST_PORT = 3722;
const BROADCAST_INTERVAL = 3000;
const PEER_TIMEOUT = 10000; // 超过 10s 没收到广播则移除
const MAGIC = "LANSHARE_V1";

let selfPort = 3721;
let peers = {}; // { 'ip:port': { ip, port, lastSeen } }
let socket = null;
let broadcastTimer = null;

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

function getBroadcastAddress() {
  const interfaces = os.networkInterfaces();
  const localIP = getLocalIP();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === "IPv4" && iface.address === localIP) {
        const parts = iface.address.split(".");
        const mask = iface.netmask.split(".");
        return parts
          .map((p, i) => parseInt(p) | (~parseInt(mask[i]) & 255))
          .join(".");
      }
    }
  }
  return "255.255.255.255";
}

function start(port) {
  selfPort = port;
  socket = dgram.createSocket({ type: "udp4", reuseAddr: true });

  socket.on("message", (msg) => {
    try {
      const data = JSON.parse(msg.toString());
      if (data.magic !== MAGIC) return;
      const selfIP = getLocalIP();
      // 忽略自己
      if (data.ip === selfIP && data.port === selfPort) return;
      const key = `${data.ip}:${data.port}`;
      peers[key] = { ip: data.ip, port: data.port, lastSeen: Date.now() };
    } catch (e) {}
  });

  socket.bind(BROADCAST_PORT, () => {
    socket.setBroadcast(true);
  });

  // 定时广播自己
  function broadcast() {
    const msg = Buffer.from(
      JSON.stringify({
        magic: MAGIC,
        ip: getLocalIP(),
        port: selfPort,
      }),
    );
    const addr = getBroadcastAddress();
    socket.send(msg, 0, msg.length, BROADCAST_PORT, addr);

    // 清理超时节点
    const now = Date.now();
    Object.keys(peers).forEach((k) => {
      if (now - peers[k].lastSeen > PEER_TIMEOUT) delete peers[k];
    });
  }

  broadcast();
  broadcastTimer = setInterval(broadcast, BROADCAST_INTERVAL);
}

function stop() {
  if (broadcastTimer) {
    clearInterval(broadcastTimer);
    broadcastTimer = null;
  }
  if (socket) {
    socket.close();
    socket = null;
  }
}

function getPeers() {
  return Object.values(peers);
}

module.exports = { start, stop, getPeers, getLocalIP };
