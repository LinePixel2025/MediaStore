import { api } from './api.js';
import { state } from './store.js';
import { esc, toast } from './ui.js';
import { refreshFacets, loadAssets } from './grid.js';

const DISMISS_KEY = 'mediastore.ai.dismissed';
const MIN_KEY = 'mediastore.ai.minimized';
const refs = {};
let timer = null;
let wasRunning = false;
let kickPolls = 0;
let hideWhileRunning = false;
let dismissedSignature = null;
let renderSignature = '';
let picked = new Set();

let stageOpen = false;
let minimizing = false;
let minimizedPref = false;
let flyerPool = [];
let spawnTimer = null;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function initAiHud() {
  refs.hud = document.getElementById('aiHud');
  refs.title = document.getElementById('aiHudTitle');
  refs.count = document.getElementById('aiHudCount');
  refs.fill = document.getElementById('aiHudFill');
  refs.stop = document.getElementById('aiHudStop');
  refs.close = document.getElementById('aiHudClose');
  refs.body = document.getElementById('aiHudBody');
  refs.text = document.getElementById('aiHudText');
  refs.chips = document.getElementById('aiChips');
  refs.adopt = document.getElementById('aiAdopt');
  refs.later = document.getElementById('aiLater');

  refs.stageBackdrop = document.getElementById('aiStageBackdrop');
  refs.stage = document.getElementById('aiStage');
  refs.stageSub = document.getElementById('aiStageSub');
  refs.stageMin = document.getElementById('aiStageMin');
  refs.stageMin2 = document.getElementById('aiStageMin2');
  refs.field = document.getElementById('aiCloudField');
  refs.cloud = document.getElementById('aiCloud');
  refs.flyers = document.getElementById('aiFlyers');
  refs.stageCount = document.getElementById('aiStageCount');
  refs.stageFill = document.getElementById('aiStageFill');
  refs.stageCurrent = document.getElementById('aiStageCurrent');
  refs.stageDone = document.getElementById('aiStageDone');
  refs.stageDoneText = document.getElementById('aiStageDoneText');
  refs.stageChips = document.getElementById('aiStageChips');
  refs.stagePause = document.getElementById('aiStagePause');
  refs.stageAdopt = document.getElementById('aiStageAdopt');
  refs.stageLater = document.getElementById('aiStageLater');

  try {
    dismissedSignature = sessionStorage.getItem(DISMISS_KEY);
    minimizedPref = sessionStorage.getItem(MIN_KEY) === '1';
  } catch {
    dismissedSignature = null;
    minimizedPref = false;
  }

  refs.stop.addEventListener('click', stopAi);
  refs.close.addEventListener('click', dismiss);
  refs.later.addEventListener('click', dismiss);
  refs.adopt.addEventListener('click', adopt);
  refs.chips.addEventListener('click', onChipClick);

  if (refs.hud) {
    refs.hud.addEventListener('click', (event) => {
      if (event.target.closest('button')) return;
      openStage();
    });
  }

  if (refs.stageMin) refs.stageMin.addEventListener('click', minimizeStage);
  if (refs.stageMin2) refs.stageMin2.addEventListener('click', minimizeStage);
  if (refs.stagePause) refs.stagePause.addEventListener('click', toggleStageRun);
  if (refs.stageAdopt) refs.stageAdopt.addEventListener('click', adopt);
  if (refs.stageLater) refs.stageLater.addEventListener('click', dismiss);
  if (refs.stageChips) refs.stageChips.addEventListener('click', onChipClick);
  if (refs.stageBackdrop) {
    refs.stageBackdrop.addEventListener('click', (event) => {
      if (event.target === refs.stageBackdrop) minimizeStage();
    });
  }

  kickPolls = 12;
  pollAi();
}

export async function refreshAiStatus() {
  try {
    const data = await api('/api/ai/status');
    state.ai = data;
    renderHud(data);
    renderStage(data);
    window.dispatchEvent(new CustomEvent('ai:status'));
    return data;
  } catch {
    return null;
  }
}

export function kickAiPoll() {
  kickPolls = 30;
  clearTimeout(timer);
  timer = setTimeout(pollAi, 800);
}

export function stageEscape() {
  if (!stageOpen) return false;
  minimizeStage();
  return true;
}

