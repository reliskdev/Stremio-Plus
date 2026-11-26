// Smoke test for the Samsung TV build: serves web/build-tizen over http, opens it in headless Brave with
// a Tizen user agent at 1920x1080 and a stubbed `window.tizen`, then drives it with remote keys. Run it through
// `bin/stremio-plus test tv`, which puts the TV's own service bundle on :7010 instead of the Mac server.
// Needs `stremio-plus tv build` first. Shots in ./shots/tv-*.png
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
            application: {
                getCurrentApplication: () => ({ appInfo: { packageId: 'StrmPlusTV' }, exit: () => { window.__exited = true; } }),
                launchAppControl: (control, id, ok) => { window.__launched = id; ok(); },
            },
            ApplicationControl: function(operation) { this.operation = operation; },
        };
        window.webapis = { avplay: {} };
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
    page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url().slice(0, 120) + ' ' + (r.failure() && r.failure().errorText)));
    page.on('console', async (m) => { if (m.type() === 'error' && m.args().length > 1) { try { errors.push('detail: ' + (await m.args()[1].evaluate((e) => (e && (e.message || String(e))) + ' ' + ((e && e.stack) || '').slice(0, 400)))); } catch { /* */ } } });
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
        launched: window.__launched || null,
        service: !!document.body.innerText,
        appText: (document.getElementById('app')?.innerText || '').slice(0, 120).replace(/\s+/g, ' '),
    }));
    report('app rendered', state.appText.length > 20, state.appText);
    report('media keys registered', state.registered.length >= 4, state.registered.join(', '));
    const svc = await page.evaluate(() => fetch('http://127.0.0.1:7010/manifest.json').then((r) => r.json()).then((m) => m.id).catch((e) => String(e)));
    report('TV service answers on 127.0.0.1:7010', svc === 'community.rottentomatoes.picks', svc);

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

    // Settings → Mods: the addon server row says it runs on this TV
    await page.evaluate(() => { location.hash = '#/settings?section=mods'; });
    await sleep(3000);
    const onTv = await page.evaluate(() => {
        const el = Array.from(document.querySelectorAll('*')).find((d) => d.childElementCount === 0 && /on this TV/.test(d.textContent));
        if (el) el.scrollIntoView({ block: 'center' });
        return el ? el.textContent.trim() : null;
    });
    await sleep(800);
    report('Settings → Mods: addon server runs on this TV', !!onTv, onTv || '');
    await shot('04-mods-tv');

    // The RT addon (installed on the account with a 127.0.0.1:7010 URL) loads its rows from the TV's own service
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
    report('RT addon rows load from the TV service', installed && rtRow, installed ? '' : 'no Install button');
    const rt = await page.evaluate(() => fetch('http://127.0.0.1:7010/api/card/tt15239678?type=movie').then((r) => r.json()).then((j) => j.tomato).catch(() => null));
    report('RT scores from the TV service', typeof rt === 'number', String(rt));
    await shot('05-board-rt');

    console.log(errors.length ? `${errors.length} page errors:\n  ` + Array.from(new Set(errors)).slice(0, 15).join('\n  ') : 'no page errors');
    await browser.close();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
