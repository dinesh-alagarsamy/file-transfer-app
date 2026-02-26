const uploadForm = document.getElementById('uploadForm');
const fileInput = document.getElementById('fileInput');
const uploadStatus = document.getElementById('uploadStatus');
const speedStatus = document.getElementById('speedStatus');
const uploadList = document.getElementById('uploadList');
const dropZone = document.getElementById('dropZone');

const downloadBar = document.getElementById('downloadBar');
const downloadStatus = document.getElementById('downloadStatus');

const tokenInput = document.getElementById('tokenInput');
const saveTokenBtn = document.getElementById('saveTokenBtn');
const tokenStatus = document.getElementById('tokenStatus');

const serverUrlInput = document.getElementById('serverUrlInput');
const openServerBtn = document.getElementById('openServerBtn');
const scanBtn = document.getElementById('scanBtn');
const stopScanBtn = document.getElementById('stopScanBtn');
const scanStatus = document.getElementById('scanStatus');
const scanVideo = document.getElementById('scanVideo');
const scanCanvas = document.getElementById('scanCanvas');

const ipSelect = document.getElementById('ipSelect');
const serverAddress = document.getElementById('serverAddress');
const qrCanvas = document.getElementById('qrCanvas');

const connectBtn = document.getElementById('connectBtn');
const disconnectBtn = document.getElementById('disconnectBtn');
const peerStatus = document.getElementById('peerStatus');

let scanStream = null;
let scanTimer = null;

let ws = null;
let peer = null;
let dataChannel = null;
let isConnected = false;
let peerId = null;

const CHUNK_SIZE = 64 * 1024; // 64KB

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}

function setUploadStatus(message) {
  uploadStatus.textContent = message || '';
}

function setDownloadProgress(percent, message) {
  downloadBar.style.width = `${percent}%`;
  downloadStatus.textContent = message || '';
}

function getToken() {
  return localStorage.getItem('sessionToken') || '';
}

function setToken(token) {
  if (token) {
    localStorage.setItem('sessionToken', token);
  } else {
    localStorage.removeItem('sessionToken');
  }
}

function updateTokenStatus() {
  const token = getToken();
  if (!token) {
    tokenStatus.textContent = 'Token required for signaling.';
  } else {
    tokenStatus.textContent = 'Token saved.';
  }
}

function normalizeServerUrl(raw) {
  if (!raw) return '';
  if (!/^https?:\/\//i.test(raw)) {
    return `http://${raw}`;
  }
  return raw;
}

function openServerUrl() {
  const url = normalizeServerUrl(serverUrlInput.value.trim());
  if (!url) return;
  window.location.href = url;
}

function renderQr(url) {
  if (!url || !window.QRCode) return;
  QRCode.toCanvas(qrCanvas, url, { width: 220 }, (err) => {
    if (err) console.error('QR render error:', err);
  });
}

async function loadServerInfo() {
  try {
    const res = await fetch('/api/server-info');
    const info = await res.json();
    const port = info.port || 3000;
    const ips = info.ipv4 || [];
    ipSelect.innerHTML = '';
    if (ips.length === 0) {
      serverAddress.textContent = 'No LAN IP detected';
      return;
    }
    for (const ip of ips) {
      const option = document.createElement('option');
      option.value = ip;
      option.textContent = ip;
      ipSelect.appendChild(option);
    }
    const selectedIp = ipSelect.value;
    const url = `http://${selectedIp}:${port}`;
    serverAddress.textContent = url;
    renderQr(url);
  } catch (err) {
    serverAddress.textContent = 'Failed to load server info';
  }
}

function onIpChange() {
  const ip = ipSelect.value;
  if (!ip) return;
  const url = `http://${ip}:${location.port || 3000}`;
  serverAddress.textContent = url;
  renderQr(url);
}

async function startScan() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    scanStatus.textContent = 'Camera not supported in this browser.';
    return;
  }

  scanStatus.textContent = 'Starting camera...';
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    scanVideo.srcObject = scanStream;
    await scanVideo.play();
    scanStatus.textContent = 'Scanning...';

    const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
    scanTimer = setInterval(() => {
      if (scanVideo.readyState !== scanVideo.HAVE_ENOUGH_DATA) return;
      scanCanvas.width = scanVideo.videoWidth;
      scanCanvas.height = scanVideo.videoHeight;
      ctx.drawImage(scanVideo, 0, 0, scanCanvas.width, scanCanvas.height);
      const imageData = ctx.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
      const code = window.jsQR && jsQR(imageData.data, imageData.width, imageData.height);
      if (code && code.data) {
        scanStatus.textContent = `Scanned: ${code.data}`;
        serverUrlInput.value = code.data;
        stopScan();
      }
    }, 250);
  } catch (err) {
    scanStatus.textContent = 'Unable to access camera.';
  }
}

