// Health of the outside sources Stremio+ scrapes or calls. Each probe hits the live source (no caches) with a title
// that has been stable for years, and checks the fields the UI depends on, so a changed page or API shows up here
// instead of as quietly missing scores. Results are kept for 10 minutes.
const { scrape } = require('./details');
const { fetchPage, buildPath } = require('./rt');
const jw = require('./justwatch');
const { LITE } = require('./paths');

const TTL = 10 * 60 * 1000;
const TIMEOUT = 15000;

const withTimeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), TIMEOUT))]);

const PROBES = [
  ['rt', 'Rotten Tomatoes pages', async () => {
    const d = await scrape('https://www.rottentomatoes.com/m/shawshank_redemption');
    if (d.scores?.critics?.score == null) throw new Error('page loaded but no Tomatometer found (markup changed?)');
    if (d.scores?.audience?.score == null) throw new Error('page loaded but no Popcornmeter found (markup changed?)');
    return `Tomatometer ${d.scores.critics.score}%`;
  }],
  ['rtBrowse', 'Rotten Tomatoes rows', async () => {
    const page = await fetchPage(buildPath('movies_at_home', ['sort:popular']), 0); // 3 h page cache is fine here
    const n = page?.items?.length ?? 0;
    if (!n) throw new Error('browse API returned no titles');
    return `${n} titles`;
  }],
  ['justwatch', 'JustWatch', async () => {
    const r = await jw.browse({ sort: 'popular' }, 5);
    if (!r.items.length) throw new Error('no titles returned');
    return `${r.items.length} titles`;
  }],
  ['seriesgraph', 'SeriesGraph', async () => {
    const r = await fetch('https://seriesgraph.com/api/shows/1396/season-ratings', { headers: { 'User-Agent': 'stremio-plus (personal Stremio mod)' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!Array.isArray(j) && !Array.isArray(j?.seasons)) throw new Error('unexpected response shape');
    return 'ok';
  }],
  ['cinemeta', 'Cinemeta', async () => {
    const r = await fetch('https://v3-cinemeta.strem.io/meta/movie/tt0111161.json');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (!(await r.json()).meta?.name) throw new Error('no meta returned');
    return 'ok';
  }],
  ['ffmpeg', 'ffmpeg (subtitle sync, seek previews, skip intro)', async () => {
    const bin = require('./subsync/ffmpeg').locate('ffmpeg');
    if (!bin) throw new Error('not found (is Stremio installed?)');
    return bin;
  }],
];

let last = null;
let running = null;

async function check({ force = false } = {}) {
  if (!force && last && Date.now() - last.at < TTL) return last;
  if (running) return running;
  // The TV service (LITE) has no ffmpeg: nothing there uses it
  running = Promise.all(PROBES.filter(([id]) => !(LITE && id === 'ffmpeg')).map(async ([id, name, probe]) => {
    const t = Date.now();
    try {
      const detail = await withTimeout(probe());
      return { id, name, ok: true, detail, ms: Date.now() - t };
    } catch (e) {
      return { id, name, ok: false, detail: e.message, ms: Date.now() - t };
    }
  })).then((checks) => {
    last = { at: Date.now(), ok: checks.every((c) => c.ok), node: process.version, checks }; // node: the TV's runtime is otherwise invisible
    return last;
  }).finally(() => { running = null; });
  return running;
}

module.exports = { check };
