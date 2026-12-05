'use strict';

const path = require('node:path');
const fs = require('node:fs');
const fsp = fs.promises;
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const express = require('express');
const multer = require('multer');

const db = require('./lib/db');
const ingest = require('./lib/ingest');
const thumbs = require('./lib/thumbs');

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const PUBLIC_DIR = process.env.PUBLIC_DIR ? path.resolve(process.env.PUBLIC_DIR) : path.join(ROOT, 'public');
const TMP_DIR = path.join(DATA_DIR, 'tmp');
const THUMB_DIR = path.join(DATA_DIR, 'thumbs');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const DEFAULT_PORT = process.env.PORT !== undefined ? Number(process.env.PORT) : 3210;
const HOST = process.env.HOST || '127.0.0.1';

let server = null;
let actualPort = DEFAULT_PORT;
let mediaRootAvailable = true;
let closing = null;
let startupIndexTimer = null;

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeSettings(settings) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

const settings = readSettings();
let MEDIA_ROOT = settings.mediaRoot
  ? path.resolve(settings.mediaRoot)
  : (process.env.MEDIA_ROOT ? path.resolve(process.env.MEDIA_ROOT) : path.join(ROOT, 'media'));

// 待分类区：用户把素材拷进这里，网页端点「一键分类」后自动入库并清空
let INBOX_DIR = settings.inboxDir
  ? path.resolve(settings.inboxDir)
  : (process.env.INBOX_DIR ? path.resolve(process.env.INBOX_DIR) : path.join(ROOT, '待分类区'));

for (const dir of [DATA_DIR, TMP_DIR]) fs.mkdirSync(dir, { recursive: true });
try {
  fs.mkdirSync(MEDIA_ROOT, { recursive: true });
} catch (err) {
  mediaRootAvailable = false;
  console.warn('[library] 资料库目录不可用（可稍后在设置里更换）:', MEDIA_ROOT, err.message);
}
try {
  fs.mkdirSync(INBOX_DIR, { recursive: true });
} catch (err) {
  console.warn('[inbox] 待分类区目录不可用:', INBOX_DIR, err.message);
}
db.init(path.join(DATA_DIR, 'library.db'));

const app = express();
app.disable('x-powered-by');

// 本地服务只接受本机来源，避免被外部网页通过 DNS rebinding / 跨站请求操作用户文件
app.use((req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self'"
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const host = String(req.headers.host || '');
  let hostname = '';
  try {
    hostname = new URL('http://' + host).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return res.status(403).end();
  }
  if (hostname !== '127.0.0.1' && hostname !== 'localhost' && hostname !== '::1') {
    return res.status(403).end();
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== host) return res.status(403).end();
    } catch {
      return res.status(403).end();
    }
  }
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(express.static(PUBLIC_DIR));

// 文件夹名含中文，URL 中为 encodeURIComponent 后的形式，express 会自动解码
// 资料库位置可在运行时切换，因此静态目录通过可变句柄挂载
let mediaStatic = express.static(MEDIA_ROOT, { index: false, maxAge: '1h' });
app.use('/media', (req, res, next) => mediaStatic(req, res, next));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, TMP_DIR),
  filename: (req, file, cb) => cb(null, crypto.randomUUID()),
});
const upload = multer({ storage, limits: { fileSize: 8 * 1024 ** 3, files: 80 } });

function decodeName(name) {
  try {
    const decoded = Buffer.from(String(name || ''), 'latin1').toString('utf8');
    if (!decoded || decoded.includes('\uFFFD')) return String(name || '');
    return decoded;
  } catch {
    return String(name || '');
  }
}

function fmtLocalDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function ingestTmpFile(file) {
  return ingestFromPath(file.path, {
    displayName: decodeName(file.originalname) || '未命名',
    mime: file.mimetype,
  });
}

// relHint：来源目录里的相对路径，用于从「2024/01」这类文件夹名推断拍摄时间
function resolveWhen({ meta, originalName, stat, relHint }) {
  const when = relHint
    ? ingest.resolveDateFromPath({ exifTakenAt: meta.takenAt, name: originalName, relPath: relHint, mtime: stat.mtime })
    : ingest.resolveDate({ exifTakenAt: meta.takenAt, name: originalName, mtime: stat.mtime });
  if (when) return when;
  const now = new Date();
  return { takenAt: ingest.fmtLocal(now), year: now.getFullYear(), month: now.getMonth() + 1, source: 'import' };
}

