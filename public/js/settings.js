import { api } from './api.js';
import { state, clearFilters } from './store.js';
import { esc, fmtSize, shortName, toast, confirmAlert, hidePopovers } from './ui.js';
import { reloadLibrary, renderSidebar } from './grid.js';
import { isOpen as isViewerOpen, close as closeViewer } from './viewer.js';
import { resetPosterCache } from './poster.js';
import { refreshAiStatus, kickAiPoll } from './ai.js';

const refs = {};
let open = false;
let tab = 'library';
let browsing = false;
let browseTarget = null;
let listOpen = false;
let liveTimer = null;
const fb = { path: null, parent: null, drives: [] };
const pending = { repo: null, inbox: null, newlib: null };
let switching = false;
let renaming = null;

export function initSettings() {
  refs.backdrop = document.getElementById('settingsBackdrop');
  refs.sheet = document.getElementById('settingsSheet');
  refs.close = document.getElementById('btnSettingsClose');
  refs.tabs = document.getElementById('settingsTabs');
  refs.panels = Array.from(document.querySelectorAll('.sheet-panel'));

  refs.libraryList = document.getElementById('libraryList');
  refs.btnLibCreate = document.getElementById('btnLibCreate');
  refs.libNewBox = document.getElementById('libNewBox');
  refs.libNewPath = document.getElementById('libNewPath');
  refs.libNewName = document.getElementById('libNewName');
  refs.btnLibCreateApply = document.getElementById('btnLibCreateApply');
  refs.btnLibCreateCancel = document.getElementById('btnLibCreateCancel');

  refs.repoPath = document.getElementById('repoPath');
  refs.repoWarning = document.getElementById('repoWarning');
  refs.migrateRow = document.getElementById('migrateRow');
  refs.migrateChk = document.getElementById('migrateChk');
  refs.migrateText = document.getElementById('migrateText');
  refs.pendingLabel = document.getElementById('pendingLabel');
  refs.pendingPath = document.getElementById('pendingPath');
  refs.btnRepoBrowse = document.getElementById('btnRepoBrowse');
  refs.btnRepoOpen = document.getElementById('btnRepoOpen');
  refs.btnSync = document.getElementById('btnSync');
  refs.btnRepoApply = document.getElementById('btnRepoApply');
  refs.libraryStats = document.getElementById('libraryStats');

  refs.inboxPath = document.getElementById('inboxPath');
  refs.inboxStat = document.getElementById('inboxStat');
  refs.inboxBar = document.getElementById('inboxBar');
  refs.inboxFill = document.getElementById('inboxFill');
  refs.btnClassify = document.getElementById('btnClassify');
  refs.btnInboxOpen = document.getElementById('btnInboxOpen');
  refs.btnInboxBrowse = document.getElementById('btnInboxBrowse');
  refs.btnInboxList = document.getElementById('btnInboxList');
  refs.inboxFiles = document.getElementById('inboxFiles');
  refs.inboxPendingLabel = document.getElementById('inboxPendingLabel');
  refs.inboxPending = document.getElementById('inboxPending');
  refs.inboxApplyRow = document.getElementById('inboxApplyRow');
  refs.btnInboxApply = document.getElementById('btnInboxApply');

  refs.indexText = document.getElementById('indexText');
  refs.indexFill = document.getElementById('indexFill');
  refs.btnIndex = document.getElementById('btnIndex');
  refs.envStats = document.getElementById('envStats');

  refs.aiEnabled = document.getElementById('aiEnabled');
  refs.aiBaseUrl = document.getElementById('aiBaseUrl');
  refs.aiModel = document.getElementById('aiModel');
  refs.aiKey = document.getElementById('aiKey');
  refs.aiKeyHint = document.getElementById('aiKeyHint');
  refs.btnAiSave = document.getElementById('btnAiSave');
  refs.btnAiTest = document.getElementById('btnAiTest');
  refs.btnAiClear = document.getElementById('btnAiClear');
  refs.aiStat = document.getElementById('aiStat');
  refs.aiFill = document.getElementById('aiFill');
  refs.btnAiStart = document.getElementById('btnAiStart');
  refs.btnAiStop = document.getElementById('btnAiStop');
  refs.aiError = document.getElementById('aiError');
  refs.aiUsage = document.getElementById('aiUsage');

  refs.folderBrowser = document.getElementById('folderBrowser');
  refs.fbUp = document.getElementById('fbUp');
  refs.fbPath = document.getElementById('fbPath');
  refs.fbDrives = document.getElementById('fbDrives');
  refs.fbList = document.getElementById('fbList');
  refs.fbNew = document.getElementById('fbNew');
  refs.fbCancel = document.getElementById('fbCancel');
  refs.fbChoose = document.getElementById('fbChoose');
  refs.sheetError = document.getElementById('sheetError');

  refs.close.addEventListener('click', closeSettings);
  refs.backdrop.addEventListener('click', (event) => {
    if (event.target === refs.backdrop) closeSettings();
  });
  refs.tabs.addEventListener('click', (event) => {
    const button = event.target.closest('[data-tab]');
    if (button) setTab(button.dataset.tab);
  });

  refs.btnLibCreate.addEventListener('click', () => startBrowse('newlib', ''));
  refs.btnLibCreateApply.addEventListener('click', createLibrary);
  refs.btnLibCreateCancel.addEventListener('click', cancelNewLibrary);
  refs.libraryList.addEventListener('click', onLibraryListClick);

  refs.btnRepoBrowse.addEventListener('click', () => startBrowse('repo', state.env && state.env.mediaRoot));
  refs.btnInboxBrowse.addEventListener('click', () => startBrowse('inbox', (state.inbox && state.inbox.path) || (state.env && state.env.inboxPath)));
  refs.btnRepoApply.addEventListener('click', () => applyLocation('repo'));
  refs.btnInboxApply.addEventListener('click', () => applyLocation('inbox'));
  refs.btnRepoOpen.addEventListener('click', () => openFolder('library'));
  refs.btnInboxOpen.addEventListener('click', () => openFolder('inbox'));
  refs.btnSync.addEventListener('click', syncLibrary);
  refs.btnClassify.addEventListener('click', classifyInbox);
  refs.btnInboxList.addEventListener('click', toggleInboxList);
  refs.btnIndex.addEventListener('click', startIndex);

  refs.btnAiSave.addEventListener('click', saveAi);
  refs.btnAiTest.addEventListener('click', testAi);
  refs.btnAiClear.addEventListener('click', clearAiKey);
  refs.btnAiStart.addEventListener('click', startAi);
  refs.btnAiStop.addEventListener('click', pauseAi);
  window.addEventListener('ai:status', () => {
    if (open) renderAi();
  });

  refs.fbUp.addEventListener('click', () => {
    if (fb.parent) loadFs(fb.parent);
  });
  refs.fbCancel.addEventListener('click', endBrowse);
  refs.fbChoose.addEventListener('click', chooseFolder);
  refs.fbNew.addEventListener('click', newFolder);
  refs.fbDrives.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-drive]');
    if (chip) loadFs(chip.dataset.drive);
  });
  refs.fbList.addEventListener('click', (event) => {
    const row = event.target.closest('[data-path]');
    if (row) loadFs(row.dataset.path);
  });
}

