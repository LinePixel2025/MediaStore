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
const ai = require('./lib/ai');

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const PUBLIC_DIR = process.env.PUBLIC_DIR ? path.resolve(process.env.PUBLIC_DIR) : path.join(ROOT, 'public');
const TMP_DIR = path.join(DATA_DIR, 'tmp');
const THUMB_DIR = path.join(DATA_DIR, 'thumbs');
const AI_CACHE_DIR = path.join(DATA_DIR, 'ai');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const LIB_DIR = path.join(DATA_DIR, 'libraries');
const LEGACY_DB = path.join(DATA_DIR, 'library.db');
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

function writeSettings(next) {
  // 原子写：注册表丢失会导致 library.db 失联，宁可在临时文件上失败
  const tmp = SETTINGS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, SETTINGS_FILE);
}

function ensureAiConfig(target) {
  const raw = target.ai && typeof target.ai === 'object' ? target.ai : {};
  const usage = raw.usage && typeof raw.usage === 'object' ? raw.usage : {};
  target.ai = {
    enabled: !!raw.enabled,
    baseUrl: typeof raw.baseUrl === 'string' && raw.baseUrl.trim() ? raw.baseUrl.trim().slice(0, 400) : ai.DEFAULT_BASE,
    model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim().slice(0, 80) : 'gpt-4o-mini',
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim().slice(0, 400) : '',
    usage: {
      photos: Number(usage.photos) || 0,
      tokens: Number(usage.tokens) || 0,
      at: typeof usage.at === 'string' ? usage.at : null,
    },
    blocked: typeof raw.blocked === 'string' ? raw.blocked : '',
  };
  return target.ai;
}

function normPath(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function rootsOverlap(a, b) {
  const na = normPath(a);
  const nb = normPath(b);
  return isSameOrInside(na, nb) || isSameOrInside(nb, na);
}

function clampName(raw) {
  return String(raw == null ? '' : raw)
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

function defaultLibraryName(root) {
  return clampName(path.basename(root)) || '资料库';
}

function uniqueLibraryName(name, exceptId) {
  const taken = new Set(
    (settings.libraries || [])
      .filter((lib) => lib.id !== exceptId)
      .map((lib) => lib.name.toLowerCase())
  );
  if (!taken.has(name.toLowerCase())) return name;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${name} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return name;
}

function libraryDbPath(lib) {
  if (lib.dbPath) return path.resolve(lib.dbPath);
  return lib.legacy ? LEGACY_DB : path.join(LIB_DIR, lib.id, 'library.db');
}

function findLibrary(id) {
  return (settings.libraries || []).find((lib) => lib.id === id) || null;
}

function activeLibrary() {
  return findLibrary(settings.activeLibraryId) || (settings.libraries || [])[0] || null;
}

function libraryDto(lib) {
  return {
    id: lib.id,
    name: lib.name,
    root: lib.root,
    dbPath: lib.dbPath,
    legacy: !!lib.legacy,
    active: lib.id === settings.activeLibraryId,
    createdAt: lib.createdAt,
    lastOpenedAt: lib.lastOpenedAt,
  };
}

function ensureLibraries(fallbackRoot) {
  const raw = Array.isArray(settings.libraries) ? settings.libraries : [];
  const seenIds = new Set();
  const seenDb = new Set();
  let legacySeen = false;
  const libs = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id || seenIds.has(id)) continue;
    const rawRoot = String(entry.root || '').trim();
    if (!rawRoot || !path.isAbsolute(rawRoot)) continue;

    const root = path.resolve(rawRoot);
    const legacy = !!entry.legacy && !legacySeen;
    if (legacy) legacySeen = true;
    const createdAt = typeof entry.createdAt === 'string' ? entry.createdAt : fmtLocalDate(new Date());
    let dbPath;
    if (legacy) {
      dbPath = LEGACY_DB;
    } else if (entry.dbPath && path.isAbsolute(String(entry.dbPath)) && !seenDb.has(normPath(entry.dbPath))) {
      dbPath = path.resolve(entry.dbPath);
    } else {
      dbPath = path.join(LIB_DIR, id, 'library.db');
    }

    seenIds.add(id);
    seenDb.add(normPath(dbPath));
    libs.push({
      id,
      name: clampName(entry.name) || defaultLibraryName(root),
      root,
      legacy,
      dbPath,
      createdAt,
      lastOpenedAt: typeof entry.lastOpenedAt === 'string' ? entry.lastOpenedAt : createdAt,
    });
  }

  if (!libs.length) {
    const now = fmtLocalDate(new Date());
    libs.push({
      id: 'default',
      name: defaultLibraryName(fallbackRoot),
      root: fallbackRoot,
      legacy: true,
      dbPath: LEGACY_DB,
      createdAt: now,
      lastOpenedAt: now,
    });
  }

  settings.libraries = libs;
  const wanted = typeof settings.activeLibraryId === 'string' ? findLibrary(settings.activeLibraryId) : null;
  const active = wanted || libs.find((lib) => lib.legacy) || libs[0];
  settings.activeLibraryId = active.id;
  settings.mediaRoot = active.root;
  writeSettings(settings);
  return active;
}

