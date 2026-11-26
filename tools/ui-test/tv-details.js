// Quick check of one page of the Samsung TV build: serves web/build-tizen, opens a route with a Tizen user
// agent at 1920x1080 and measures the RT panel. Needs a Stremio+ server on :7010 (the Mac one is fine) and
// `stremio-plus tv build`. Run with BROWSER_PATH pointing at a Chromium 69 build and HEADLESS=old to see what the
// 2020 TV's engine makes of it.
//   node tools/ui-test/tv-details.js [#/detail/series/tt0903747]
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname, '..', '..', 'web', 'build-tizen');
const OUT = path.join(__dirname, 'shots');
const PORT = 7094;
const ROUTE = process.argv[2] || '#/detail/series/tt0903747';
const UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.5) AppleWebKit/537.36 (KHTML, like Gecko) 69.0.3497.106/5.5 TV Safari/537.36';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(fs.readFileSync(path.join(ROOT, 'index.html')));
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
}).listen(PORT, '127.0.0.1');

(async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'stremio-plus-tv-details-'));
    const browser = await puppeteer.launch({
        executablePath: process.env.BROWSER_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        headless: process.env.HEADLESS === 'old' ? true : 'new',
        userDataDir: profile,
        args: ['--window-size=1920,1080', '--no-first-run'],
        defaultViewport: { width: 1920, height: 1080, deviceScaleFactor: 1 },
    });
    const page = await browser.newPage();
    await page.setUserAgent(UA);
    await page.evaluateOnNewDocument(() => {
        window.tizen = {
            tvinputdevice: { getSupportedKeys: () => [], registerKey: () => {} },
            application: { getCurrentApplication: () => ({ appInfo: { packageId: 'StrmPlusTV' }, exit: () => {} }), launchAppControl: (c, id, ok) => ok() },
            ApplicationControl: function(operation) { this.operation = operation; },
        };
        window.webapis = { avplay: {} };
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    await page.goto(`http://127.0.0.1:${PORT}/${ROUTE}`, { waitUntil: 'networkidle2' });
    await sleep(12000);
    const details = await page.evaluate(() => {
        const h = (sel) => { const el = document.querySelector(sel); return el ? Math.round(el.getBoundingClientRect().height) : -1; };
        const panel = document.querySelector('[class*="rt-panel"]');
        const kids = panel ? Array.from(panel.children).map((c) => c.className.toString().split(' ')[0].replace(/-\w{5}$/, '') + ':' + Math.round(c.getBoundingClientRect().height)) : [];
        const gaps = panel ? Array.from(panel.children).slice(1).map((c, i) => Math.round(c.getBoundingClientRect().top - panel.children[i].getBoundingClientRect().bottom)) : [];
        return { engine: (navigator.userAgent.match(/Chrom(?:e|ium)\/\d+/) || ['?'])[0], panel: h('[class*="rt-panel"]'), trailer: h('[class*="rt-panel"] [class*="trailer"]'), photo: h('[class*="rt-panel"] [class*="photo-"]'), still: h('[class*="still-"]'), hero: h('[class*="hero-"]'), kids, gaps };
    });
    const ok = details.panel > 300 && details.trailer > 100 && details.gaps.every((g) => g >= 10);
    console.log(`${ok ? 'ok  ' : 'FAIL'} RT panel laid out: ${JSON.stringify(details)}`);
    await page.screenshot({ path: path.join(OUT, 'tv-06-details.png') });
    console.log('shot tv-06-details');
    if (errors.length) console.log(Array.from(new Set(errors)).slice(0, 8).join('\n'));
    await browser.close();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
