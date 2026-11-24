// Seek bar previews: one small JPEG near a timestamp, grabbed with Stremio's ffmpeg from the stream the player is
// playing. Times snap to a 10 s grid and `-noaccurate_seek` takes the keyframe there, so a torrent only fetches the
// pieces around that point. One ffmpeg at a time; a newer request replaces any that are still waiting (the user
// has moved the mouse on). Cached on disk per video, pruned with the subtitle-sync cache rules.
const fs = require('fs');
const path = require('path');
const { PROTOCOLS, locate, run } = require('../subsync/ffmpeg');
const { streamKey } = require('../subsync/speech');

const DIR = path.join(__dirname, '..', '..', 'data', 'thumbs');
const GRID = 10;
const WIDTH = 320;
const MAX_FILES = 4000;
const MAX_AGE = 30 * 24 * 3600 * 1000;

const snap = (t) => Math.max(0, Math.round(t / GRID) * GRID);

let busy = false;
let waiting = null; // { job, resolve, reject }

function grab(url, t) {
  const bin = locate('ffmpeg');
  if (!bin) return Promise.reject(new Error('ffmpeg not found (Stremio not installed?)'));
  return run(bin, ['-v', 'error', ...PROTOCOLS, '-noaccurate_seek', '-ss', String(t), '-i', url,
    '-an', '-sn', '-dn', '-frames:v', '1', '-vf', `scale=${WIDTH}:-2`, '-q:v', '5', '-f', 'mjpeg', '-'],
  { binary: true, timeout: 20000 });
}

function pump() {
  if (busy || !waiting) return;
  const { job, resolve, reject } = waiting;
  waiting = null;
  busy = true;
  job().then(resolve, reject).finally(() => { busy = false; pump(); });
}

// → Buffer (JPEG), or null when a newer request took this one's place.
async function thumbnail(url, t, videoKey) {
  const at = snap(t);
  const dir = path.join(DIR, streamKey(url, videoKey));
  const file = path.join(dir, `${at}.jpg`);
  try {
    const buf = fs.readFileSync(file);
    fs.utimes(dir, new Date(), new Date(), () => {});
    return buf;
  } catch { /* not cached */ }
  if (waiting) waiting.resolve(null);
  return new Promise((resolve, reject) => {
    waiting = {
      job: async () => {
        const jpg = await grab(url, at);
        if (!jpg.length) throw new Error('no frame at that point');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFile(file, jpg, () => {});
        return jpg;
      },
      resolve,
      reject,
    };
    pump();
  });
}

// Drops videos not previewed for 30 days, then the oldest beyond MAX_FILES frames.
function prune() {
  let dirs;
  try { dirs = fs.readdirSync(DIR).map((d) => path.join(DIR, d)); } catch { return; }
  const now = Date.now();
  const kept = [];
  for (const d of dirs) {
    try {
      const st = fs.statSync(d);
      if (now - st.mtimeMs > MAX_AGE) fs.rmSync(d, { recursive: true, force: true });
      else kept.push({ d, at: st.mtimeMs, n: fs.readdirSync(d).length });
    } catch { /* gone */ }
  }
  kept.sort((a, b) => b.at - a.at);
  let total = 0;
  for (const k of kept) {
    total += k.n;
    if (total > MAX_FILES) fs.rmSync(k.d, { recursive: true, force: true });
  }
}

module.exports = { thumbnail, prune, GRID };
