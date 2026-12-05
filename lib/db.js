'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

let db = null;
let currentPath = null;

function init(dbPath) {
  const target = path.resolve(dbPath);
  if (db && target === currentPath) return db;
  if (db) close();
  currentPath = target;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      hash          TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      rel_path      TEXT NOT NULL UNIQUE,
      kind          TEXT NOT NULL,
      ext           TEXT,
      mime          TEXT,
      size          INTEGER NOT NULL DEFAULT 0,
      taken_at      TEXT,
      taken_source  TEXT,
      year          INTEGER,
      month         INTEGER,
      camera        TEXT,
      width         INTEGER,
      height        INTEGER,
      favorite      INTEGER NOT NULL DEFAULT 0,
      tags          TEXT NOT NULL DEFAULT '[]',
      created_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_assets_kind  ON assets(kind);
    CREATE INDEX IF NOT EXISTS idx_assets_ym    ON assets(year, month);
    CREATE INDEX IF NOT EXISTS idx_assets_taken ON assets(taken_at);
    CREATE INDEX IF NOT EXISTS idx_assets_fav   ON assets(favorite);
    CREATE INDEX IF NOT EXISTS idx_assets_created ON assets(created_at);
    CREATE TABLE IF NOT EXISTS thumbs (
      hash       TEXT PRIMARY KEY,
      status     TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_results (
      hash       TEXT PRIMARY KEY,
      status     TEXT NOT NULL,
      labels     TEXT NOT NULL DEFAULT '[]',
      suggested  TEXT NOT NULL DEFAULT '[]',
      model      TEXT,
      error      TEXT,
      applied    INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_results_status ON ai_results(status);
  `);
  return db;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function fmtLocal(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function hydrate(row) {
  if (!row) return null;
  return {
    id: row.id,
    hash: row.hash,
    name: row.original_name,
    relPath: row.rel_path,
    url: '/media/' + row.rel_path.split('/').map(encodeURIComponent).join('/'),
    kind: row.kind,
    ext: row.ext,
    mime: row.mime,
    size: row.size,
    takenAt: row.taken_at,
    takenSource: row.taken_source,
    year: row.year,
    month: row.month,
    camera: row.camera,
    width: row.width,
    height: row.height,
    favorite: !!row.favorite,
    tags: JSON.parse(row.tags || '[]'),
    createdAt: row.created_at,
  };
}

const SORTS = {
  taken_desc: 'COALESCE(taken_at, created_at) DESC, id DESC',
  taken_asc: 'COALESCE(taken_at, created_at) ASC, id ASC',
  uploaded: 'created_at DESC, id DESC',
  name: 'original_name COLLATE NOCASE ASC, id ASC',
  size: 'size DESC, id DESC',
};

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, '\\$&');
}

function listAssets({ kind, year, month, tag, favorite, q, sort = 'taken_desc', page = 1, pageSize = 60 } = {}) {
  const clauses = [];
  const params = [];

  if (kind && kind !== 'all') {
    clauses.push('kind = ?');
    params.push(kind);
  }
  if (year) {
    clauses.push('year = ?');
    params.push(Number(year));
  }
  if (month) {
    clauses.push('month = ?');
    params.push(Number(month));
  }
  if (favorite) clauses.push('favorite = 1');
  if (tag) {
    clauses.push("tags LIKE ? ESCAPE '\\'");
    params.push('%"' + escapeLike(tag) + '"%');
  }
  if (q) {
    const like = '%' + escapeLike(q) + '%';
    clauses.push("(original_name LIKE ? ESCAPE '\\' OR camera LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')");
    params.push(like, like, like);
  }

  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const order = SORTS[sort] || SORTS.taken_desc;
  const total = db.prepare(`SELECT COUNT(*) AS c FROM assets ${where}`).get(...params).c;

  const safePage = Math.max(1, Number(page) || 1);
  const safeSize = Math.min(200, Math.max(1, Number(pageSize) || 60));
  const rows = db
    .prepare(`SELECT * FROM assets ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, safeSize, (safePage - 1) * safeSize);

  return { items: rows.map(hydrate), total, page: safePage, pageSize: safeSize };
}

function getById(id) {
  return hydrate(db.prepare('SELECT * FROM assets WHERE id = ?').get(Number(id)));
}

function getByHash(hash) {
  return hydrate(db.prepare('SELECT * FROM assets WHERE hash = ?').get(hash));
}

function getByRelPath(relPath) {
  return hydrate(db.prepare('SELECT * FROM assets WHERE rel_path = ?').get(relPath));
}

function insertAsset(rec) {
  const stmt = db.prepare(`
    INSERT INTO assets
      (hash, original_name, rel_path, kind, ext, mime, size, taken_at, taken_source,
       year, month, camera, width, height, favorite, tags, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `);
  const info = stmt.run(
    rec.hash,
    rec.originalName,
    rec.relPath,
    rec.kind,
    rec.ext || null,
    rec.mime || null,
    rec.size || 0,
    rec.takenAt || null,
    rec.takenSource || null,
    rec.year ?? null,
    rec.month ?? null,
    rec.camera || null,
    rec.width || null,
    rec.height || null,
    JSON.stringify(rec.tags || []),
    fmtLocal(new Date())
  );
  return getById(Number(info.lastInsertRowid));
}

function updateAsset(id, patch) {
  const exists = db.prepare('SELECT id FROM assets WHERE id = ?').get(Number(id));
  if (!exists) return null;
  if (typeof patch.favorite === 'boolean') {
    db.prepare('UPDATE assets SET favorite = ? WHERE id = ?').run(patch.favorite ? 1 : 0, Number(id));
  }
  if (Array.isArray(patch.tags)) {
    db.prepare('UPDATE assets SET tags = ? WHERE id = ?').run(JSON.stringify(patch.tags), Number(id));
  }
  return getById(id);
}

function deleteById(id) {
  const info = db.prepare('DELETE FROM assets WHERE id = ?').run(Number(id));
  return info.changes > 0;
}

function relPathSet() {
  const rows = db.prepare('SELECT rel_path FROM assets').all();
  return new Set(rows.map((r) => r.rel_path));
}

function allAssets() {
  return db.prepare('SELECT id, rel_path FROM assets').all().map((r) => ({ id: r.id, relPath: r.rel_path }));
}

function assetsMissingThumb(limit = 120) {
  return db
    .prepare(`
      SELECT a.id, a.hash, a.rel_path, a.kind, a.ext
      FROM assets a
      LEFT JOIN thumbs t ON t.hash = a.hash
      WHERE t.hash IS NULL
      ORDER BY a.id
      LIMIT ?
    `)
    .all(Number(limit) || 120);
}

function markThumb(hash, status) {
  db.prepare(`
    INSERT INTO thumbs (hash, status, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(hash) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
  `).run(hash, status, fmtLocal(new Date()));
}

function deleteThumb(hash) {
  if (hash) db.prepare('DELETE FROM thumbs WHERE hash = ?').run(hash);
}

function clearFailedThumbs() {
  return db.prepare("DELETE FROM thumbs WHERE status = 'fail'").run().changes;
}

function indexStats() {
  const total = db.prepare('SELECT COUNT(*) AS c FROM assets').get().c;
  const pending = db
    .prepare('SELECT COUNT(*) AS c FROM assets a LEFT JOIN thumbs t ON t.hash = a.hash WHERE t.hash IS NULL')
    .get().c;
  const failed = db.prepare("SELECT COUNT(*) AS c FROM thumbs WHERE status = 'fail'").get().c;
  return { total, indexed: total - pending, pending, failed };
}

function facets() {
  const kinds = {};
  let total = 0;
  for (const row of db.prepare('SELECT kind, COUNT(*) AS c FROM assets GROUP BY kind').all()) {
    kinds[row.kind] = row.c;
    total += row.c;
  }
  const agg = db
    .prepare('SELECT COUNT(*) AS total, COALESCE(SUM(size), 0) AS bytes, COALESCE(SUM(favorite), 0) AS favs FROM assets')
    .get();

  const yearMap = new Map();
  for (const row of db
    .prepare('SELECT year, month, COUNT(*) AS c FROM assets WHERE year IS NOT NULL GROUP BY year, month ORDER BY year DESC, month ASC')
    .all()) {
    if (!yearMap.has(row.year)) yearMap.set(row.year, { year: row.year, count: 0, months: [] });
    const y = yearMap.get(row.year);
    y.count += row.c;
    y.months.push({ month: row.month, count: row.c });
  }

  const tagCounts = new Map();
  for (const row of db.prepare('SELECT tags FROM assets').all()) {
    for (const t of JSON.parse(row.tags || '[]')) {
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
  }
  const tags = [...tagCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'));

  return {
    kinds,
    years: [...yearMap.values()],
    tags,
    total: agg.total,
    totalSize: agg.bytes,
    favorites: agg.favs,
  };
}

function aiPending(limit = 1) {
  return db
    .prepare(`
      SELECT a.id, a.hash, a.rel_path, a.kind, a.ext
      FROM assets a
      LEFT JOIN ai_results r ON r.hash = a.hash
      WHERE a.kind = 'photo' AND r.hash IS NULL
      ORDER BY a.id
      LIMIT ?
    `)
    .all(Math.max(1, Number(limit) || 1));
}

function aiPendingCount() {
  return db
    .prepare(`
      SELECT COUNT(*) AS c
      FROM assets a
      LEFT JOIN ai_results r ON r.hash = a.hash
      WHERE a.kind = 'photo' AND r.hash IS NULL
    `)
    .get().c;
}

function aiSave(hash, { status, labels = [], suggested = [], model = null, error = null, applied = false } = {}) {
  const now = fmtLocal(new Date());
  db.prepare(`
    INSERT INTO ai_results (hash, status, labels, suggested, model, error, applied, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(hash) DO UPDATE SET
      status = excluded.status,
      labels = excluded.labels,
      suggested = excluded.suggested,
      model = excluded.model,
      error = excluded.error,
      applied = excluded.applied,
      updated_at = excluded.updated_at
  `).run(
    hash,
    status,
    JSON.stringify(labels || []),
    JSON.stringify(suggested || []),
    model || null,
    error || null,
    applied ? 1 : 0,
    now,
    now
  );
}

function aiStats() {
  const photos = db.prepare("SELECT COUNT(*) AS c FROM assets WHERE kind = 'photo'").get().c;
  const stats = { analyzed: 0, skipped: 0, failed: 0 };
  for (const row of db.prepare('SELECT status, COUNT(*) AS c FROM ai_results GROUP BY status').all()) {
    if (row.status === 'ok') stats.analyzed = row.c;
    else if (row.status === 'skip') stats.skipped = row.c;
    else if (row.status === 'fail') stats.failed = row.c;
  }
  return { photos, ...stats };
}

function aiSuggestions(limit = 6) {
  const counts = new Map();
  for (const row of db.prepare("SELECT suggested FROM ai_results WHERE status = 'ok' AND suggested <> '[]'").all()) {
    let list;
    try {
      list = JSON.parse(row.suggested || '[]');
    } catch {
      continue;
    }
    for (const name of list) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
    .slice(0, Math.max(1, Number(limit) || 6));
}

function aiRowsForName(name) {
  return db
    .prepare("SELECT hash, suggested FROM ai_results WHERE status = 'ok' AND suggested LIKE ? ESCAPE '\\'")
    .all('%"' + escapeLike(name) + '"%');
}

function aiMarkAdopted(hash, remainingSuggested) {
  db.prepare('UPDATE ai_results SET suggested = ?, applied = 1, updated_at = ? WHERE hash = ?').run(
    JSON.stringify(remainingSuggested || []),
    fmtLocal(new Date()),
    hash
  );
}

function deleteAiResult(hash) {
  if (hash) db.prepare('DELETE FROM ai_results WHERE hash = ?').run(hash);
}

function clearFailedAi() {
  return db.prepare("DELETE FROM ai_results WHERE status = 'fail'").run().changes;
}

function pruneAiResults() {
  return db.prepare('DELETE FROM ai_results WHERE hash NOT IN (SELECT hash FROM assets)').run().changes;
}

function addTagsToAssetByHash(hash, names, max = 24) {
  const row = db.prepare('SELECT id, tags FROM assets WHERE hash = ?').get(hash);
  if (!row) return { added: [], full: false, missing: true };
  let tags;
  try {
    tags = JSON.parse(row.tags || '[]');
  } catch {
    tags = [];
  }
  const seen = new Set(tags);
  const added = [];
  let full = false;
  for (const raw of names || []) {
    const name = String(raw == null ? '' : raw).trim();
    if (!name || seen.has(name)) continue;
    if (tags.length >= max) {
      full = true;
      break;
    }
    tags.push(name);
    seen.add(name);
    added.push(name);
  }
  if (added.length) db.prepare('UPDATE assets SET tags = ? WHERE id = ?').run(JSON.stringify(tags), row.id);
  return { added, full, missing: false };
}

function close() {
  if (!db) return;
  try {
    db.close();
  } catch {
    /* 已关闭或仍有语句占用，退出阶段忽略 */
  }
  db = null;
}

module.exports = {
  init,
  close,
  listAssets,
  getById,
  getByHash,
  getByRelPath,
  insertAsset,
  updateAsset,
  deleteById,
  relPathSet,
  allAssets,
  assetsMissingThumb,
  markThumb,
  deleteThumb,
  clearFailedThumbs,
  indexStats,
  facets,
  aiPending,
  aiPendingCount,
  aiSave,
  aiStats,
  aiSuggestions,
  aiRowsForName,
  aiMarkAdopted,
  deleteAiResult,
  clearFailedAi,
  pruneAiResults,
  addTagsToAssetByHash,
};
