import { state } from './store.js';

const POSTER_LONGEST_EDGE = 640;
const POSTER_CONCURRENCY = 3;
const tried = new Set();
const queue = [];
let busy = 0;

export function posterURL(asset) {
  return `/api/poster/${asset.id}?v=${asset.hash}`;
}

export function resetPosterCache() {
  tried.clear();
  queue.length = 0;
}

export function requestPoster(id) {
  const asset = state.items.find((i) => i.id === id);
  if (!asset || asset.kind !== 'video' || tried.has(id)) return;
  tried.add(id);
  queue.push(asset);
  pump();
}

function pump() {
  while (busy < POSTER_CONCURRENCY && queue.length) {
    const asset = queue.shift();
    busy++;
    capturePoster(asset)
      .then((blob) => (blob ? uploadPoster(asset, blob) : null))
      .catch(() => {})
      .finally(() => {
        busy--;
        pump();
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
  document.querySelectorAll(`img[data-poster="${asset.id}"]`).forEach((img) => {
    img.src = url;
  });
  const player = document.querySelector('#vStage video');
  if (player && state.current && state.current.id === asset.id) {
    player.poster = url;
  }
}