const settings = readSettings();
ensureAiConfig(settings);
const fallbackRoot = settings.mediaRoot
  ? path.resolve(settings.mediaRoot)
  : (process.env.MEDIA_ROOT ? path.resolve(process.env.MEDIA_ROOT) : path.join(ROOT, 'media'));

ensureLibraries(fallbackRoot);
let MEDIA_ROOT = activeLibrary().root;

// 待分类区：用户把素材拷进这里，网页端点「一键分类」后自动入库并清空
let INBOX_DIR = settings.inboxDir
  ? path.resolve(settings.inboxDir)
  : (process.env.INBOX_DIR ? path.resolve(process.env.INBOX_DIR) : path.join(ROOT, '待分类区'));

for (const dir of [DATA_DIR, TMP_DIR, LIB_DIR]) fs.mkdirSync(dir, { recursive: true });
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
db.init(libraryDbPath(activeLibrary()));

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
// 不同资料库可能有相同 rel_path，必须走 ETag 校验，不能给长缓存
let mediaStatic = null;
function mountMediaStatic() {
  mediaStatic = express.static(MEDIA_ROOT, { index: false, maxAge: 0 });
}
mountMediaStatic();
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
    if (settings.ai.enabled && ai.isConfigured(settings.ai) && !settings.ai.blocked && db.aiPendingCount() > 0) {
      scheduleAiKick(2000);
    }
  }
  return indexState;
}

function kickIndex() {
  runIndex().catch((err) => console.error('[index]', err));
}

const aiState = {
  running: false,
  stopping: false,
  startedAt: null,
  finishedAt: null,
  lastRunAt: null,
  runTotal: 0,
  runDone: 0,
  current: null,
  lastError: null,
};
const AI_RATE_MS = Number(process.env.AI_RATE_MS) || 0;
const AI_CONCURRENCY = Math.min(8, Math.max(1, Number(process.env.AI_CONCURRENCY) || 3));
let aiAbort = null;
let aiDonePromise = null;
let aiStartTimer = null;
let aiSuggestCache = null;
let aiProgressWaiters = [];

function signalAiProgress() {
  const waiters = aiProgressWaiters;
  aiProgressWaiters = [];
  for (const wake of waiters) wake();
}

function waitAiProgress() {
  return new Promise((resolve) => {
    aiProgressWaiters.push(resolve);
  });
}

function aiVocab() {
  return (db.facets().tags || []).map((tag) => tag.name).slice(0, 32);
}

function aiStatusPayload() {
  const cfg = settings.ai;
  const stats = db.aiStats();
  if (!aiSuggestCache) aiSuggestCache = db.aiSuggestions(6);
  return {
    enabled: !!cfg.enabled,
    configured: ai.isConfigured(cfg),
    model: cfg.model,
    running: aiState.running,
    stopping: aiState.stopping,
    runDone: aiState.runDone,
    runTotal: aiState.runTotal,
    current: aiState.current,
    lastError: aiState.lastError,
    lastRunAt: aiState.lastRunAt,
    photos: stats.photos,
    analyzed: stats.analyzed,
    skipped: stats.skipped,
    failed: stats.failed,
    pending: db.aiPendingCount(),
    suggestions: aiSuggestCache,
    usage: cfg.usage,
  };
}

