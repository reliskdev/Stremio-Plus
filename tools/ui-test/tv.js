// Smoke test for the Samsung TV build: serves web/build-tizen over http, opens it in headless Brave with a
// Tizen user agent at 1920x1080 and a stubbed `window.tizen`, then drives it with remote keys.
// Usage: node tv.js   (or: bin/stremio-plus test tv). Needs `stremio-plus tv build` first. Shots in ./shots/tv-*.png
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');

const ROOT = path.resolve(__dirname, '..', '..', 'web', 'build-tizen');
const OUT = path.join(__dirname, 'shots');
const PORT = 7097;
const UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!fs.existsSync(path.join(ROOT, 'index.html'))) { console.error('no TV build: run `stremio-plus tv build`'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        if (path.extname(file)) console.log('missing', req.url);
        const index = path.join(ROOT, 'index.html');
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(fs.readFileSync(index));
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
}).listen(PORT, '127.0.0.1');

(async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'stremio-plus-tv-test-'));
    const browser = await puppeteer.launch({
        executablePath: process.env.BROWSER_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        headless: 'new',
        userDataDir: profile,
        args: ['--window-size=1920,1080', '--no-first-run'],
        defaultViewport: { width: 1920, height: 1080, deviceScaleFactor: 1 },
    });
    const page = await browser.newPage();
    await page.setUserAgent(UA);
    await page.evaluateOnNewDocument(() => {
        window.__registered = [];
        window.__exited = false;
        window.tizen = {
            tvinputdevice: {
                getSupportedKeys: () => ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind'].map((name) => ({ name })),
                registerKey: (k) => window.__registered.push(k),
            },
            application: { getCurrentApplication: () => ({ exit: () => { window.__exited = true; } }) },
        };
        window.webapis = { avplay: {} };
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
    page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url().slice(0, 120) + ' ' + (r.failure() && r.failure().errorText)));
    page.on('console', async (m) => { if (m.type() === 'error' && m.args().length > 1) { try { errors.push('detail: ' + (await m.args()[1].evaluate((e) => (e && (e.message || String(e))) + ' ' + ((e && e.stack) || '').slice(0, 400)))); } catch { /* */ } } });
    const addonHosts = new Set();
    page.on('request', (r) => { const m = r.url().match(/^https?:\/\/([^/]+):7010\//); if (m) addonHosts.add(m[1]); });
    const shot = async (name) => { await page.screenshot({ path: path.join(OUT, `tv-${name}.png`) }); console.log('shot', `tv-${name}`); };
    const key = async (keyCode, key = '') => {
        await page.evaluate((keyCode, key) => {
            const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
            Object.defineProperty(e, 'keyCode', { get: () => keyCode });
            (document.activeElement || document.body).dispatchEvent(e);
        }, keyCode, key);
        await sleep(600);
    };
    const report = (label, ok, detail = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ': ' + detail : ''}`);

    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle2' });
    await sleep(8000);
    await shot('01-board');

    const state = await page.evaluate(() => ({
        hash: location.hash,
        registered: window.__registered,
        tvDone: localStorage.getItem('mods:tvStreamingServer'),
        appText: (document.getElementById('app')?.innerText || '').slice(0, 120).replace(/\s+/g, ' '),
    }));
    report('app rendered', state.appText.length > 20, state.appText);
    report('media keys registered', state.registered.length >= 4, state.registered.join(', '));
    report('streaming server pointed at the Mac (once)', !!state.tvDone, state.tvDone || 'not set');

    // D-pad: spatial navigation moves focus
    await page.keyboard.press('ArrowDown');
    await sleep(400);
    await page.keyboard.press('ArrowRight');
    await sleep(400);
    const focused = await page.evaluate(() => {
        const el = document.activeElement;
        return el && el !== document.body ? (el.getAttribute('title') || el.textContent || el.className).toString().slice(0, 60) : null;
    });
    report('arrow keys move focus', !!focused, focused || 'nothing focused');
    await shot('02-focus');

    // Back from a page goes back; Back at the Board exits
    await page.evaluate(() => { location.hash = '#/settings'; });
    await sleep(2500);
    await shot('03-settings');
    console.log('debug', JSON.stringify(await page.evaluate(() => ({
        lock: !!document.querySelector('[data-focus-lock-disabled="false"]'),
        modals: Array.from(document.querySelectorAll('.modals-container')).map((c) => c.childElementCount),
        expanded: Array.from(document.querySelectorAll('[aria-expanded="true"]')).map((e) => e.className.slice(0, 40)),
        active: document.activeElement && document.activeElement.tagName + '.' + String(document.activeElement.className).slice(0, 40),
    }))));
    await key(10009);
    const afterBack = await page.evaluate(() => location.hash);
    report('Back leaves Settings', !afterBack.startsWith('#/settings'), afterBack);
    await page.evaluate(() => { location.hash = '#/'; });
    await sleep(1500);
    await key(10009);
    report('Back on the Board exits the app', await page.evaluate(() => window.__exited));

    // Settings → Mods shows the TV group
    await page.evaluate(() => { location.hash = '#/settings?section=mods'; });
    await sleep(2500);
    const tvGroup = await page.evaluate(() => {
        const el = document.querySelector('[data-row-id="mods-tv-server"], #mods-tv-server') ||
            Array.from(document.querySelectorAll('div')).find((d) => d.textContent.trim() === 'Stremio+ server');
        if (el) el.scrollIntoView({ block: 'center' });
        return !!el;
    });
    await sleep(800);
    report('Settings → Mods has the TV server row', tvGroup);
    await shot('04-mods-tv');

    // An addon installed on the Mac syncs with a loopback URL; the TV must still load its rows (worker rewrite)
    await page.evaluate(() => { location.hash = '#/addons?addon=' + encodeURIComponent('http://127.0.0.1:7010/manifest.json'); });
    await sleep(3000);
    const installed = await page.evaluate(() => {
        const b = Array.from(document.querySelectorAll('button, [role=button], div')).reverse()
            .find((e) => e.textContent.trim() === 'Install' && e.offsetParent !== null);
        if (b) b.click();
        return !!b;
    });
    await sleep(2500);
    await page.evaluate(() => { location.hash = '#/'; });
    await sleep(9000);
    const rtRow = await page.evaluate(() => /RT ·|Rotten|Certified Fresh/i.test(document.body.innerText));
    report('loopback addon (127.0.0.1:7010) loads rows on the TV', installed && rtRow, installed ? '' : 'no Install button');
    report('addon requests go to the Mac, not loopback', !addonHosts.has('127.0.0.1') && addonHosts.size > 0, Array.from(addonHosts).join(', '));
    await shot('05-board-rt');

    console.log(errors.length ? `${errors.length} page errors:\n  ` + Array.from(new Set(errors)).slice(0, 15).join('\n  ') : 'no page errors');
    await browser.close();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