async function ingestFromPath(srcPath, { displayName, mime = null, relHint = null } = {}) {
  const originalName = displayName || path.basename(srcPath);
  const hash = await ingest.hashFile(srcPath);

  const existing = db.getByHash(hash);
  if (existing) {
    return { status: 'duplicate', name: originalName, asset: existing };
  }

  const stat = await fsp.stat(srcPath);
  const kind = ingest.classifyKind(originalName, mime);
  const meta = await ingest.readMediaMeta(srcPath, kind);
  const when = resolveWhen({ meta, originalName, stat, relHint });

  const typeDir = ingest.KIND_FOLDERS[kind] || ingest.KIND_FOLDERS.other;
  const dir = path.join(MEDIA_ROOT, typeDir, String(when.year), String(when.month).padStart(2, '0'));
  await fsp.mkdir(dir, { recursive: true });

  const { base, ext } = ingest.splitName(originalName, mime);
  const finalPath = await ingest.pickUniquePath(dir, base, ext);
  await moveFile(srcPath, finalPath);

  const relPath = path.relative(MEDIA_ROOT, finalPath).split(path.sep).join('/');
  const asset = db.insertAsset({
    hash,
    originalName,
    relPath,
    kind,
    ext: ext.replace(/^\./, ''),
    mime: mime || null,
    size: stat.size,
    takenAt: when.takenAt,
    takenSource: when.source,
    year: when.year,
    month: when.month,
    camera: meta.camera || null,
    width: meta.width || null,
    height: meta.height || null,
    tags: ingest.autoTags(originalName, meta.camera, kind),
  });

  return { status: 'new', name: originalName, asset };
}

async function walk(dir, out) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
}

function resolveInRepo(relPath) {
  const full = path.resolve(MEDIA_ROOT, relPath);
  const rootWithSep = MEDIA_ROOT.endsWith(path.sep) ? MEDIA_ROOT : MEDIA_ROOT + path.sep;
  return full.startsWith(rootWithSep) ? full : null;
}

async function moveFile(src, dest) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV' || err.code === 'EPERM' || err.code === 'EACCES') {
      await fsp.copyFile(src, dest);
      await fsp.rm(src, { force: true });
    } else {
      throw err;
    }
  }
}

async function probeWritable(dir) {
  const probe = path.join(dir, `.mediastore-write-test-${Date.now()}`);
  try {
    await fsp.writeFile(probe, 'ok');
    await fsp.unlink(probe);
    return true;
  } catch {
    return false;
  }
}

function isSameOrInside(parent, child) {
  if (parent === child) return true;
  const withSep = parent.endsWith(path.sep) ? parent : parent + path.sep;
  return child.startsWith(withSep);
}

function openOnDisk(target, select) {
  if (process.platform === 'win32') {
    // explorer 即使成功也可能返回非 0，忽略退出码
    execFile('explorer.exe', select ? ['/select,', target] : [target], () => {});
    return;
  }
  if (process.platform === 'darwin') {
    execFile('open', select ? ['-R', target] : [target], () => {});
    return;
  }
  const opener = execFile('xdg-open', [select ? path.dirname(target) : target], () => {});
  opener.on('error', () => {});
}

/* ---------------- 本地待分类区 ---------------- */

// 资源管理器/系统元数据，对素材仓库没有意义，直接清掉以免待分类区看似「清不空」
const INBOX_JUNK = new Set(['thumbs.db', 'desktop.ini', 'picasa.ini', '.ds_store', 'zone.identifier', 'streamid.csv']);
const INBOX_SCAN_LIMIT = 5000;

const inboxState = {
  running: false,
  startedAt: null,
  finishedAt: null,
  total: 0,
  done: 0,
  current: null,
  summary: null,
};