function stopScan() {
  if (scanTimer) {
    clearInterval(scanTimer);
    scanTimer = null;
  }
  if (scanStream) {
    scanStream.getTracks().forEach((t) => t.stop());
    scanStream = null;
  }
  scanVideo.srcObject = null;
}

function createUploadItem(file) {
  const row = document.createElement('div');
  row.className = 'transfer-row';

  const label = document.createElement('div');
  label.className = 'transfer-label';
  label.textContent = file.name;

  const barWrap = document.createElement('div');
  barWrap.className = 'progress';

  const bar = document.createElement('div');
  bar.className = 'bar';
  barWrap.appendChild(bar);

  const status = document.createElement('div');
  status.className = 'status';

  row.appendChild(label);
  row.appendChild(barWrap);
  row.appendChild(status);
  uploadList.appendChild(row);

  return { bar, status };
}

async function deriveKey(token, salt) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.digest('SHA-256', enc.encode(token + salt));
  return crypto.subtle.importKey('raw', keyMaterial, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function randomId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function setupPeerConnection() {
  peer = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
  });

  peer.onicecandidate = (event) => {
    if (event.candidate && ws) {
      ws.send(JSON.stringify({ type: 'signal', data: { candidate: event.candidate } }));
    }
  };

  peer.onconnectionstatechange = () => {
    const state = peer.connectionState;
    peerStatus.textContent = `Peer connection: ${state}`;
    isConnected = state === 'connected';
  };

  peer.ondatachannel = (event) => {
    dataChannel = event.channel;
    setupDataChannel();
  };
}

function setupDataChannel() {
  if (!dataChannel) return;

  dataChannel.binaryType = 'arraybuffer';

  dataChannel.onopen = () => {
    peerStatus.textContent = 'Peer connected (data channel open).';
    isConnected = true;
  };

  dataChannel.onclose = () => {
    peerStatus.textContent = 'Peer disconnected.';
    isConnected = false;
  };

  let currentReceive = null;

  dataChannel.onmessage = async (event) => {
    if (typeof event.data === 'string') {
      const msg = JSON.parse(event.data);
      if (msg.type === 'file-meta') {
        const token = getToken();
        const key = await deriveKey(token, msg.salt);
        const supportsFS = 'showSaveFilePicker' in window;
        let writer = null;
        let handle = null;

        if (supportsFS) {
          handle = await window.showSaveFilePicker({
            suggestedName: msg.name,
            types: [{ description: 'File', accept: { [msg.mime || 'application/octet-stream']: ['.'] } }]
          });
          const writable = await handle.createWritable();
          writer = writable;
        }

        currentReceive = {
          id: msg.id,
          name: msg.name,
          size: msg.size,
          mime: msg.mime,
          received: 0,
          chunks: [],
          key,
          writer,
          supportsFS
        };
        setDownloadProgress(0, `Receiving ${msg.name}`);
      }
      return;
    }

    if (!currentReceive) return;

    const buffer = event.data;
    const view = new Uint8Array(buffer);
    const iv = view.slice(0, 12);
    const ciphertext = view.slice(12);

    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      currentReceive.key,
      ciphertext
    );

    const chunk = new Uint8Array(plaintext);
    currentReceive.received += chunk.byteLength;

    if (currentReceive.supportsFS && currentReceive.writer) {
      await currentReceive.writer.write(chunk);
    } else {
      currentReceive.chunks.push(chunk);
    }

    const percent = Math.min(100, Math.round((currentReceive.received / currentReceive.size) * 100));
    setDownloadProgress(percent, `Receiving ${currentReceive.name} (${formatBytes(currentReceive.received)} / ${formatBytes(currentReceive.size)})`);

    if (currentReceive.received >= currentReceive.size) {
      if (currentReceive.supportsFS && currentReceive.writer) {
        await currentReceive.writer.close();
      } else {
        const blob = new Blob(currentReceive.chunks, { type: currentReceive.mime });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = currentReceive.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
      }
      setDownloadProgress(100, `Received ${currentReceive.name}`);
      currentReceive = null;
    }
  };
}