export function openSettings(initial = 'library') {
  endBrowse();
  hideError();
  pending.repo = null;
  pending.inbox = null;
  pending.newlib = null;
  refs.backdrop.hidden = false;
  open = true;
  setTab(initial || 'library');
  refreshFresh();
  clearInterval(liveTimer);
  liveTimer = setInterval(() => {
    if (!open || browsing) return;
    renderInbox();
    renderIndex();
    renderAi();
  }, 1200);
}

export function closeSettings() {
  if (!open) return;
  open = false;
  pending.newlib = null;
  endBrowse();
  refs.backdrop.hidden = true;
  clearInterval(liveTimer);
  liveTimer = null;
}

export function settingsEscape() {
  if (!open) return false;
  if (browsing) {
    endBrowse();
    return true;
  }
  closeSettings();
  return true;
}

function setTab(next) {
  tab = next;
  for (const button of refs.tabs.querySelectorAll('[data-tab]')) {
    button.classList.toggle('active', button.dataset.tab === tab);
  }
  for (const panel of refs.panels) {
    panel.hidden = panel.dataset.panel !== tab;
  }
  renderAll();
}

function renderAll() {
  renderLibrary();
  renderInbox();
  renderIndex();
  renderAi();
}

async function refreshFresh() {
  renderAll();
  try {
    state.env = await api('/api/env');
    renderIndex();
  } catch {
    /* 服务未响应时保留旧值 */
  }
  await refreshLibraries();
  try {
    state.inbox = await api('/api/inbox');
    renderInbox();
    renderSidebar();
  } catch {
    /* ignore */
  }
  try {
    state.index = await api('/api/index/status');
    renderIndex();
  } catch {
    /* ignore */
  }
  try {
    state.aiSettings = await api('/api/settings/ai');
    renderAiSettings();
  } catch {
    /* ignore */
  }
  await refreshAiStatus();
  renderAi();
}

