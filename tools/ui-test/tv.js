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
        headless: process.env.HEADLESS === 'old' ? true : 'new', // HEADLESS=old for a Chromium 69 build (the TV's engine)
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

    // D-pad: the first press focuses something on screen
    await page.keyboard.press('ArrowDown');
    await sleep(400);
    const focused = await page.evaluate(() => {
        const el = document.activeElement;
        return el && el !== document.body ? (el.getAttribute('title') || el.textContent || el.className).toString().slice(0, 60) : null;
    });
    report('arrow keys move focus', !!focused, focused || 'nothing focused');

    // TV sizing, picker navigation (one card per press, view follows), Left into the nav column, no server warning
    const sizing = await page.evaluate(() => ({
        root: getComputedStyle(document.documentElement).fontSize,
        card: (document.querySelector('[class*="board-row-poster"] [class*="meta-item-container"]') || {}).getBoundingClientRect?.().width || 0,
        warning: !!document.querySelector('[class*="board-warning-container"]'),
        polyfill: typeof window.__spatialNavigation__ !== 'undefined',
    }));
    report('TV root font size 20px', sizing.root === '20px', sizing.root);
    report('Board posters at least 300px wide', sizing.card >= 300, Math.round(sizing.card) + 'px');
    report('no streaming server warning on the TV', !sizing.warning);
    report('spatial-navigation polyfill not loaded', !sizing.polyfill);

    const card = (n) => page.evaluate((n) => {
        const links = Array.from(document.querySelectorAll('[class*="board-row-poster"] [class*="meta-item-link"]'));
        const el = links[n];
        if (el) el.focus();
        return !!el;
    }, n);
    const where = () => page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const item = el.closest('[class*="meta-item-container"]');
        const row = el.closest('[class*="meta-row-container"]');
        const items = row ? Array.from(row.querySelectorAll('[class*="meta-item-container"]')) : [];
        const rows = Array.from(document.querySelectorAll('[class*="meta-row-container"]'));
        const r = el.getBoundingClientRect();
        return {
            nav: !!el.closest('nav'),
            item: item ? items.indexOf(item) : -1,
            row: row ? rows.indexOf(row) : -1,
            onScreen: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight,
            scrollLeft: row ? (row.querySelector('[class*="meta-items-container"]') || {}).scrollLeft : 0,
        };
    });
    await card(0);
    const start = await where();
    await page.keyboard.press('ArrowRight');
    await sleep(300);
    const right = await where();
    report('Right moves to the next card in the row', right && start && right.row === start.row && right.item === start.item + 1, JSON.stringify(right));
    // walk to the row's edge: the row must scroll so the focused card stays on screen
    for (let i = 0; i < 7; i++) { await page.keyboard.press('ArrowRight'); await sleep(150); }
    const far = await where();
    report('view follows focus along the row', far && far.item === start.item + 8 && far.onScreen && far.scrollLeft > 0, JSON.stringify(far));
    await page.keyboard.press('ArrowDown');
    await sleep(300);
    const down = await where();
    report('Down moves to the row below', down && down.row === far.row + 1 && down.onScreen, JSON.stringify(down));
    await shot('02-focus');
    // the focused row sits at one height (its title a quarter down the screen); the page slides under it
    const rowTop = () => page.evaluate(() => {
        const row = document.activeElement && document.activeElement.closest('[class*="meta-row-container"], [class*="scroll-row"]');
        return row ? Math.round(row.getBoundingClientRect().top) : null;
    });
    const y1 = await rowTop();
    await page.keyboard.press('ArrowDown');
    await sleep(500);
    const y2 = await rowTop();
    await page.keyboard.press('ArrowDown');
    await sleep(500);
    const y3 = await rowTop();
    // a quarter of the page scroller (it starts under the nav bar when there is no Spotlight)
    const anchor = await page.evaluate(() => {
        const c = document.querySelector('[class*="board-content"]:not([class*="board-content-container"])').getBoundingClientRect();
        return Math.round(c.top + c.height * 0.25);
    });
    report('focused row stays at the same height across rows (title a quarter down the scroller)', y1 !== null && Math.abs(y1 - y2) <= 2 && Math.abs(y2 - y3) <= 2 && Math.abs(y2 - anchor) <= 4, `${y1} / ${y2} / ${y3}, anchor ${anchor}`);
    await shot('02c-row-anchor');
    await card(0);
    await page.keyboard.press('ArrowLeft');
    await sleep(300);
    const left = await where();
    report('Left from the first card enters the nav column', left && left.nav, JSON.stringify(left));
    await shot('02b-nav-focus');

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
    const rt = await page.evaluate(() => Promise.race([
        fetch('http://127.0.0.1:7010/api/card/tt15239678?type=movie').then((r) => r.json()).then((j) => j.tomato).catch(() => null),
        new Promise((r) => setTimeout(() => r('timeout'), 30000)),
    ]));
    report('RT scores from the TV service', typeof rt === 'number', String(rt));
    await shot('05-board-rt');

    // Details page (series) with the RT panel: on Chromium 69 (no flex gap / aspect-ratio) it collapsed
    await page.evaluate(() => { location.hash = '#/detail/series/tt0903747'; });
    await sleep(10000);
    const details = await page.evaluate(() => {
        const h = (sel) => { const el = document.querySelector(sel); return el ? Math.round(el.getBoundingClientRect().height) : -1; };
        const panel = document.querySelector('[class*="rt-panel"]');
        const kids = panel ? Array.from(panel.children).map((c) => Math.round(c.getBoundingClientRect().height)) : [];
        const gaps = panel ? Array.from(panel.children).slice(1).map((c, i) => Math.round(c.getBoundingClientRect().top - panel.children[i].getBoundingClientRect().bottom)) : [];
        return { panel: h('[class*="rt-panel"]'), trailer: h('[class*="rt-panel"] [class*="trailer"]'), photo: h('[class*="rt-panel"] [class*="photo-"]'), still: h('[class*="still-"]'), kids, gaps, ua: (navigator.userAgent.match(/Chrom(e|ium)\/\d+/) || [navigator.userAgent.slice(0, 40)])[0] };
    });
    report('Details: RT panel laid out (trailer / still have height, sections spaced)', details.panel > 300 && details.trailer > 100 && details.gaps.every((g) => g >= 10), JSON.stringify(details));
    await shot('06-details');

    console.log(errors.length ? `${errors.length} page errors:\n  ` + Array.from(new Set(errors)).slice(0, 15).join('\n  ') : 'no page errors');
    await browser.close();
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
