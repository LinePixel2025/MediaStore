import { api } from './api.js';
import { state, KIND_LABEL, SOURCE_LABEL } from './store.js';
import {
  icon,
  esc,
  fmtSize,
  toast,
  confirmAlert,
  showPopover,
  hidePopovers,
} from './ui.js';
import { refreshFacets, loadAssets, patchItem, removeAsset } from './grid.js';
import { requestPoster, posterURL } from './poster.js';

const TEXT_EXTS = ['txt', 'md', 'json', 'csv', 'log', 'xml', 'yml', 'yaml', 'ini', 'html', 'css', 'js', 'ts'];
const ZOOM_MIN = 1;

const refs = {};
let zoomCtl = null;
let hideTimer = null;
let infoOpen = false;
let textSeq = 0;

export function initViewer() {
  refs.viewer = document.getElementById('viewer');
  refs.top = document.getElementById('viewerTop');
  refs.back = document.getElementById('vBack');
  refs.fav = document.getElementById('vFav');
  refs.info = document.getElementById('vInfo');
  refs.more = document.getElementById('vMore');
  refs.title = document.getElementById('vTitle');
  refs.sub = document.getElementById('vSub');
  refs.stage = document.getElementById('vStage');
  refs.prev = document.getElementById('vPrev');
  refs.next = document.getElementById('vNext');
  refs.infoPanel = document.getElementById('vInfoPanel');
  refs.infoClose = document.getElementById('vInfoClose');
  refs.meta = document.getElementById('vMeta');
  refs.tags = document.getElementById('vTags');
  refs.tagInput = document.getElementById('vTagInput');
  refs.path = document.getElementById('vPath');
  refs.filmstrip = document.getElementById('filmstrip');
  refs.zoomPill = document.getElementById('zoomPill');
  refs.zoomReadout = document.getElementById('zoomReadout');
  refs.hint = document.getElementById('viewerHint');
  refs.menu = document.getElementById('viewerMenu');

  refs.back.innerHTML = icon('chevronLeft');
  refs.fav.innerHTML = icon('heart');
  refs.info.innerHTML = icon('info');
  refs.more.innerHTML = icon('more');
  refs.prev.innerHTML = icon('chevronLeft');
  refs.next.innerHTML = icon('chevronRight');
  refs.infoClose.innerHTML = icon('x');

  refs.back.addEventListener('click', close);
  refs.infoClose.addEventListener('click', closeInfo);
  refs.prev.addEventListener('click', () => move(-1));
  refs.next.addEventListener('click', () => move(1));
  refs.fav.addEventListener('click', toggleFavorite);
  refs.info.addEventListener('click', toggleInfo);

  refs.more.addEventListener('click', (event) => {
    event.stopPropagation();
    showPopover(refs.menu, refs.more);
  });

  refs.menu.addEventListener('click', async (event) => {
    const item = event.target.closest('[data-act]');
    if (!item) return;
    const act = item.dataset.act;
    hidePopovers();
    if (act === 'download') downloadAsset();
    else if (act === 'reveal') revealAsset();
    else if (act === 'delete') deleteAsset();
  });

  refs.tagInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addTag();
  });

  refs.tags.addEventListener('click', (event) => {
    const button = event.target.closest('[data-tag-remove]');
    if (!button || !state.current) return;
    const tag = button.dataset.tagRemove;
    saveTags((state.current.tags || []).filter((t) => t !== tag));
  });

  refs.zoomPill.addEventListener('click', (event) => {
    const button = event.target.closest('[data-zoom]');
    if (!button || !zoomCtl) return;
    const act = button.dataset.zoom;
    if (act === 'in') zoomCtl.step(1);
    else if (act === 'out') zoomCtl.step(-1);
    else zoomCtl.reset();
  });

  refs.filmstrip.addEventListener('click', (event) => {
    const thumb = event.target.closest('[data-index]');
    if (!thumb) return;
    moveTo(Number(thumb.dataset.index));
  });

  refs.viewer.addEventListener('mousemove', showChrome);
  refs.viewer.addEventListener('pointerdown', showChrome);

  window.addEventListener('library:items', handleItemsChanged);
}

export function isOpen() {
  return !refs.viewer.hidden;
}

export function open(index) {
  if (index < 0 || index >= state.items.length) return;
  state.viewerIndex = index;
  state.current = state.items[index];
  refs.viewer.hidden = false;
  refs.viewer.classList.remove('chrome-hidden');
  closeInfo();
  render();
  showChrome();
}

