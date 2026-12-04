(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);

  const ICONS = {
    all: '<path d="M12 3 3 7.5l9 4.5 9-4.5L12 3Z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/>',
    photo: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15.5-4.5-4.5L6 21"/>',
    video: '<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
    audio: '<path d="M9 18V6l10-3v12"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="15" r="3"/>',
    doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
    other: '<path d="M21 8.5v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9"/><path d="m3 8.5 9-5 9 5"/><path d="M3 8.5h18"/>',
    star: '<path d="m12 3.2 2.7 5.5 6 .9-4.35 4.24 1.03 6-5.38-2.83-5.38 2.83 1.03-6L3.3 9.6l6-.9Z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-3.6-3.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    sync: '<path d="M20 11a8 8 0 0 0-14.7-4M4 5v4h4"/><path d="M4 13a8 8 0 0 0 14.7 4M20 19v-4h-4"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    download: '<path d="M12 4v10"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z"/>',
  };

  function icon(name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
  }

  const KIND_LABEL = { photo: '照片', video: '视频', audio: '音频', doc: '文档', other: '其他' };
  const KIND_ICON = { photo: 'photo', video: 'video', audio: 'audio', doc: 'doc', other: 'other' };
  const SOURCE_LABEL = { exif: 'EXIF', filename: '文件名', mtime: '文件时间', folder: '目录', import: '导入时间' };
  const TEXT_EXTS = ['txt', 'md', 'json', 'csv', 'log', 'xml', 'yml', 'yaml', 'ini', 'html', 'css', 'js'];

  const NAV_KINDS = [
    { id: 'all', label: '全部素材', icon: 'all' },
    { id: 'photo', label: '照片', icon: 'photo' },
    { id: 'video', label: '视频', icon: 'video' },
    { id: 'audio', label: '音频', icon: 'audio' },
    { id: 'doc', label: '文档', icon: 'doc' },
    { id: 'other', label: '其他', icon: 'other' },
  ];

  const state = {
    kind: 'all',
    favorite: false,
    year: null,
    month: null,
    tag: null,
    q: '',
    sort: 'taken_desc',
    page: 1,
    pageSize: 60,
    total: 0,
    items: [],
    facets: null,
    loading: false,
    seq: 0,
    current: null,
    uploading: false,
    env: null,
    index: null,
    inbox: null,
  };

  const el = {
    grid: $('#grid'),
    empty: $('#empty'),
    emptyTitle: $('#emptyTitle'),
    emptyText: $('#emptyText'),
    content: document.querySelector('.content'),
    pagination: $('#pagination'),
    indexText: $('#indexText'),
    indexFill: $('#indexFill'),
    btnIndex: $('#btnIndex'),
    nav: $('#navKinds'),
    years: $('#sideYears'),
    tags: $('#sideTags'),
    pageTitle: $('#pageTitle'),
    pageSub: $('#pageSub'),
    repoPath: $('#repoPath'),
    search: $('#searchInput'),
    searchIcon: $('#searchIcon'),
    sort: $('#sortSelect'),
    fileInput: $('#fileInput'),
    btnUpload: $('#btnUpload'),
    btnSync: $('#btnSync'),
    uploader: $('#uploader'),
    uploaderClose: $('#uploaderClose'),
    upList: $('#uploaderList'),
    upFoot: $('#uploaderFoot'),
    drop: $('#dropOverlay'),
    modal: $('#modalBackdrop'),
    modalTitle: $('#modalTitle'),
    preview: $('#preview'),
    metaTable: $('#metaTable'),
    tagChips: $('#tagChips'),
    tagInput: $('#tagInput'),
    btnFav: $('#btnFav'),
    btnReveal: $('#btnReveal'),
    btnDownload: $('#btnDownload'),
    btnDelete: $('#btnDelete'),
    btnClose: $('#btnClose'),
    toasts: $('#toasts'),
    btnRepo: $('#btnRepo'),
    repoModal: $('#repoModal'),
    locationTitle: $('#locationTitle'),
    locationHint: $('#locationHint'),
    repoPathInput: $('#repoPathInput'),
    repoMigrateRow: $('#repoMigrateRow'),
    repoMigrate: $('#repoMigrate'),
    repoMigrateText: $('#repoMigrateText'),
    repoError: $('#repoError'),
    btnPickFolder: $('#btnPickFolder'),
    btnRepoApply: $('#btnRepoApply'),
    btnRepoClose: $('#btnRepoClose'),
    btnRepoCancel: $('#btnRepoCancel'),
    folderBrowser: $('#folderBrowser'),
    fbPath: $('#fbPath'),
    fbDrives: $('#fbDrives'),
    fbList: $('#fbList'),
    fbUp: $('#fbUp'),
    fbNew: $('#fbNew'),
    fbChoose: $('#fbChoose'),
    inboxPanel: $('#inboxPanel'),
    btnClassify: $('#btnClassify'),
    inboxMeta: $('#inboxMeta'),
    btnInboxOpen: $('#btnInboxOpen'),
    inboxPathIcon: $('#inboxPathIcon'),
    inboxPathText: $('#inboxPathText'),
    inboxBar: $('#inboxBar'),
    inboxFill: $('#inboxFill'),
    btnInboxFiles: $('#btnInboxFiles'),
    btnInboxMove: $('#btnInboxMove'),
    inboxFiles: $('#inboxFiles'),
  };

  /* ---------------- utils ---------------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
    return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  function fmtShortDate(s) {
    return s ? String(s).slice(0, 10) : '未知时间';
  }

  function debounce(fn, ms) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  function toast(message, type) {
    const node = document.createElement('div');
    node.className = 'toast' + (type ? ' ' + type : '');
    node.textContent = message;
    el.toasts.appendChild(node);
    setTimeout(() => {
      node.style.transition = 'opacity .25s';
      node.style.opacity = '0';
      setTimeout(() => node.remove(), 260);
    }, 3200);
  }

  async function api(url, opts) {
    const res = await fetch(url, opts);
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* ignore */
    }
    if (!res.ok) {
      throw new Error((data && data.error) || `请求失败 (${res.status})`);
    }
    return data;
  }

  /* ---------------- rendering ---------------- */

  function kindCount(kind) {
    return (state.facets && state.facets.kinds && state.facets.kinds[kind]) || 0;
  }

  function renderNav() {
    const counts = { all: state.facets ? state.facets.total : 0, favorite: state.facets ? state.facets.favorites : 0 };
    const activeKind = state.favorite ? '__fav' : state.kind;

    let html = NAV_KINDS.map((k) => {
      const active = activeKind === k.id;
      const n = k.id === 'all' ? counts.all : kindCount(k.id);
      return `<button class="nav-item ${active ? 'active' : ''}" data-kind="${k.id}">
        <span class="ic">${icon(k.icon)}</span>
        <span class="nl">${k.label}</span>
        <span class="count">${n}</span>
      </button>`;
    }).join('');

    html += '<div class="nav-divider"></div>';
    html += `<button class="nav-item ${activeKind === '__fav' ? 'active' : ''}" data-kind="__fav">
      <span class="ic">${icon('star')}</span>
      <span class="nl">收藏</span>
      <span class="count">${counts.favorite}</span>
    </button>`;

    el.nav.innerHTML = html;
  }

  function renderYears() {
    if (!state.facets || !state.facets.years.length) {
      el.years.innerHTML = '';
      return;
    }

    let html = '<div class="side-title">时间</div>';
    for (const y of state.facets.years) {
      const active = state.year === y.year;
      html += `<button class="year-row ${active ? 'active' : ''}" data-year="${y.year}">
        <span>${y.year} 年</span><span class="count">${y.count}</span>
      </button>`;
      if (active) {
        html += '<div class="month-chips">';
        for (const m of y.months) {
          const mActive = state.month === m.month;
          html += `<button class="month-chip ${mActive ? 'active' : ''}" data-month="${m.month}">${m.month}月 <span>${m.count}</span></button>`;
        }
        html += '</div>';
      }
    }
    el.years.innerHTML = html;
  }

  function renderTags() {
    if (!state.facets || !state.facets.tags.length) {
      el.tags.innerHTML = '';
      return;
    }
    const tags = state.facets.tags.slice(0, 18);
    if (state.tag && !tags.some((t) => t.name === state.tag)) {
      tags.unshift({ name: state.tag, count: 1 });
    }
    let html = '<div class="side-title">标签</div><div class="tag-cloud">';
    for (const t of tags) {
      html += `<button class="tag-chip ${state.tag === t.name ? 'active' : ''}" data-tag="${esc(t.name)}">${esc(t.name)}</button>`;
    }
    html += '</div>';
    el.tags.innerHTML = html;
  }

  function renderGrid() {
    el.grid.innerHTML = state.items.map(cardHTML).join('');
    const filtered = hasFilters();
    el.empty.hidden = state.items.length > 0;
    if (!state.items.length) {
      el.emptyTitle.textContent = filtered ? '没有找到匹配的素材' : '这里还没有素材';
      el.emptyText.textContent = filtered
        ? '试试放宽筛选条件，或清除筛选后再看看。'
        : '拖拽文件到页面任意位置，或点击右上角「上传素材」，开始建立你的媒体仓库。也可以把文件拷进左侧「待分类区」，再点「一键分类」。';
    }
  }

  function pageButton(p, active) {
    return `<button class="page-btn ${active ? 'active' : ''}" data-page="${p}" ${active ? 'aria-current="page"' : ''}>${p}</button>`;
  }

  function renderPagination() {
    const totalPages = Math.max(1, Math.ceil(state.total / state.pageSize));
    if (totalPages <= 1 || !state.total) {
      el.pagination.hidden = true;
      el.pagination.innerHTML = '';
      return;
    }
    const cur = state.page;
    const nums = [];
    for (let p = Math.max(1, cur - 2); p <= Math.min(totalPages, cur + 2); p++) nums.push(p);

    let html = `<button class="page-btn nav" data-page="${cur - 1}" ${cur <= 1 ? 'disabled' : ''}>上一页</button>`;
    if (nums[0] > 1) {
      html += pageButton(1, false);
      if (nums[0] > 2) html += '<span class="page-gap">…</span>';
    }
    for (const p of nums) html += pageButton(p, p === cur);
    const last = nums[nums.length - 1];
    if (last < totalPages) {
      if (last < totalPages - 1) html += '<span class="page-gap">…</span>';
      html += pageButton(totalPages, false);
    }
    html += `<button class="page-btn nav" data-page="${cur + 1}" ${cur >= totalPages ? 'disabled' : ''}>下一页</button>`;
    html += `<span class="page-info">第 ${cur} / ${totalPages} 页 · 共 ${state.total} 个</span>`;

    el.pagination.hidden = false;
    el.pagination.innerHTML = html;
  }

  function goPage(page) {
    const totalPages = Math.max(1, Math.ceil(state.total / state.pageSize));
    const target = Math.min(totalPages, Math.max(1, Number(page) || 1));
    if (target === state.page && state.items.length) return;
    loadAssets(target);
  }

  function hasFilters() {
    return state.kind !== 'all' || state.favorite || !!state.year || !!state.month || !!state.tag || !!state.q;
  }

  function updateHead() {
    let title = state.favorite ? '收藏' : (KIND_LABEL[state.kind] || '全部素材');
    el.pageTitle.textContent = title;

    const parts = [];
    if (state.year) parts.push(`${state.year} 年`);
    if (state.month) parts.push(`${state.month} 月`);
    if (state.tag) parts.push(`标签「${state.tag}」`);
    if (state.q) parts.push(`搜索「${state.q}」`);

    let html = '';
    if (parts.length) html += `<span>${esc(parts.join(' · '))}</span>`;
    html += `<span>共 ${state.total} 个素材</span>`;
    if (state.facets && state.facets.totalSize) {
      html += `<span>仓库共 ${fmtSize(state.facets.totalSize)}</span>`;
    }
    if (hasFilters()) html += '<button class="clear-btn" data-clear="1">清除筛选</button>';
    el.pageSub.innerHTML = html;
  }

  function thumbHTML(a) {
    switch (a.kind) {
      case 'photo':
        return `<div class="thumb-fallback">${icon('photo')}</div>
          <img class="thumb-img" loading="lazy" decoding="async" src="/api/thumb/${a.id}?v=1" alt="">`;
      case 'video':
        return `<div class="thumb-fallback is-video">${icon('video')}</div>
          <img class="thumb-img" loading="lazy" decoding="async" data-poster="${a.id}" src="/api/poster/${a.id}" alt="">
          <span class="play-badge"></span>`;
      case 'audio':
        return `<div class="audio-art">${icon('audio')}</div>`;
      case 'doc':
        return `<div class="doc-art">${icon('doc')}<span class="ext">${esc((a.ext || 'FILE').toUpperCase())}</span></div>`;
      default:
        return `<div class="doc-art">${icon('other')}<span class="ext">${esc((a.ext || 'FILE').toUpperCase())}</span></div>`;
    }
  }

  function cardHTML(a) {
    const tags = (a.tags || []).slice(0, 3).map((t) => `<span class="mini-tag">${esc(t)}</span>`).join('');
    return `<article class="card ${a.favorite ? 'is-fav' : ''}" data-id="${a.id}" title="${esc(a.name)}">
      <div class="thumb kind-${esc(a.kind)}">
        ${thumbHTML(a)}
        <span class="kind-pill">${KIND_LABEL[a.kind] || '其他'}</span>
        <button class="star-btn ${a.favorite ? 'on' : ''}" data-act="star" title="${a.favorite ? '取消收藏' : '收藏'}">${icon('star')}</button>
      </div>
      <div class="card-meta">
        <div class="card-name">${esc(a.name)}</div>
        <div class="card-sub"><span>${esc(fmtShortDate(a.takenAt))}</span><span class="dot">·</span><span>${fmtSize(a.size)}</span></div>
        ${tags ? `<div class="card-tags">${tags}</div>` : ''}
      </div>
    </article>`;
  }

  function replaceCard(asset) {
    const old = el.grid.querySelector(`.card[data-id="${asset.id}"]`);
    if (!old) return;
    const holder = document.createElement('div');
    holder.innerHTML = cardHTML(asset).trim();
    old.replaceWith(holder.firstElementChild);
  }

  /* ---------------- data loading ---------------- */

  async function refreshFacets() {
    try {
      state.facets = await api('/api/facets');
      renderNav();
      renderYears();
      renderTags();
      updateHead();
    } catch (err) {
      toast('无法读取素材统计：' + err.message, 'err');
    }
  }

  async function loadAssets(page = 1) {
    const seq = ++state.seq;
    const target = Math.max(1, Number(page) || 1);

    const params = new URLSearchParams();
    if (state.kind !== 'all') params.set('kind', state.kind);
    if (state.favorite) params.set('favorite', '1');
    if (state.year) params.set('year', String(state.year));
    if (state.month) params.set('month', String(state.month));
    if (state.tag) params.set('tag', state.tag);
    if (state.q) params.set('q', state.q);
    params.set('sort', state.sort);
    params.set('page', String(target));
    params.set('pageSize', String(state.pageSize));

    state.loading = true;
    el.grid.classList.add('loading');

    try {
      const data = await api('/api/assets?' + params.toString());
      if (seq !== state.seq) return;
      if (!data.items.length && data.page > 1 && data.total > 0) {
        return loadAssets(Math.ceil(data.total / state.pageSize));
      }
      state.items = data.items;
      state.page = data.page;
      state.total = data.total;
      renderGrid();
      renderPagination();
      updateHead();
      if (target !== 1) el.content.scrollTo({ top: 0, behavior: 'auto' });
    } catch (err) {
      if (seq === state.seq) toast('加载失败：' + err.message, 'err');
    } finally {
      if (seq === state.seq) {
        state.loading = false;
        el.grid.classList.remove('loading');
      }
    }
  }

  /* ---------------- 视频首帧 ---------------- */

  // 服务端不做视频解码：卡片上的首帧图缺失时，让浏览器把视频读到 0.1s 处画到 canvas 再回传缓存
  const POSTER_LONGEST_EDGE = 640;
  const POSTER_CONCURRENCY = 3;
  const posterTried = new Set();
  const posterQueue = [];
  let posterBusy = 0;

  function posterURL(asset) {
    return `/api/poster/${asset.id}?v=${asset.hash}`;
  }

  function requestPoster(id) {
    const asset = state.items.find((i) => i.id === id);
    if (!asset || posterTried.has(id)) return;
    posterTried.add(id);
    posterQueue.push(asset);
    pumpPosters();
  }

  function pumpPosters() {
    while (posterBusy < POSTER_CONCURRENCY && posterQueue.length) {
      const asset = posterQueue.shift();
      posterBusy++;
      capturePoster(asset)
        .then((blob) => (blob ? uploadPoster(asset, blob) : null))
        .catch(() => {})
        .finally(() => {
          posterBusy--;
          pumpPosters();
        });
    }
  }

  function capturePoster(asset) {
    return new Promise((resolve) => {
      const video = document.createElement('video');
      let settled = false;
      let timer = null;

      const finish = (blob) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeAttribute('src');
        video.load();
        resolve(blob || null);
      };

      const grab = () => {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) return finish(null);
        const k = Math.min(1, POSTER_LONGEST_EDGE / Math.max(vw, vh));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vw * k));
        canvas.height = Math.max(1, Math.round(vh * k));
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        if (!canvas.toBlob) return finish(null);
        canvas.toBlob((blob) => finish(blob), 'image/jpeg', 0.72);
      };

      timer = setTimeout(() => finish(null), 20000);
      video.muted = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.addEventListener('loadeddata', () => {
        if (video.currentTime >= 0.05) grab();
        else video.currentTime = 0.05;
      });
      video.addEventListener('seeked', grab);
      video.addEventListener('error', () => finish(null));
      video.src = asset.url + '#t=0.1';
    });
  }

  async function uploadPoster(asset, blob) {
    const res = await fetch(`/api/poster/${asset.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob,
    });
    if (!res.ok) return;
    const url = posterURL(asset);
    const img = el.grid.querySelector(`.thumb-img[data-poster="${asset.id}"]`);
    if (img) img.src = url;
    const player = state.current && state.current.id === asset.id ? el.preview.querySelector('video') : null;
    if (player) player.poster = url;
  }

  /* ---------------- modal ---------------- */

  function openModal(asset) {
    state.current = asset;
    el.modalTitle.textContent = asset.name;
    el.modalTitle.title = asset.relPath;
    el.btnFav.classList.toggle('on', asset.favorite);
    el.btnFav.title = asset.favorite ? '取消收藏' : '收藏';
    renderPreview(asset);
    renderMeta(asset);
    renderTagChips();
    el.modal.hidden = false;
  }

  function closeModal() {
    el.modal.hidden = true;
    el.preview.innerHTML = '';
    state.current = null;
  }

  function renderPreview(a) {
    const ext = (a.ext || '').toLowerCase();
    zoomCtl = null;

    if (a.kind === 'photo') {
      el.preview.innerHTML = `<div class="zoom-stage"><img class="zoom-img" src="/api/preview/${a.id}?v=1" alt="${esc(a.name)}"></div>
        <div class="zoom-bar">
          <button class="zoom-btn" data-zoom="out" title="缩小（-）">−</button>
          <button class="zoom-btn readout" data-zoom="reset" title="回到适应窗口（0）">100%</button>
          <button class="zoom-btn" data-zoom="in" title="放大（+）">+</button>
          <button class="zoom-btn hint" data-zoom="actual" title="按原图像素显示">1:1</button>
        </div>`;
      const img = el.preview.querySelector('.zoom-img');
      if (img) {
        img.addEventListener('error', () => {
          if (state.current && state.current.id === a.id) renderDocPlaceholder(a);
        });
        bindZoom(img, el.preview.querySelector('.zoom-bar'));
      }
      return;
    }
    if (a.kind === 'video') {
      el.preview.innerHTML = `<video src="${esc(a.url)}" poster="${esc(posterURL(a))}" controls playsinline preload="metadata"></video>`;
      return;
    }
    if (a.kind === 'audio') {
      el.preview.innerHTML = `<div class="audio-box">
        <div class="audio-cover">${icon('audio')}</div>
        <audio src="${esc(a.url)}" controls preload="metadata"></audio>
      </div>`;
      return;
    }
    if (ext === 'pdf') {
      el.preview.innerHTML = `<iframe src="${esc(a.url)}" title="${esc(a.name)}"></iframe>`;
      return;
    }
    if (TEXT_EXTS.includes(ext)) {
      el.preview.innerHTML = '<pre>加载中…</pre>';
      const id = a.id;
      fetch(a.url)
        .then((r) => r.text())
        .then((text) => {
          if (!state.current || state.current.id !== id) return;
          const pre = el.preview.querySelector('pre');
          if (pre) pre.textContent = text.slice(0, 200000);
        })
        .catch(() => {
          if (!state.current || state.current.id !== id) return;
          renderDocPlaceholder(a);
        });
      return;
    }
    renderDocPlaceholder(a);
  }

  function renderDocPlaceholder(a) {
    zoomCtl = null;
    el.preview.innerHTML = `<div class="doc-box">
      ${icon('doc')}
      <span class="doc-ext">${esc((a.ext || 'FILE').toUpperCase())}</span>
      <a href="${esc(a.url)}" download="${esc(a.name)}">下载 / 打开文件</a>
    </div>`;
  }

  /* ---------------- 照片缩放 ---------------- */

  const ZOOM_MIN = 1;
  let zoomCtl = null;

  function bindZoom(img, bar) {
    const stage = img.parentElement;
    const readout = bar ? bar.querySelector('[data-zoom="reset"]') : null;
    const view = { scale: ZOOM_MIN, x: 0, y: 0 };
    let drag = null;

    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    // 上限按原图与适应窗口的比例算，保证 1:1 可达；小图至少能放大到 4 倍
    const pixelRatio = () => (img.naturalWidth || 0) / Math.max(1, img.offsetWidth) || 1;
    const ceiling = () => clamp(pixelRatio(), 4, 16);

    function apply() {
      img.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`;
      const zoomed = view.scale > 1.001;
      img.classList.toggle('is-zoomed', zoomed);
      stage.classList.toggle('is-zoomed', zoomed);
      if (readout) readout.textContent = Math.round(view.scale * 100) + '%';
    }

    function clampOffset() {
      const maxX = Math.max(0, (img.offsetWidth * view.scale - stage.clientWidth) / 2);
      const maxY = Math.max(0, (img.offsetHeight * view.scale - stage.clientHeight) / 2);
      view.x = clamp(view.x, -maxX, maxX);
      view.y = clamp(view.y, -maxY, maxY);
    }

    // 以相对舞台中心的屏幕坐标为锚点缩放，缩放时该点下的画面不动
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

    function anchorOf(e) {
      const rect = stage.getBoundingClientRect();
      return { x: e.clientX - (rect.left + rect.width / 2), y: e.clientY - (rect.top + rect.height / 2) };
    }

    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = anchorOf(e);
      setScale(view.scale * Math.exp(-e.deltaY * 0.0016), p.x, p.y);
    }, { passive: false });

    stage.addEventListener('dblclick', (e) => {
      if (view.scale > ZOOM_MIN) setScale(ZOOM_MIN, 0, 0);
      else {
        const p = anchorOf(e);
        setScale(2.5, p.x, p.y);
      }
    });

    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || view.scale <= ZOOM_MIN) return;
      drag = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y };
      stage.classList.add('is-dragging');
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag) return;
      view.x = drag.ox + (e.clientX - drag.x);
      view.y = drag.oy + (e.clientY - drag.y);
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

    if (bar) {
      bar.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-zoom]');
        if (!btn) return;
        const act = btn.dataset.zoom;
        if (act === 'in') setScale(view.scale * 1.5, 0, 0);
        else if (act === 'out') setScale(view.scale / 1.5, 0, 0);
        else if (act === 'reset') setScale(ZOOM_MIN, 0, 0);
        else if (act === 'actual') setScale(Math.max(ZOOM_MIN, pixelRatio()), 0, 0);
      });
    }

    apply();
    zoomCtl = {
      step: (dir) => setScale(view.scale * (dir > 0 ? 1.5 : 1 / 1.5), 0, 0),
      reset: () => setScale(ZOOM_MIN, 0, 0),
    };
  }

  function renderMeta(a) {
    const rows = [
      ['类型', KIND_LABEL[a.kind] || a.kind],
      ['格式', a.ext ? a.ext.toUpperCase() : (a.mime || '—')],
      ['大小', fmtSize(a.size)],
      ['拍摄时间', a.takenAt ? `${a.takenAt}（${SOURCE_LABEL[a.takenSource] || '未知'}）` : '未知'],
      ['分辨率', a.width && a.height ? `${a.width} × ${a.height}` : '—'],
      ['相机', a.camera || '—'],
      ['入库时间', a.createdAt || '—'],
      ['存放路径', a.relPath],
    ];
    el.metaTable.innerHTML = rows
      .map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`)
      .join('');
  }

  function renderTagChips() {
    const a = state.current;
    if (!a) return;
    if (!a.tags || !a.tags.length) {
      el.tagChips.innerHTML = '<span style="color:var(--faint);font-size:11.5px">暂无标签，可在下方添加</span>';
      return;
    }
    el.tagChips.innerHTML = a.tags
      .map((t) => `<span class="tag-edit-chip">${esc(t)}<button data-tag-remove="${esc(t)}" title="移除">✕</button></span>`)
      .join('');
  }

  function applyAssetUpdate(asset) {
    state.current = asset;
    const idx = state.items.findIndex((i) => i.id === asset.id);
    if (idx >= 0) state.items[idx] = asset;
    replaceCard(asset);

    if (!el.modal.hidden) {
      el.btnFav.classList.toggle('on', asset.favorite);
      el.btnFav.title = asset.favorite ? '取消收藏' : '收藏';
      renderTagChips();
    }
    refreshFacets();
  }

  async function patchAsset(asset, patch) {
    try {
      const updated = await api(`/api/assets/${asset.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      applyAssetUpdate(updated);
      return updated;
    } catch (err) {
      toast('保存失败：' + err.message, 'err');
      return null;
    }
  }

  async function saveTags(tags) {
    const a = state.current;
    if (!a) return;
    await patchAsset(a, { tags });
  }

  function addTagFromInput() {
    const a = state.current;
    if (!a) return;
    const value = el.tagInput.value.trim().replace(/[,，]/g, '');
    if (!value) return;
    if ((a.tags || []).includes(value)) {
      el.tagInput.value = '';
      return;
    }
    el.tagInput.value = '';
    saveTags([...(a.tags || []), value]);
  }

  /* ---------------- upload ---------------- */

  function addUploadRow(name) {
    const row = document.createElement('div');
    row.className = 'up-row';
    row.innerHTML = `<div class="up-top"><span class="up-name"></span><span class="up-status">等待上传</span></div>
      <div class="up-bar"><div class="up-fill"></div></div>`;
    row.querySelector('.up-name').textContent = name;
    row.querySelector('.up-name').title = name;
    el.upList.appendChild(row);
    el.upList.scrollTop = el.upList.scrollHeight;
    return row;
  }

  function setRowProgress(row, pct) {
    const fill = row.querySelector('.up-fill');
    if (fill) fill.style.width = Math.min(99, pct) + '%';
  }

  function setRowStatus(row, text, cls, title) {
    const status = row.querySelector('.up-status');
    status.textContent = text;
    status.className = 'up-status' + (cls ? ' ' + cls : '');
    status.title = title || text;
    if (cls) {
      row.classList.add('done');
      const fill = row.querySelector('.up-fill');
      if (fill) fill.style.width = '100%';
    }
  }

  function uploadOne(file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress((e.loaded / e.total) * 100);
      };
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status < 200 || xhr.status >= 300) {
            reject(new Error(data.error || `上传失败 (${xhr.status})`));
            return;
          }
          resolve((data.results && data.results[0]) || { status: 'error', message: '服务端未返回结果' });
        } catch (err) {
          reject(new Error('响应解析失败'));
        }
      };
      xhr.onerror = () => reject(new Error('网络错误'));
      const form = new FormData();
      form.append('files', file);
      xhr.send(form);
    });
  }

  async function uploadFiles(files) {
    if (state.uploading || !files.length) return;
    state.uploading = true;
    el.uploader.hidden = false;
    el.upList.innerHTML = '';
    el.upFoot.textContent = '正在上传…';

    let nNew = 0;
    let nDup = 0;
    let nErr = 0;

    for (const file of files) {
      const row = addUploadRow(file.name);
      setRowStatus(row, '上传中…');
      try {
        const result = await uploadOne(file, (pct) => setRowProgress(row, pct));
        if (result.status === 'new') {
          nNew++;
          setRowStatus(row, `已入库 · ${result.asset.relPath}`, 'ok', result.asset.relPath);
        } else if (result.status === 'duplicate') {
          nDup++;
          setRowStatus(row, '仓库中已存在相同文件', 'dup');
        } else {
          nErr++;
          setRowStatus(row, result.message || '上传失败', 'err');
        }
      } catch (err) {
        nErr++;
        setRowStatus(row, err.message || '上传失败', 'err');
      }
    }

    state.uploading = false;
    el.upFoot.textContent = `本次完成：新增 ${nNew} · 重复 ${nDup} · 失败 ${nErr}`;
    toast(`上传完成：新增 ${nNew}，重复 ${nDup}，失败 ${nErr}`, nErr ? 'err' : 'ok');

    await refreshFacets();
    await loadAssets(1);
    pollIndexStatus();
  }

  /* ---------------- actions ---------------- */

  async function toggleFavorite(asset) {
    return patchAsset(asset, { favorite: !asset.favorite });
  }

  async function deleteAsset(asset) {
    if (!window.confirm(`确定删除「${asset.name}」？\n文件将从媒体仓库中永久删除。`)) return;
    try {
      await api(`/api/assets/${asset.id}`, { method: 'DELETE' });
      closeModal();
      toast('已删除', 'ok');
      await refreshFacets();
      await loadAssets(state.page || 1);
      pollIndexStatus();
    } catch (err) {
      toast('删除失败：' + err.message, 'err');
    }
  }

  async function revealAsset(asset) {
    try {
      await api(`/api/assets/${asset.id}/reveal`, { method: 'POST' });
      toast('已在资源管理器中定位');
    } catch (err) {
      toast('无法打开文件夹：' + err.message, 'err');
    }
  }

  function downloadAsset(asset) {
    const a = document.createElement('a');
    a.href = asset.url;
    a.download = asset.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function syncLibrary() {
    el.btnSync.disabled = true;
    el.btnSync.textContent = '同步中…';
    try {
      const result = await api('/api/rescan', { method: 'POST' });
      toast(`同步完成：新增 ${result.added}，移除 ${result.removed}，共扫描 ${result.scanned} 个文件`, 'ok');
      await refreshFacets();
      await loadAssets(1);
      pollIndexStatus();
    } catch (err) {
      toast('同步失败：' + err.message, 'err');
    } finally {
      el.btnSync.disabled = false;
      el.btnSync.textContent = '同步磁盘';
    }
  }

  function resetFilters() {
    state.kind = 'all';
    state.favorite = false;
    state.year = null;
    state.month = null;
    state.tag = null;
    state.q = '';
    el.search.value = '';
    renderNav();
    renderYears();
    renderTags();
    loadAssets(1);
  }

  function applyFilterChange() {
    renderNav();
    renderYears();
    renderTags();
    loadAssets(1);
  }

  /* ---------------- local index ---------------- */

  let indexPollTimer = null;
  let indexWasRunning = false;

  function renderIndexStatus(s) {
    const total = s.total || 0;
    const indexed = s.indexed || 0;
    const pct = total ? Math.min(100, Math.round((indexed / total) * 100)) : 0;
    el.indexFill.style.width = pct + '%';
    if (!total) {
      el.indexText.textContent = '暂无素材';
      el.btnIndex.disabled = true;
      el.btnIndex.textContent = '建立索引';
      return;
    }
    if (s.running) {
      el.indexText.textContent = `正在建立索引 ${indexed} / ${total}`;
      el.btnIndex.disabled = true;
      el.btnIndex.textContent = '索引中…';
    } else if (s.pending > 0) {
      el.indexText.textContent = `已索引 ${indexed} / ${total}`;
      el.btnIndex.disabled = false;
      el.btnIndex.textContent = '建立索引';
    } else if (s.failed > 0) {
      el.indexText.textContent = `索引完成 · ${total} 项（${s.failed} 个无法生成缩略图）`;
      el.btnIndex.disabled = false;
      el.btnIndex.textContent = '重试失败项';
    } else {
      el.indexText.textContent = `索引已就绪 · ${total} 项`;
      el.btnIndex.disabled = true;
      el.btnIndex.textContent = '已建立';
    }
  }

  async function pollIndexStatus() {
    clearTimeout(indexPollTimer);
    try {
      const s = await api('/api/index/status');
      const justFinished = indexWasRunning && !s.running;
      indexWasRunning = !!s.running;
      state.index = s;
      renderIndexStatus(s);
      if (justFinished) {
        toast(s.failed ? `索引完成，${s.failed} 个文件无法生成缩略图` : '索引完成，缩略图已就绪', s.failed ? 'err' : 'ok');
        loadAssets(state.page || 1);
      }
      if (s.running) indexPollTimer = setTimeout(pollIndexStatus, 1200);
    } catch {
      indexPollTimer = setTimeout(pollIndexStatus, 6000);
    }
  }

  async function startIndex() {
    try {
      const s = await api('/api/index', { method: 'POST' });
      state.index = s;
      indexWasRunning = !!s.running;
      renderIndexStatus(s);
      if (s.running) pollIndexStatus();
      else toast('索引已是最新状态', 'ok');
    } catch (err) {
      toast('无法建立索引：' + err.message, 'err');
    }
  }

  /* ---------------- inbox (待分类区) ---------------- */

  let inboxTimer = null;
  let inboxWasRunning = false;

  function fmtCount(n) {
    return `<span class="num">${n}</span>`;
  }

  function shortName(s, max) {
    const text = String(s || '');
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
  }

  function summaryText(sm) {
    if (!sm) return '分类完成';
    const parts = [];
    if (sm.added) parts.push(`新增 ${sm.added}`);
    if (sm.duplicate) parts.push(`重复清理 ${sm.duplicate}`);
    if (sm.empty) parts.push(`空文件跳过 ${sm.empty}`);
    if (sm.failed) parts.push(`失败 ${sm.failed}`);
    if (sm.error) parts.push(sm.error);
    return parts.length ? parts.join(' · ') : '待分类区里没有文件';
  }

  function renderInboxMeta(s) {
    if (s.running) {
      const cur = s.current ? ` · ${esc(shortName(s.current, 22))}` : '';
      return `正在分类 ${fmtCount(s.done)} / ${s.total}${cur}`;
    }
    if (typeof s.count !== 'number') return '检查中…';
    if (!s.exists) return '<span class="bad">待分类区目录不存在，点「更改位置」重设</span>';
    if (s.count) {
      const capped = s.capped ? '+' : '';
      return `${fmtCount(s.count + capped)} 个文件待分类 · ${fmtSize(s.totalSize)}`;
    }
    const sm = s.summary;
    if (sm && (sm.added || sm.duplicate || sm.failed)) {
      const warn = sm.failed ? ` <span class="warn">（${sm.failed} 个留在原地）</span>` : '';
      return `已清空 · ${esc(summaryText(sm))}${warn}`;
    }
    return '暂无待分类文件，把媒体文件拷进来即可';
  }

  function renderInboxFiles(s) {
    const items = s.items || [];
    if (!items.length) {
      el.inboxFiles.innerHTML = '<li class="muted">没有待分类的文件</li>';
      return;
    }
    let html = items
      .slice(0, 60)
      .map((it) => `<li title="${esc(it.rel)}"><span class="fn">${esc(it.name)}</span><span class="fs">${fmtSize(it.size)}</span></li>`)
      .join('');
    const rest = (s.count || 0) - items.length;
    if (rest > 0) html += `<li class="muted">另有 ${rest} 个文件未显示</li>`;
    el.inboxFiles.innerHTML = html;
  }

  function renderInbox(s) {
    if (!s) return;
    const busy = !!s.running;
    const pending = typeof s.count === 'number' ? s.count : 0;

    state.inbox = s;
    el.inboxPanel.classList.toggle('has-files', pending > 0 && !busy);
    el.inboxPanel.classList.toggle('is-busy', busy);
    el.inboxPathText.textContent = s.path || '';
    el.btnInboxOpen.title = s.path ? `在资源管理器中打开：${s.path}` : '';
    el.inboxMeta.innerHTML = renderInboxMeta(s);

    el.btnClassify.disabled = busy || !pending;
    el.btnClassify.textContent = busy ? '分类中…' : '一键分类';

    el.inboxBar.hidden = !busy || !s.total;
    const pct = busy && s.total ? Math.min(100, Math.round((s.done / s.total) * 100)) : 0;
    el.inboxFill.style.width = pct + '%';

    if (!el.inboxFiles.hidden) renderInboxFiles(s);
  }

  async function fetchInbox() {
    clearTimeout(inboxTimer);
    try {
      const s = await api('/api/inbox');
      const justFinished = inboxWasRunning && !s.running;
      inboxWasRunning = !!s.running;
      renderInbox(s);
      if (justFinished) onInboxClassified(s.summary);
    } catch {
      el.inboxMeta.innerHTML = '<span class="bad">无法读取待分类区</span>';
    }
    inboxTimer = setTimeout(fetchInbox, inboxWasRunning ? 900 : 15000);
  }

  async function onInboxClassified(summary) {
    toast('待分类区：' + summaryText(summary), summary && summary.failed ? 'err' : 'ok');
    await refreshFacets();
    await loadAssets(state.page || 1);
    pollIndexStatus();
  }

  async function classifyInbox() {
    if (state.inbox && state.inbox.running) return;
    el.btnClassify.disabled = true;
    el.btnClassify.textContent = '准备中…';
    try {
      await api('/api/inbox/classify', { method: 'POST' });
      inboxWasRunning = true;
      renderInbox({ ...(state.inbox || {}), running: true, done: 0, total: (state.inbox && state.inbox.count) || 0, current: null });
      fetchInbox();
    } catch (err) {
      toast('无法开始分类：' + err.message, 'err');
      renderInbox(state.inbox || {});
    }
  }

  async function openInboxFolder() {
    try {
      await api('/api/inbox/open', { method: 'POST' });
      toast('已打开待分类区文件夹');
    } catch (err) {
      toast('无法打开文件夹：' + err.message, 'err');
    }
  }

  async function toggleInboxFiles() {
    el.inboxFiles.hidden = !el.inboxFiles.hidden;
    el.btnInboxFiles.textContent = el.inboxFiles.hidden ? '文件列表' : '收起列表';
    if (!el.inboxFiles.hidden) await fetchInbox();
  }

  /* ---------------- repo location ---------------- */

  function showRepoError(message) {
    el.repoError.textContent = message;
    el.repoError.hidden = false;
  }

  function hideRepoError() {
    el.repoError.hidden = true;
  }

  let locationTarget = 'repo';

  const REPO_HINT = '素材会按「类型 / 年 / 月」存放到这个文件夹。切换位置后，新上传的素材会保存到新地址。';
  const INBOX_HINT =
    '把待整理的媒体文件拷进这个文件夹（可以有子文件夹），回到网页点「一键分类」就会自动归档入库并清空。内容重复的文件会被清理，读取失败的文件保留在原地。';

  function openLocationModal(target) {
    locationTarget = target;
    const isRepo = target === 'repo';
    const total = (state.facets && state.facets.total) || 0;

    el.locationTitle.textContent = isRepo ? '资料库位置' : '待分类区位置';
    el.locationHint.textContent = isRepo ? REPO_HINT : INBOX_HINT;
    el.repoMigrateRow.hidden = !isRepo || total === 0;
    el.repoMigrate.checked = true;
    el.repoMigrateText.textContent = isRepo && total ? `把现有 ${total} 个素材一起迁移到新位置` : '';
    el.repoPathInput.value = isRepo
      ? (state.env && state.env.mediaRoot) || ''
      : (state.inbox && state.inbox.path) || (state.env && state.env.inboxPath) || '';
    el.repoPathInput.placeholder = isRepo ? '例如 D:\\MediaLibrary' : '例如 D:\\待分类区';
    hideRepoError();
    hideFolderBrowser();
    el.repoModal.hidden = false;
    el.repoPathInput.focus();
  }

  function openRepoModal() {
    openLocationModal('repo');
  }

  function closeRepoModal() {
    el.repoModal.hidden = true;
    hideFolderBrowser();
    hideRepoError();
  }

  const fb = { path: null, parent: null, drives: [] };

  function isAbsPath(p) {
    return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/');
  }

  function hideFolderBrowser() {
    el.folderBrowser.hidden = true;
  }

  function toggleFolderBrowser() {
    if (el.folderBrowser.hidden) {
      el.folderBrowser.hidden = false;
      const start = el.repoPathInput.value.trim();
      loadFs(isAbsPath(start) ? start : '');
    } else {
      hideFolderBrowser();
    }
  }

  async function loadFs(p) {
    el.fbList.innerHTML = '<div class="fb-empty">加载中…</div>';
    try {
      const data = await api('/api/fs' + (p ? '?path=' + encodeURIComponent(p) : ''));
      fb.path = data.path;
      fb.parent = data.parent;
      fb.drives = data.drives || [];
      renderFolderBrowser(data);
    } catch (err) {
      if (p) {
        await loadFs('');
        return;
      }
      fb.path = null;
      fb.parent = null;
      el.fbPath.textContent = '我的电脑';
      el.fbUp.disabled = true;
      el.fbChoose.disabled = true;
      el.fbList.innerHTML = `<div class="fb-empty">${esc(err.message)}</div>`;
    }
  }

  function renderFolderBrowser(data) {
    el.fbPath.textContent = data.path || '我的电脑';
    el.fbPath.title = data.path || '';
    el.fbUp.disabled = !data.parent;
    el.fbChoose.disabled = !data.path;

    el.fbDrives.innerHTML = (data.drives || [])
      .map((d) => `<button class="fb-drive" data-drive="${esc(d.path)}">${esc(d.name)}</button>`)
      .join('');

    const rows = [];
    if (data.parent) {
      rows.push(`<button class="fb-row fb-up-row" data-path="${esc(data.parent)}">${icon('folder')}<span>返回上一级</span></button>`);
    }
    if (data.path && !data.dirs.length) {
      rows.push('<div class="fb-empty">此目录没有子文件夹</div>');
    }
    for (const d of data.dirs) {
      rows.push(`<button class="fb-row" data-path="${esc(d.path)}">${icon('folder')}<span>${esc(d.name)}</span></button>`);
    }
    if (!data.path) {
      rows.unshift('<div class="fb-empty">选择一个磁盘开始浏览</div>');
    }
    el.fbList.innerHTML = rows.join('');
  }

  function chooseFolder() {
    if (!fb.path) return;
    el.repoPathInput.value = fb.path;
    hideFolderBrowser();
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
      toast('文件夹已创建', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  async function applyInboxLocation(rawPath) {
    el.btnRepoApply.disabled = true;
    el.btnRepoApply.textContent = '正在应用…';
    try {
      const data = await api('/api/settings/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: rawPath }),
      });
      closeRepoModal();
      await fetchInbox();
      if (data.leftover) {
        toast(`待分类区已切换，旧位置仍有 ${data.leftover} 个文件未处理`, 'err');
      } else {
        toast('待分类区位置已更新', 'ok');
      }
    } catch (err) {
      showRepoError(err.message);
    } finally {
      el.btnRepoApply.disabled = false;
      el.btnRepoApply.textContent = '应用';
    }
  }

  async function applyRepoLocation() {
    const path = el.repoPathInput.value.trim();
    if (!path) {
      showRepoError(locationTarget === 'inbox' ? '请填写待分类区路径' : '请填写资料库路径');
      return;
    }
    if (locationTarget === 'inbox') return applyInboxLocation(path);
    el.btnRepoApply.disabled = true;
    el.btnRepoApply.textContent = '正在应用…';
    hideRepoError();
    try {
      const total = (state.facets && state.facets.total) || 0;
      const data = await api('/api/settings/repo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, migrate: total > 0 ? el.repoMigrate.checked : true }),
      });
      state.env = { ...(state.env || {}), mediaRoot: data.mediaRoot };
      el.repoPath.textContent = data.mediaRoot;
      el.repoPath.title = `媒体仓库目录：${data.mediaRoot}`;
      closeRepoModal();
      if (data.failed) {
        toast(`已切换资料库，但有 ${data.failed} 个文件迁移失败`, 'err');
      } else if (data.migrated) {
        toast(`已切换资料库，迁移 ${data.migrated} 个素材`, 'ok');
      } else {
        toast('资料库位置已更新', 'ok');
      }
      await refreshFacets();
      await loadAssets(1);
    } catch (err) {
      showRepoError(err.message);
    } finally {
      el.btnRepoApply.disabled = false;
      el.btnRepoApply.textContent = '应用';
    }
  }

  /* ---------------- events ---------------- */

  function bind() {
    el.searchIcon.innerHTML = icon('search');
    el.btnUpload.innerHTML = `${icon('plus')}<span>上传素材</span>`;
    el.btnFav.innerHTML = icon('star');
    el.btnReveal.innerHTML = icon('folder');
    el.btnDownload.innerHTML = icon('download');
    el.btnDelete.innerHTML = icon('trash');

    el.nav.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-kind]');
      if (!btn) return;
      const kind = btn.dataset.kind;
      if (kind === '__fav') {
        state.favorite = true;
        state.kind = 'all';
      } else {
        state.favorite = false;
        state.kind = kind;
      }
      state.year = null;
      state.month = null;
      state.tag = null;
      applyFilterChange();
    });

    el.years.addEventListener('click', (e) => {
      const yearBtn = e.target.closest('[data-year]');
      const monthBtn = e.target.closest('[data-month]');
      if (monthBtn) {
        const m = Number(monthBtn.dataset.month);
        state.month = state.month === m ? null : m;
        applyFilterChange();
        return;
      }
      if (yearBtn) {
        const y = Number(yearBtn.dataset.year);
        if (state.year === y) {
          state.year = null;
          state.month = null;
        } else {
          state.year = y;
          state.month = null;
        }
        applyFilterChange();
      }
    });

    el.tags.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-tag]');
      if (!chip) return;
      const tag = chip.dataset.tag;
      state.tag = state.tag === tag ? null : tag;
      applyFilterChange();
    });

    el.pageSub.addEventListener('click', (e) => {
      if (e.target.closest('[data-clear]')) resetFilters();
    });

    el.grid.addEventListener('click', (e) => {
      const card = e.target.closest('.card');
      if (!card) return;
      const id = Number(card.dataset.id);
      const asset = state.items.find((i) => i.id === id);
      if (!asset) return;
      if (e.target.closest('[data-act="star"]')) {
        e.stopPropagation();
        toggleFavorite(asset);
        return;
      }
      openModal(asset);
    });

    el.search.addEventListener('input', debounce(() => {
      state.q = el.search.value.trim();
      loadAssets(1);
    }, 250));

    el.sort.addEventListener('change', () => {
      state.sort = el.sort.value;
      loadAssets(1);
    });

    el.pagination.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-page]');
      if (!btn || btn.disabled) return;
      goPage(Number(btn.dataset.page));
    });

    el.btnIndex.addEventListener('click', startIndex);

    el.grid.addEventListener('load', (e) => {
      const img = e.target;
      if (img && img.classList && img.classList.contains('thumb-img')) img.classList.add('ok');
    }, true);
    el.grid.addEventListener('error', (e) => {
      const img = e.target;
      if (!img || !img.classList || !img.classList.contains('thumb-img')) return;
      // 视频还没有首帧缓存：现截一张再刷新这张卡片
      if (img.dataset.poster) return requestPoster(Number(img.dataset.poster));
      img.remove();
    }, true);

    el.btnUpload.addEventListener('click', () => el.fileInput.click());
    el.fileInput.addEventListener('change', () => {
      const files = Array.from(el.fileInput.files || []);
      el.fileInput.value = '';
      uploadFiles(files);
    });

    el.btnSync.addEventListener('click', syncLibrary);
    el.uploaderClose.addEventListener('click', () => { el.uploader.hidden = true; });

    el.inboxPathIcon.innerHTML = icon('folder');
    el.btnClassify.addEventListener('click', classifyInbox);
    el.btnInboxOpen.addEventListener('click', openInboxFolder);
    el.btnInboxFiles.addEventListener('click', toggleInboxFiles);
    el.btnInboxMove.addEventListener('click', () => openLocationModal('inbox'));

    el.btnRepo.addEventListener('click', openRepoModal);
    el.btnRepoClose.addEventListener('click', closeRepoModal);
    el.btnRepoCancel.addEventListener('click', closeRepoModal);
    el.repoModal.addEventListener('click', (e) => {
      if (e.target === el.repoModal) closeRepoModal();
    });
    el.btnPickFolder.addEventListener('click', toggleFolderBrowser);
    el.fbUp.addEventListener('click', () => { if (fb.parent) loadFs(fb.parent); });
    el.fbChoose.addEventListener('click', chooseFolder);
    el.fbNew.addEventListener('click', newFolder);
    el.fbDrives.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-drive]');
      if (chip) loadFs(chip.dataset.drive);
    });
    el.fbList.addEventListener('click', (e) => {
      const row = e.target.closest('[data-path]');
      if (row) loadFs(row.dataset.path);
    });
    el.btnRepoApply.addEventListener('click', applyRepoLocation);
    el.repoPathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyRepoLocation();
      }
    });

    let dragDepth = 0;
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');

    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      el.drop.classList.add('show');
    });
    window.addEventListener('dragover', (e) => {
      if (hasFiles(e)) e.preventDefault();
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) el.drop.classList.remove('show');
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      el.drop.classList.remove('show');
      const files = Array.from(e.dataTransfer.files || []);
      if (files.length) uploadFiles(files);
    });

    el.btnClose.addEventListener('click', closeModal);
    el.modal.addEventListener('click', (e) => {
      if (e.target === el.modal) closeModal();
    });

    el.btnFav.addEventListener('click', () => {
      if (state.current) toggleFavorite(state.current);
    });
    el.btnReveal.addEventListener('click', () => {
      if (state.current) revealAsset(state.current);
    });
    el.btnDownload.addEventListener('click', () => {
      if (state.current) downloadAsset(state.current);
    });
    el.btnDelete.addEventListener('click', () => {
      if (state.current) deleteAsset(state.current);
    });

    el.tagInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addTagFromInput();
      }
    });

    el.tagChips.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tag-remove]');
      if (!btn || !state.current) return;
      const tag = btn.dataset.tagRemove;
      saveTags((state.current.tags || []).filter((t) => t !== tag));
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!el.repoModal.hidden) {
          if (!el.folderBrowser.hidden) hideFolderBrowser();
          else closeRepoModal();
          return;
        }
        if (!el.modal.hidden) closeModal();
      }
      if (e.key === '/' && el.modal.hidden && el.repoModal.hidden) {
        const tag = (e.target.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
          e.preventDefault();
          el.search.focus();
        }
      }
      if (!el.modal.hidden && zoomCtl && !e.ctrlKey && !e.metaKey) {
        const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target.tagName || '').toUpperCase());
        if (typing) return;
        if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          zoomCtl.step(1);
        } else if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          zoomCtl.step(-1);
        } else if (e.key === '0') {
          e.preventDefault();
          zoomCtl.reset();
        }
      }
    });
  }

  /* ---------------- init ---------------- */

  async function init() {
    bind();
    try {
      const env = await api('/api/env');
      state.env = env;
      el.repoPath.textContent = env.mediaRoot;
      el.repoPath.title = `媒体仓库目录：${env.mediaRoot}`;
      el.inboxPathText.textContent = env.inboxPath || '';
      el.inboxPathText.title = env.inboxPath ? `在资源管理器中打开：${env.inboxPath}` : '';
    } catch {
      el.repoPath.textContent = '无法连接服务';
      el.inboxMeta.innerHTML = '<span class="bad">无法连接服务</span>';
    }
    await refreshFacets();
    await loadAssets(1);
    pollIndexStatus();
    fetchInbox();
  }

  init();
})();
