const path = require('path');
const fs = require('fs');
const express = require('express');
const os = require('os');
const crypto = require('crypto');
const http = require('http');
const WebSocket = require('ws');

const uploadRoute = require('./routes/upload');
const downloadRoute = require('./routes/download');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

// Ensure downloads directory exists for streamed writes.
const downloadsDir = path.join(__dirname, 'downloads');
fs.mkdirSync(downloadsDir, { recursive: true });

// Session token required for uploads/downloads and signaling.
const SESSION_TOKEN = crypto.randomBytes(16).toString('hex');

app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// Serve the simple client UI from /client.
app.use(express.static(path.join(__dirname, '..', 'client')));

app.get('/api/server-info', (req, res) => {
  const nets = os.networkInterfaces();
  const ipv4 = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        ipv4.push(net.address);
      }
    }
  }
  res.json({ port: PORT, ipv4 });
});

app.get('/api/files', async (req, res) => {
  try {
    const entries = await fs.promises.readdir(downloadsDir, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const fullPath = path.join(downloadsDir, entry.name);
      const stat = await fs.promises.stat(fullPath);
      files.push({
        name: entry.name,
        size: stat.size,
        mtime: stat.mtimeMs
      });
    }
    files.sort((a, b) => b.mtime - a.mtime);
    res.json({ files });
  } catch (err) {
    console.error('Failed to list files:', err);
    res.status(500).json({ error: 'Failed to list files' });
  }
});

function requireToken(req, res, next) {
  const token = req.headers['x-session-token'] || req.query.token;
  if (!token || token !== SESSION_TOKEN) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

app.use('/api/upload', requireToken, uploadRoute);
app.use('/api/download', requireToken, downloadRoute);

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
const rooms = new Map();

function getRoom(token) {
  if (!rooms.has(token)) {
    rooms.set(token, new Set());
  }
  return rooms.get(token);
}

function broadcast(room, sender, message) {
  for (const client of room) {
    if (client !== sender && client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify(message));
    }
  }
}

wss.on('connection', (ws) => {
  ws.id = crypto.randomBytes(8).toString('hex');
  ws.roomToken = null;

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch (err) {
      return ws.send(JSON.stringify({ type: 'error', error: 'Invalid JSON' }));
    }

    if (msg.type === 'join') {
      if (msg.token !== SESSION_TOKEN) {
        ws.send(JSON.stringify({ type: 'error', error: 'Unauthorized' }));
        ws.close();
        return;
      }
      const room = getRoom(msg.token);
      ws.roomToken = msg.token;
      room.add(ws);

      ws.send(JSON.stringify({ type: 'joined', id: ws.id }));
      broadcast(room, ws, { type: 'peer-joined', id: ws.id });
      return;
    }

    if (msg.type === 'signal') {
      if (!ws.roomToken) return;
      const room = getRoom(ws.roomToken);
      broadcast(room, ws, { type: 'signal', id: ws.id, data: msg.data });
      return;
    }
  });

  ws.on('close', () => {
    if (!ws.roomToken) return;
    const room = getRoom(ws.roomToken);
    room.delete(ws);
    broadcast(room, ws, { type: 'peer-left', id: ws.id });
    if (room.size === 0) rooms.delete(ws.roomToken);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`File Transfer Server listening on http://${HOST}:${PORT}`);
  console.log(`Downloads folder: ${downloadsDir}`);
  console.log(`Session token: ${SESSION_TOKEN}`);
  console.log(`WebSocket signaling on ws://${HOST}:${PORT}`);
});
