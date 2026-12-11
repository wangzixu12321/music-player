'use strict';
// Phone side of Wi-Fi transfer. The computer opens send.html and shows a 6-digit code; this
// connects to it peer-to-peer (WebRTC) and stores each received file in the library.
//
// Protocol (text messages are JSON, binary messages are file bytes):
//   sender -> {type:'file', name, size, mime}     receiver -> {type:'go'} | {type:'skip'}
//   sender -> binary chunks, then {type:'end'}    receiver -> {type:'saved'} | {type:'error', message}
//   sender -> {type:'done'}

const WIFI = {
  PREFIX: 'wzxmp-',
  // STUN only: no relay server, so song data never leaves the local network path between the two devices.
  ICE: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
};

(() => {
  const $ = id => document.getElementById(id);
  let peer = null, wakeLock = null, busy = false;

  const status = text => { $('wifiStatus').textContent = text; };

  function loadPeerJS() {
    if (window.Peer) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'peerjs.min.js';
      s.onload = resolve;
      s.onerror = () => reject(new Error('加载连接组件失败'));
      document.head.append(s);
    });
  }

  function cleanup() {
    busy = false;
    $('wifiGo').disabled = false;
    if (peer) { try { peer.destroy(); } catch (e) { /* already closed */ } peer = null; }
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  async function start() {
    const code = $('wifiCode').value.replace(/\D/g, '');
    if (code.length !== 6) { status('请输入电脑上显示的 6 位连接码。'); return; }
    if (busy) return;
    busy = true;
    $('wifiGo').disabled = true;
    status('正在连接…');
    App.requestPersist();
    try {
      await loadPeerJS();
      if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen').catch(() => null);
    } catch (e) { status(e.message); cleanup(); return; }

    let added = 0, dup = 0, failed = 0, finished = false;
    let current = null, parts = [], received = 0, count = 0;
    let queue = Promise.resolve();

    peer = new Peer({ config: WIFI.ICE });
    peer.on('error', e => {
      if (finished) return;
      status(e.type === 'peer-unavailable'
        ? '找不到这个连接码，请确认电脑上的发送页还开着，数字没有输错。'
        : `连接出错：${e.type || e.message}`);
      cleanup();
    });
    peer.on('open', () => {
      const conn = peer.connect(WIFI.PREFIX + code, { reliable: true, serialization: 'raw' });
      const timer = setTimeout(() => {
        if (!conn.open && !finished) { status('连接超时。请确认手机和电脑连的是同一个 Wi‑Fi。'); cleanup(); }
      }, 20000);
      const reply = obj => conn.send(JSON.stringify(obj));

      async function handle(data) {
        if (typeof data !== 'string') {
          if (data instanceof Blob) data = await data.arrayBuffer();
          if (!current) return;
          parts.push(data);
          received += data.byteLength;
          status(`正在接收第 ${count} 首 (${Math.round(received / current.size * 100)}%)：${current.name}`);
          return;
        }
        const msg = JSON.parse(data);
        if (msg.type === 'file') {
          count++;
          if (App.hasTrack(msg.name, msg.size)) { dup++; reply({ type: 'skip' }); return; }
          current = msg; parts = []; received = 0;
          reply({ type: 'go' });
        } else if (msg.type === 'end' && current) {
          const info = current;
          const file = new File(parts, info.name, { type: info.mime || 'audio/mpeg' });
          current = null; parts = [];
          try {
            if (file.size !== info.size) throw new Error('文件不完整');
            await App.importOne(file);
            added++;
            if (added % 10 === 0) { App.sortTracks(); App.renderList(); }
            reply({ type: 'saved' });
          } catch (e) {
            failed++;
            const full = e && e.name === 'QuotaExceededError';
            reply({ type: 'error', message: full ? '手机存储空间已满' : String(e && e.message || e) });
          }
        } else if (msg.type === 'done') {
          finished = true;
          clearTimeout(timer);
          App.sortTracks(); App.renderList();
          status(`传输完成：新增 ${added} 首` + (dup ? `，跳过已有的 ${dup} 首` : '') + (failed ? `，失败 ${failed} 首` : ''));
          cleanup();
        }
      }

      conn.on('open', () => { clearTimeout(timer); status('已连接，等待电脑发送…'); });
      // Handle messages strictly in order, even though saving a file is asynchronous.
      conn.on('data', data => { queue = queue.then(() => handle(data)).catch(() => {}); });
      conn.on('close', () => {
        if (finished) return;
        App.sortTracks(); App.renderList();
        status(`连接断开了。已新增 ${added} 首，重新连接后会自动跳过已传好的歌。`);
        cleanup();
      });
    });
  }

  $('wifiBtn').addEventListener('click', () => {
    $('wifiUrl').textContent = new URL('send.html', location.href).href.replace(/^https?:\/\//, '');
    $('wifiPanel').hidden = false;
  });
  $('wifiClose').addEventListener('click', () => {
    if (busy && !confirm('正在传输，确定要中断吗？')) return;
    cleanup();
    App.sortTracks(); App.renderList();
    $('wifiPanel').hidden = true;
  });
  $('wifiGo').addEventListener('click', start);
})();
