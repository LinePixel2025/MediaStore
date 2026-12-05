import { api } from './api.js';
import {
  state,
  KIND_LABEL,
  KIND_ORDER,
  KIND_ICON,
  effectiveSort,
  hasFilters,
  clearFilters,
} from './store.js';
import { icon, esc, fmtSize, dayLabel, toast } from './ui.js';
import { requestPoster } from './poster.js';

let els = {};
let lastKey = null;
let lastGrid = null;
let renderedCount = 0;
let observer = null;
let openViewer = null;

export function bindGrid({ onOpen }) {
  openViewer = onOpen;
  els = {
    grid: document.getElementById('grid'),
    empty: document.getElementById('empty'),
    emptyTitle: document.getElementById('emptyTitle'),
    emptyText: document.getElementById('emptyText'),
    emptyIcon: document.getElementById('emptyIcon'),
    emptyUpload: document.getElementById('emptyUpload'),
    scroll: document.getElementById('scroll'),
    loadMore: document.getElementById('loadMore'),
    btnLoadMore: document.getElementById('btnLoadMore'),
    pageTitle: document.getElementById('pageTitle'),
    pageSub: document.getElementById('pageSub'),
    navLibrary: document.getElementById('navLibrary'),
    navKinds: document.getElementById('navKinds'),
    sideYears: document.getElementById('sideYears'),
    sideTags: document.getElementById('sideTags'),
    yearsSection: document.getElementById('yearsSection'),
    tagsSection: document.getElementById('tagsSection'),
    storageLine: document.getElementById('storageLine'),
    inboxBadge: document.getElementById('inboxBadge'),
    sidebar: document.getElementById('sidebar'),
    sentinel: document.getElementById('sentinel'),
    searchInput: document.getElementById('searchInput'),
  };

  els.emptyIcon.innerHTML = icon('imageStack');

  els.grid.addEventListener('click', (event) => {
    const tile = event.target.closest('.tile');
    if (!tile) return;
    const id = Number(tile.dataset.id);
    const index = state.items.findIndex((item) => item.id === id);
    if (index >= 0 && openViewer) openViewer(index);
  });

  els.grid.addEventListener('load', (event) => {
    const img = event.target;
    if (img && img.classList && img.classList.contains('tile-img')) img.classList.add('ok');
  }, true);

  els.grid.addEventListener('error', (event) => {
    const img = event.target;
    if (!img || !img.classList || !img.classList.contains('tile-img')) return;
    if (img.dataset.poster) {
      requestPoster(Number(img.dataset.poster));
      return;
    }
    img.classList.remove('ok');
  }, true);

  els.btnLoadMore.addEventListener('click', () => loadAssets(false));

  els.pageSub.addEventListener('click', (event) => {
    if (!event.target.closest('[data-clear]')) return;
    clearFilters();
    if (els.searchInput) els.searchInput.value = '';
    renderSidebar();
    loadAssets(true);
  });

  els.sidebar.addEventListener('click', (event) => {
    const kinds = event.target.closest('[data-kind]');
    if (kinds) {
      state.kind = kinds.dataset.kind;
      state.favorite = false;
      state.recent = false;
      state.year = null;
      state.month = null;
      state.tag = null;
      afterFilterChange();
      return;
    }

    const view = event.target.closest('[data-view]');
    if (view) {
      state.favorite = view.dataset.view === 'favorite';
      state.recent = view.dataset.view === 'recent';
      state.kind = 'all';
      state.year = null;
      state.month = null;
      state.tag = null;
      afterFilterChange();
      return;
    }

    const yearBtn = event.target.closest('[data-year]');
    if (yearBtn) {
      const year = Number(yearBtn.dataset.year);
      if (state.year === year) {
        state.year = null;
        state.month = null;
      } else {
        state.year = year;
        state.month = null;
      }
      afterFilterChange();
      return;
    }

    const monthBtn = event.target.closest('[data-month]');
    if (monthBtn) {
      const month = Number(monthBtn.dataset.month);
      state.month = state.month === month ? null : month;
      afterFilterChange();
      return;
    }

    const tagBtn = event.target.closest('[data-tag]');
    if (tagBtn) {
      const tag = tagBtn.dataset.tag;
      state.tag = state.tag === tag ? null : tag;
      afterFilterChange();
    }
  });

  observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    if (state.loading) return;
    if (state.items.length < state.total) loadAssets(false);
  }, { root: els.scroll, rootMargin: '800px 0px' });
  observer.observe(els.sentinel);
}

function afterFilterChange() {
  renderSidebar();
  loadAssets(true);
}

export async function refreshFacets() {
  try {
    state.facets = await api('/api/facets');
    renderSidebar();
    renderHead();
  } catch (err) {
    toast('无法读取素材统计：' + err.message);
  }
}

