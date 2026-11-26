// Mac-only routes (split out of server.js): subtitle sync, seek bar thumbnails and learned intros (all
// ffmpeg) plus the static host for the modded UI on :7011. The Samsung TV service skips this file.
const express = require('express');
const path = require('path');
const fs = require('fs');

module.exports = (app) => {
// ---------- Subtitle sync ----------
// Spawns ffmpeg on a URL the caller passes, so it only answers local callers (the addon port listens on all
// interfaces). ffmpeg is also limited to network protocols (lib/subsync/ffmpeg.js).
const subsync = require('./lib/subsync');
const { align: alignCues } = require('./lib/subsync/align');
const { parseSubtitles: parseSubs, retime: retimeCues } = require('./lib/subsync/subs');
const { renderTimeline } = require('./lib/subsync/timeline');

function localOnly(req, res, next) {
  const ip = req.socket.remoteAddress || '';
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') return next();
  res.status(403).json({ error: 'subtitle sync is only available on this computer' });
}
function needUrl(req, res, name) {
  const v = req.query[name];
  if (typeof v === 'string' && subsync.isHttp(v)) return v;
  res.status(400).json({ error: `?${name}= must be an http(s) URL` });
  return null;
}

app.get('/api/subsync/speech', localOnly, async (req, res) => {
  const url = needUrl(req, res, 'url');
  if (!url) return;
  try {
    res.json(await subsync.getSpeech(url, req.query.key));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.get('/api/subsync/speech.png', localOnly, async (req, res) => {
  const url = needUrl(req, res, 'url');
  if (!url) return;
  try {
    const speech = await subsync.getSpeech(url, req.query.key);
    let cues = null, aligned = null, title = `speech · ${speech.windows.length} windows · ${speech.duration}s`;
    if (typeof req.query.sub === 'string' && subsync.isHttp(req.query.sub)) {
      cues = await subsync.fetchSubtitle(req.query.sub);
      const r = alignCues(cues, speech);
      aligned = retimeCues(cues, r.offset, r.scale);
      title = `offset ${r.offset >= 0 ? '+' : ''}${r.offset}s · scale ${r.scale.toFixed(4)} · score ${r.scoreBefore} → ${r.score} · margin ${r.margin}${r.confident ? '' : ` · not confident: ${r.reason}`}`;
    }
    res.type('png').send(await renderTimeline(speech, { cues, aligned, title }));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// → { offset, scale, score, scoreBefore, margin, confident, reason, retimedUrl? }
// Optional ?key= identifies the video independently of the URL (videoHash / filename + size), so links that
// carry a session token still hit the cache.
app.get('/api/subsync/align', localOnly, async (req, res) => {
  const url = needUrl(req, res, 'url');
  const sub = url && needUrl(req, res, 'sub');
  if (!url || !sub) return;
  try {
    const r = await subsync.syncSubtitle(url, sub, req.query.key);
    res.json(r.retimed ? { ...r, retimedUrl: `${baseUrl(req)}/api/subsync/retimed/${r.id}.srt` } : r);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.get('/api/subsync/retimed/:id.srt', (req, res) => {
  const srt = subsync.readRetimed(req.params.id);
  if (!srt) return res.status(404).end();
  res.type('application/x-subrip; charset=utf-8').send(srt);
});

// ---------- Seek bar previews + skip intro (ffmpeg on caller-supplied URLs, so local callers only) ----------
const thumbs = require('./lib/media/thumbs');
const intro = require('./lib/media/intro');

// GET /api/thumb?url=<stream>&t=754&key=<videoKey> → JPEG (320 px wide) of the keyframe near t (10 s grid);
// 204 when a newer request replaced this one before it ran.
app.get('/api/thumb', localOnly, async (req, res) => {
  const url = needUrl(req, res, 'url');
  const t = Number(req.query.t);
  if (!url) return;
  if (!(t >= 0)) return res.status(400).json({ error: '?t= must be seconds' });
  try {
    const jpg = await thumbs.thumbnail(url, t, req.query.key);
    if (!jpg) return res.status(204).end();
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.type('jpeg').send(jpg);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// GET /api/intro?url=<stream>&id=tt123:1:2&key=<videoKey> → { intro: { start, end } | null, source, peers }
// Fingerprints the episode's opening minutes (first call per release takes a while) and matches it against the
// other episodes of the show played before.
app.get('/api/intro', localOnly, async (req, res) => {
  const url = needUrl(req, res, 'url');
  if (!url) return;
  if (!intro.parseId(req.query.id)) return res.status(400).json({ error: '?id= must look like tt123:1:2' });
  try {
    res.json(await intro.findIntro(url, req.query.id, req.query.key));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// ---------- Modded Stremio web UI (stremio-web fork build) ----------
const UI_PORT = process.env.UI_PORT || 7011;
// Installed copies ship the prebuilt UI in ui/; a development checkout builds it into web/build.
const UI_BUILD = process.env.UI_BUILD || [path.join(__dirname, '..', 'ui'), path.join(__dirname, '..', 'web', 'build')]
  .find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || path.join(__dirname, '..', 'web', 'build');
const ui = express();
// Lets the CLI tell its own server from another Stremio+ copy's before stopping it (UI port is localhost-only).
ui.get('/__stremio-plus', (req, res) => res.json({ root: __dirname, pid: process.pid }));
// Always revalidate: rebuilt mods reuse the same asset paths, and this is localhost anyway.
ui.use(express.static(UI_BUILD, { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
ui.use((req, res) => res.sendFile(path.join(UI_BUILD, 'index.html')));
ui.listen(UI_PORT, '127.0.0.1', () => console.log(`   Stremio UI: http://127.0.0.1:${UI_PORT}/`));


return { prune: () => { subsync.prune(); thumbs.prune(); } };
};