async function scanInbox() {
  const records = [];
  const kept = [];
  const junk = [];
  let totalSize = 0;
  let capped = false;

  const stack = [INBOX_DIR];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.')) stack.push(full);
      } else if (entry.isFile()) {
        if (entry.name.startsWith('.') || INBOX_JUNK.has(entry.name.toLowerCase())) junk.push(full);
        else if (records.length >= INBOX_SCAN_LIMIT) capped = true;
        else records.push({ full, rel: path.relative(INBOX_DIR, full).split(path.sep).join('/') });
      }
    }
  }

  for (const rec of records) {
    let stat = null;
    try {
      stat = await fsp.stat(rec.full);
    } catch {
      stat = null;
    }
    if (!stat) continue;
    rec.size = stat.size;
    rec.mtime = fmtLocalDate(stat.mtime);
    totalSize += stat.size;
    kept.push(rec);
  }
  kept.sort((a, b) => a.rel.localeCompare(b.rel, 'zh'));

  return { files: kept, junk, totalSize, capped, exists: fs.existsSync(INBOX_DIR) };
}

async function pruneEmptyDirs(root) {
  const dirs = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const full = path.join(dir, entry.name);
        dirs.push(full);
        stack.push(full);
      }
    }
  }
  for (const dir of dirs.reverse()) {
    try {
      if ((await fsp.readdir(dir)).length === 0) await fsp.rmdir(dir);
    } catch {
      // 目录非空或正被占用，留到下次
    }
  }
}

async function runInboxClassify() {
  if (inboxState.running) return inboxState;
  inboxState.running = true;
  inboxState.startedAt = new Date().toISOString();
  inboxState.finishedAt = null;
  inboxState.total = 0;
  inboxState.done = 0;
  inboxState.current = null;
  inboxState.summary = null;

  const summary = { added: 0, duplicate: 0, empty: 0, failed: 0, errors: [] };
  try {
    const scan = await scanInbox();
    inboxState.total = scan.files.length;

    for (const rec of scan.files) {
      inboxState.current = rec.rel;
      inboxState.done++;
      try {
        if (!rec.size) {
          summary.empty++;
          continue;
        }
        const out = await ingestFromPath(rec.full, {
          displayName: path.basename(rec.full),
          relHint: rec.rel,
        });
        if (out.status === 'duplicate') {
          // 仓库里已有完全相同的文件，待分类区这份直接清掉
          await fsp.rm(rec.full, { force: true }).catch(() => {});
          summary.duplicate++;
        } else {
          summary.added++;
        }
      } catch (err) {
        if (err.code === 'ENOENT') continue; // 还没轮到就被移走了，不算失败
        console.error('[inbox]', rec.rel, err.message);
        summary.failed++;
        if (summary.errors.length < 20) {
          summary.errors.push({ name: rec.rel, message: err.message || '处理失败' });
        }
      }
    }

    for (const junk of scan.junk) await fsp.rm(junk, { force: true }).catch(() => {});
    await pruneEmptyDirs(INBOX_DIR);

    if (summary.added) kickIndex();
    summary.finishedAt = fmtLocalDate(new Date());
    inboxState.summary = summary;
  } catch (err) {
    console.error('[inbox]', err);
    inboxState.summary = { ...summary, error: err.message || '分类失败' };
  } finally {
    inboxState.running = false;
    inboxState.finishedAt = new Date().toISOString();
    inboxState.current = null;
  }
  return inboxState;
}

function kickInboxClassify() {
  runInboxClassify().catch((err) => console.error('[inbox]', err));
}

const indexState = { running: false, startedAt: null, finishedAt: null };

async function runIndex() {
  if (indexState.running) return indexState;
  indexState.running = true;
  indexState.startedAt = new Date().toISOString();
  indexState.finishedAt = null;
  try {
    for (;;) {
      const rows = db.assetsMissingThumb(120);
      if (!rows.length) break;
      await Promise.all(rows.map(async (row) => {
        const asset = { hash: row.hash, relPath: row.rel_path, kind: row.kind, ext: row.ext };
        if (row.kind !== 'photo') {
          db.markThumb(row.hash, 'skip');
          return;
        }
        try {
          const file = await thumbs.ensureThumb(asset, 'grid', { mediaRoot: MEDIA_ROOT, cacheDir: THUMB_DIR });
          db.markThumb(row.hash, file ? 'ok' : 'fail');
        } catch (err) {
          console.error('[index]', row.rel_path, err.message);
          db.markThumb(row.hash, 'fail');
        }
      }));
    }
  } finally {
    indexState.running = false;
    indexState.finishedAt = new Date().toISOString();
  }
  return indexState;
}

