# LAN File Transfer App (WebRTC)

A lightweight LAN file transfer tool using Node.js + Express, WebRTC DataChannels for peer-to-peer transfer, and a WebSocket server for signaling only. Files never pass through the server.

## Features
- WebRTC P2P file transfer (server used only for signaling)
- Chunked transfer with AES-GCM encryption per chunk
- Supports large files (1GB+)
- QR code for quick LAN connection + camera scan
- Session token required for signaling
- Drag & drop multi-file send
- Per-file progress indicators and total speed

## Project Structure
```
file-transfer-app/
├── server/
│   ├── index.js
│   ├── routes/
│   │   ├── upload.js
│   │   └── download.js
│   └── downloads/
├── client/
│   ├── index.html
│   ├── app.js
│   └── styles.css
├── package.json
└── README.md
```

## Setup
1. Open a terminal in `file-transfer-app`.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the server:
   ```bash
   npm start
   ```
4. The server listens on `http://0.0.0.0:3000` and will serve the client UI.
5. Copy the session token printed in the server console (example: `Session token: abc123...`).

## Find Server IP (Laptop A)
- Windows: `ipconfig` and use the IPv4 address (e.g., `192.168.1.10`).
- macOS/Linux: `ifconfig` or `ip a`.

## Test Between Two Laptops (WebRTC)
### Laptop A (Server)
1. Run `npm start` in `file-transfer-app`.
2. Note the LAN IP address (e.g., `192.168.1.10`).
3. Ensure firewall allows incoming TCP on port 3000.
4. Open `http://localhost:3000` to display the QR code.

### Laptop B (Client)
1. Open a browser.
2. Go to `http://<Laptop-A-IP>:3000` (example: `http://192.168.1.10:3000`).
3. Paste the session token into the UI and click `Save Token`.
4. Click `Connect to Peer` on both laptops.
5. Use drag & drop or the file picker to send files P2P.

## Notes
- Files are transferred directly between peers via WebRTC DataChannels.
- Signaling uses WebSockets; only small signaling messages pass through the server.
- AES-GCM encryption uses a key derived from the session token + per-file salt.
- For very large files, browsers that support File System Access API will stream to disk; otherwise, the file is held in memory for download.

## Troubleshooting
- If peers don't connect, ensure both laptops are on the same LAN and firewall rules allow port 3000.
- If camera scan doesn't work, ensure the browser allows camera access.
- For strict NATs, WebRTC might need TURN; this demo uses a public STUN server only.
