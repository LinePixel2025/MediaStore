import { uploadOne } from './api.js';
import { state } from './store.js';
import { toast } from './ui.js';
import { refreshFacets, loadAssets } from './grid.js';

const refs = {};
let dragDepth = 0;

export function initUploader() {
  refs.panel = document.getElementById('uploader');
  refs.list = document.getElementById('uploaderList');
  refs.foot = document.getElementById('uploaderFoot');
  refs.close = document.getElementById('uploaderClose');
  refs.drop = document.getElementById('dropOverlay');
  refs.input = document.getElementById('fileInput');

  refs.close.addEventListener('click', () => {
    refs.panel.hidden = true;
  });

  refs.input.addEventListener('change', () => {
    const files = Array.from(refs.input.files || []);
    refs.input.value = '';
    uploadFiles(files);
  });

  const hasFiles = (event) => event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files');

  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    refs.drop.classList.add('show');
  });

  window.addEventListener('dragover', (event) => {
    if (hasFiles(event)) event.preventDefault();
  });

  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) refs.drop.classList.remove('show');
  });

  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    refs.drop.classList.remove('show');
    const files = Array.from(event.dataTransfer.files || []);
    if (files.length) uploadFiles(files);
  });
}

export function openPicker() {
  refs.input.click();
}

function addRow(name) {
  const row = document.createElement('div');
  row.className = 'up-row';
  row.innerHTML = `<div class="up-top"><span class="up-name"></span><span class="up-status">等待上传</span></div>
    <div class="up-bar"><div class="up-fill"></div></div>`;
  row.querySelector('.up-name').textContent = name;
  row.querySelector('.up-name').title = name;
  refs.list.appendChild(row);
  refs.list.scrollTop = refs.list.scrollHeight;
  return row;
}

function setProgress(row, pct) {
  const fill = row.querySelector('.up-fill');
  if (fill) fill.style.width = Math.min(99, pct) + '%';
}

function setStatus(row, text, cls, title) {
  const status = row.querySelector('.up-status');
  status.textContent = text;
  status.className = 'up-status' + (cls ? ' ' + cls : '');
  status.title = title || text;
  if (cls) {
    const fill = row.querySelector('.up-fill');
    if (fill) fill.style.width = '100%';
  }
}

export async function uploadFiles(files) {
  if (state.uploading || !files.length) return;
  state.uploading = true;

  refs.panel.hidden = false;
  refs.list.innerHTML = '';
  refs.foot.textContent = '正在上传…';

  let added = 0;
  let duplicate = 0;
  let failed = 0;

  for (const file of files) {
    const row = addRow(file.name);
    setStatus(row, '上传中…');
    try {
      const result = await uploadOne(file, (pct) => setProgress(row, pct));
      if (result.status === 'new') {
        added++;
        setStatus(row, `已入库 · ${result.asset.relPath}`, 'ok', result.asset.relPath);
      } else if (result.status === 'duplicate') {
        duplicate++;
        setStatus(row, '仓库中已存在相同文件', 'dup');
      } else {
        failed++;
        setStatus(row, result.message || '上传失败', 'err');
      }
    } catch (err) {
      failed++;
      setStatus(row, err.message || '上传失败', 'err');
    }
  }

  state.uploading = false;
  refs.foot.textContent = `本次完成：新增 ${added} · 重复 ${duplicate} · 失败 ${failed}`;
  toast(`导入完成：新增 ${added}，重复 ${duplicate}，失败 ${failed}`);

  await refreshFacets();
  await loadAssets(true);
  document.dispatchEvent(new CustomEvent('index:kick'));
}