// Tiny Range-capable static server for the player test steps: node tools/ui-test/range-server.js <dir> <port>
const http = require('http'), fs = require('fs'), path = require('path');
const [dir, port] = process.argv.slice(2);
http.createServer((req, res) => {
  const f = path.join(dir, path.basename(decodeURIComponent(req.url.split('?')[0])));
  let st; try { st = fs.statSync(f); } catch { res.statusCode = 404; return res.end(); }
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Type', 'video/mp4');
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (!m) { res.setHeader('Content-Length', st.size); return fs.createReadStream(f).pipe(res); }
  const start = m[1] ? +m[1] : 0, end = m[2] ? +m[2] : st.size - 1;
  res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${st.size}`); res.setHeader('Content-Length', end - start + 1);
  fs.createReadStream(f, { start, end }).pipe(res);
}).listen(+port, '127.0.0.1');
