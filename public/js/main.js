import { api } from './api.js';
import { state } from './store.js';
import {
  icon,
  esc,
  debounce,
  toast,
  showPopover,
  hidePopovers,
  isElectron,
} from './ui.js';
import {
  bindGrid,
  refreshFacets,
  loadAssets,
  renderSidebar,
  rerenderLoaded,
} from './grid.js';
import {
  initViewer,
  open as openViewer,
  handleKey as viewerKey,
} from './viewer.js';
import {
  initSettings,
  openSettings,
  syncLibrary,
  settingsEscape,
  refreshLibraries,
  activateLibrary,
} from './settings.js';
import { initUploader, openPicker } from './uploader.js';
import { initAiHud, refreshAiStatus, stageEscape } from './ai.js';

const app = document.getElementById('app');
const scrim = document.getElementById('sidebarScrim');
const sidebar = document.getElementById('sidebar');
const btnSidebar = document.getElementById('btnSidebar');
const searchInput = document.getElementById('searchInput');
const moreMenu = document.getElementById('moreMenu');
const btnMore = document.getElementById('btnMore');
const mediaBanner = document.getElementById('mediaBanner');
const btnLibraryRow = document.getElementById('btnLibraryRow');
const libraryMenu = document.getElementById('libraryMenu');
const libraryMenuList = document.getElementById('libraryMenuList');
const libraryName = document.getElementById('libraryName');
const libraryIcon = document.getElementById('libraryIcon');
const libraryChev = document.getElementById('libraryChev');

let narrowOpen = false;
let hiddenPref = localStorage.getItem('mediastore.sidebar') === 'hidden';
let indexTimer = null;
let indexWasRunning = false;
let indexKickPolls = 0;
let inboxTimer = null;
let inboxWasRunning = false;

function isNarrow() {
  return window.innerWidth <= 900;
}

function syncSidebar() {
  if (isNarrow()) {
    app.classList.remove('sidebar-hidden');
    app.classList.toggle('sidebar-open', narrowOpen);
    if (scrim) scrim.hidden = !narrowOpen;
  } else {
    app.classList.remove('sidebar-open');
    app.classList.toggle('sidebar-hidden', hiddenPref);
    if (scrim) scrim.hidden = true;
  }
}