function kickIndex() {
  runIndex().catch((err) => console.error('[index]', err));
}

app.get('/api/env', (req, res) => {
  res.json({
    mediaRoot: MEDIA_ROOT,
    mediaRootAvailable,
    inboxPath: INBOX_DIR,
    dataDir: DATA_DIR,
    port: actualPort,
    platform: process.platform,
    startedAt: fmtLocalDate(new Date()),
  });
});

app.get('/api/settings', (req, res) => {
  res.json({ mediaRoot: MEDIA_ROOT, inboxPath: INBOX_DIR });
});

app.post('/api/settings/repo', async (req, res) => {
  try {
    const raw = String((req.body && req.body.path) || '').trim().replace(/^["']|["']$/g, '');
    if (!raw) return res.status(400).json({ error: '请填写资料库路径' });
    if (!path.isAbsolute(raw)) return res.status(400).json({ error: '请输入完整路径，例如 D:\\MediaLibrary' });

    const nextRoot = path.resolve(raw);
    const migrate = req.body.migrate !== false;

    if (isSameOrInside(nextRoot, INBOX_DIR)) {
      return res.status(400).json({ error: '新资料库会包含当前待分类区，请先更改待分类区位置' });
    }

    if (nextRoot === MEDIA_ROOT) {
      return res.json({ ok: true, mediaRoot: MEDIA_ROOT, migrated: 0, failed: 0 });
    }

    await fsp.mkdir(nextRoot, { recursive: true });
    if (!(await probeWritable(nextRoot))) {
      return res.status(400).json({ error: '该目录不可写，请换一个位置' });
    }

    let migrated = 0;
    let failed = 0;
    const failures = [];
    if (migrate) {
      for (const asset of db.allAssets()) {
        const src = path.resolve(MEDIA_ROOT, asset.relPath);
        const dest = path.resolve(nextRoot, asset.relPath);
        try {
          await fsp.access(src);
        } catch {
          continue;
        }
        try {
          await moveFile(src, dest);
          migrated++;
        } catch (err) {
          failed++;
          if (failures.length < 5) failures.push(asset.relPath);
        }
      }
    }

    settings.mediaRoot = nextRoot;
    writeSettings(settings);
    MEDIA_ROOT = nextRoot;
    mediaRootAvailable = true;
    mediaStatic = express.static(MEDIA_ROOT, { index: false, maxAge: '1h' });

    res.json({ ok: true, mediaRoot: MEDIA_ROOT, migrated, failed, failures });
  } catch (err) {
    console.error('[settings]', err);
    res.status(500).json({ error: err.message || '切换资料库失败' });
  }
});

function listDrives() {
  const drives = [];
  if (process.platform === 'win32') {
    for (let i = 65; i <= 90; i++) {
      const letter = String.fromCharCode(i);
      const root = `${letter}:\\`;
      try {
        if (fs.statSync(root).isDirectory()) drives.push({ name: `${letter}:`, path: root });
      } catch {
        // 跳过不存在的盘符
      }
    }
  } else {
    drives.push({ name: '/', path: '/' });
  }
  return drives;
}

const FS_SKIP = new Set(['$RECYCLE.BIN', 'System Volume Information', 'Recovery', 'Config.Msi']);

app.get('/api/fs', async (req, res) => {
  try {
    const raw = String(req.query.path || '').trim();
    const drives = listDrives();

    if (!raw) {
      return res.json({ path: null, parent: null, drives, dirs: [] });
    }
    if (!path.isAbsolute(raw)) {
      return res.status(400).json({ error: '请提供完整路径' });
    }

    const dir = path.resolve(raw);
    let stat = null;
    try {
      stat = await fsp.stat(dir);
    } catch {
      stat = null;
    }
    if (!stat || !stat.isDirectory()) {
      return res.status(404).json({ error: '目录不存在或无法访问' });
    }

    let entries = [];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return res.status(403).json({ error: '没有权限读取该目录' });
    }

    const dirs = entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .filter((n) => !n.startsWith('.') && !n.startsWith('$') && !FS_SKIP.has(n))
      .sort((a, b) => a.localeCompare(b, 'zh'))
      .slice(0, 500)
      .map((n) => ({ name: n, path: path.join(dir, n) }));

    const isRoot = dir === path.parse(dir).root;
    res.json({ path: dir, parent: isRoot ? null : path.dirname(dir), drives, dirs });
  } catch (err) {
    res.status(500).json({ error: err.message || '读取目录失败' });
  }
});

app.post('/api/fs/mkdir', async (req, res) => {
  try {
    const base = String((req.body && req.body.path) || '').trim();
    const name = String((req.body && req.body.name) || '').trim();
    if (!base || !path.isAbsolute(base)) {
      return res.status(400).json({ error: '请先选择当前目录' });
    }
    if (!name || name === '.' || name === '..' || /[<>:"/\\|?*\u0000-\u001f]/.test(name)) {
      return res.status(400).json({ error: '文件夹名称不合法' });
    }
    const target = path.join(base, name);
    await fsp.mkdir(target);
    res.json({ ok: true, path: target });
  } catch (err) {
    if (err.code === 'EEXIST') return res.status(400).json({ error: '同名文件夹已存在' });
    res.status(500).json({ error: err.message || '新建文件夹失败' });
  }
});

app.get('/api/inbox', async (req, res) => {
  try {
    const scan = await scanInbox();
    res.json({
      path: INBOX_DIR,
      exists: scan.exists,
      count: scan.files.length,
      capped: scan.capped,
      totalSize: scan.totalSize,
      items: scan.files.slice(0, 100).map((r) => ({ name: path.basename(r.full), rel: r.rel, size: r.size, mtime: r.mtime })),
      ...inboxState,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || '读取待分类区失败' });
  }
});

app.post('/api/inbox/classify', (req, res) => {
  if (inboxState.running) return res.status(409).json({ error: '分类正在进行中' });
  kickInboxClassify();
  res.json({ ok: true, started: true });
});

app.post('/api/inbox/open', async (req, res) => {
  try {
    await fsp.mkdir(INBOX_DIR, { recursive: true });
    openOnDisk(INBOX_DIR, false);
    res.json({ ok: true, path: INBOX_DIR });
  } catch (err) {
    res.status(500).json({ error: err.message || '无法打开待分类区文件夹' });
  }
});

app.post('/api/library/open', async (req, res) => {
  try {
    await fsp.mkdir(MEDIA_ROOT, { recursive: true });
    openOnDisk(MEDIA_ROOT, false);
    res.json({ ok: true, path: MEDIA_ROOT });
  } catch (err) {
    res.status(500).json({ error: err.message || '无法打开资料库文件夹' });
  }
});

app.post('/api/settings/inbox', async (req, res) => {
  try {
    const raw = String((req.body && req.body.path) || '').trim().replace(/^["']|["']$/g, '');
    if (!raw) return res.status(400).json({ error: '请填写待分类区路径' });
    if (!path.isAbsolute(raw)) return res.status(400).json({ error: '请输入完整路径，例如 D:\\待分类区' });

    const nextDir = path.resolve(raw);
    if (nextDir === INBOX_DIR) return res.json({ ok: true, inboxPath: INBOX_DIR, leftover: 0 });
    if (isSameOrInside(MEDIA_ROOT, nextDir)) {
      return res.status(400).json({ error: '待分类区不能设在资料库内部，否则未分类文件会被当成素材' });
    }

    try {
      await fsp.mkdir(nextDir, { recursive: true });
    } catch {
      return res.status(400).json({ error: '无法创建该目录，请检查路径或权限' });
    }
    if (!(await probeWritable(nextDir))) {
      return res.status(400).json({ error: '该目录不可写，请换一个位置' });
    }

    const leftover = await scanInbox().then((s) => s.files.length).catch(() => 0);
    settings.inboxDir = nextDir;
    writeSettings(settings);
    INBOX_DIR = nextDir;

    res.json({ ok: true, inboxPath: INBOX_DIR, leftover });
  } catch (err) {
    console.error('[inbox]', err);
    res.status(500).json({ error: err.message || '切换待分类区失败' });
  }
});

app.get('/api/facets', (req, res) => {
  res.json(db.facets());
});
app.get('/api/thumb/:id', async (req, res) => {
  const asset = db.getById(req.params.id);
  if (!asset) return res.status(404).end();
  const variant = req.query.size === 'preview' ? 'preview' : 'grid';
  try {
    const file = await thumbs.ensureThumb(asset, variant, { mediaRoot: MEDIA_ROOT, cacheDir: THUMB_DIR });
    if (!file) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(file);
  } catch (err) {
    console.error('[thumb]', asset.relPath, err.message);
    res.status(500).end();
  }
});

// 视频首帧：服务端没有解码能力，由浏览器解码后把帧位图回传缓存
app.get('/api/poster/:id', (req, res) => {
  const asset = db.getById(req.params.id);
  if (!asset || asset.kind !== 'video') return res.status(404).end();
  const file = thumbs.posterFile(THUMB_DIR, asset.hash);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(file);
});

app.post('/api/poster/:id', express.raw({ type: 'image/jpeg', limit: '4mb' }), async (req, res) => {
  try {
    const asset = db.getById(req.params.id);
    if (!asset || asset.kind !== 'video') return res.status(404).json({ error: '素材不存在' });
    await thumbs.savePoster(THUMB_DIR, asset.hash, req.body);
    db.markThumb(asset.hash, 'ok');
    res.json({ ok: true });
  } catch (err) {
    console.error('[poster]', err.message);
    res.status(400).json({ error: err.message || '首帧保存失败' });
  }
});

app.get('/api/preview/:id', async (req, res) => {
  const asset = db.getById(req.params.id);
  if (!asset) return res.status(404).end();
  const ext = String(asset.ext || '').toLowerCase();
  if (asset.kind !== 'photo' || (ext !== 'heic' && ext !== 'heif')) {
    return res.redirect(302, asset.url);
  }
  try {
    const file = await thumbs.ensureThumb(asset, 'preview', { mediaRoot: MEDIA_ROOT, cacheDir: THUMB_DIR });
    if (!file) return res.status(415).json({ error: '无法转换这张 HEIC 照片' });
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(file);
  } catch (err) {
    console.error('[preview]', asset.relPath, err.message);
    res.status(500).json({ error: '预览生成失败' });
  }
});

app.get('/api/index/status', (req, res) => {
  res.json({ ...db.indexStats(), ...indexState });
});

app.post('/api/index', (req, res) => {
  if (indexState.running) return res.status(409).json({ error: '索引正在进行中' });
  let stats = db.indexStats();
  if (!stats.pending && stats.failed) {
    db.clearFailedThumbs();
    stats = db.indexStats();
  }
  if (!stats.pending) {
    return res.json({ ok: true, ...stats, ...indexState });
  }
  kickIndex();
  res.json({ ok: true, started: true, ...stats, ...indexState });
});

app.get('/api/assets', (req, res) => {
  const { kind, year, month, tag, q, sort } = req.query;
  const result = db.listAssets({
    kind,
    year,
    month,
    tag,
    q,
    sort,
    favorite: req.query.favorite === '1',
    page: req.query.page,
    pageSize: req.query.pageSize,
  });
  res.json(result);
});

app.get('/api/assets/:id', (req, res) => {
  const asset = db.getById(req.params.id);
  if (!asset) return res.status(404).json({ error: '素材不存在' });
  res.json(asset);
});

app.patch('/api/assets/:id', (req, res) => {
  const patch = {};
  if (typeof req.body.favorite === 'boolean') patch.favorite = req.body.favorite;
  if (Array.isArray(req.body.tags)) {
    const seen = new Set();
    const tags = [];
    for (const raw of req.body.tags) {
      const tag = String(raw || '').trim().replace(/[,，]/g, '').slice(0, 24);
      if (tag && !seen.has(tag)) {
        seen.add(tag);
        tags.push(tag);
      }
      if (tags.length >= 24) break;
    }
    patch.tags = tags;
  }
  const asset = db.updateAsset(req.params.id, patch);
  if (!asset) return res.status(404).json({ error: '素材不存在' });
  res.json(asset);
});

app.delete('/api/assets/:id', async (req, res) => {
  const asset = db.getById(req.params.id);
  if (!asset) return res.status(404).json({ error: '素材不存在' });
  const full = resolveInRepo(asset.relPath);
  if (full) await fsp.rm(full, { force: true }).catch(() => {});
  db.deleteById(asset.id);
  db.deleteThumb(asset.hash);
  res.json({ ok: true });
});

app.post('/api/assets/:id/reveal', (req, res) => {
  const asset = db.getById(req.params.id);
  if (!asset) return res.status(404).json({ error: '素材不存在' });
  const full = resolveInRepo(asset.relPath);
  if (!full) return res.status(400).json({ error: '路径不合法' });

  openOnDisk(full, true);
  res.json({ ok: true });
});

app.post('/api/upload', upload.array('files', 80), async (req, res) => {
  const results = [];
  const files = req.files || [];

  for (const file of files) {
    try {
      results.push(await ingestTmpFile(file));
    } catch (err) {
      console.error('[upload]', decodeName(file.originalname), err);
      results.push({ status: 'error', name: decodeName(file.originalname) || '未命名', message: err.message });
    } finally {
      fsp.unlink(file.path).catch(() => {});
    }
  }

  if (results.some((r) => r.status === 'new')) kickIndex();
  res.json({ results });
});

app.post('/api/rescan', async (req, res) => {
  try {
    const files = [];
    await walk(MEDIA_ROOT, files);
    const known = db.relPathSet();
    const diskSet = new Set();
    let added = 0;

    for (const full of files) {
      const relPath = path.relative(MEDIA_ROOT, full).split(path.sep).join('/');
      diskSet.add(relPath);
      if (known.has(relPath)) continue;

      const stat = await fsp.stat(full);
      const name = path.basename(full);
      const kind = ingest.classifyKind(name, null);
      const meta = await ingest.readMediaMeta(full, kind);
      const when = ingest.resolveDateFromPath({ exifTakenAt: meta.takenAt, name, relPath, mtime: stat.mtime });
      const hash = await ingest.hashFile(full);

      if (db.getByHash(hash)) continue;
      if (db.getByRelPath(relPath)) continue;

      db.insertAsset({
        hash,
        originalName: name,
        relPath,
        kind,
        ext: path.extname(name).slice(1).toLowerCase(),
        mime: null,
        size: stat.size,
        takenAt: when.takenAt,
        takenSource: when.source,
        year: when.year,
        month: when.month,
        camera: meta.camera || null,
        width: meta.width || null,
        height: meta.height || null,
        tags: ingest.autoTags(name, meta.camera, kind),
      });
      added++;
    }

    let removed = 0;
    for (const asset of db.allAssets()) {
      if (!diskSet.has(asset.relPath)) {
        db.deleteById(asset.id);
        removed++;
      }
    }

    if (added) kickIndex();
    res.json({ added, removed, scanned: files.length });
  } catch (err) {
    console.error('[rescan]', err);
    res.status(500).json({ error: err.message });
  }
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: '上传失败：' + err.message });
  }
  console.error(err);
  res.status(500).json({ error: err.message || '服务器内部错误' });
});

function start({ port = DEFAULT_PORT, host = HOST } = {}) {
  if (server) return Promise.resolve({ server, port: actualPort });
  return new Promise((resolve, reject) => {
    server = app.listen(port, host, () => {
      actualPort = server.address().port;
      console.log(`MediaStore 已启动: http://${host}:${actualPort}`);
      console.log(`媒体仓库目录: ${MEDIA_ROOT}`);
      startupIndexTimer = setTimeout(kickIndex, 1500);
      resolve({ server, port: actualPort });
    });
    server.once('error', reject);
  });
}

function close() {
  if (closing) return closing;
  closing = new Promise((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      if (startupIndexTimer) {
        clearTimeout(startupIndexTimer);
        startupIndexTimer = null;
      }
      try {
        thumbs.shutdown();
      } catch {
        /* ignore */
      }
      try {
        db.close();
      } catch {
        /* ignore */
      }
      resolve();
    };
    if (!server) return done();
    try {
      server.closeAllConnections?.();
    } catch {
      /* ignore */
    }
    server.close(() => done());
    const timer = setTimeout(done, 3000);
    if (timer.unref) timer.unref();
  });
  return closing;
}

if (require.main === module) {
  start().catch((err) => {
    console.error('[server] 启动失败:', err);
    process.exitCode = 1;
  });
}

module.exports = { app, start, close };
