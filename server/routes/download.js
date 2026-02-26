const path = require('path');
const fs = require('fs');
const express = require('express');

const router = express.Router();
const downloadsDir = path.join(__dirname, '..', 'downloads');

// Remove path separators and unexpected characters to prevent traversal.
function sanitizeFilename(name) {
  const base = path.basename(name);
  const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return '';
  }
  return cleaned.slice(0, 200);
}

router.get('/:filename', async (req, res) => {
  try {
    const rawName = req.params.filename || '';
    const safeName = sanitizeFilename(rawName);

    if (!safeName || safeName !== rawName) {
      return res.status(400).json({ error: 'Invalid filename' });
    }

    const filePath = path.join(downloadsDir, safeName);
    // Ensure path is inside downloads directory.
    const resolved = path.resolve(filePath);

    if (!resolved.startsWith(path.resolve(downloadsDir))) {
      return res.status(400).json({ error: 'Invalid path' });
    }

    const stat = await fs.promises.stat(resolved);

    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);

    const readStream = fs.createReadStream(resolved);
    readStream.on('error', (err) => {
      console.error('Read stream error:', err);
      if (!res.headersSent) res.status(500).end();
    });
    readStream.pipe(res);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return res.status(404).json({ error: 'File not found' });
    }
    console.error('Download error:', err);
    res.status(500).json({ error: 'Download failed' });
  }
});

module.exports = router;
