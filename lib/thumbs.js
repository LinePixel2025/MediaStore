'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const WORKER_FILE = path.join(__dirname, 'thumb-worker.js');
const POOL_SIZE = Math.min(4, Math.max(2, (os.cpus().length || 4) - 1));

const VARIANTS = {
  grid: { width: 480, height: 480, quality: 76 },
  preview: { width: 1800, height: 1800, quality: 88 },
  ai: { width: 512, height: 512, quality: 60 },
};

const SHARP_EXTS = new Set(['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'avif', 'ico']);
const HEIC_EXTS = new Set(['heic', 'heif']);

function isSupportedAsset(asset) {
  if (!asset || asset.kind !== 'photo') return false;
  const ext = String(asset.ext || '').toLowerCase();
  return SHARP_EXTS.has(ext) || HEIC_EXTS.has(ext);
}

let workers = [];
let queue = [];
let jobSeq = 0;
let disposed = false;
const waiting = new Map();
const inflight = new Map();

function fileExists(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function spawnWorker() {
  const worker = new Worker(WORKER_FILE);
  worker.busy = false;
  worker.current = null;
  worker.dead = false;

  worker.on('message', (msg) => {
    const resolve = waiting.get(msg.id);
    if (resolve) {
      waiting.delete(msg.id);
      resolve(msg);
    }
    worker.busy = false;
    worker.current = null;
    dispatch();
  });
  worker.on('error', (err) => killWorker(worker, String((err && err.message) || err)));
  worker.on('exit', (code) => {
    if (!worker.dead) killWorker(worker, `worker 退出（${code}）`);
  });
  return worker;
}

function killWorker(worker, reason) {
  if (worker.dead) return;
  worker.dead = true;
  if (worker.current) {
    const resolve = waiting.get(worker.current.id);
    waiting.delete(worker.current.id);
    if (resolve) resolve({ ok: false, error: reason });
    worker.current = null;
  }
  workers = workers.filter((w) => w !== worker);
  try {
    worker.terminate();
  } catch {
    /* ignore */
  }
  if (!disposed) {
    workers.push(spawnWorker());
    dispatch();
  }
}

function dispatch() {
  if (disposed) return;
  for (const worker of workers) {
    if (worker.busy || worker.dead) continue;
    const job = queue.shift();
    if (!job) return;
    worker.busy = true;
    worker.current = job.msg;
    waiting.set(job.msg.id, job.resolve);
    worker.postMessage(job.msg);
  }
}

function ensurePool() {
  if (workers.length) return;
  for (let i = 0; i < POOL_SIZE; i++) workers.push(spawnWorker());
}

function runJob(msg) {
  if (disposed) return Promise.resolve({ ok: false, error: '缩略图任务池已关闭' });
  ensurePool();
  return new Promise((resolve) => {
    msg.id = ++jobSeq;
    // AI 缩略图优先：分析循环在等它，索引批量的 grid 任务可以稍后
    if (msg.variant === 'ai') queue.unshift({ msg, resolve });
    else queue.push({ msg, resolve });
    dispatch();
  });
}

function thumbFile(cacheDir, hash, variant) {
  return path.join(cacheDir, hash.slice(0, 2), `${hash}-${variant}.jpg`);
}

function posterFile(cacheDir, hash) {
  return thumbFile(cacheDir, hash, 'poster');
}

// 首帧由浏览器解码视频后回传，这里只校验是不是 JPEG，避免把任意字节写进缓存目录
async function savePoster(cacheDir, hash, buffer) {
  const ok =
    Buffer.isBuffer(buffer) &&
    buffer.length > 512 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;
  if (!ok) throw new Error('回传的不是有效的 JPEG 首帧');

  const dest = posterFile(cacheDir, hash);
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmp, buffer);
  await fs.promises.rename(tmp, dest);
  return dest;
}

async function ensureThumb(asset, variant, { mediaRoot, cacheDir }) {
  const v = VARIANTS[variant];
  if (!v || !asset || !asset.hash || !isSupportedAsset(asset)) return null;

  const ext = String(asset.ext || '').toLowerCase();

  const dest = thumbFile(cacheDir, asset.hash, variant);
  if (fileExists(dest)) return dest;

  const key = `${asset.hash}::${variant}`;
  if (inflight.has(key)) return inflight.get(key);

  const src = path.resolve(mediaRoot, asset.relPath || '');
  const rootWithSep = mediaRoot.endsWith(path.sep) ? mediaRoot : mediaRoot + path.sep;
  if (!src.startsWith(rootWithSep) || !fileExists(src)) return null;

  // ai 缩略图优先复用已生成的 grid 缩略图，避免再解码一次原图（HEIC 解码尤其贵）
  let srcPath = src;
  let srcExt = ext;
  if (variant === 'ai') {
    const grid = thumbFile(cacheDir, asset.hash, 'grid');
    if (fileExists(grid)) {
      srcPath = grid;
      srcExt = 'jpg';
    }
  }

  const task = (async () => {
    try {
      const res = await runJob({
        srcPath,
        destPath: dest,
        ext: srcExt,
        variant,
        width: v.width,
        height: v.height,
        quality: v.quality,
      });
      return res && res.ok ? dest : null;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, task);
  return task;
}

function shutdown() {
  if (disposed) return;
  disposed = true;
  for (const worker of workers) {
    worker.dead = true;
    try {
      worker.terminate();
    } catch {
      /* ignore */
    }
  }
  workers = [];
  for (const resolve of waiting.values()) resolve({ ok: false, error: '缩略图任务池已关闭' });
  waiting.clear();
  queue = [];
}

module.exports = { ensureThumb, shutdown, posterFile, savePoster, VARIANTS, isSupportedAsset };