export function close() {
  if (refs.viewer.hidden) return;
  refs.viewer.hidden = true;
  refs.stage.innerHTML = '';
  refs.filmstrip.innerHTML = '';
  zoomCtl = null;
  infoOpen = false;
  refs.viewer.classList.remove('info-open');
  refs.info.classList.remove('on');
  refs.viewer.classList.remove('chrome-hidden');
  hidePopovers();
  clearTimeout(hideTimer);
  state.viewerIndex = -1;
  state.current = null;
}

export function move(delta) {
  if (refs.viewer.hidden) return;
  moveTo(state.viewerIndex + delta);
}

function moveTo(index) {
  if (index < 0 || index >= state.items.length || index === state.viewerIndex) return;
  state.viewerIndex = index;
  state.current = state.items[index];
  hidePopovers();
  render();
  showChrome();
}

export function handleKey(event) {
  if (refs.viewer.hidden) return false;
  const tag = (event.target.tagName || '').toUpperCase();
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  if (event.key === 'Escape') {
    event.preventDefault();
    if (infoOpen) closeInfo();
    else close();
    return true;
  }

  if (typing) return false;

  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    move(-1);
    return true;
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    move(1);
    return true;
  }
  if (event.key === 'i' || event.key === 'I') {
    event.preventDefault();
    toggleInfo();
    return true;
  }
  if (!event.ctrlKey && !event.metaKey) {
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      if (zoomCtl) zoomCtl.step(1);
      return true;
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      if (zoomCtl) zoomCtl.step(-1);
      return true;
    }
    if (event.key === '0') {
      event.preventDefault();
      if (zoomCtl) zoomCtl.reset();
      return true;
    }
  }
  return false;
}

function render() {
  const asset = state.current;
  if (!asset) return;

  refs.title.textContent = asset.name;
  refs.sub.textContent = `${asset.takenAt ? String(asset.takenAt).slice(0, 16) : '未知时间'} · ${KIND_LABEL[asset.kind] || '其他'}`;
  refs.fav.classList.toggle('on', !!asset.favorite);
  refs.fav.title = asset.favorite ? '取消收藏' : '收藏';
  refs.info.classList.toggle('on', infoOpen);

  renderStage(asset);
  renderNav();
  renderFilmstrip();
  if (infoOpen) renderInfo(asset);
}

function renderNav() {
  refs.prev.disabled = state.viewerIndex <= 0;
  refs.next.disabled = state.viewerIndex >= state.items.length - 1;
}

function renderStage(asset) {
  textSeq++;
  refs.stage.innerHTML = '';
  zoomCtl = null;
  refs.zoomPill.hidden = true;
  refs.hint.hidden = false;

  const ext = String(asset.ext || '').toLowerCase();

  if (asset.kind === 'photo') {
    const stage = document.createElement('div');
    stage.className = 'zoom-stage';
    stage.innerHTML = `<img class="zoom-img" alt="${esc(asset.name)}">`;
    const img = stage.querySelector('img');
    img.addEventListener('error', () => {
      if (state.current && state.current.id === asset.id) renderDocPlaceholder(asset);
    });
    img.src = `/api/preview/${asset.id}?v=${encodeURIComponent(asset.hash || '')}`;
    refs.stage.appendChild(stage);
    bindZoom(stage, img);
    return;
  }

  if (asset.kind === 'video') {
    const video = document.createElement('video');
    video.className = 'v-video';
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.poster = posterURL(asset);
    video.src = asset.url;
    refs.stage.appendChild(video);
    requestPoster(asset.id);
    return;
  }

  if (asset.kind === 'audio') {
    refs.stage.innerHTML = `<div class="v-audio">
      <div class="v-audio-art">${icon('audio')}</div>
      <audio src="${esc(asset.url)}" controls preload="metadata"></audio>
    </div>`;
    return;
  }

  if (ext === 'pdf') {
    refs.stage.innerHTML = `<iframe class="v-pdf" src="${esc(asset.url)}" title="${esc(asset.name)}"></iframe>`;
    return;
  }

  if (TEXT_EXTS.includes(ext)) {
    const seq = textSeq;
    const pre = document.createElement('pre');
    pre.className = 'v-text';
    pre.textContent = '加载中…';
    refs.stage.appendChild(pre);
    fetch(asset.url)
      .then((res) => res.text())
      .then((text) => {
        if (seq !== textSeq || !state.current || state.current.id !== asset.id) return;
        pre.textContent = text.slice(0, 200000);
      })
      .catch(() => {
        if (seq !== textSeq || !state.current || state.current.id !== asset.id) return;
        renderDocPlaceholder(asset);
      });
    return;
  }

  renderDocPlaceholder(asset);
}