async function runAi() {
  if (aiState.running) return aiState;
  const cfg = settings.ai;
  if (!cfg.enabled || !ai.isConfigured(cfg)) return aiState;
  if (!mediaRootAvailable) {
    aiState.lastError = '资料库目录不可用，已暂停 AI 分析';
    return aiState;
  }

  aiState.running = true;
  aiState.stopping = false;
  aiState.startedAt = new Date().toISOString();
  aiState.finishedAt = null;
  aiState.lastError = null;
  aiState.runDone = 0;
  aiState.runTotal = db.aiPendingCount();
  aiState.current = null;
  aiAbort = new AbortController();
  aiSuggestCache = null;

  const ctx = {
    inflight: new Set(),
    processed: 0,
    analysed: 0,
    tokens: 0,
    bad: 0,
    transient: 0,
    missing: 0,
    vocab: aiVocab(),
    pauseUntil: 0,
    lastStart: 0,
  };

  aiDonePromise = (async () => {
    try {
      const workers = [];
      for (let i = 0; i < AI_CONCURRENCY; i++) workers.push(aiWorker(ctx));
      await Promise.all(workers);
    } finally {
      aiProgressWaiters = [];
      aiState.running = false;
      aiState.stopping = false;
      aiState.current = null;
      aiState.finishedAt = new Date().toISOString();
      aiState.lastRunAt = new Date().toISOString();
      aiAbort = null;
      aiSuggestCache = null;
      if (ctx.analysed) {
        settings.ai.usage = {
          photos: (settings.ai.usage.photos || 0) + ctx.analysed,
          tokens: (settings.ai.usage.tokens || 0) + ctx.tokens,
          at: aiState.lastRunAt,
        };
        try {
          writeSettings(settings);
        } catch {
          /* 统计写入失败不影响分析结果 */
        }
      }
    }
  })();

  await aiDonePromise;
  return aiState;
}

function aiHalt(message) {
  aiState.lastError = message;
  aiState.stopping = true;
  try {
    if (aiAbort) aiAbort.abort();
  } catch {
    /* ignore */
  }
}

function aiBlock(message) {
  settings.ai.blocked = message;
  try {
    writeSettings(settings);
  } catch {
    /* ignore */
  }
  aiHalt(message);
}

async function claimAiRow(ctx) {
  while (!aiState.stopping) {
    const rows = db.aiPending(ctx.inflight.size + 6);
    if (!rows.length) return null;
    const row = rows.find((item) => !ctx.inflight.has(item.hash));
    if (row) {
      ctx.inflight.add(row.hash);
      aiState.current = row.rel_path;
      return row;
    }
    await waitAiProgress();
  }
  return null;
}

async function aiPace(ctx) {
  const signal = aiAbort && aiAbort.signal;
  const now = Date.now();
  let wait = Math.max(0, ctx.pauseUntil - now);
  if (AI_RATE_MS > 0) wait = Math.max(wait, ctx.lastStart - now);
  // 先占住起跑时刻，保证并发下 AI_RATE_MS 仍是全局请求间隔
  ctx.lastStart = now + wait + AI_RATE_MS;
  if (wait > 0) await ai.sleep(wait, signal);
}

