'use strict';
// Minimal ID3v2.3 / v2.4 reader: title, artist, album and the embedded cover.

const ID3 = (() => {
  const synchsafe = (b, o) => (b[o] & 0x7f) << 21 | (b[o + 1] & 0x7f) << 14 | (b[o + 2] & 0x7f) << 7 | (b[o + 3] & 0x7f);
  const uint32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

  function decode(bytes, enc) {
    try {
      if (enc === 0) return new TextDecoder('windows-1252').decode(bytes);
      if (enc === 3) return new TextDecoder('utf-8').decode(bytes);
      if (enc === 2) return new TextDecoder('utf-16be').decode(bytes);
      if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
      return new TextDecoder('utf-16le').decode(bytes);
    } catch (e) { return ''; }
  }
  const clean = s => s.replace(/\u0000+$/g, '').replace(/^﻿/, '').trim();

  // Index just past the terminator of a null-terminated string starting at `from`.
  function skipString(b, from, enc) {
    if (enc === 0 || enc === 3) {
      let i = from;
      while (i < b.length && b[i] !== 0) i++;
      return i + 1;
    }
    let i = from;
    while (i + 1 < b.length && (b[i] !== 0 || b[i + 1] !== 0)) i += 2;
    return i + 2;
  }

  // Total byte length of the tag (header included), or 0 if the file has none.
  function tagSize(head) {
    const b = new Uint8Array(head);
    if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0;
    return 10 + synchsafe(b, 6);
  }

  function parse(buffer) {
    const b = new Uint8Array(buffer);
    const out = {};
    if (tagSize(buffer) === 0) return out;
    const ver = b[3];
    if (ver !== 3 && ver !== 4) return out;
    const end = Math.min(b.length, 10 + synchsafe(b, 6));
    let pos = 10;
    if (b[5] & 0x40) pos += ver === 4 ? synchsafe(b, pos) : uint32(b, pos) + 4;

    while (pos + 10 <= end && b[pos] !== 0) {
      const id = String.fromCharCode(b[pos], b[pos + 1], b[pos + 2], b[pos + 3]);
      const size = ver === 4 ? synchsafe(b, pos + 4) : uint32(b, pos + 4);
      const start = pos + 10;
      if (size <= 0 || start + size > end) break;
      const data = b.subarray(start, start + size);
      if (id === 'TIT2') out.title = clean(decode(data.subarray(1), data[0]));
      else if (id === 'TPE1') out.artist = clean(decode(data.subarray(1), data[0]));
      else if (id === 'TALB') out.album = clean(decode(data.subarray(1), data[0]));
      else if (id === 'APIC' && !out.cover) {
        const enc = data[0];
        const mimeEnd = skipString(data, 1, 0);
        const mime = clean(decode(data.subarray(1, mimeEnd - 1), 0)) || 'image/jpeg';
        const imgStart = skipString(data, mimeEnd + 1, enc);
        if (imgStart < data.length) out.cover = new Blob([data.slice(imgStart)], { type: mime.includes('/') ? mime : 'image/' + mime });
      }
      pos = start + size;
    }
    return out;
  }

  return { tagSize, parse };
})();
