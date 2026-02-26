const path = require('path');
const fs = require('fs');
const express = require('express');
const Busboy = require('busboy');

const router = express.Router();

const MAX_BYTES = 1024 * 1024 * 1024; // 1GB
const downloadsDir = path.join(__dirname, '..', 'downloads');

// Remove path separators and unexpected characters to prevent traversal.
function sanitizeFilename(name) {
  const base = path.basename(name);
  const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `file-${Date.now()}`;
  }
  return cleaned.slice(0, 200);
}

// Avoid overwriting existing files by suffixing a counter.
function getAvailablePath(fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  let candidate = fileName;
  let counter = 1;
  while (fs.existsSync(path.join(downloadsDir, candidate))) {
    candidate = `${base}-${counter}${ext}`;
    counter += 1;
  }
  return path.join(downloadsDir, candidate);
}

router.post('/', (req, res) => {
  if (!req.headers['content-type'] || !req.headers['content-type'].includes('multipart/form-data')) {
    return res.status(400).json({ error: 'Expected multipart/form-data' });
  }

  // Stream the multipart body directly to disk.
  const busboy = Busboy({
    headers: req.headers,
    limits: { fileSize: MAX_BYTES, files: 1 }
  });

  let uploadHandled = false;
  let tooLarge = false;
  let savedFileName = null;
  let savedFilePath = null;
  let bytesWritten = 0;

  busboy.on('file', (fieldname, file, info) => {
    if (uploadHandled) {
      file.resume();
      return;
    }

    const safeName = sanitizeFilename(info.filename || '');
    savedFilePath = getAvailablePath(safeName);
    savedFileName = path.basename(savedFilePath);

    const writeStream = fs.createWriteStream(savedFilePath, { flags: 'wx' });

    file.on('data', (data) => {
      bytesWritten += data.length;
    });

    file.on('limit', () => {
      tooLarge = true;
      file.unpipe(writeStream);
      file.resume();
      writeStream.destroy();
      fs.promises.unlink(savedFilePath).catch(() => {});
    });

    writeStream.on('error', (err) => {
      console.error('Write stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to save file' });
      }
      file.resume();
    });

    writeStream.on('close', () => {
      if (tooLarge) return;
      if (!res.headersSent) {
        res.json({ filename: savedFileName, size: bytesWritten });
      }
    });

    file.pipe(writeStream);
    uploadHandled = true;
  });

  busboy.on('finish', () => {
    if (!uploadHandled && !res.headersSent) {
      return res.status(400).json({ error: 'No file uploaded' });
    }
    if (tooLarge && !res.headersSent) {
      return res.status(413).json({ error: 'File too large (max 1GB)' });
    }
  });

  busboy.on('error', (err) => {
    console.error('Busboy error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Upload failed' });
    }
  });

  req.pipe(busboy);
});

module.exports = router;