async function processAiRow(ctx, row) {
  const cfg = settings.ai;
  const asset = { hash: row.hash, relPath: row.rel_path, kind: row.kind, ext: row.ext };

  if (!thumbs.isSupportedAsset(asset)) {
    db.aiSave(row.hash, { status: 'skip', error: '该格式暂不支持分析' });
    return;
  }

  const cached = ai.readCache(AI_CACHE_DIR, row.hash);
  if (cached) {
    if (cached.tags && cached.tags.length) db.addTagsToAssetByHash(row.hash, cached.tags);
    db.aiSave(row.hash, {
      status: 'ok',
      labels: cached.tags || [],
      suggested: cached.suggest || [],
      model: cached.model || cfg.model,
    });
    ctx.analysed++;
    ctx.processed++;
    if (ctx.processed % 50 === 0) ctx.vocab = aiVocab();
    return;
  }

  const src = resolveInRepo(row.rel_path);
  if (!src || !fs.existsSync(src)) {
    ctx.missing++;
    aiState.lastError = '照片文件缺失：' + row.rel_path;
    if (ctx.missing >= 5) {
      aiHalt('连续多张照片文件缺失（例如 ' + row.rel_path + '），请检查资料库目录或同步磁盘');
      return;
    }
    try {
      await ai.sleep(300, aiAbort && aiAbort.signal);
    } catch {
      /* 已暂停 */
    }
    return;
  }
  ctx.missing = 0;

  let file = null;
  try {
    file = await thumbs.ensureThumb(asset, 'ai', { mediaRoot: MEDIA_ROOT, cacheDir: THUMB_DIR });
  } catch {
    file = null;
  }
  if (!file) {
    db.aiSave(row.hash, { status: 'skip', error: '无法解码该照片（HEIC 格式过新或文件损坏）' });
    return;
  }

  let buffer = null;
  try {
    buffer = await fsp.readFile(file);
  } catch {
    buffer = null;
  }
  if (!buffer) {
    db.aiSave(row.hash, { status: 'skip', error: '无法读取分析缩略图' });
    return;
  }

  try {
    await aiPace(ctx);
  } catch {
    return;
  }

  const result = await ai.analyzeImage({
    cfg,
    imageBase64: buffer.toString('base64'),
    vocab: ctx.vocab,
    signal: aiAbort && aiAbort.signal,
  });

  if (result.ok) {
    ctx.bad = 0;
    ctx.transient = 0;
    if (result.tags && result.tags.length) db.addTagsToAssetByHash(row.hash, result.tags);
    db.aiSave(row.hash, {
      status: 'ok',
      labels: result.tags || [],
      suggested: result.suggest || [],
      model: result.model || cfg.model,
    });
    ai
      .writeCache(AI_CACHE_DIR, row.hash, {
        tags: result.tags || [],
        suggest: result.suggest || [],
        model: result.model || cfg.model,
        at: new Date().toISOString(),
      })
      .catch(() => {});
    ctx.analysed++;
    ctx.tokens += (result.usage && result.usage.total_tokens) || 0;
  } else if (result.kind === 'aborted') {
    return;
  } else if (
    result.kind === 'auth' ||
    result.kind === 'model' ||
    result.kind === 'config' ||
    result.kind === 'unsupported'
  ) {
    aiBlock(result.message);
  } else if (result.kind === 'rate') {
    ctx.pauseUntil = Date.now() + 5000;
    if (++ctx.transient >= 5) aiHalt(result.message || '接口持续限流，已暂停分析');
  } else if (result.kind === 'badjson' || result.kind === 'image') {
    db.aiSave(row.hash, { status: 'fail', error: result.message || '分析失败' });
    if (++ctx.bad >= 3) aiBlock(result.message || '模型没有返回可用结果');
  } else if (++ctx.transient >= 5) {
    aiHalt(result.message || '接口暂时不可用，已暂停分析');
  }

  ctx.processed++;
  if (ctx.processed % 50 === 0) ctx.vocab = aiVocab();
}

async function aiWorker(ctx) {
  for (;;) {
    if (aiState.stopping) break;
    let row;
    try {
      row = await claimAiRow(ctx);
    } catch (err) {
      console.error('[ai]', err);
      aiHalt('分析队列读取失败：' + ((err && err.message) || err));
      break;
    }
    if (!row) break;
    try {
      await processAiRow(ctx, row);
    } catch (err) {
      console.error('[ai]', row.rel_path, (err && err.message) || err);
    } finally {
      ctx.inflight.delete(row.hash);
      aiState.runDone++;
      signalAiProgress();
    }
  }
}

function kickAi() {
  clearTimeout(aiStartTimer);
  aiStartTimer = null;
  runAi().catch((err) => {
    console.error('[ai]', err);
    aiState.running = false;
    aiState.stopping = false;
  });
}