async function pollAi() {
  clearTimeout(timer);
  try {
    const data = await api('/api/ai/status');
    const startedNow = !wasRunning && !!data.running;
    const justFinished = wasRunning && !data.running;
    wasRunning = !!data.running;
    state.ai = data;

    if (startedNow && !minimizedPref && data.enabled && data.configured) openStage();

    renderHud(data, justFinished);
    renderStage(data);
    window.dispatchEvent(new CustomEvent('ai:status'));
    if (justFinished) {
      const total = data.analyzed || 0;
      if (data.lastError) toast('AI 分析已暂停：' + data.lastError);
      else if (data.pending > 0) toast('AI 分析已暂停');
      else toast(total ? `AI 已完成 ${total} 张照片的分析` : 'AI 分析完成');
    }
    timer = setTimeout(pollAi, data.running ? 1200 : 15000);
    if (!data.running && data.pending > 0 && data.enabled && data.configured && kickPolls > 0) {
      kickPolls--;
      clearTimeout(timer);
      timer = setTimeout(pollAi, 900);
    }
  } catch {
    timer = setTimeout(pollAi, 15000);
  }
}

/* ---------------- 小 HUD ---------------- */

function hideHud() {
  if (!refs.hud) return;
  refs.hud.hidden = true;
  refs.hud.classList.remove('running');
}

function chipHtml(suggestions) {
  return suggestions
    .map((item, index) => {
      const on = picked.has(item.name);
      return `<button class="ai-chip${on ? ' on' : ''}" data-ai-tag="${esc(item.name)}" style="--i:${index}">${esc(item.name)}<span class="ai-chip-count">${item.count}</span></button>`;
    })
    .join('');
}

function ensurePicked(suggestions) {
  const signature = suggestions.map((item) => item.name).sort().join('|');
  if (signature !== renderSignature) {
    renderSignature = signature;
    picked = new Set(suggestions.map((item) => item.name));
    return true;
  }
  return false;
}

function onChipClick(event) {
  const chip = event.target.closest('[data-ai-tag]');
  if (!chip) return;
  const name = chip.dataset.aiTag;
  if (picked.has(name)) picked.delete(name);
  else picked.add(name);
  const on = picked.has(name);
  for (const el of document.querySelectorAll(`[data-ai-tag="${CSS.escape(name)}"]`)) {
    el.classList.toggle('on', on);
  }
}

function renderHud(data, justFinished = false) {
  if (!refs.hud) return;
  if (stageOpen || !data.enabled || !data.configured) {
    hideHud();
    return;
  }

  if (data.running) {
    if (hideWhileRunning) {
      refs.hud.hidden = true;
      return;
    }
    refs.hud.hidden = false;
    refs.hud.classList.add('running');
    refs.title.textContent = 'AI 正在识图';
    refs.count.textContent = `${data.runDone || 0}/${data.runTotal || 0}`;
    refs.fill.style.width = data.runTotal
      ? Math.min(100, Math.round(((data.runDone || 0) / data.runTotal) * 100)) + '%'
      : '0%';
    refs.stop.hidden = false;
    refs.body.hidden = true;
    return;
  }

  hideWhileRunning = false;
  refs.hud.classList.remove('running');
  refs.stop.hidden = true;

  const suggestions = Array.isArray(data.suggestions) ? data.suggestions.slice(0, 5) : [];
  if (!suggestions.length) {
    hideHud();
    return;
  }

  const signature = suggestions.map((item) => item.name).sort().join('|');
  if (dismissedSignature === signature) {
    hideHud();
    return;
  }

  refs.hud.hidden = false;
  refs.body.hidden = false;
  refs.title.textContent = justFinished ? 'AI 分析完成' : 'AI 想帮你整理标签';
  refs.count.textContent = `${data.analyzed || 0} 张`;
  refs.text.textContent = `已为 ${data.analyzed || 0} 张照片按内容归类。推荐新增这些标签，采纳后会自动回填到对应照片：`;

  if (ensurePicked(suggestions)) {
    refs.chips.innerHTML = chipHtml(suggestions);
    if (refs.stageChips) refs.stageChips.innerHTML = chipHtml(suggestions);
  }
}

