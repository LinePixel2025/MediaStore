'use strict';

const path = require('node:path');
const fs = require('node:fs');
const fsp = fs.promises;
const crypto = require('node:crypto');

let exifr = null;
try {
  exifr = require('exifr');
} catch {
  console.warn('[ingest] exifr 不可用，EXIF 解析已禁用');
}

const KIND_FOLDERS = Object.freeze({
  photo: '照片',
  video: '视频',
  audio: '音频',
  doc: '文档',
  other: '其他',
});

const EXT_KIND = {
  photo: ['jpg', 'jpeg', 'jfif', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif', 'ico', 'raw', 'cr2', 'cr3', 'nef', 'arw', 'dng'],
  video: ['mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm', 'wmv', 'flv', 'mts', 'm2ts', '3gp', 'mpg', 'mpeg', 'ogv'],
  audio: ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus', 'wma', 'aif', 'aiff', 'ape'],
  doc: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'json', 'rtf', 'epub', 'pages', 'numbers', 'key'],
};

const MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/bmp': '.bmp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/flac': '.flac',
  'audio/mp4': '.m4a',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'application/json': '.json',
};

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function pad(n) {
  return String(n).padStart(2, '0');
}

function validDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return false;
  const y = d.getFullYear();
  return y >= 1990 && y <= new Date().getFullYear() + 1;
}