async function stopAi({ waitMs = 0 } = {}) {
  if (!aiState.running) return aiState;
  aiState.stopping = true;
  try {
    if (aiAbort) aiAbort.abort();
  } catch {
    /* ignore */
  }
  if (waitMs && aiDonePromise) {
    await Promise.race([
      aiDonePromise.catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, waitMs)),
    ]);
  }
  return aiState;
}

function scheduleAiKick(delay = 1500) {
  clearTimeout(aiStartTimer);
  aiStartTimer = setTimeout(() => {
    aiStartTimer = null;
    try {
      if (switchInProgress || closing) return;
      if (settings.ai.enabled && ai.isConfigured(settings.ai) && !settings.ai.blocked && db.aiPendingCount() > 0) kickAi();
    } catch (err) {
      // 切库瞬间定时器可能撞上已关闭的数据库
      console.error('[ai]', err);
    }
  }, delay);
}

const rescanState = { running: false };
let uploadsInFlight = 0;
let switchInProgress = false;

function isBusy() {
  return indexState.running || inboxState.running || rescanState.running || aiState.running || uploadsInFlight > 0;
}

function busyError(verb = '切换') {
  const err = new Error(`正在同步磁盘、一键分类、建立索引、AI 分析或导入素材，请稍后再${verb}`);
  err.status = 409;
  return err;
}

// 切换资料库：db.close → 换库文件 → 换根目录，中间不能有 await
async function doSwitch(lib) {
  if (switchInProgress) {
    const err = new Error('正在切换资料库，请稍候');
    err.status = 409;
    throw err;
  }
  switchInProgress = true;
  try {
    if (aiState.running) await stopAi({ waitMs: 2500 });
    if (isBusy()) throw busyError();

    let available = true;
    try {
      await fsp.mkdir(lib.root, { recursive: true });
    } catch {
      // 离线盘也允许切换，与启动时行为一致：记不可用，界面给提示
      available = false;
    }
    if (isBusy()) throw busyError();

    const prev = activeLibrary();
    try {
      db.close();
      settings.activeLibraryId = lib.id;
      lib.lastOpenedAt = fmtLocalDate(new Date());
      settings.mediaRoot = lib.root;
      writeSettings(settings);
      MEDIA_ROOT = lib.root;
      mountMediaStatic();
      db.init(libraryDbPath(lib));
    } catch (err) {
      if (prev) {
        settings.activeLibraryId = prev.id;
        settings.mediaRoot = prev.root;
        try {
          writeSettings(settings);
        } catch {
          /* ignore */
        }
        MEDIA_ROOT = prev.root;
        try {
          db.init(libraryDbPath(prev));
        } catch {
          /* 回滚也失败时只能保持服务报错 */
        }
      }
      mountMediaStatic();
      console.error('[library] 切换失败:', err);
      err.status = err.status || 500;
      err.message = '无法打开该资料库的索引：' + (err.message || '未知错误');
      throw err;
    }

    mediaRootAvailable = available;
    indexState.startedAt = null;
    indexState.finishedAt = null;
    inboxState.summary = null;
    kickIndex();
    return { mediaRootAvailable: available };
  } finally {
    switchInProgress = false;
  }
}

app.get('/api/env', (req, res) => {
  const lib = activeLibrary();
  res.json({
    mediaRoot: MEDIA_ROOT,
    mediaRootAvailable,
    inboxPath: INBOX_DIR,
    dataDir: DATA_DIR,
    library: lib ? { id: lib.id, name: lib.name } : null,
    libraryCount: (settings.libraries || []).length,
    port: actualPort,
    platform: process.platform,
    startedAt: fmtLocalDate(new Date()),
  });
});

app.get('/api/settings', (req, res) => {
  const lib = activeLibrary();
  res.json({
    mediaRoot: MEDIA_ROOT,
    inboxPath: INBOX_DIR,
    library: lib ? { id: lib.id, name: lib.name } : null,
  });
});

function aiPublicSettings() {
  const cfg = settings.ai;
  return {
    enabled: !!cfg.enabled,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    hasKey: !!cfg.apiKey,
    keyHint: ai.maskKey(cfg.apiKey),
    configured: ai.isConfigured(cfg),
    usage: cfg.usage,
  };
}