function dismiss() {
  if (state.ai && state.ai.running) {
    hideWhileRunning = true;
    hideHud();
    return;
  }
  const suggestions = (state.ai && state.ai.suggestions) || [];
  if (suggestions.length) {
    dismissedSignature = suggestions.map((item) => item.name).sort().join('|');
    try {
      sessionStorage.setItem(DISMISS_KEY, dismissedSignature);
    } catch {
      /* ignore */
    }
  }
  hideHud();
  if (stageOpen) renderStage(state.ai);
}

async function stopAi() {
  try {
    await api('/api/ai/stop', { method: 'POST' });
    toast('已暂停 AI 分析');
    await refreshAiStatus();
  } catch (err) {
    toast('暂停失败：' + err.message);
  }
}

async function adopt() {
  const suggestions = (state.ai && state.ai.suggestions) || [];
  const names = suggestions.map((item) => item.name).filter((name) => picked.has(name));
  if (!names.length) {
    toast('请先选择要采纳的标签');
    return;
  }
  const buttons = [refs.adopt, refs.stageAdopt].filter(Boolean);
  const labels = buttons.map((b) => b.textContent);
  buttons.forEach((b) => {
    b.disabled = true;
    b.textContent = '正在回填…';
  });
  try {
    const data = await api('/api/ai/suggestions/adopt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names }),
    });
    const total = (data.adopted || []).reduce((sum, item) => sum + item.photos, 0);
    toast(total ? `已为 ${total} 张照片回填标签` : '标签已采纳');
    dismissedSignature = null;
    try {
      sessionStorage.removeItem(DISMISS_KEY);
    } catch {
      /* ignore */
    }
    hideHud();
    await refreshFacets();
    if (state.tag && names.includes(state.tag)) await loadAssets(true);
    await refreshAiStatus();
  } catch (err) {
    toast('采纳失败：' + err.message);
  } finally {
    buttons.forEach((b, i) => {
      b.disabled = false;
      b.textContent = labels[i];
    });
  }
}

/* ---------------- 独立弹窗 + 云端特效 ---------------- */

async function openStage() {
  if (!refs.stageBackdrop || stageOpen) return;
  stageOpen = true;
  minimizing = false;
  minimizedPref = false;
  try {
    sessionStorage.setItem(MIN_KEY, '0');
  } catch {
    /* ignore */
  }
  refs.stage.classList.remove('minimizing');
  refs.stageBackdrop.hidden = false;
  hideHud();
  if (!flyerPool.length) {
    try {
      const data = await api('/api/assets?kind=photo&pageSize=60&sort=uploaded');
      flyerPool = (data.items || []).filter((item) => item.kind === 'photo');
    } catch {
      flyerPool = [];
    }
  }
  renderStage(state.ai);
  syncSpawner();
}

function minimizeStage() {
  if (!stageOpen || minimizing) return;
  minimizing = true;
  minimizedPref = true;
  try {
    sessionStorage.setItem(MIN_KEY, '1');
  } catch {
    /* ignore */
  }
  stopSpawner();
  refs.stage.classList.add('minimizing');
  setTimeout(() => {
    refs.stageBackdrop.hidden = true;
    refs.stage.classList.remove('minimizing');
    stageOpen = false;
    minimizing = false;
    renderHud(state.ai);
  }, 380);
}

function syncSpawner() {
  const data = state.ai;
  const should = stageOpen && !minimizing && data && data.running && !reduceMotion && flyerPool.length;
  if (should && !spawnTimer) {
    spawnFlyer();
    spawnTimer = setInterval(spawnFlyer, 750);
  } else if (!should && spawnTimer) {
    stopSpawner();
  }
}

function stopSpawner() {
  if (spawnTimer) {
    clearInterval(spawnTimer);
    spawnTimer = null;
  }
}