export function renderSidebar() {
  if (!els.navLibrary) return;
  const facets = state.facets;
  const total = facets ? facets.total : 0;
  const favs = facets ? facets.favorites : 0;

  const allActive = state.kind === 'all' && !state.favorite && !state.recent;

  let html = '';
  html += `<button class="side-item ${allActive ? 'active' : ''}" data-kind="all">
    <span class="side-ic">${icon('all')}</span><span>所有照片</span><span class="count">${total}</span></button>`;
  html += `<button class="side-item ${state.recent ? 'active' : ''}" data-view="recent">
    <span class="side-ic">${icon('recent')}</span><span>最近</span><span class="count">${total}</span></button>`;
  html += `<button class="side-item ${state.favorite ? 'active' : ''}" data-view="favorite">
    <span class="side-ic">${icon('heart')}</span><span>收藏</span><span class="count">${favs}</span></button>`;
  els.navLibrary.innerHTML = html;

  const kinds = (facets && facets.kinds) || {};
  els.navKinds.innerHTML = KIND_ORDER
    .filter((kind) => kinds[kind] || state.kind === kind)
    .map((kind) => {
      const active = state.kind === kind && !state.favorite && !state.recent;
      return `<button class="side-item ${active ? 'active' : ''}" data-kind="${kind}">
        <span class="side-ic">${icon(KIND_ICON[kind])}</span><span>${KIND_LABEL[kind]}</span>
        <span class="count">${kinds[kind] || 0}</span></button>`;
    })
    .join('');

  const years = (facets && facets.years) || [];
  els.yearsSection.hidden = !years.length;
  if (years.length) {
    els.sideYears.innerHTML = years.map((year) => {
      const open = state.year === year.year;
      let row = `<button class="side-item year-row ${open ? 'open active' : ''}" data-year="${year.year}">
        <span class="year-label">${year.year} 年</span>
        <span class="count">${year.count}</span>
        <span class="chev">${icon('chevronRight')}</span></button>`;
      if (open) {
        row += '<div class="month-grid">';
        for (const month of year.months) {
          row += `<button class="month-chip ${state.month === month.month ? 'active' : ''}" data-month="${month.month}">
            ${month.month}月 <span>${month.count}</span></button>`;
        }
        row += '</div>';
      }
      return row;
    }).join('');
  }

  const tags = ((facets && facets.tags) || []).slice(0, 16);
  if (state.tag && !tags.some((tag) => tag.name === state.tag)) {
    tags.unshift({ name: state.tag, count: 1 });
  }
  els.tagsSection.hidden = !tags.length;
  els.sideTags.innerHTML = tags.map((tag) => `
    <button class="side-item tag-row ${state.tag === tag.name ? 'active' : ''}" data-tag="${esc(tag.name)}">
      <span class="tag-hash">#</span>
      <span class="tag-name">${esc(tag.name)}</span>
      <span class="count">${tag.count}</span>
    </button>`).join('');

  if (facets) {
    els.storageLine.textContent = `${facets.total} 项 · ${fmtSize(facets.totalSize)}`;
  }

  const inboxCount = state.inbox && typeof state.inbox.count === 'number' ? state.inbox.count : 0;
  els.inboxBadge.hidden = !inboxCount;
  els.inboxBadge.textContent = inboxCount > 99 ? '99+' : String(inboxCount);
}

export function renderHead() {
  if (!els.pageTitle) return;
  let title = '所有照片';
  if (state.favorite) title = '收藏';
  else if (state.recent) title = '最近';
  else if (state.kind !== 'all') title = KIND_LABEL[state.kind] || '所有照片';
  els.pageTitle.textContent = title;

  const parts = [];
  if (state.year) parts.push(`${state.year} 年`);
  if (state.month) parts.push(`${state.month} 月`);
  if (state.tag) parts.push(`#${state.tag}`);
  if (state.q) parts.push(`“${state.q}”`);

  let html = `<span>共 ${state.total} 项</span>`;
  if (state.facets && state.facets.totalSize) {
    html += `<span>· 资料库 ${fmtSize(state.facets.totalSize)}</span>`;
  }
  if (parts.length) html += `<span>· ${esc(parts.join(' · '))}</span>`;
  if (hasFilters()) html += '<button class="clear-chip" data-clear="1">清除筛选</button>';
  els.pageSub.innerHTML = html;
}

