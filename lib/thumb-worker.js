'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const { parentPort } = require('node:worker_threads');

let sharp = null;
let heicConvert = null;
let loadError = null;

try {
  sharp = require('sharp');
} catch (err) {
  loadError = 'sharp 加载失败：' + err.message;
}
try {
  heicConvert = require('heic-convert');
} catch (err) {
  if (!loadError) loadError = 'heic-convert 加载失败：' + err.message;
}

parentPort.on('message', async (msg) => {
  try {
    if (!sharp) throw new Error(loadError || 'sharp 不可用');
    await fsp.mkdir(path.dirname(msg.destPath), { recursive: true });

    let input;
    if (msg.ext === 'heic' || msg.ext === 'heif') {
      if (!heicConvert) throw new Error(loadError || 'heic-convert 不可用');
      const buf = await fsp.readFile(msg.srcPath);
      const jpeg = await heicConvert({
        buffer: buf,
        format: 'JPEG',
        quality: msg.variant === 'preview' ? 0.9 : 0.82,
      });
      input = sharp(jpeg, { failOn: 'none' });
    } else {
      input = sharp(msg.srcPath, { failOn: 'none', animated: false });
    }

    const out = await input
      .rotate()
      .resize({ width: msg.width, height: msg.height, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: msg.quality, mozjpeg: true, chromaSubsampling: '4:2:0' })
      .toBuffer();

    const tmp = `${msg.destPath}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, out);
    await fsp.rename(tmp, msg.destPath);

    parentPort.postMessage({ id: msg.id, ok: true, bytes: out.length });
  } catch (err) {
    parentPort.postMessage({ id: msg.id, ok: false, error: String((err && err.message) || err) });
  }
});
