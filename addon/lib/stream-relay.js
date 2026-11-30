// Stream relay for the Samsung TV. The 2020 set's AVPlay can't open any https URL (debrid CDN, Torrentio,
// even blender.org: prepare times out after 30 s with InvalidAccessError) but plays the same file over plain http.
// So on the TV the player is handed http://127.0.0.1:7010/api/relay?url=<stream url>, and this service fetches it:
// redirects followed here (Torrentio's resolve links 302 to the debrid CDN), Range passed through for seeking.
// Written for Node 4.4.3 (the TV's runtime): plain http/https modules, no fetch, no streams/promises helpers.
'use strict';
const http = require('http');
const https = require('https');
const { parse: parseUrl, resolve: resolveLocation } = require('url');

const MAX_REDIRECTS = 6;
const RESOLVED_TTL = 30 * 60 * 1000; // debrid links last hours; re-resolving on every seek would hit Torrentio each time
const resolved = new Map(); // source url → { url, at }

const agents = {
  'http:': new http.Agent({ keepAlive: true, maxSockets: 8 }),
  // ca: the bundled modern roots the TV service puts on the global agent (addon/tv/service.js); undefined elsewhere
  'https:': new https.Agent({ keepAlive: true, maxSockets: 8, ca: https.globalAgent.options.ca }),
};

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

const isHttpUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);

// Opens url (following redirects), calls done(err, upstreamResponse, finalUrl).
const open = (url, method, range, hops, done) => {
  const u = parseUrl(url);
  const lib = u.protocol === 'https:' ? https : http;
  const headers = { 'User-Agent': 'Mozilla/5.0 (SMART-TV; Tizen) StremioPlus', Accept: '*/*' };
  if (range) headers.Range = range;
  const req = lib.request({
    protocol: u.protocol, hostname: u.hostname, port: u.port, path: u.path, method,
    headers, agent: agents[u.protocol],
  }, (up) => {
    if (up.statusCode >= 300 && up.statusCode < 400 && up.headers.location) {
      up.resume();
      if (hops >= MAX_REDIRECTS) return done(new Error('too many redirects'));
      return open(resolveLocation(url, up.headers.location), method, range, hops + 1, done);
    }
    done(null, up, url, req);
  });
  req.setTimeout(20000, () => req.abort());
  req.on('error', (e) => done(e));
  req.end();
};

const relay = (req, res) => {
  const source = req.query.url;
  if (!isHttpUrl(source)) return res.status(400).json({ error: 'url must be http(s)' });
  const cached = resolved.get(source);
  const start = cached && Date.now() - cached.at < RESOLVED_TTL ? cached.url : source;
  const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
  let upstreamReq = null;
  let closed = false;
  req.on('close', () => { closed = true; if (upstreamReq) upstreamReq.abort(); });

  const attempt = (url, retried) => open(url, method, req.headers.range, 0, (err, up, finalUrl, upReq) => {
    if (closed) { if (upReq) upReq.abort(); return; }
    // A cached debrid link that expired: start over from the source once.
    if ((err || up.statusCode >= 400) && url !== source && !retried) {
      if (up) up.resume();
      resolved.delete(source);
      return attempt(source, true);
    }
    if (err) {
      if (!res.headersSent) res.status(502).json({ error: err.message });
      return;
    }
    upstreamReq = upReq;
    if (up.statusCode < 400) resolved.set(source, { url: finalUrl, at: Date.now() });
    const headers = {};
    PASS_HEADERS.forEach((h) => { if (up.headers[h]) headers[h] = up.headers[h]; });
    if (!headers['accept-ranges']) headers['accept-ranges'] = 'bytes';
    res.writeHead(up.statusCode, headers);
    up.pipe(res);
    up.on('error', () => res.destroy());
  });
  attempt(start, start === source);
};

module.exports = (app) => {
  app.get('/api/relay', relay); // Express answers HEAD from the GET route
};