function bindChrome() {
  document.documentElement.classList.toggle('is-electron', isElectron());

  btnSidebar.innerHTML = icon('sidebar');
  document.getElementById('searchIcon').innerHTML = icon('search');
  document.getElementById('searchIcon').style.display = 'flex';
  document.getElementById('btnUpload').innerHTML = icon('plus');
  btnMore.innerHTML = icon('more');
  document.getElementById('inboxIcon').innerHTML = icon('inbox');
  document.getElementById('settingsIcon').innerHTML = icon('gear');
  libraryIcon.innerHTML = icon('library');
  libraryChev.innerHTML = icon('chevronDown');
  document.getElementById('inboxIcon').style.display = 'flex';
  document.getElementById('settingsIcon').style.display = 'flex';

  btnSidebar.addEventListener('click', () => {
    if (isNarrow()) narrowOpen = !narrowOpen;
    else {
      hiddenPref = !hiddenPref;
      localStorage.setItem('mediastore.sidebar', hiddenPref ? 'hidden' : 'open');
    }
    syncSidebar();
  });

  if (scrim) {
    scrim.addEventListener('click', () => {
      narrowOpen = false;
      syncSidebar();
    });
  }

  window.addEventListener('resize', syncSidebar);

  sidebar.addEventListener('click', (event) => {
    if (!isNarrow()) return;
    if (!event.target.closest('.side-item, .inbox-row, .lib-row, .settings-row')) return;
    narrowOpen = false;
    syncSidebar();
  });

  document.getElementById('btnUpload').addEventListener('click', openPicker);
  document.getElementById('emptyUpload').addEventListener('click', openPicker);
  document.getElementById('btnInboxRow').addEventListener('click', () => openSettings('inbox'));
  document.getElementById('btnSettings').addEventListener('click', () => openSettings('library'));

  btnLibraryRow.addEventListener('click', (event) => {
    event.stopPropagation();
    if (isNarrow()) {
      openSettings('library');
      return;
    }
    if (!libraryMenu.hidden) {
      hidePopovers();
      return;
    }
    renderLibraryMenu();
    showPopover(libraryMenu, btnLibraryRow, 'left');
  });

  libraryMenu.addEventListener('click', (event) => {
    const item = event.target.closest('[data-lib-id]');
    if (item) {
      hidePopovers();
      activateLibrary(item.dataset.libId);
      return;
    }
    const act = event.target.closest('[data-lib-action]');
    if (act && act.dataset.libAction === 'manage') {
      hidePopovers();
      openSettings('library');
    }
  });

  searchInput.addEventListener('input', debounce(() => {
    state.q = searchInput.value.trim();
    loadAssets(true);
  }, 250));

  btnMore.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!moreMenu.hidden) {
      hidePopovers();
      return;
    }
    updateMenuChecks();
    showPopover(moreMenu, btnMore);
  });

  moreMenu.addEventListener('click', (event) => {
    const sortBtn = event.target.closest('[data-sort]');
    if (sortBtn) {
      state.sort = sortBtn.dataset.sort;
      state.recent = false;
      updateMenuChecks();
      hidePopovers();
      loadAssets(true);
      return;
    }
    const actionBtn = event.target.closest('[data-action]');
    if (!actionBtn) return;
    hidePopovers();
    const action = actionBtn.dataset.action;
    if (action === 'sync') syncLibrary();
    else if (action === 'settings-library') openSettings('library');
    else if (action === 'settings-inbox') openSettings('inbox');
    else if (action === 'settings-index') openSettings('index');
  });

  document.addEventListener('pointerdown', (event) => {
    if (event.target.closest('.popover')) return;
    if (event.target.closest('#btnMore, #vMore, #btnLibraryRow')) return;
    hidePopovers();
  });

  mediaBanner.addEventListener('click', () => openSettings('library'));

  document.addEventListener('keydown', (event) => {
    if (viewerKey(event)) return;

    if (event.key === 'Escape') {
      if (stageEscape()) {
        event.preventDefault();
        return;
      }
      if (settingsEscape()) {
        event.preventDefault();
        return;
      }
      hidePopovers();
      if (isNarrow() && narrowOpen) {
        narrowOpen = false;
        syncSidebar();
      }
      return;
    }

    const tag = (event.target.tagName || '').toUpperCase();
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (event.key === '/' && !typing) {
      const settingsOpen = !document.getElementById('settingsBackdrop').hidden;
      const viewerOpen = !document.getElementById('viewer').hidden;
      if (settingsOpen || viewerOpen) return;
      event.preventDefault();
      searchInput.focus();
    }
  });

  window.addEventListener('mediastore:env', loadEnv);
  window.addEventListener('mediastore:libraries', () => {
    renderLibraryRow();
    renderLibraryMenu();
  });
  window.addEventListener('mediastore:switched', () => {
    hidePopovers();
    indexWasRunning = false;
    indexKickPolls = 30;
    pollIndex();
    inboxWasRunning = false;
    pollInbox();
    refreshAiStatus();
  });
  document.addEventListener('index:kick', () => {
    indexKickPolls = 30;
    pollIndex();
  });
  document.addEventListener('inbox:kick', () => pollInbox());
}

function updateMenuChecks() {
  const current = state.recent ? 'uploaded' : state.sort;
  for (const button of moreMenu.querySelectorAll('[data-sort]')) {
    button.classList.toggle('selected', button.dataset.sort === current);
  }
}