app.get('/api/settings/ai', (req, res) => {
  res.json(aiPublicSettings());
});

app.post('/api/settings/ai', async (req, res) => {
  const body = req.body || {};
  const cfg = settings.ai;
  if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
  if (typeof body.baseUrl === 'string') {
    const norm = ai.normalizeBaseUrl(body.baseUrl);
    if (!norm.ok) return res.status(400).json({ error: norm.error });
    cfg.baseUrl = norm.baseUrl;
  }
  if (typeof body.model === 'string') {
    const model = body.model.trim().slice(0, 80);
    if (!model) return res.status(400).json({ error: '请填写模型名称' });
    cfg.model = model;
  }
  if (body.clearKey) {
    cfg.apiKey = '';
    cfg.enabled = false;
  } else if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
    cfg.apiKey = body.apiKey.trim().slice(0, 400);
  }
  cfg.blocked = '';
  try {
    writeSettings(settings);
  } catch (err) {
    return res.status(500).json({ error: '保存设置失败：' + err.message });
  }
  if (!cfg.enabled || !ai.isConfigured(cfg)) {
    await stopAi({ waitMs: 2000 });
  } else {
    scheduleAiKick();
  }
  res.json({ ok: true, ...aiPublicSettings() });
});

app.get('/api/libraries', (req, res) => {
  res.json({
    items: (settings.libraries || []).map(libraryDto),
    activeId: settings.activeLibraryId,
  });
});

function validateLibraryRoot(nextRoot, exceptId) {
  if (rootsOverlap(nextRoot, INBOX_DIR)) {
    return isSameOrInside(normPath(nextRoot), normPath(INBOX_DIR))
      ? '新资料库会包含当前待分类区，请先更改待分类区位置'
      : '资料库不能设在待分类区内部';
  }
  if (rootsOverlap(nextRoot, DATA_DIR)) {
    return '资料库不能设在数据目录内部';
  }
  for (const other of settings.libraries || []) {
    if (other.id === exceptId) continue;
    if (rootsOverlap(nextRoot, other.root)) {
      return `资料库不能与「${other.name}」的位置相同或互相包含`;
    }
  }
  return null;
}