function renderDocPlaceholder(asset) {
  zoomCtl = null;
  refs.zoomPill.hidden = true;
  refs.hint.hidden = true;
  refs.stage.innerHTML = `<div class="v-doc">
    <div class="v-doc-icon">${icon('doc')}</div>
    <span class="ext">${esc((asset.ext || 'FILE').toUpperCase())}</span>
    <a href="${esc(asset.url)}" download="${esc(asset.name)}">下载 / 打开文件</a>
  </div>`;
}

function bindZoom(stage, img) {
  const view = { scale: ZOOM_MIN, x: 0, y: 0 };
  let drag = null;
  const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
  const pixelRatio = () => (img.naturalWidth || 0) / Math.max(1, img.offsetWidth) || 1;
  const ceiling = () => clamp(pixelRatio(), 4, 16);

  function apply() {
    img.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`;
    const zoomed = view.scale > 1.001;
    stage.classList.toggle('is-zoomed', zoomed);
    refs.zoomPill.hidden = !zoomed;
    refs.hint.hidden = zoomed;
    if (refs.zoomReadout) refs.zoomReadout.textContent = `${Math.round(view.scale * 100)}%`;
  }

  function clampOffset() {
    const maxX = Math.max(0, (img.offsetWidth * view.scale - stage.clientWidth) / 2);
    const maxY = Math.max(0, (img.offsetHeight * view.scale - stage.clientHeight) / 2);
    view.x = clamp(view.x, -maxX, maxX);
    view.y = clamp(view.y, -maxY, maxY);
  }

  function setScale(next, ax, ay) {
    const scale = clamp(next, ZOOM_MIN, ceiling());
    const k = scale / view.scale;
    view.x = ax - (ax - view.x) * k;
    view.y = ay - (ay - view.y) * k;
    view.scale = scale;
    if (scale <= ZOOM_MIN) {
      view.x = 0;
      view.y = 0;
    }
    clampOffset();
    apply();
  }

  function anchorOf(event) {
    const rect = stage.getBoundingClientRect();
    return {
      x: event.clientX - (rect.left + rect.width / 2),
      y: event.clientY - (rect.top + rect.height / 2),
    };
  }

  stage.addEventListener('wheel', (event) => {
    event.preventDefault();
    const point = anchorOf(event);
    setScale(view.scale * Math.exp(-event.deltaY * 0.0016), point.x, point.y);
    showChrome();
  }, { passive: false });

  stage.addEventListener('dblclick', (event) => {
    if (view.scale > ZOOM_MIN) {
      setScale(ZOOM_MIN, 0, 0);
    } else {
      const point = anchorOf(event);
      setScale(2.5, point.x, point.y);
    }
  });

  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || view.scale <= ZOOM_MIN) return;
    drag = { x: event.clientX, y: event.clientY, ox: view.x, oy: view.y };
    stage.classList.add('is-dragging');
    stage.setPointerCapture(event.pointerId);
  });

  stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    view.x = drag.ox + (event.clientX - drag.x);
    view.y = drag.oy + (event.clientY - drag.y);
    clampOffset();
    apply();
  });

  const endDrag = () => {
    if (!drag) return;
    drag = null;
    stage.classList.remove('is-dragging');
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  img.addEventListener('load', apply);

  zoomCtl = {
    step: (dir) => setScale(view.scale * (dir > 0 ? 1.5 : 1 / 1.5), 0, 0),
    reset: () => setScale(ZOOM_MIN, 0, 0),
  };

  apply();
}

function renderFilmstrip() {
  const start = Math.max(0, state.viewerIndex - 60);
  const end = Math.min(state.items.length, state.viewerIndex + 61);
  let html = '';
  for (let i = start; i < end; i++) {
    const asset = state.items[i];
    const active = i === state.viewerIndex ? ' active' : '';
    let art = '';
    if (asset.kind === 'photo') {
      art = `<img src="/api/thumb/${asset.id}?v=${esc(asset.hash)}" alt="" loading="lazy">`;
    } else {
      const kindIcon = asset.kind === 'video' ? 'video' : asset.kind === 'audio' ? 'audio' : asset.kind === 'doc' ? 'doc' : 'other';
      art = `<div class="film-art">${icon(kindIcon)}</div>`;
    }
    html += `<button class="film-thumb${active}" data-index="${i}" aria-label="${esc(asset.name)}">${art}</button>`;
  }
  refs.filmstrip.innerHTML = html;
  requestAnimationFrame(() => {
    const active = refs.filmstrip.querySelector('.film-thumb.active');
    if (active) active.scrollIntoView({ block: 'nearest', inline: 'center' });
  });
}

function showChrome() {
  if (refs.viewer.hidden) return;
  refs.viewer.classList.remove('chrome-hidden');
  clearTimeout(hideTimer);
  if (infoOpen) return;
  hideTimer = setTimeout(() => {
    if (!refs.viewer.hidden && !infoOpen) refs.viewer.classList.add('chrome-hidden');
  }, 2800);
}

function toggleInfo() {
  infoOpen = !infoOpen;
  refs.viewer.classList.toggle('info-open', infoOpen);
  refs.info.classList.toggle('on', infoOpen);
  if (infoOpen && state.current) renderInfo(state.current);
  showChrome();
}

function closeInfo() {
  infoOpen = false;
  refs.viewer.classList.remove('info-open');
  refs.info.classList.remove('on');
  showChrome();
}

async function toggleFavorite() {
  const asset = state.current;
  if (!asset) return;
  try {
    const updated = await api(`/api/assets/${asset.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorite: !asset.favorite }),
    });
    patchItem(updated);
    state.current = updated;
    refs.fav.classList.toggle('on', !!updated.favorite);
    refs.fav.title = updated.favorite ? '取消收藏' : '收藏';
    toast(updated.favorite ? '已收藏' : '已取消收藏');
    await refreshFacets();
    if (state.favorite && !updated.favorite) {
      close();
      await loadAssets(true);
    }
  } catch (err) {
    toast('保存失败：' + err.message);
  }
}