function renderLibraryMenu() {
  const libs = state.libraries || [];
  libraryMenuList.innerHTML = libs.length
    ? libs
        .map(
          (lib) => `<button class="menu-item lib-item${lib.active ? ' selected' : ''}" data-lib-id="${esc(lib.id)}" title="${esc(lib.root)}">
            <span>${esc(lib.name)}</span><span class="check"></span></button>`
        )
        .join('')
    : '<div class="menu-label">还没有资料库</div>';
}

function renderLibraryRow() {
  const libs = state.libraries || [];
  const active =
    libs.find((lib) => lib.id === state.activeLibraryId) ||
    libs.find((lib) => lib.active) ||
    (state.env && state.env.library);
  libraryName.textContent = (active && active.name) || '资料库';
  btnLibraryRow.title = active && active.root ? `资料库：${active.root}` : '切换资料库';
}

async function loadEnv() {
  try {
    state.env = await api('/api/env');
  } catch {
    toast('无法连接本地服务');
    return;
  }
  if (state.env.library && state.env.library.id) {
    state.activeLibraryId = state.env.library.id;
  }
  renderLibraryRow();
  renderMediaBanner();
}

function renderMediaBanner() {
  const env = state.env;
  if (!env) {
    mediaBanner.hidden = true;
    return;
  }
  if (env.mediaRootAvailable === false) {
    const name = (env.library && env.library.name) || '资料库';
    mediaBanner.innerHTML = `${icon('warning')}<span>资料库「${esc(name)}」目录当前不可用：${esc(env.mediaRoot)}。点此更换位置。</span>`;
    mediaBanner.hidden = false;
  } else {
    mediaBanner.hidden = true;
  }
}

function inboxSummary(summary) {
  if (!summary) return '分类完成';
  const parts = [];
  if (summary.added) parts.push(`新增 ${summary.added}`);
  if (summary.duplicate) parts.push(`重复清理 ${summary.duplicate}`);
  if (summary.empty) parts.push(`空文件跳过 ${summary.empty}`);
  if (summary.failed) parts.push(`失败 ${summary.failed}`);
  if (summary.error) parts.push(summary.error);
  return parts.length ? parts.join(' · ') : '待分类区里没有文件';
}

async function pollIndex() {
  clearTimeout(indexTimer);
  try {
    const stats = await api('/api/index/status');
    const justFinished = indexWasRunning && !stats.running;
    indexWasRunning = !!stats.running;
    state.index = stats;
    if (justFinished) {
      indexKickPolls = 0;
      toast(stats.failed ? `索引完成，${stats.failed} 个文件无法生成缩略图` : '索引完成，缩略图已就绪');
      await refreshFacets();
      rerenderLoaded();
    }
    let delay = stats.running ? 1200 : 8000;
    if (!stats.running && stats.pending > 0 && indexKickPolls > 0) {
      indexKickPolls--;
      delay = 900;
    }
    indexTimer = setTimeout(pollIndex, delay);
  } catch {
    indexTimer = setTimeout(pollIndex, 8000);
  }
}

async function pollInbox() {
  clearTimeout(inboxTimer);
  try {
    const data = await api('/api/inbox');
    const justFinished = inboxWasRunning && !data.running;
    inboxWasRunning = !!data.running;
    state.inbox = data;
    renderSidebar();
    if (justFinished) {
      toast('待分类区：' + inboxSummary(data.summary));
      await refreshFacets();
      await loadAssets(true);
      indexKickPolls = 30;
      pollIndex();
    }
    inboxTimer = setTimeout(pollInbox, data.running ? 1000 : 15000);
  } catch {
    inboxTimer = setTimeout(pollInbox, 15000);
  }
}

function boot() {
  bindChrome();
  initViewer();
  initSettings();
  initAiHud();
  initUploader();
  bindGrid({ onOpen: openViewer });

  syncSidebar();
  updateMenuChecks();

  loadEnv();
  refreshLibraries();
  refreshFacets();
  loadAssets(true);
  pollIndex();
  pollInbox();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}