function renderLibrary() {
  if (!refs.libraryList) return;
  refs.libraryList.innerHTML = (state.libraries || [])
    .map((lib) => {
      const active = !!lib.active;
      return `<div class="lib-card${active ? ' active' : ''}" data-lib-id="${esc(lib.id)}">
        <div class="lib-card-main">
          <div class="lib-card-name" data-lib-name="${esc(lib.id)}">${esc(lib.name)}${active ? '<span class="lib-badge">当前</span>' : ''}</div>
          <div class="lib-card-path" title="${esc(lib.root)}">${esc(lib.root)}</div>
          <div class="lib-card-meta">最近使用 ${esc(lib.lastOpenedAt || '—')}${lib.legacy ? ' · 旧版索引' : ''}</div>
        </div>
        <div class="lib-card-actions">
          ${active ? '' : '<button class="btn btn-sm" data-lib-act="activate">切换</button>'}
          <button class="btn btn-sm" data-lib-act="rename">重命名</button>
          ${active ? '' : '<button class="btn btn-sm danger" data-lib-act="delete">删除</button>'}
        </div>
      </div>`;
    })
    .join('') || '<div class="hint">还没有资料库</div>';

  const newPath = pending.newlib;
  refs.libNewBox.hidden = !newPath;
  if (newPath) {
    refs.libNewPath.textContent = newPath;
    if (!refs.libNewName.value) refs.libNewName.value = libNameFromPath(newPath);
  }

  const env = state.env;
  refs.repoPath.textContent = (env && env.mediaRoot) || '—';
  refs.repoWarning.hidden = !(env && env.mediaRootAvailable === false);

  const total = (state.facets && state.facets.total) || 0;
  refs.migrateRow.hidden = total === 0;
  refs.migrateText.textContent = `把现有 ${total} 个素材一起迁移到新位置`;

  const path = pending.repo;
  refs.pendingLabel.hidden = !path;
  refs.pendingPath.hidden = !path;
  refs.pendingPath.textContent = path || '';
  refs.btnRepoApply.hidden = !path;

  refs.libraryStats.textContent = state.facets
    ? `资料库共 ${total} 项 · ${fmtSize(state.facets.totalSize)}`
    : '';
}

export async function refreshLibraries() {
  try {
    const data = await api('/api/libraries');
    state.libraries = Array.isArray(data.items) ? data.items : [];
    state.activeLibraryId = data.activeId || null;
  } catch {
    /* 保留旧列表 */
  }
  renderLibrary();
  window.dispatchEvent(new CustomEvent('mediastore:libraries'));
}

export async function afterLibraryChanged() {
  if (isViewerOpen()) closeViewer();
  clearFilters();
  const search = document.getElementById('searchInput');
  if (search) search.value = '';
  resetPosterCache();
  hidePopovers();

  try {
    state.env = await api('/api/env');
  } catch {
    /* ignore */
  }
  await refreshLibraries();
  await reloadLibrary();
  try {
    state.index = await api('/api/index/status');
  } catch {
    /* ignore */
  }
  if (open) {
    try {
      state.inbox = await api('/api/inbox');
    } catch {
      /* ignore */
    }
    renderAll();
  }
  window.dispatchEvent(new CustomEvent('mediastore:switched'));
  window.dispatchEvent(new CustomEvent('mediastore:env'));
}

export async function activateLibrary(id) {
  if (switching || !id || id === state.activeLibraryId) return;
  switching = true;
  try {
    const data = await api(`/api/libraries/${encodeURIComponent(id)}/activate`, { method: 'POST' });
    await afterLibraryChanged();
    toast(`已切换到「${(data.library && data.library.name) || '资料库'}」`);
  } catch (err) {
    toast(err.message);
  } finally {
    switching = false;
  }
}