app.post('/api/libraries', async (req, res) => {
  const raw = String((req.body && req.body.path) || '').trim().replace(/^["']|["']$/g, '');
  if (!raw) return res.status(400).json({ error: '请填写资料库路径' });
  if (!path.isAbsolute(raw)) return res.status(400).json({ error: '请输入完整路径，例如 D:\\MediaLibrary' });
  if (switchInProgress) return res.status(409).json({ error: '正在切换资料库，请稍候' });
  if (isBusy()) return res.status(409).json({ error: '正在同步磁盘、分类或建立索引，请稍后再切换' });

  const nextRoot = path.resolve(raw);
  const invalid = validateLibraryRoot(nextRoot, null);
  if (invalid) return res.status(400).json({ error: invalid });

  try {
    await fsp.mkdir(nextRoot, { recursive: true });
  } catch {
    return res.status(400).json({ error: '无法创建该目录，请检查路径或权限' });
  }
  if (!(await probeWritable(nextRoot))) {
    return res.status(400).json({ error: '该目录不可写，请换一个位置' });
  }

  const now = fmtLocalDate(new Date());
  const id = crypto.randomUUID();
  const entry = {
    id,
    name: uniqueLibraryName(clampName(req.body && req.body.name) || defaultLibraryName(nextRoot)),
    root: nextRoot,
    legacy: false,
    dbPath: path.join(LIB_DIR, id, 'library.db'),
    createdAt: now,
    lastOpenedAt: now,
  };

  settings.libraries.push(entry);
  try {
    const result = await doSwitch(entry);
    res.status(201).json({
      ok: true,
      library: libraryDto(entry),
      activeId: settings.activeLibraryId,
      mediaRoot: MEDIA_ROOT,
      mediaRootAvailable: result.mediaRootAvailable,
      inboxPath: INBOX_DIR,
    });
  } catch (err) {
    settings.libraries = settings.libraries.filter((lib) => lib.id !== entry.id);
    try {
      writeSettings(settings);
    } catch {
      /* ignore */
    }
    console.error('[library] 新建失败:', err);
    res.status(err.status || 500).json({ error: err.message || '新建资料库失败' });
  }
});

app.post('/api/libraries/:id/activate', async (req, res) => {
  const lib = findLibrary(req.params.id);
  if (!lib) return res.status(404).json({ error: '资料库不存在' });
  if (lib.id === settings.activeLibraryId) {
    return res.json({
      ok: true,
      unchanged: true,
      library: libraryDto(lib),
      mediaRoot: MEDIA_ROOT,
      mediaRootAvailable,
      inboxPath: INBOX_DIR,
    });
  }
  try {
    const result = await doSwitch(lib);
    res.json({
      ok: true,
      library: libraryDto(lib),
      mediaRoot: MEDIA_ROOT,
      mediaRootAvailable: result.mediaRootAvailable,
      inboxPath: INBOX_DIR,
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || '切换资料库失败' });
  }
});

app.patch('/api/libraries/:id', (req, res) => {
  const lib = findLibrary(req.params.id);
  if (!lib) return res.status(404).json({ error: '资料库不存在' });

  const rawName = String((req.body && req.body.name) || '');
  const name = clampName(rawName);
  if (!name) return res.status(400).json({ error: '请输入资料库名称' });
  if (rawName.replace(/\s+/g, ' ').trim().length > 40) {
    return res.status(400).json({ error: '资料库名称不能超过 40 个字符' });
  }

  lib.name = uniqueLibraryName(name, lib.id);
  writeSettings(settings);
  res.json({ ok: true, library: libraryDto(lib) });
});

app.delete('/api/libraries/:id', async (req, res) => {
  const lib = findLibrary(req.params.id);
  if (!lib) return res.status(404).json({ error: '资料库不存在' });
  if (lib.id === settings.activeLibraryId) {
    return res.status(409).json({ error: '当前资料库不能删除，请先切换到其它资料库' });
  }
  if (switchInProgress) return res.status(409).json({ error: '正在切换资料库，请稍候' });

  const purge = req.query.purge === '1';
  let deletedIndex = false;
  if (purge) {
    try {
      if (lib.legacy) {
        for (const file of [LEGACY_DB, LEGACY_DB + '-wal', LEGACY_DB + '-shm']) {
          await fsp.rm(file, { force: true });
        }
      } else {
        await fsp.rm(path.join(LIB_DIR, lib.id), { recursive: true, force: true });
      }
      deletedIndex = true;
    } catch (err) {
      console.warn('[library] 索引文件未能删除:', err.message);
    }
  }

  settings.libraries = settings.libraries.filter((item) => item.id !== lib.id);
  writeSettings(settings);
  res.json({ ok: true, removedId: lib.id, deletedIndex });
});

app.post('/api/settings/repo', async (req, res) => {
  try {
    if (switchInProgress) return res.status(409).json({ error: '正在切换资料库，请稍候' });
    if (aiState.running) await stopAi({ waitMs: 2500 });
    if (isBusy()) return res.status(409).json({ error: '正在同步磁盘、分类或建立索引，请稍后再切换' });

    const raw = String((req.body && req.body.path) || '').trim().replace(/^["']|["']$/g, '');
    if (!raw) return res.status(400).json({ error: '请填写资料库路径' });
    if (!path.isAbsolute(raw)) return res.status(400).json({ error: '请输入完整路径，例如 D:\\MediaLibrary' });

    const nextRoot = path.resolve(raw);
    const migrate = req.body.migrate !== false;
    const lib = activeLibrary();
    if (!lib) return res.status(500).json({ error: '没有可用的资料库' });

    const invalid = validateLibraryRoot(nextRoot, lib.id);
    if (invalid) return res.status(400).json({ error: invalid });

    if (normPath(nextRoot) === normPath(MEDIA_ROOT)) {
      return res.json({ ok: true, mediaRoot: MEDIA_ROOT, migrated: 0, failed: 0, library: libraryDto(lib) });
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

    lib.root = nextRoot;
    settings.mediaRoot = nextRoot;
    writeSettings(settings);
    MEDIA_ROOT = nextRoot;
    mediaRootAvailable = true;
    mountMediaStatic();

    res.json({ ok: true, mediaRoot: MEDIA_ROOT, migrated, failed, failures, library: libraryDto(lib) });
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

app.get('/api/ai/status', (req, res) => {
  res.json(aiStatusPayload());
});

app.post('/api/ai/start', (req, res) => {
  const cfg = settings.ai;
  if (!cfg.enabled) return res.json({ ok: true, started: false, reason: 'disabled' });
  if (!ai.isConfigured(cfg)) return res.json({ ok: true, started: false, reason: 'unconfigured' });
  if (aiState.running) return res.status(409).json({ error: 'AI 正在分析中' });
  db.clearFailedAi();
  if (!db.aiPendingCount()) return res.json({ ok: true, started: false, reason: 'empty' });
  if (!mediaRootAvailable) return res.json({ ok: true, started: false, reason: 'unavailable' });
  settings.ai.blocked = '';
  try {
    writeSettings(settings);
  } catch {
    /* ignore */
  }
  kickAi();
  res.json({ ok: true, started: true });
});

app.post('/api/ai/stop', async (req, res) => {
  await stopAi({ waitMs: 2000 });
  res.json({ ok: true, ...aiStatusPayload() });
});

app.post('/api/ai/test', async (req, res) => {
  const body = req.body || {};
  const cfg = {
    baseUrl: typeof body.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl.trim() : settings.ai.baseUrl,
    model: typeof body.model === 'string' && body.model.trim() ? body.model.trim() : settings.ai.model,
    apiKey: typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : settings.ai.apiKey,
  };
  const result = await ai.testConnection(cfg);
  res.json(result);
});

app.post('/api/ai/suggestions/adopt', (req, res) => {
  const raw = Array.isArray(req.body && req.body.names) ? req.body.names : [];
  const names = [];
  const seen = new Set();
  for (const item of raw) {
    const name = String(item == null ? '' : item).trim().replace(/[,，]/g, '').slice(0, 24);
    if (name && !seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
    if (names.length >= 8) break;
  }
  if (!names.length) return res.status(400).json({ error: '请选择要采纳的标签' });

  const adopted = [];
  const skipped = [];
  for (const name of names) {
    const rows = db.aiRowsForName(name);
    if (!rows.length) {
      skipped.push({ name, reason: '没有匹配的照片' });
      continue;
    }
    let photos = 0;
    for (const row of rows) {
      let list;
      try {
        list = JSON.parse(row.suggested || '[]');
      } catch {
        list = [];
      }
      if (!list.includes(name)) continue;
      const merged = db.addTagsToAssetByHash(row.hash, [name]);
      if (merged.missing) continue;
      if (merged.added.length) photos++;
      db.aiMarkAdopted(
        row.hash,
        list.filter((item) => item !== name)
      );
    }
    if (photos) adopted.push({ name, photos });
    else skipped.push({ name, reason: '照片标签已满或不支持' });
  }
  aiSuggestCache = null;
  res.json({ ok: true, adopted, skipped });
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
  db.deleteAiResult(asset.hash);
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

app.post('/api/upload', (req, res, next) => {
  uploadsInFlight++;
  res.on('close', () => {
    uploadsInFlight = Math.max(0, uploadsInFlight - 1);
  });
  next();
}, upload.array('files', 80), async (req, res) => {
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
  if (rescanState.running) return res.status(409).json({ error: '同步正在进行中' });
  rescanState.running = true;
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
    db.pruneAiResults();
    res.json({ added, removed, scanned: files.length });
  } catch (err) {
    console.error('[rescan]', err);
    res.status(500).json({ error: err.message });
  } finally {
    rescanState.running = false;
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
      scheduleAiKick(5000);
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
      if (aiStartTimer) {
        clearTimeout(aiStartTimer);
        aiStartTimer = null;
      }
      try {
        if (aiAbort) aiAbort.abort();
      } catch {
        /* ignore */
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