function spawnFlyer() {
  if (!refs.flyers || !refs.field || !flyerPool.length) return;
  if (refs.flyers.childElementCount > 7) return;
  const rect = refs.field.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const item = flyerPool[Math.floor(Math.random() * flyerPool.length)];
  const img = document.createElement('img');
  img.className = 'ai-flyer';
  img.alt = '';
  img.src = `/api/thumb/${item.id}?v=${item.hash}`;
  const sx = Math.round((Math.random() * 2 - 1) * (rect.width / 2 - 34));
  const sy = Math.round((Math.random() * 2 - 1) * (rect.height / 2 - 24));
  const r0 = Math.round(Math.random() * 360 - 180);
  const r1 = r0 + (Math.random() < 0.5 ? 360 : -360);
  img.style.setProperty('--sx', sx + 'px');
  img.style.setProperty('--sy', sy + 'px');
  img.style.setProperty('--r0', r0 + 'deg');
  img.style.setProperty('--r1', r1 + 'deg');
  img.style.setProperty('--s0', (0.7 + Math.random() * 0.5).toFixed(2));
  img.style.animationDuration = (1.5 + Math.random() * 0.9).toFixed(2) + 's';
  img.addEventListener(
    'animationend',
    () => {
      img.remove();
      pulseCloud();
    },
    { once: true }
  );
  img.addEventListener('error', () => img.remove(), { once: true });
  refs.flyers.appendChild(img);
}

let pulseTimer = null;
function pulseCloud() {
  if (!refs.cloud) return;
  refs.cloud.classList.add('pulse');
  clearTimeout(pulseTimer);
  pulseTimer = setTimeout(() => refs.cloud.classList.remove('pulse'), 420);
}

async function toggleStageRun() {
  const data = state.ai;
  try {
    if (data && data.running) {
      await api('/api/ai/stop', { method: 'POST' });
      toast('已暂停 AI 分析');
    } else {
      const res = await api('/api/ai/start', { method: 'POST' });
      if (!res.started) {
        toast('没有待分析的照片');
        return;
      }
      kickAiPoll();
    }
    await refreshAiStatus();
  } catch (err) {
    toast('操作失败：' + err.message);
  }
}

function renderStage(data) {
  if (!refs.stageBackdrop || !stageOpen || minimizing) return;
  if (!data || !data.enabled || !data.configured) {
    minimizeStage();
    return;
  }
  const suggestions = Array.isArray(data.suggestions) ? data.suggestions.slice(0, 5) : [];
  const running = !!data.running;
  const total = running ? data.runTotal || 0 : data.photos || 0;
  const done = running ? data.runDone || 0 : data.analyzed || 0;

  refs.stageCount.textContent = `${done} / ${total}`;
  refs.stageFill.style.width = total ? Math.min(100, Math.round((done / total) * 100)) + '%' : '0%';
  refs.stageCurrent.textContent = running && data.current ? data.current : '';

  if (running) {
    refs.stageSub.textContent = '正在把照片送往云端识别';
    refs.stageDone.hidden = true;
    refs.stagePause.hidden = false;
    refs.stagePause.textContent = '暂停';
    refs.stageAdopt.hidden = true;
    refs.stageLater.hidden = true;
  } else {
    refs.stagePause.hidden = true;
    if (data.lastError) {
      refs.stageSub.textContent = '分析已暂停';
      refs.stageDone.hidden = false;
      refs.stageDoneText.textContent = data.lastError;
      refs.stageChips.innerHTML = '';
      refs.stageAdopt.hidden = true;
      refs.stageLater.hidden = true;
      refs.stagePause.hidden = false;
      refs.stagePause.textContent = '继续';
    } else if (suggestions.length) {
      refs.stageSub.textContent = '识别完成，推荐新增标签';
      refs.stageDone.hidden = false;
      refs.stageDoneText.textContent = `已为 ${data.analyzed || 0} 张照片按内容归类。采纳后会自动回填到对应照片：`;
      if (ensurePicked(suggestions) || !refs.stageChips.childElementCount) {
        refs.stageChips.innerHTML = chipHtml(suggestions);
      }
      refs.stageAdopt.hidden = false;
      refs.stageLater.hidden = false;
    } else {
      refs.stageSub.textContent = '全部照片已识别';
      refs.stageDone.hidden = false;
      refs.stageDoneText.textContent = `共识别 ${data.analyzed || 0} 张照片，标签已按内容补好。`;
      refs.stageChips.innerHTML = '';
      refs.stageAdopt.hidden = true;
      refs.stageLater.hidden = true;
    }
  }
  const skippedNote = data.skipped > 0 ? `（${data.skipped} 张无法解码已跳过）` : '';
  if (skippedNote && !refs.stageDone.hidden && !refs.stageDoneText.textContent.includes(skippedNote)) {
    refs.stageDoneText.textContent += skippedNote;
  }
  syncSpawner();
}