async function connectSignaling() {
  const token = getToken();
  if (!token) {
    peerStatus.textContent = 'Token required before connecting.';
    return;
  }

  const wsUrl = window.location.origin.replace('http', 'ws');
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'join', token }));
    peerStatus.textContent = 'Signaling connected. Waiting for peer...';
  };

  ws.onmessage = async (event) => {
    const msg = JSON.parse(event.data);

    if (msg.type === 'joined') {
      peerId = msg.id;
      if (!peer) setupPeerConnection();
      return;
    }

    if (msg.type === 'peer-joined') {
      if (!peer) setupPeerConnection();
      dataChannel = peer.createDataChannel('file');
      setupDataChannel();
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      ws.send(JSON.stringify({ type: 'signal', data: { sdp: peer.localDescription } }));
      peerStatus.textContent = 'Peer joined. Creating offer...';
      return;
    }

    if (msg.type === 'signal') {
      if (!peer) setupPeerConnection();
      const data = msg.data;

      if (data.sdp) {
        await peer.setRemoteDescription(new RTCSessionDescription(data.sdp));
        if (data.sdp.type === 'offer') {
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          ws.send(JSON.stringify({ type: 'signal', data: { sdp: peer.localDescription } }));
        }
      }

      if (data.candidate) {
        try {
          await peer.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (err) {
          console.error('ICE error:', err);
        }
      }
      return;
    }

    if (msg.type === 'peer-left') {
      peerStatus.textContent = 'Peer left.';
    }

    if (msg.type === 'error') {
      peerStatus.textContent = `Error: ${msg.error}`;
    }
  };

  ws.onclose = () => {
    peerStatus.textContent = 'Signaling disconnected.';
  };
}

async function sendFile(file) {
  if (!dataChannel || dataChannel.readyState !== 'open') {
    setUploadStatus('Data channel not ready.');
    return;
  }

  const ui = createUploadItem(file);
  const token = getToken();
  const salt = randomId();
  const key = await deriveKey(token, salt);
  const fileId = randomId();

  dataChannel.send(JSON.stringify({
    type: 'file-meta',
    id: fileId,
    name: file.name,
    size: file.size,
    mime: file.type,
    salt,
    chunkSize: CHUNK_SIZE
  }));

  let offset = 0;
  let lastLoaded = 0;
  const start = Date.now();

  while (offset < file.size) {
    const slice = file.slice(offset, offset + CHUNK_SIZE);
    const chunk = new Uint8Array(await slice.arrayBuffer());
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, chunk);
    const payload = new Uint8Array(iv.byteLength + ciphertext.byteLength);
    payload.set(iv, 0);
    payload.set(new Uint8Array(ciphertext), iv.byteLength);

    dataChannel.send(payload.buffer);
    offset += chunk.byteLength;
    lastLoaded = offset;

    const percent = Math.min(100, Math.round((offset / file.size) * 100));
    ui.bar.style.width = `${percent}%`;
    ui.status.textContent = `Sending ${percent}% (${formatBytes(offset)} / ${formatBytes(file.size)})`;

    while (dataChannel.bufferedAmount > 4 * CHUNK_SIZE) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  const elapsed = (Date.now() - start) / 1000;
  const speed = elapsed > 0 ? lastLoaded / elapsed : 0;
  ui.status.textContent = `Sent ${file.name} (${formatBytes(speed)}/s)`;
}

async function sendFiles(files) {
  uploadList.innerHTML = '';
  setUploadStatus(`Sending ${files.length} file(s)...`);
  const start = Date.now();
  let totalSent = 0;

  const speedTimer = setInterval(() => {
    const elapsed = (Date.now() - start) / 1000;
    const speed = elapsed > 0 ? totalSent / elapsed : 0;
    speedStatus.textContent = `Total speed: ${formatBytes(speed)}/s`;
  }, 500);

  for (const file of files) {
    await sendFile(file);
    totalSent += file.size;
  }

  clearInterval(speedTimer);
  speedStatus.textContent = '';
  setUploadStatus('All sends complete.');
}

uploadForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const files = Array.from(fileInput.files || []);
  if (files.length === 0) return;
  sendFiles(files);
});

connectBtn.addEventListener('click', connectSignaling);

disconnectBtn.addEventListener('click', () => {
  if (dataChannel) dataChannel.close();
  if (peer) peer.close();
  if (ws) ws.close();
  dataChannel = null;
  peer = null;
  ws = null;
  peerStatus.textContent = 'Disconnected.';
});

saveTokenBtn.addEventListener('click', () => {
  const token = tokenInput.value.trim();
  setToken(token);
  updateTokenStatus();
});

openServerBtn.addEventListener('click', openServerUrl);
scanBtn.addEventListener('click', startScan);
stopScanBtn.addEventListener('click', stopScan);
ipSelect.addEventListener('change', onIpChange);

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
});

dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('drag-over');
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const files = Array.from(e.dataTransfer.files || []);
  if (files.length === 0) return;
  sendFiles(files);
});

serverUrlInput.value = window.location.origin;
tokenInput.value = getToken();
updateTokenStatus();
loadServerInfo();