function fmtLocal(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function classifyKind(name, mime) {
  const ext = path.extname(name || '').slice(1).toLowerCase();
  for (const [kind, list] of Object.entries(EXT_KIND)) {
    if (list.includes(ext)) return kind;
  }
  if (mime) {
    if (mime.startsWith('image/')) return 'photo';
    if (mime.startsWith('video/')) return 'video';
    if (mime.startsWith('audio/')) return 'audio';
    if (/^(application\/(pdf|msword|vnd\.ms-|vnd\.openxmlformats|rtf|epub)|text\/)/.test(mime)) return 'doc';
  }
  return 'other';
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(filePath)
      .on('data', (chunk) => h.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

function cleanStr(v) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\u0000/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, 80) : null;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

async function readMediaMeta(filePath, kind) {
  if (!exifr || kind !== 'photo') return {};
  try {
    const data = await exifr.parse(filePath, {
      pick: ['DateTimeOriginal', 'CreateDate', 'ModifyDate', 'Make', 'Model', 'ImageWidth', 'ImageHeight', 'ExifImageWidth', 'ExifImageHeight'],
    });
    if (!data) return {};
    let takenAt = null;
    for (const key of ['DateTimeOriginal', 'CreateDate', 'ModifyDate']) {
      if (data[key] instanceof Date && validDate(data[key])) {
        takenAt = data[key];
        break;
      }
    }

    const make = cleanStr(data.Make);
    const model = cleanStr(data.Model);
    let camera = [make, model].filter(Boolean).join(' ');
    if (make && model && model.toLowerCase().startsWith(make.toLowerCase())) camera = model;
    camera = camera ? camera.slice(0, 60) : null;

    return {
      takenAt,
      camera,
      width: num(data.ExifImageWidth) || num(data.ImageWidth),
      height: num(data.ExifImageHeight) || num(data.ImageHeight),
    };
  } catch {
    return {};
  }
}

function dateFromName(name) {
  if (!name) return null;

  const wechat = name.match(/mmexport(\d{10,13})/i);
  if (wechat) {
    const raw = wechat[1];
    const ms = raw.length >= 13 ? Number(raw) : Number(raw) * 1000;
    const d = new Date(ms);
    if (validDate(d)) return d;
  }

  // 例如 IMG_20240115_103045 / 2024-01-15 10.30.45 / Screenshot_2024-12-25-09-30-00
  const re = /((?:19|20)\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[-_. T]?([01]\d|2[0-3])[-_.:]?([0-5]\d)[-_.:]?([0-5]\d))?/g;
  let m;
  while ((m = re.exec(name))) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const da = Number(m[3]);
    const hh = m[4] ? Number(m[4]) : 0;
    const mi = m[5] ? Number(m[5]) : 0;
    const ss = m[6] ? Number(m[6]) : 0;
    const d = new Date(y, mo - 1, da, hh, mi, ss);
    if (validDate(d) && d.getDate() === da) return d;
  }
  return null;
}

function resolveDate({ exifTakenAt, name, mtime } = {}) {
  let d = null;
  let source = null;

  if (exifTakenAt instanceof Date && validDate(exifTakenAt)) {
    d = exifTakenAt;
    source = 'exif';
  }
  if (!d && name) {
    const fromName = dateFromName(name);
    if (fromName) {
      d = fromName;
      source = 'filename';
    }
  }
  if (!d && mtime) {
    const fromMtime = new Date(mtime);
    if (validDate(fromMtime)) {
      d = fromMtime;
      source = 'mtime';
    }
  }
  if (!d) return null;

  return {
    takenAt: fmtLocal(d),
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    source,
  };
}

function resolveDateFromPath({ exifTakenAt, name, relPath, mtime }) {
  const resolved = resolveDate({ exifTakenAt, name, mtime: null });
  if (resolved) return resolved;

  const m = String(relPath || '').match(/(?:^|\/)((?:19|20)\d{2})\/(0?[1-9]|1[0-2])\//);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    return { takenAt: `${year}-${pad(month)}-01 00:00:00`, year, month, source: 'folder' };
  }

  return resolveDate({ exifTakenAt: null, name: null, mtime });
}

function autoTags(name, camera, kind) {
  const tags = new Set();
  const cam = camera || '';
  const both = `${name} ${cam}`;

  if (/screen.?shot|截图/i.test(name)) tags.add('截图');
  if (/panorama|pano|全景/i.test(name)) tags.add('全景');
  if (/slow.?mo|慢动作/i.test(name)) tags.add('慢动作');
  if (/dji|mavic|osmo|phantom/i.test(both)) tags.add('无人机');
  if (/gopro/i.test(both)) tags.add('GoPro');
  if (/iphone|ipad/i.test(cam)) tags.add('iPhone');
  if (/huawei|honor|harmony/i.test(cam)) tags.add('华为');
  if (/xiaomi|redmi/i.test(cam)) tags.add('小米');
  if (/samsung|galaxy/i.test(cam)) tags.add('三星');
  if (/canon|nikon|sony|fujifilm|leica|panasonic|olympus|dji/i.test(cam)) tags.add('相机拍摄');
  if (/wechat|微信|mmexport/i.test(name)) tags.add('微信');
  if (kind === 'doc' && /发票|invoice/i.test(name)) tags.add('发票');

  return [...tags].slice(0, 6);
}

function sanitizeBase(base) {
  let s = String(base || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!s) s = '未命名';
  if (RESERVED.test(s)) s = '_' + s;
  if (s.length > 80) s = s.slice(0, 80).trim();
  return s;
}

function splitName(originalName, mime) {
  let ext = path.extname(originalName || '').toLowerCase();
  let base = ext ? originalName.slice(0, -ext.length) : originalName;
  base = sanitizeBase(base);
  if (!/^\.[a-z0-9]{1,8}$/i.test(ext || '')) {
    ext = '';
    if (mime && MIME_EXT[mime]) ext = MIME_EXT[mime];
  }
  return { base, ext };
}

async function pickUniquePath(dir, base, ext) {
  for (let i = 0; i < 1000; i++) {
    const name = i === 0 ? `${base}${ext}` : `${base} (${i})${ext}`;
    const full = path.join(dir, name);
    try {
      await fsp.access(full);
    } catch {
      return full;
    }
  }
  throw new Error('同目录下同名文件过多');
}

module.exports = {
  KIND_FOLDERS,
  classifyKind,
  hashFile,
  readMediaMeta,
  dateFromName,
  resolveDate,
  resolveDateFromPath,
  autoTags,
  splitName,
  sanitizeBase,
  pickUniquePath,
  validDate,
  fmtLocal,
};