function libNameFromPath(value) {
  const parts = String(value || '').split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || '资料库';
}

function onLibraryListClick(event) {
  const card = event.target.closest('[data-lib-id]');
  if (!card) return;
  const id = card.dataset.libId;
  const lib = (state.libraries || []).find((item) => item.id === id);
  if (!lib) return;

  const act = event.target.closest('[data-lib-act]');
  if (act) {
    if (act.dataset.libAct === 'activate') activateLibrary(id);
    else if (act.dataset.libAct === 'rename') startRename(lib, card);
    else if (act.dataset.libAct === 'delete') removeLibrary(lib);
    return;
  }
  if (event.target.closest('input')) return;
  if (!lib.active) activateLibrary(id);
}

function startRename(lib, card) {
  if (renaming) return;
  const holder = card.querySelector('[data-lib-name]');
  if (!holder) return;

  renaming = lib.id;
  const input = document.createElement('input');
  input.className = 'lib-rename';
  input.maxLength = 40;
  input.value = lib.name;
  holder.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const finish = async (commit) => {
    if (done) return;
    done = true;
    renaming = null;
    const name = input.value.trim();
    if (!commit || !name || name === lib.name) {
      await refreshLibraries();
      return;
    }
    try {
      const data = await api(`/api/libraries/${encodeURIComponent(lib.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      await refreshLibraries();
      if (data.library && data.library.name !== name) toast(`名称已改为「${data.library.name}」`);
    } catch (err) {
      toast(err.message);
      await refreshLibraries();
    }
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      input.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      input.value = lib.name;
      input.blur();
    }
  });
  input.addEventListener('blur', () => finish(true));
}

async function removeLibrary(lib) {
  if (switching || renaming) return;
  const ok = await confirmAlert({
    title: '删除资料库？',
    text: `将删除「${lib.name}」的索引（收藏、标签、缩略图状态），素材文件不会被删除。`,
    okText: '删除',
    danger: true,
  });
  if (!ok) return;

  switching = true;
  try {
    const data = await api(`/api/libraries/${encodeURIComponent(lib.id)}?purge=1`, { method: 'DELETE' });
    await refreshLibraries();
    toast(data.deletedIndex ? '资料库已删除' : '资料库已删除，但索引文件未能删除');
  } catch (err) {
    toast(err.message);
  } finally {
    switching = false;
  }
}

async function createLibrary() {
  const path = pending.newlib;
  if (!path) return;
  const name = refs.libNewName.value.trim();
  hideError();
  const button = refs.btnLibCreateApply;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = '正在创建…';
  try {
    const data = await api('/api/libraries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, name }),
    });
    pending.newlib = null;
    refs.libNewName.value = '';
    await afterLibraryChanged();
    const finalName = (data.library && data.library.name) || name;
    toast(`已创建并切换到「${finalName}」`);
    await syncLibrary();
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

function cancelNewLibrary() {
  pending.newlib = null;
  refs.libNewName.value = '';
  hideError();
  renderLibrary();
}

function renderInbox() {
  const data = state.inbox;
  const path = (data && data.path) || (state.env && state.env.inboxPath) || '—';
  refs.inboxPath.textContent = path;

  if (data && data.running) {
    const current = data.current ? ` · ${esc(shortName(data.current, 22))}` : '';
    refs.inboxStat.innerHTML = `正在分类 <span class="num">${data.done || 0}</span> / ${data.total || 0}${current}`;
  } else if (!data || typeof data.count !== 'number') {
    refs.inboxStat.textContent = '检查中…';
  } else if (!data.exists) {
    refs.inboxStat.innerHTML = '<span class="bad">待分类区目录不存在，请更改位置</span>';
  } else if (data.count) {
    const capped = data.capped ? '+' : '';
    refs.inboxStat.innerHTML = `<span class="num">${data.count}${capped}</span> 个文件待分类 · ${fmtSize(data.totalSize)}`;
  } else if (data.summary && (data.summary.added || data.summary.duplicate || data.summary.failed)) {
    const warn = data.summary.failed ? ` <span class="warn">（${data.summary.failed} 个留在原地）</span>` : '';
    refs.inboxStat.innerHTML = `已清空 · ${esc(summaryText(data.summary))}${warn}`;
  } else {
    refs.inboxStat.textContent = '暂无待分类文件，把媒体文件拷进来即可';
  }

  const running = !!(data && data.running);
  const count = data && typeof data.count === 'number' ? data.count : 0;
  refs.btnClassify.disabled = running || !count;
  refs.btnClassify.textContent = running ? '分类中…' : '一键分类';
  refs.inboxBar.hidden = !running || !data.total;
  const pct = running && data.total ? Math.min(100, Math.round((data.done / data.total) * 100)) : 0;
  refs.inboxFill.style.width = pct + '%';

  const pendingPath = pending.inbox;
  refs.inboxPendingLabel.hidden = !pendingPath;
  refs.inboxPending.hidden = !pendingPath;
  refs.inboxPending.textContent = pendingPath || '';
  refs.inboxApplyRow.hidden = !pendingPath;

  refs.btnInboxList.textContent = listOpen ? '收起列表' : '文件列表';
  refs.inboxFiles.hidden = !listOpen;
  if (listOpen) renderInboxFiles();
}

function renderInboxFiles() {
  const data = state.inbox;
  const items = (data && data.items) || [];
  if (!items.length) {
    refs.inboxFiles.innerHTML = '<li class="muted">没有待分类的文件</li>';
    return;
  }
  let html = items
    .slice(0, 60)
    .map((item) => `<li title="${esc(item.rel)}"><span class="fn">${esc(item.name)}</span><span class="fs">${fmtSize(item.size)}</span></li>`)
    .join('');
  const rest = (data.count || 0) - items.length;
  if (rest > 0) html += `<li class="muted">另有 ${rest} 个文件未显示</li>`;
  refs.inboxFiles.innerHTML = html;
}

function renderIndex() {
  const stats = state.index;
  const total = (stats && stats.total) || 0;
  const indexed = (stats && stats.indexed) || 0;
  const pendingCount = (stats && stats.pending) || 0;
  const failed = (stats && stats.failed) || 0;
  const pct = total ? Math.min(100, Math.round((indexed / total) * 100)) : 0;
  refs.indexFill.style.width = pct + '%';

  if (!total) {
    refs.indexText.textContent = '暂无素材';
    refs.btnIndex.disabled = true;
    refs.btnIndex.textContent = '建立索引';
  } else if (stats && stats.running) {
    refs.indexText.textContent = `正在建立索引 ${indexed} / ${total}`;
    refs.btnIndex.disabled = true;
    refs.btnIndex.textContent = '索引中…';
  } else if (pendingCount > 0) {
    refs.indexText.textContent = `已索引 ${indexed} / ${total}`;
    refs.btnIndex.disabled = false;
    refs.btnIndex.textContent = '建立索引';
  } else if (failed > 0) {
    refs.indexText.textContent = `索引完成 · ${total} 项（${failed} 个无法生成缩略图）`;
    refs.btnIndex.disabled = false;
    refs.btnIndex.textContent = '重试失败项';
  } else {
    refs.indexText.textContent = `索引已就绪 · ${total} 项`;
    refs.btnIndex.disabled = true;
    refs.btnIndex.textContent = '已建立';
  }

  const env = state.env || {};
  refs.envStats.innerHTML = `<div>数据目录：${esc(env.dataDir || '—')}</div><div>资料库：${esc(env.mediaRoot || '—')}</div>`;
}

function renderAiSettings() {
  const cfg = state.aiSettings;
  if (!cfg || !refs.aiBaseUrl) return;
  if (document.activeElement !== refs.aiEnabled) refs.aiEnabled.checked = !!cfg.enabled;
  if (document.activeElement !== refs.aiBaseUrl) refs.aiBaseUrl.value = cfg.baseUrl || '';
  if (document.activeElement !== refs.aiModel) refs.aiModel.value = cfg.model || '';
  refs.aiKey.value = '';
  refs.aiKey.placeholder = cfg.hasKey ? `已保存 ${cfg.keyHint}，留空保持不变` : 'sk-…';
  refs.aiKeyHint.hidden = !cfg.hasKey;
  refs.aiKeyHint.textContent = cfg.hasKey ? `已保存密钥 ${cfg.keyHint}，不会回传到页面。` : '';
}

function renderAi() {
  if (!refs.aiStat) return;
  const data = state.ai;
  const cfg = state.aiSettings;
  const enabled = data ? data.enabled : !!(cfg && cfg.enabled);
  const configured = data ? data.configured : !!(cfg && cfg.configured);
  const running = !!(data && data.running);
  const pending = (data && data.pending) || 0;
  const photos = (data && data.photos) || 0;
  const analyzed = (data && data.analyzed) || 0;

  const pct = running && data.runTotal ? Math.min(100, Math.round(((data.runDone || 0) / data.runTotal) * 100)) : 0;
  refs.aiFill.style.width = pct + '%';

  if (!enabled) {
    refs.aiStat.textContent = 'AI 未启用';
  } else if (!configured) {
    refs.aiStat.textContent = '已启用，等待填写接口、模型与 API Key';
  } else if (running) {
    const current = data.current ? ` · ${esc(shortName(data.current, 18))}` : '';
    refs.aiStat.innerHTML = `正在识别 <span class="num">${data.runDone || 0}</span> / ${data.runTotal || 0}${current}`;
  } else if (!photos) {
    refs.aiStat.textContent = '资料库里还没有照片';
  } else if (pending > 0) {
    refs.aiStat.innerHTML = `已识别 <span class="num">${analyzed}</span> / ${photos}，还有 ${pending} 张待分析`;
  } else {
    refs.aiStat.textContent = `全部照片已识别 · ${photos} 张`;
  }
  const skipped = (data && data.skipped) || 0;
  if (skipped > 0) {
    refs.aiStat.innerHTML += ` <span class="warn">（${skipped} 张无法解码已跳过）</span>`;
  }

  refs.btnAiStart.hidden = running;
  refs.btnAiStop.hidden = !running;
  refs.btnAiStart.disabled = running || !enabled || !configured || !pending;
  refs.btnAiStart.textContent = enabled && configured && !pending ? '暂无待分析' : '开始分析';

  if (data && data.lastError) {
    refs.aiError.textContent = data.lastError;
    refs.aiError.hidden = false;
  } else {
    refs.aiError.hidden = true;
  }

  const usage = (data && data.usage) || (cfg && cfg.usage);
  if (usage && (usage.photos || usage.tokens)) {
    refs.aiUsage.textContent = `累计分析 ${usage.photos || 0} 张 · 约 ${((usage.tokens || 0) / 1000).toFixed(1)}k tokens`;
  } else {
    refs.aiUsage.textContent = '';
  }
}

async function saveAi() {
  hideError();
  const label = refs.btnAiSave.textContent;
  refs.btnAiSave.disabled = true;
  refs.btnAiSave.textContent = '保存中…';
  try {
    const payload = {
      enabled: refs.aiEnabled.checked,
      baseUrl: refs.aiBaseUrl.value.trim(),
      model: refs.aiModel.value.trim(),
    };
    const key = refs.aiKey.value.trim();
    if (key) payload.apiKey = key;
    const data = await api('/api/settings/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    state.aiSettings = data;
    renderAiSettings();
    kickAiPoll();
    await refreshAiStatus();
    renderAi();
    toast(data.enabled && data.configured ? 'AI 设置已保存，开始识别照片' : 'AI 设置已保存');
  } catch (err) {
    showError(err.message);
  } finally {
    refs.btnAiSave.disabled = false;
    refs.btnAiSave.textContent = label;
  }
}

async function testAi() {
  hideError();
  const label = refs.btnAiTest.textContent;
  refs.btnAiTest.disabled = true;
  refs.btnAiTest.textContent = '测试中…';
  try {
    const payload = { baseUrl: refs.aiBaseUrl.value.trim(), model: refs.aiModel.value.trim() };
    const key = refs.aiKey.value.trim();
    if (key) payload.apiKey = key;
    const data = await api('/api/ai/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (data.ok) toast(`连接正常 · ${data.latencyMs}ms`);
    else showError(data.message || '连接失败');
  } catch (err) {
    showError(err.message);
  } finally {
    refs.btnAiTest.disabled = false;
    refs.btnAiTest.textContent = label;
  }
}

async function clearAiKey() {
  const ok = await confirmAlert({
    title: '清除 API Key？',
    text: '清除后 AI 分析会暂停，已识别结果会保留。',
    okText: '清除',
    danger: true,
  });
  if (!ok) return;
  try {
    const data = await api('/api/settings/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clearKey: true }),
    });
    state.aiSettings = data;
    renderAiSettings();
    kickAiPoll();
    await refreshAiStatus();
    renderAi();
    toast('已清除 API Key');
  } catch (err) {
    showError(err.message);
  }
}

async function startAi() {
  hideError();
  try {
    const data = await api('/api/ai/start', { method: 'POST' });
    if (!data.started) {
      const reasons = {
        disabled: '请先启用 AI',
        unconfigured: '请先填写接口、模型和 API Key',
        empty: '没有待分析的照片',
        unavailable: '资料库目录不可用',
      };
      showError(reasons[data.reason] || '暂时无法开始分析');
      return;
    }
    toast('开始分析照片');
    kickAiPoll();
    await refreshAiStatus();
    renderAi();
  } catch (err) {
    showError(err.message);
  }
}

async function pauseAi() {
  try {
    await api('/api/ai/stop', { method: 'POST' });
    toast('已暂停 AI 分析');
    kickAiPoll();
    await refreshAiStatus();
    renderAi();
  } catch (err) {
    showError(err.message);
  }
}

function summaryText(summary) {
  const parts = [];
  if (summary.added) parts.push(`新增 ${summary.added}`);
  if (summary.duplicate) parts.push(`重复清理 ${summary.duplicate}`);
  if (summary.empty) parts.push(`空文件跳过 ${summary.empty}`);
  if (summary.failed) parts.push(`失败 ${summary.failed}`);
  if (summary.error) parts.push(summary.error);
  return parts.length ? parts.join(' · ') : '待分类区里没有文件';
}

function isAbsPath(value) {
  return /^[a-zA-Z]:[\\/]/.test(value || '') || String(value || '').startsWith('/');
}

function startBrowse(target, current) {
  browseTarget = target;
  browsing = true;
  refs.sheet.classList.add('browsing');
  refs.folderBrowser.hidden = false;
  hideError();
  const title = refs.sheet.querySelector('.sheet-title');
  const titles = {
    repo: '选择资料库文件夹',
    inbox: '选择待分类区文件夹',
    newlib: '选择新资料库文件夹',
  };
  if (title) title.textContent = titles[target] || '选择文件夹';
  loadFs(isAbsPath(current) ? current : '');
}

function endBrowse() {
  browsing = false;
  browseTarget = null;
  if (!refs.sheet) return;
  refs.sheet.classList.remove('browsing');
  refs.folderBrowser.hidden = true;
  const title = refs.sheet.querySelector('.sheet-title');
  if (title) title.textContent = '设置';
}

async function loadFs(path) {
  refs.fbList.innerHTML = '<div class="fb-empty">加载中…</div>';
  try {
    const data = await api('/api/fs' + (path ? '?path=' + encodeURIComponent(path) : ''));
    fb.path = data.path;
    fb.parent = data.parent;
    fb.drives = data.drives || [];
    renderFs(data);
  } catch (err) {
    if (path) {
      loadFs('');
      return;
    }
    fb.path = null;
    fb.parent = null;
    refs.fbPath.textContent = '我的电脑';
    refs.fbUp.disabled = true;
    refs.fbChoose.disabled = true;
    refs.fbList.innerHTML = `<div class="fb-empty">${esc(err.message)}</div>`;
  }
}

function renderFs(data) {
  refs.fbPath.textContent = data.path || '我的电脑';
  refs.fbPath.title = data.path || '';
  refs.fbUp.disabled = !data.parent;
  refs.fbChoose.disabled = !data.path;

  refs.fbDrives.innerHTML = (data.drives || [])
    .map((drive) => `<button class="fb-drive" data-drive="${esc(drive.path)}">${esc(drive.name)}</button>`)
    .join('');

  const rows = [];
  if (data.parent) {
    rows.push(`<button class="fb-row fb-up-row" data-path="${esc(data.parent)}"><span>← 返回上一级</span></button>`);
  }
  if (data.path && !data.dirs.length) {
    rows.push('<div class="fb-empty">此目录没有子文件夹</div>');
  }
  for (const dir of data.dirs) {
    rows.push(`<button class="fb-row" data-path="${esc(dir.path)}"><span>${esc(dir.name)}</span></button>`);
  }
  if (!data.path) rows.unshift('<div class="fb-empty">选择一个磁盘开始浏览</div>');
  refs.fbList.innerHTML = rows.join('');
}

function chooseFolder() {
  if (!fb.path || !browseTarget) return;
  const target = browseTarget;
  pending[target] = fb.path;
  endBrowse();

  if (target === 'newlib') {
    refs.libNewName.value = libNameFromPath(fb.path);
    hideError();
    renderLibrary();
    refs.libNewName.focus();
    refs.libNewName.select();
    return;
  }
  renderAll();
}

async function newFolder() {
  if (!fb.path) return;
  const name = window.prompt('新建文件夹名称');
  if (!name || !name.trim()) return;
  try {
    await api('/api/fs/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: fb.path, name: name.trim() }),
    });
    await loadFs(fb.path);
    toast('文件夹已创建');
  } catch (err) {
    toast(err.message);
  }
}

async function applyLocation(target) {
  const path = pending[target];
  if (!path) return;
  hideError();
  const button = target === 'repo' ? refs.btnRepoApply : refs.btnInboxApply;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = '正在应用…';

  try {
    if (target === 'repo') {
      const total = (state.facets && state.facets.total) || 0;
      const data = await api('/api/settings/repo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, migrate: total > 0 ? refs.migrateChk.checked : true }),
      });
      state.env = await api('/api/env');
      pending.repo = null;
      closeSettings();
      if (data.failed) toast(`已切换资料库，但有 ${data.failed} 个文件迁移失败`);
      else if (data.migrated) toast(`已切换资料库，迁移 ${data.migrated} 个素材`);
      else toast('资料库位置已更新');
      await refreshLibraries();
      await reloadLibrary();
      window.dispatchEvent(new CustomEvent('mediastore:env'));
    } else {
      const data = await api('/api/settings/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      });
      pending.inbox = null;
      state.inbox = await api('/api/inbox');
      state.env = await api('/api/env');
      renderSidebar();
      closeSettings();
      toast(data.leftover ? `待分类区已切换，旧位置仍有 ${data.leftover} 个文件` : '待分类区位置已更新');
      window.dispatchEvent(new CustomEvent('mediastore:env'));
    }
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

export async function syncLibrary() {
  try {
    const data = await api('/api/rescan', { method: 'POST' });
    toast(`同步完成：新增 ${data.added}，移除 ${data.removed}，扫描 ${data.scanned} 个文件`);
    await reloadLibrary();
  } catch (err) {
    toast('同步失败：' + err.message);
  }
}

async function openFolder(target) {
  try {
    await api(target === 'library' ? '/api/library/open' : '/api/inbox/open', { method: 'POST' });
    toast('已打开文件夹');
  } catch (err) {
    toast('无法打开文件夹：' + err.message);
  }
}

async function classifyInbox() {
  if (state.inbox && state.inbox.running) return;
  refs.btnClassify.disabled = true;
  refs.btnClassify.textContent = '准备中…';
  try {
    await api('/api/inbox/classify', { method: 'POST' });
    state.inbox = {
      ...(state.inbox || {}),
      running: true,
      done: 0,
      total: (state.inbox && state.inbox.count) || 0,
      current: null,
    };
    renderInbox();
    document.dispatchEvent(new CustomEvent('inbox:kick'));
  } catch (err) {
    toast('无法开始分类：' + err.message);
    renderInbox();
  }
}

async function toggleInboxList() {
  listOpen = !listOpen;
  if (listOpen) {
    try {
      state.inbox = await api('/api/inbox');
      renderSidebar();
    } catch {
      /* ignore */
    }
  }
  renderInbox();
}

async function startIndex() {
  try {
    const stats = await api('/api/index', { method: 'POST' });
    state.index = stats;
    renderIndex();
    if (stats.running) toast('开始建立索引');
    else toast('索引已是最新状态');
    document.dispatchEvent(new CustomEvent('index:kick'));
  } catch (err) {
    toast('无法建立索引：' + err.message);
  }
}

function showError(message) {
  refs.sheetError.textContent = message;
  refs.sheetError.hidden = false;
}

function hideError() {
  if (!refs.sheetError) return;
  refs.sheetError.hidden = true;
}