function renderInfo(asset) {
  const rows = [
    ['类型', KIND_LABEL[asset.kind] || asset.kind],
    ['格式', asset.ext ? String(asset.ext).toUpperCase() : (asset.mime || '—')],
    ['大小', fmtSize(asset.size)],
    ['拍摄时间', asset.takenAt ? `${asset.takenAt}（${SOURCE_LABEL[asset.takenSource] || '未知'}）` : '未知'],
    ['分辨率', asset.width && asset.height ? `${asset.width} × ${asset.height}` : '—'],
    ['相机', asset.camera || '—'],
    ['入库时间', asset.createdAt || '—'],
  ];
  refs.meta.innerHTML = rows
    .map(([key, value]) => `<tr><td>${esc(key)}</td><td>${esc(value)}</td></tr>`)
    .join('');
  renderTags();
  refs.path.textContent = asset.relPath || '';
}

function renderTags() {
  const asset = state.current;
  if (!asset) return;
  const tags = asset.tags || [];
  if (!tags.length) {
    refs.tags.innerHTML = '<span class="tag-empty">暂无标签</span>';
    return;
  }
  refs.tags.innerHTML = tags
    .map((tag) => `<span class="tag-chip">${esc(tag)}<button data-tag-remove="${esc(tag)}" title="移除">✕</button></span>`)
    .join('');
}

function addTag() {
  const asset = state.current;
  if (!asset) return;
  const value = refs.tagInput.value.trim().replace(/[,，]/g, '');
  if (!value) return;
  refs.tagInput.value = '';
  if ((asset.tags || []).includes(value)) return;
  saveTags([...(asset.tags || []), value]);
}

async function saveTags(tags) {
  const asset = state.current;
  if (!asset) return;
  try {
    const updated = await api(`/api/assets/${asset.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tags }),
    });
    patchItem(updated);
    state.current = updated;
    renderTags();
    await refreshFacets();
  } catch (err) {
    toast('保存失败：' + err.message);
  }
}

async function deleteAsset() {
  const asset = state.current;
  if (!asset) return;
  const ok = await confirmAlert({
    title: '删除这个项目？',
    text: `「${asset.name}」将从资料库和磁盘中永久删除，无法恢复。`,
    okText: '删除',
    danger: true,
  });
  if (!ok) return;

  try {
    await api(`/api/assets/${asset.id}`, { method: 'DELETE' });
    const id = asset.id;
    close();
    await refreshFacets();
    removeAsset(id);
    toast('已删除');
  } catch (err) {
    toast('删除失败：' + err.message);
  }
}

function downloadAsset() {
  const asset = state.current;
  if (!asset) return;
  const link = document.createElement('a');
  link.href = asset.url;
  link.download = asset.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function revealAsset() {
  const asset = state.current;
  if (!asset) return;
  try {
    await api(`/api/assets/${asset.id}/reveal`, { method: 'POST' });
    toast('已在资源管理器中定位');
  } catch (err) {
    toast('无法打开文件夹：' + err.message);
  }
}

function handleItemsChanged() {
  if (refs.viewer.hidden || !state.current) return;
  const currentId = state.current.id;
  const index = state.items.findIndex((item) => item.id === currentId);
  if (index < 0) {
    close();
    return;
  }
  state.current = state.items[index];
  if (index !== state.viewerIndex) {
    state.viewerIndex = index;
    render();
    showChrome();
  } else {
    renderFilmstrip();
  }
}