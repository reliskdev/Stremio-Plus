// Skip intro, learned from audio. Each episode you play gets a fingerprint of its opening minutes (chromaprint
// style: 32 bits per 128 ms frame, each bit says whether the energy difference between two neighbouring bands rose
// or fell since the previous frame, which survives re-encodes and volume changes). An intro is the longest stretch,
// 15 s to 2.5 min, that this episode shares with another episode of the same show you've played; both episodes get
// their intro from that match. The first episode of a show only teaches.
//
// Store: data/intro/<show imdb>.json → { episodes: { "s:e": { key, fp, at } }, intros: { "s:e": { key, start, end } } }
// `key` identifies the release (videoHash / infoHash-fileIdx / URL hash): another release of the episode can carry a
// different lead-in, so its times are only reused for the same release.
const fs = require('fs');
const path = require('path');
const { fft } = require('../subsync/fft');
const { probeDuration, decodeWindow, RATE } = require('../subsync/ffmpeg');
const { streamKey } = require('../subsync/speech');

let DIR = path.join(__dirname, '..', '..', 'data', 'intro');
const VERSION = 1;

const N = 4096; // 256 ms at 16 kHz: long frames with 4x overlap, so episodes whose intro starts off the frame grid still line up
const HOP = 1024; // 64 ms
const STEP = HOP / RATE; // seconds per frame
const BANDS = 33; // 32 bits
const LO = 300, HI = 3000;
const SPAN = 600; // fingerprint the first 10 minutes…
const SPAN_FRAC = 0.45; // …or less of a short episode
const MIN_INTRO = 15, MAX_INTRO = 150;
const MAX_PEERS = 8;

const EDGES = Array.from({ length: BANDS + 1 }, (_, i) => Math.round((LO * Math.pow(HI / LO, i / BANDS) * N) / RATE));
const HANN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));

// Int16 samples → { fp: Uint32Array, quiet: Uint8Array } (quiet frames can't match: digital silence would).
function fingerprint(samples) {
  const frames = Math.max(0, Math.floor((samples.length - N) / HOP) + 1);
  const fp = new Uint32Array(frames);
  const quiet = new Uint8Array(frames);
  const re = new Float64Array(N), im = new Float64Array(N);
  let prev = null;
  const energies = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    for (let i = 0; i < N; i++) { re[i] = (samples[o + i] / 32768) * HANN[i]; im[i] = 0; }
    fft(re, im);
    const e = new Float64Array(BANDS);
    let total = 0;
    for (let b = 0; b < BANDS; b++) {
      let s = 0;
      for (let k = EDGES[b]; k < Math.max(EDGES[b + 1], EDGES[b] + 1); k++) s += re[k] * re[k] + im[k] * im[k];
      e[b] = Math.log(s + 1e-9);
      total += s;
    }
    energies[f] = total;
    if (prev) {
      let bits = 0;
      for (let b = 0; b < BANDS - 1; b++) {
        if ((e[b] - e[b + 1]) - (prev[b] - prev[b + 1]) > 0) bits |= (1 << b);
      }
      fp[f] = bits >>> 0;
    }
    prev = e;
  }
  // Quiet: below 1 % of the median frame energy (or plain zero).
  const sorted = Float64Array.from(energies).sort();
  const floor = (sorted[Math.floor(sorted.length / 2)] || 0) * 0.01;
  for (let f = 0; f < frames; f++) quiet[f] = f === 0 || energies[f] <= floor ? 1 : 0;
  return { fp, quiet };
}

const popcount = (x) => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

// Longest shared stretch between two fingerprints. → { a: [start, end], b: [start, end] } in seconds, or null.
const SMOOTH = 32; // ~2 s window
const MAX_ERR = 10.5; // mean differing bits per frame (unrelated audio sits near 16)
const MAX_GAP = 24; // bridge ~1.5 s of mismatch (a sound effect over the music)
function bestMatch(A, B) {
  const minLen = Math.round(MIN_INTRO / STEP), maxLen = Math.round(MAX_INTRO / STEP);
  let best = null;
  const err = new Float64Array(Math.max(A.fp.length, B.fp.length));
  for (let d = -(A.fp.length - minLen); d <= B.fp.length - minLen; d++) {
    const i0 = Math.max(0, -d), i1 = Math.min(A.fp.length, B.fp.length - d);
    const n = i1 - i0;
    if (n < minLen) continue;
    for (let k = 0; k < n; k++) {
      const i = i0 + k, j = i + d;
      err[k] = A.quiet[i] || B.quiet[j] ? 32 : popcount((A.fp[i] ^ B.fp[j]) >>> 0);
    }
    // Sliding mean; a frame matches when its window does.
    let run = 0, gap = 0, start = -1, sum = 0;
    const flush = (end) => {
      const len = end - start;
      // Longer than any intro: the same scene in both (a recap, or the same episode twice), not an intro.
      if (start >= 0 && len >= minLen && len <= maxLen && (!best || len > best.len)) best = { len, i: i0 + start, j: i0 + start + d };
    };
    for (let k = 0; k < n; k++) {
      sum += err[k];
      if (k >= SMOOTH) sum -= err[k - SMOOTH];
      const ok = k >= SMOOTH - 1 && sum / SMOOTH <= MAX_ERR;
      const at = k - SMOOTH + 1; // window start
      if (ok) {
        if (start < 0) start = at;
        run = at + SMOOTH;
        gap = 0;
      } else if (start >= 0 && ++gap > MAX_GAP) {
        flush(run);
        start = -1; gap = 0;
      }
    }
    if (start >= 0) flush(run);
  }
  if (!best) return null;
  // The smoothing window lets a run start/end up to ~1 s outside the shared audio: trim to where short stretches
  // (4 frames) actually agree.
  const e4 = (i) => {
    let s = 0;
    for (let k = 0; k < 4; k++) {
      const a = best.i + i + k, b = best.j + i + k;
      s += A.quiet[a] || B.quiet[b] ? 32 : popcount((A.fp[a] ^ B.fp[b]) >>> 0);
    }
    return s / 4;
  };
  while (best.len > minLen && e4(0) > MAX_ERR) { best.i++; best.j++; best.len--; }
  while (best.len > minLen && e4(best.len - 4) > MAX_ERR) best.len--;
  const sec = (f) => +(f * STEP).toFixed(1);
  return { a: [sec(best.i), sec(best.i + best.len)], b: [sec(best.j), sec(best.j + best.len)] };
}