export async function loadAssets(reset = true) {
  if (!reset && (state.loading || (state.total > 0 && state.items.length >= state.total))) return;

  const seq = ++state.seq;
  if (reset) {
    state.page = 1;
    state.items = [];
    state.loading = true;
  } else {
    state.loading = true;
  }

  const target = reset ? 1 : state.page + 1;
  const params = new URLSearchParams();
  if (state.kind !== 'all') params.set('kind', state.kind);
  if (state.favorite) params.set('favorite', '1');
  if (state.year) params.set('year', String(state.year));
  if (state.month) params.set('month', String(state.month));
  if (state.tag) params.set('tag', state.tag);
  if (state.q) params.set('q', state.q);
  params.set('sort', effectiveSort());
  params.set('page', String(target));
  params.set('pageSize', String(state.pageSize));

  try {
    const data = await api('/api/assets?' + params.toString());
    if (seq !== state.seq) return;

    if (reset) {
      state.items = data.items;
    } else {
      const seen = new Set(state.items.map((item) => item.id));
      for (const item of data.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          state.items.push(item);
        }
      }
    }
    state.page = data.page;
    state.total = data.total;

    renderGrid(reset);
    renderHead();
    renderSidebar();
    window.dispatchEvent(new CustomEvent('library:items', { detail: { reset } }));
  } catch (err) {
    if (seq === state.seq) toast('加载失败：' + err.message);
  } finally {
    if (seq === state.seq) state.loading = false;
  }
}

function renderGrid(reset) {
  if (!els.grid) return;
  if (reset) {
    els.grid.innerHTML = '';
    lastKey = null;
    lastGrid = null;
    renderedCount = 0;
  }

  const grouped = !state.recent && (state.sort === 'taken_desc' || state.sort === 'taken_asc');
  const fragment = document.createDocumentFragment();

  for (let i = renderedCount; i < state.items.length; i++) {
    const asset = state.items[i];
    const key = grouped ? (asset.takenAt ? String(asset.takenAt).slice(0, 10) : 'unknown') : 'flat';

    if (key !== lastKey) {
      const section = document.createElement('section');
      section.className = 'day-section';
      const head = grouped ? `<div class="day-head">${esc(dayLabel(asset.takenAt))}</div>` : '';
      section.innerHTML = `${head}<div class="day-grid"></div>`;
      fragment.appendChild(section);
      lastGrid = section.querySelector('.day-grid');
      lastKey = key;
    }

    lastGrid.insertAdjacentHTML('beforeend', tileHTML(asset));
  }

  els.grid.appendChild(fragment);
  renderedCount = state.items.length;

  updateEmpty();
  updateLoadMore();
}

function updateEmpty() {
  const empty = state.items.length === 0;
  els.empty.hidden = !empty;
  if (!empty) return;
  const filtered = hasFilters();
  els.emptyTitle.textContent = filtered ? '没有找到照片' : '图库是空的';
  els.emptyText.textContent = filtered
    ? '试试清除筛选条件，或换一个关键词。'
    : '把照片或视频拖进窗口，或点右上角的「+」导入。';
  els.emptyUpload.hidden = filtered;
}

function updateLoadMore() {
  els.loadMore.hidden = state.total === 0 || state.items.length >= state.total;
}

function tileHTML(asset) {
  const kind = asset.kind || 'other';
  let body = '';
  let extra = '';

  if (kind === 'photo') {
    body = `<div class="tile-fallback">${icon('photo')}</div>
      <img class="tile-img" loading="lazy" decoding="async" src="/api/thumb/${asset.id}?v=${esc(asset.hash)}" alt="">`;
  } else if (kind === 'video') {
    body = `<div class="tile-fallback">${icon('video')}</div>
      <img class="tile-img" loading="lazy" decoding="async" data-poster="${asset.id}" src="/api/poster/${asset.id}?v=${esc(asset.hash)}" alt="">`;
    extra = `<span class="play-badge">${icon('play')}</span>`;
  } else if (kind === 'audio') {
    body = `<div class="tile-fallback">${icon('audio')}</div>`;
  } else {
    body = `<div class="tile-fallback">${icon(kind === 'doc' ? 'doc' : 'other')}
      <span class="ext">${esc((asset.ext || 'FILE').toUpperCase())}</span></div>`;
  }

  return `<button class="tile kind-${kind}" data-id="${asset.id}" aria-label="${esc(asset.name)}">${body}${extra}</button>`;
}

export function rerenderLoaded() {
  renderGrid(true);
}

export function patchItem(updated) {
  const index = state.items.findIndex((item) => item.id === updated.id);
  if (index >= 0) state.items[index] = updated;
}

export function removeAsset(id) {
  const before = state.items.length;
  state.items = state.items.filter((item) => item.id !== id);
  if (state.items.length === before) return;
  state.total = Math.max(0, state.total - 1);
  renderGrid(true);
  renderHead();
  renderSidebar();
  window.dispatchEvent(new CustomEvent('library:items', { detail: { reset: true } }));
  if (!state.items.length && state.total > 0) loadAssets(true);
}

export async function reloadLibrary() {
  await refreshFacets();
  await loadAssets(true);
}