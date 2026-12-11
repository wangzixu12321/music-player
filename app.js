'use strict';

const $ = id => document.getElementById(id);
const audio = $('audio');
const MODES = [['all', '循环'], ['one', '单曲'], ['shuffle', '随机']];
const PLAY_PATH = 'M7 4v16l14-8z';
const PAUSE_PATH = 'M6 4h4v16H6zM14 4h4v16h-4z';

const state = {
  db: null,
  tracks: [],          // sorted library
  currentId: null,
  mode: localStorage.getItem('mode') || 'all',
  history: [],         // previously played ids, used by "previous" in shuffle mode
  audioUrl: null,
  coverUrl: null,
  seeking: false,
};

// ---------- storage ----------

function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('player', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('tracks', { keyPath: 'id', autoIncrement: true });
      d.createObjectStore('audio');
      d.createObjectStore('covers');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function dbGet(store, key) {
  return new Promise((resolve, reject) => {
    const r = state.db.transaction(store).objectStore(store)[key === undefined ? 'getAll' : 'get'](key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function dbAddTrack(meta, audioBlob, coverBlob) {
  return new Promise((resolve, reject) => {
    const t = state.db.transaction(['tracks', 'audio', 'covers'], 'readwrite');
    t.oncomplete = () => resolve(meta);
    t.onerror = t.onabort = () => reject(t.error || new Error('写入失败'));
    const r = t.objectStore('tracks').add(meta);
    r.onsuccess = () => {
      meta.id = r.result;
      t.objectStore('audio').put(audioBlob, meta.id);
      if (coverBlob) t.objectStore('covers').put(coverBlob, meta.id);
    };
  });
}

function dbDeleteTrack(id) {
  return new Promise((resolve, reject) => {
    const t = state.db.transaction(['tracks', 'audio', 'covers'], 'readwrite');
    t.oncomplete = resolve;
    t.onerror = t.onabort = () => reject(t.error);
    for (const s of ['tracks', 'audio', 'covers']) t.objectStore(s).delete(id);
  });
}

function dbPutTrack(meta) {
  state.db.transaction('tracks', 'readwrite').objectStore('tracks').put(meta);
}

// ---------- helpers ----------

const fmt = s => {
  s = Math.max(0, Math.floor(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
const fmtSize = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.round(n / 1e6) + ' MB';
const sortTracks = () => state.tracks.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
const trackById = id => state.tracks.find(t => t.id === id);

function setStatus(text) {
  $('status').hidden = !text;
  $('status').textContent = text || '';
}

// ---------- import ----------

function probeDuration(blob) {
  return new Promise(resolve => {
    const a = new Audio();
    const url = URL.createObjectURL(blob);
    const done = d => { URL.revokeObjectURL(url); resolve(isFinite(d) ? d : 0); };
    const timer = setTimeout(() => done(0), 3000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => { clearTimeout(timer); done(a.duration); };
    a.onerror = () => { clearTimeout(timer); done(0); };
    a.src = url;
  });
}

const hasTrack = (name, size) => state.tracks.some(t => t.name === name && t.size === size);

// Stores one file in the library. Returns false if it is already there; throws if it cannot be saved.
async function importOne(f) {
  if (hasTrack(f.name, f.size)) return false;
  // Copy the bytes now so a network-drive file is fully read before we store it.
  const buf = await f.arrayBuffer();
  const tag = ID3.parse(buf.slice(0, Math.min(buf.byteLength, ID3.tagSize(buf.slice(0, 10)) || 0)));
  const blob = new Blob([buf], { type: f.type || 'audio/mpeg' });
  const meta = {
    name: f.name,
    size: f.size,
    title: tag.title || f.name.replace(/\.[^.]+$/, ''),
    artist: tag.artist || '',
    album: tag.album || '',
    duration: await probeDuration(blob),
    hasCover: !!tag.cover,
    added: Date.now(),
  };
  await dbAddTrack(meta, blob, tag.cover);
  state.tracks.push(meta);
  return true;
}

function requestPersist() {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

async function importFiles(files) {
  files = [...files];
  if (!files.length) return;
  requestPersist();
  let added = 0, dup = 0;
  const failed = [];

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    setStatus(`正在导入 ${i + 1}/${files.length}：${f.name}`);
    try {
      if (await importOne(f)) added++; else dup++;
    } catch (e) {
      failed.push(f.name);
      if (e && e.name === 'QuotaExceededError') { failed.push('（存储空间已满，已停止导入）'); break; }
    }
  }

  sortTracks();
  renderList();
  let msg = `导入完成：新增 ${added} 首`;
  if (dup) msg += `，跳过已有的 ${dup} 首`;
  if (failed.length) msg += `，失败 ${failed.length} 项：${failed.slice(0, 3).join('、')}`;
  setStatus(msg);
}

// ---------- list ----------

function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const list = $('list');
  const frag = document.createDocumentFragment();
  let shown = 0;
  state.tracks.forEach((t, i) => {
    if (q && !(t.title + ' ' + t.artist + ' ' + t.name).toLowerCase().includes(q)) return;
    shown++;
    const li = document.createElement('li');
    li.dataset.id = t.id;
    if (t.id === state.currentId) li.className = 'playing';
    const num = document.createElement('span'); num.className = 'num'; num.textContent = i + 1;
    const info = document.createElement('div'); info.className = 'info';
    const tt = document.createElement('div'); tt.className = 't'; tt.textContent = t.title;
    const ss = document.createElement('div'); ss.className = 's';
    ss.textContent = [t.artist, t.duration ? fmt(t.duration) : ''].filter(Boolean).join(' · ');
    info.append(tt, ss);
    const del = document.createElement('button'); del.className = 'del'; del.type = 'button'; del.textContent = '删除';
    li.append(num, info, del);
    frag.append(li);
  });
  list.replaceChildren(frag);
  $('empty').hidden = state.tracks.length > 0;
  const total = state.tracks.reduce((a, t) => a + t.size, 0);
  $('footer').textContent = state.tracks.length
    ? `${q ? `找到 ${shown} 首 / ` : ''}共 ${state.tracks.length} 首 · 占用 ${fmtSize(total)}`
    : '';
}

function markPlaying() {
  for (const li of $('list').children) li.classList.toggle('playing', Number(li.dataset.id) === state.currentId);
}

// ---------- playback ----------

async function load(id, { autoplay = true, position = 0 } = {}) {
  const t = trackById(id);
  if (!t) return;
  const blob = await dbGet('audio', id);
  if (!blob) { setStatus(`找不到音频文件：${t.title}`); return; }
  const cover = t.hasCover ? await dbGet('covers', id) : null;

  const oldAudio = state.audioUrl, oldCover = state.coverUrl;
  state.currentId = id;
  state.audioUrl = URL.createObjectURL(blob);
  state.coverUrl = cover ? URL.createObjectURL(cover) : null;

  audio.src = state.audioUrl;
  if (position > 0) audio.addEventListener('loadedmetadata', () => { audio.currentTime = position; }, { once: true });
  if (oldAudio) URL.revokeObjectURL(oldAudio);
  if (oldCover) URL.revokeObjectURL(oldCover);

  $('player').hidden = false;
  $('title').textContent = t.title;
  $('artist').textContent = t.artist;
  $('cover').src = state.coverUrl || 'icon-180.png';
  $('seek').max = Math.max(1, Math.floor(t.duration || 1));
  $('seek').value = position;
  $('cur').textContent = fmt(position);
  $('dur').textContent = fmt(t.duration);
  markPlaying();
  localStorage.setItem('lastId', id);

  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.artist,
      album: t.album,
      artwork: state.coverUrl
        ? [{ src: state.coverUrl, sizes: '512x512', type: cover.type || 'image/jpeg' }]
        : [{ src: new URL('icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }],
    });
  }
  if (autoplay) audio.play().catch(() => {});
}

function pickNext(dir) {
  const n = state.tracks.length;
  if (!n) return null;
  if (state.mode === 'shuffle') {
    if (dir < 0 && state.history.length) return state.history.pop();
    if (n === 1) return state.tracks[0].id;
    let id;
    do { id = state.tracks[Math.floor(Math.random() * n)].id; } while (id === state.currentId);
    return id;
  }
  const i = state.tracks.findIndex(t => t.id === state.currentId);
  return state.tracks[(i + dir + n) % n].id;
}

function step(dir) {
  const id = pickNext(dir);
  if (id == null) return;
  if (dir > 0 && state.currentId != null) {
    state.history.push(state.currentId);
    if (state.history.length > 200) state.history.shift();
  }
  load(id);
}

function previous() {
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  step(-1);
}

function togglePlay() {
  if (state.currentId == null) { if (state.tracks.length) load(state.tracks[0].id); return; }
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}

function setMode(mode) {
  state.mode = mode;
  localStorage.setItem('mode', mode);
  $('modeBtn').textContent = MODES.find(m => m[0] === mode)[1];
}

function updatePositionState() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      position: Math.min(audio.currentTime, audio.duration),
      playbackRate: audio.playbackRate || 1,
    });
  } catch (e) { /* ignore */ }
}

// ---------- wiring ----------

function wire() {
  $('fileInput').addEventListener('change', async e => {
    await importFiles(e.target.files);
    e.target.value = '';
  });
  $('search').addEventListener('input', renderList);
  $('manageBtn').addEventListener('click', () => {
    const on = document.body.classList.toggle('managing');
    $('manageBtn').textContent = on ? '完成' : '管理';
  });
  $('list').addEventListener('click', async e => {
    const li = e.target.closest('li');
    if (!li) return;
    const id = Number(li.dataset.id);
    if (e.target.classList.contains('del')) {
      await dbDeleteTrack(id);
      state.tracks = state.tracks.filter(t => t.id !== id);
      state.history = state.history.filter(h => h !== id);
      if (id === state.currentId) {
        audio.pause(); audio.removeAttribute('src'); audio.load();
        state.currentId = null; $('player').hidden = true;
      }
      renderList();
      return;
    }
    if (document.body.classList.contains('managing')) return;
    if (state.currentId != null && id !== state.currentId) state.history.push(state.currentId);
    load(id);
  });

  $('playBtn').addEventListener('click', togglePlay);
  $('nextBtn').addEventListener('click', () => step(1));
  $('prevBtn').addEventListener('click', previous);
  $('modeBtn').addEventListener('click', () => {
    const i = MODES.findIndex(m => m[0] === state.mode);
    setMode(MODES[(i + 1) % MODES.length][0]);
  });

  const seek = $('seek');
  seek.addEventListener('input', () => { state.seeking = true; $('cur').textContent = fmt(seek.value); });
  seek.addEventListener('change', () => { audio.currentTime = Number(seek.value); state.seeking = false; });

  audio.addEventListener('play', () => { $('playIcon').setAttribute('d', PAUSE_PATH); updatePositionState(); });
  audio.addEventListener('pause', () => { $('playIcon').setAttribute('d', PLAY_PATH); });
  audio.addEventListener('loadedmetadata', () => {
    const t = trackById(state.currentId);
    if (isFinite(audio.duration)) {
      $('seek').max = Math.floor(audio.duration);
      $('dur').textContent = fmt(audio.duration);
      if (t && Math.abs((t.duration || 0) - audio.duration) > 1) { t.duration = audio.duration; dbPutTrack(t); }
    }
    updatePositionState();
  });
  let lastSaved = 0;
  audio.addEventListener('timeupdate', () => {
    if (!state.seeking) { $('seek').value = Math.floor(audio.currentTime); $('cur').textContent = fmt(audio.currentTime); }
    if (Math.abs(audio.currentTime - lastSaved) >= 5) {
      lastSaved = audio.currentTime;
      localStorage.setItem('lastPos', String(Math.floor(lastSaved)));
      updatePositionState();
    }
  });
  audio.addEventListener('seeked', updatePositionState);
  audio.addEventListener('ended', () => {
    if (state.mode === 'one') { audio.currentTime = 0; audio.play().catch(() => {}); }
    else step(1);
  });
  audio.addEventListener('error', () => {
    if (!audio.getAttribute('src')) return;
    const t = trackById(state.currentId);
    setStatus(`无法播放：${t ? t.title : ''}`);
  });

  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    const set = (name, fn) => { try { ms.setActionHandler(name, fn); } catch (e) { /* unsupported action */ } };
    set('play', () => audio.play().catch(() => {}));
    set('pause', () => audio.pause());
    set('previoustrack', previous);
    set('nexttrack', () => step(1));
    set('seekto', d => { if (d.seekTime != null) { audio.currentTime = d.seekTime; updatePositionState(); } });
  }
}

async function init() {
  wire();
  setMode(MODES.some(m => m[0] === state.mode) ? state.mode : 'all');
  if (navigator.standalone === false) $('installTip').hidden = false;
  try {
    state.db = await openDB();
    state.tracks = await dbGet('tracks');
  } catch (e) {
    setStatus('无法打开本地存储，请确认没有使用"无痕浏览"。');
    return;
  }
  sortTracks();
  renderList();
  const last = Number(localStorage.getItem('lastId'));
  if (last && trackById(last)) {
    await load(last, { autoplay: false, position: Number(localStorage.getItem('lastPos')) || 0 });
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

window.App = { state, importFiles, importOne, hasTrack, requestPersist, sortTracks, renderList, load, step };
init();