// ---------- store ----------
const fileFor = (show) => path.join(DIR, `${show}.json`);
function load(show) {
  try {
    const s = JSON.parse(fs.readFileSync(fileFor(show), 'utf8'));
    if (s.version === VERSION) return s;
  } catch { /* new */ }
  return { version: VERSION, episodes: {}, intros: {} };
}
function save(show, s) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(fileFor(show), JSON.stringify(s));
}
const pack = (x) => ({ fp: Buffer.from(x.fp.buffer, x.fp.byteOffset, x.fp.byteLength).toString('base64'), quiet: Buffer.from(x.quiet).toString('base64') });
const unpack = (x) => {
  const fp = Buffer.from(x.fp, 'base64');
  return { fp: new Uint32Array(fp.buffer.slice(fp.byteOffset, fp.byteOffset + fp.byteLength)), quiet: new Uint8Array(Buffer.from(x.quiet, 'base64')) };
};

// Video id "tt123:1:2" → { show, ep: "1:2", season, episode }
function parseId(id) {
  const m = /^(tt\d+):(\d+):(\d+)$/.exec(String(id || ''));
  return m ? { show: m[1], ep: `${+m[2]}:${+m[3]}`, season: +m[2], episode: +m[3] } : null;
}

// Peers to compare against: same season first (nearest episodes), then other seasons.
function peers(store, me) {
  return Object.keys(store.episodes).filter((ep) => ep !== me.ep).map((ep) => {
    const [s, e] = ep.split(':').map(Number);
    return { ep, d: (s === me.season ? 0 : 1000 * Math.abs(s - me.season)) + Math.abs(e - me.episode) };
  }).sort((x, y) => x.d - y.d).slice(0, MAX_PEERS).map((x) => x.ep);
}

const inflight = new Map();

// → { intro: { start, end } | null, source: 'stored' | 'match' | null, peers: number }
async function findIntro(url, id, videoKey) {
  const me = parseId(id);
  if (!me) throw new Error('id must look like tt123:1:2');
  const key = streamKey(url, videoKey);
  const known = load(me.show).intros[me.ep];
  if (known && known.key === key) return { intro: { start: known.start, end: known.end }, source: 'stored', peers: 0 };
  const flight = `${me.show}:${me.ep}:${key}`;
  if (inflight.has(flight)) return inflight.get(flight);
  const p = (async () => {
    let store = load(me.show);
    let mine = store.episodes[me.ep]?.key === key ? unpack(store.episodes[me.ep]) : null;
    if (!mine) {
      const duration = await probeDuration(url).catch(() => SPAN / SPAN_FRAC);
      const span = Math.min(SPAN, Math.floor(duration * SPAN_FRAC));
      const samples = await decodeWindow(url, 0, span);
      if (samples.length < RATE * 60) throw new Error('could not read the opening minutes of the audio');
      mine = fingerprint(samples);
      store = load(me.show); // another request may have written meanwhile
      store.episodes[me.ep] = { key, at: Date.now(), ...pack(mine) };
    }
    const list = peers(store, me);
    let found = null;
    for (const ep of list) {
      const m = bestMatch(mine, unpack(store.episodes[ep]));
      if (m && (!found || m.a[1] - m.a[0] > found.m.a[1] - found.m.a[0])) found = { ep, m };
    }
    if (found) {
      store.intros[me.ep] = { key, start: found.m.a[0], end: found.m.a[1], with: found.ep };
      const other = store.intros[found.ep];
      if (!other || other.key !== store.episodes[found.ep].key) {
        store.intros[found.ep] = { key: store.episodes[found.ep].key, start: found.m.b[0], end: found.m.b[1], with: me.ep };
      }
    }
    save(me.show, store);
    return found
      ? { intro: { start: found.m.a[0], end: found.m.a[1] }, source: 'match', peers: list.length }
      : { intro: null, source: null, peers: list.length };
  })().finally(() => inflight.delete(flight));
  inflight.set(flight, p);
  return p;
}

const _withDir = (dir) => { DIR = dir; return module.exports; };

module.exports = { findIntro, fingerprint, bestMatch, parseId, STEP, _withDir };
