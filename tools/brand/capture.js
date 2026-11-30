// Showcase captures of the modded UI for the README / GitHub page: stills at 2x and short motion clips,
// driven in headless Brave with the ui-test guest profile (no personal account or library shows).
//   node tools/brand/capture.js [stills|clips|all] [name...]   → tools/brand/.raw/{stills,clips}
// Needs the server on :7010/:7011 (bin/stremio-plus restart). Clips are recorded with a CDP screencast and encoded
// with Stremio's bundled ffmpeg (STREMIO_PLUS_FFMPEG overrides). compose.js turns the raw captures into .github/media.
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const puppeteer = require(path.join(__dirname, '..', 'ui-test', 'node_modules', 'puppeteer-core'));

const FFMPEG = process.env.STREMIO_PLUS_FFMPEG || '/Applications/Stremio.app/Contents/MacOS/ffmpeg';
const RAW = path.join(__dirname, '.raw');
const UI = 'http://127.0.0.1:7011/';
const W = 1440, H = 900;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [what = 'all', ...only] = process.argv.slice(2);
const want = (name) => !only.length || only.includes(name);

// A pointer drawn into the page, so hovers read in the clips (headless screencasts have no cursor).
const CURSOR = () => {
    if (document.getElementById('__cursor')) return;
    const c = document.createElement('div');
    c.id = '__cursor';
    c.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.5 L18.5 15.5 Z" fill="#000" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: 'fixed', left: '-40px', top: '-40px', zIndex: 2147483647, pointerEvents: 'none', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.5))' });
    document.documentElement.appendChild(c);
    document.addEventListener('mousemove', (e) => { c.style.left = e.clientX - 2 + 'px'; c.style.top = e.clientY - 2 + 'px'; }, true);
};

const centre = (page, sel, i = 0) => page.evaluate((sel, i) => {
    const el = document.querySelectorAll(sel)[i];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, sel, i);
const row = (title) => `[data-board-row="${title}"]`;
const scrollTo = (page, sel, block = 'center') => page.evaluate((sel, block) => {
    const el = document.querySelector(sel);
    el && el.scrollIntoView({ block, behavior: 'instant' });
    return !!el;
}, sel, block);
const clickText = (page, text) => page.evaluate((text) => {
    const el = [...document.querySelectorAll('button, [role=button], a, div')].reverse()
        .find((e) => e.textContent.trim() === text && e.offsetParent !== null);
    el && el.click();
    return !!el;
}, text);
// Smooth scroll of the element matching sel (or its scrolling ancestor) by dy over ms.
const glide = (page, sel, dy, ms) => page.evaluate((sel, dy, ms) => new Promise((done) => {
    let el = document.querySelector(sel);
    while (el && el.scrollHeight <= el.clientHeight + 2) el = el.parentElement;
    if (!el) return done(false);
    const from = el.scrollTop, t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const tick = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        el.scrollTop = from + dy * ease(t);
        t < 1 ? requestAnimationFrame(tick) : done(true);
    };
    requestAnimationFrame(tick);
}), sel, dy, ms);

// Spotlight: jump to slide i (pager dots carry the titles as labels), optionally pausing the slideshow.
const showSlide = (page, i, pause) => page.evaluate((i, pause) => {
    const pager = document.querySelector('[class*=spotlight] [class*=pager]');
    if (!pager) return false;
    const by = (label) => [...pager.querySelectorAll('[aria-label], [title]')].find((e) => (e.getAttribute('aria-label') || e.title) === label);
    if (pause) by('Pause slideshow')?.click();
    const dots = [...pager.querySelectorAll('[aria-label], [title]')].filter((e) => !/^(Previous|Next|Pause slideshow|Play slideshow|Spotlight)$/.test(e.getAttribute('aria-label') || e.title));
    dots[i]?.click();
    return dots.length;
}, i, pause);

const STILLS = {
    board: async (page) => {
        await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
        await sleep(6000);
        await showSlide(page, 0, true);
        await sleep(3500);
    },
    details: async (page) => {
        await page.goto(UI + '#/detail/movie/tt15239678/tt15239678', { waitUntil: 'networkidle2' });
        await sleep(9000);
    },
    'details-scrolled': async (page) => {
        await page.goto(UI + '#/detail/movie/tt15239678/tt15239678', { waitUntil: 'networkidle2' });
        await sleep(8000);
        await page.evaluate(() => {
            const b = [...document.querySelectorAll('[class*="body"], [class*="panel"]')].find((e) => e.scrollHeight > e.clientHeight + 50 && getComputedStyle(e).overflowY !== 'hidden');
            if (b) b.scrollTop = 520;
        });
        await sleep(2500);
    },
    ratings: async (page) => {
        await page.goto(UI + '#/detail/series/tt0903747', { waitUntil: 'networkidle2' });
        await sleep(7000);
        await page.evaluate(() => document.querySelector('button[class*=strip]')?.click());
        await sleep(2000);
    },
    episode: async (page) => {
        await page.goto(UI + '#/detail/series/tt11280740/' + encodeURIComponent('tt11280740:2:10'), { waitUntil: 'networkidle2' });
        await sleep(8000);
    },
    service: async (page) => {
        await page.goto(UI + '#/service/netflix', { waitUntil: 'networkidle2' });
        await sleep(8000);
        const b = await centre(page, '[class*=service-content] [class*=meta-item-container]', 1);
        if (b) { await page.mouse.move(b.x, b.y); await sleep(3500); }
    },
    discover: async (page) => {
        const M = 'http://127.0.0.1:7010/manifest.json';
        await page.goto(UI + '#/discover/' + encodeURIComponent(M) + '/movie/rt-movies-certified', { waitUntil: 'networkidle2' });
        await sleep(8000);
    },
    home: async (page) => {
        await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
        await sleep(8000);
        await scrollTo(page, row('Streaming services'), 'start');
        await page.evaluate(() => { const c = document.querySelector('[class*="board-content"]'); if (c) c.scrollTop -= 330; });
        await sleep(3000);
    },
    genres: async (page) => {
        await page.goto(UI + '#/genres?genre=scf', { waitUntil: 'networkidle2' });
        await sleep(8000);
    },
    mods: async (page) => {
        await page.goto(UI + '#/settings/mods', { waitUntil: 'networkidle2' });
        await sleep(3000);
        await page.evaluate(() => {
            const el = [...document.querySelectorAll('div')].find((e) => /^Mods$/i.test(e.textContent.trim()) && e.offsetParent);
            el && el.scrollIntoView({ block: 'start' });
        });
        await sleep(1500);
    },
};

const CLIPS = {
    // Spotlight with the trailer running behind it, then the next slide.
    hero: async (page, rec) => {
        await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
        await sleep(8000);
        await showSlide(page, 0, false);
        await sleep(4000);
        await rec.start();
        await sleep(3500);
        const next = await page.evaluate(() => {
            const b = [...document.querySelectorAll('[class*=spotlight] [class*=pager] [aria-label], [class*=spotlight] [class*=pager] [title]')]
                .find((e) => (e.getAttribute('aria-label') || e.title) === 'Next');
            if (!b) return null;
            const r = b.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        if (next) {
            await page.mouse.move(next.x - 260, next.y + 140);
            await page.mouse.move(next.x, next.y, { steps: 24 });
            await sleep(300);
            await page.mouse.click(next.x, next.y);
            await sleep(3200);
            await page.mouse.click(next.x, next.y);
            await sleep(3000);
            await page.mouse.move(next.x - 300, next.y + 200, { steps: 20 });
        }
        await sleep(800);
    },
    // Hover strips (Tomatometer / Popcornmeter / awards) along a service page row.
    hover: async (page, rec) => {
        await page.goto(UI + '#/service/netflix', { waitUntil: 'networkidle2' });
        await sleep(8000);
        // warm the score lookups so the clip doesn't wait on the network
        for (let i = 0; i < 5; i++) { const b = await centre(page, '[class*=service-content] [class*=meta-item-container]', i); if (b) { await page.mouse.move(b.x, b.y); await sleep(1500); } }
        await page.mouse.move(W / 2, 140);
        await sleep(800);
        await rec.start();
        await sleep(600);
        for (let i = 0; i < 5; i++) {
            const b = await centre(page, '[class*=service-content] [class*=meta-item-container]', i);
            if (!b) break;
            await page.mouse.move(b.x, b.y + 40, { steps: 18 });
            await sleep(1300);
        }
        await page.mouse.move(W / 2, 140, { steps: 18 });
        await sleep(900);
    },
    // Episode ratings: open the season x episode grid, switch to SeriesGraph community scores, close.
    ratings: async (page, rec) => {
        await page.goto(UI + '#/detail/series/tt0903747', { waitUntil: 'networkidle2' });
        await sleep(8000);
        await scrollTo(page, 'button[class*=strip]');
        await sleep(1500);
        await page.mouse.move(W / 2, H / 2);
        await rec.start();
        await sleep(700);
        const s = await centre(page, 'button[class*=strip]');
        if (s) { await page.mouse.move(s.x, s.y, { steps: 22 }); await sleep(400); await page.mouse.click(s.x, s.y); }
        await sleep(2200);
        const pill = await page.evaluate(() => {
            const e = [...document.querySelectorAll('[data-episode-ratings] button, [data-episode-ratings] [role=button], [data-episode-ratings] div')].reverse()
                .find((x) => x.textContent.trim() === 'SeriesGraph community' && x.offsetParent);
            if (!e) return null;
            const r = e.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        if (pill) { await page.mouse.move(pill.x, pill.y, { steps: 22 }); await sleep(300); await page.mouse.click(pill.x, pill.y); }
        await sleep(1800);
        const cell = await centre(page, '[data-episode-ratings] button[class*=cell]', 40);
        if (cell) { await page.mouse.move(cell.x, cell.y, { steps: 22 }); await sleep(1600); }
    },
    // Details: RT panel scrolling (scores, consensus, where to watch, trailer, photos).
    details: async (page, rec) => {
        await page.goto(UI + '#/detail/movie/tt15239678/tt15239678', { waitUntil: 'networkidle2' });
        await sleep(9000);
        await page.mouse.move(W * 0.7, H / 2);
        await rec.start();
        await sleep(1500);
        const sel = await page.evaluate(() => {
            const b = [...document.querySelectorAll('div')].find((e) => e.scrollHeight > e.clientHeight + 300 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.getBoundingClientRect().width > 300);
            if (!b) return null;
            b.setAttribute('data-glide', '1');
            return '[data-glide]';
        });
        if (sel) { await glide(page, sel, 520, 2600); await sleep(1800); await glide(page, sel, 520, 2600); await sleep(1800); }
    },
    // Dropdown: season menu opening and closing.
    dropdown: async (page, rec) => {
        await page.goto(UI + '#/detail/series/tt0773262', { waitUntil: 'networkidle2' });
        await sleep(8000);
        const label = await page.evaluate(() => {
            const el = [...document.querySelectorAll('[class*=multiselect] [class*=label], [class*=multiselect-menu] > div, [class*=seasons-bar] [class*=multiselect]')]
                .find((e) => /Season/i.test(e.textContent) && e.offsetParent);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        await page.mouse.move(W * 0.55, H * 0.5);
        await rec.start();
        await sleep(600);
        if (label) {
            await page.mouse.move(label.x, label.y, { steps: 20 }); await sleep(300); await page.mouse.click(label.x, label.y);
            await sleep(1400);
            await page.mouse.move(label.x, label.y + 130, { steps: 14 }); await sleep(800);
            await page.mouse.move(label.x, label.y, { steps: 10 }); await sleep(200); await page.mouse.click(label.x, label.y);
            await sleep(1200);
        }
    },
};

// CDP screencast → timestamped JPEG frames → constant-rate mp4 (the compose step makes the webp / gif).
async function recorder(page, name) {
    const dir = path.join(RAW, 'clips', name);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const cdp = await page.target().createCDPSession();
    const frames = [];
    cdp.on('Page.screencastFrame', (f) => {
        const file = path.join(dir, String(frames.length).padStart(5, '0') + '.jpg');
        fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
        frames.push({ file, t: f.metadata.timestamp });
        cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    let startedAt = 0;
    return {
        start: async () => { startedAt = Date.now() / 1000; await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 }); },
        stop: async () => {
            const end = Date.now() / 1000;
            await cdp.send('Page.stopScreencast').catch(() => {});
            await sleep(300);
            if (!frames.length) throw new Error(name + ': no frames');
            const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, ((frames[i + 1] ? frames[i + 1].t : end) - f.t)).toFixed(4)}`);
            list.push(`file '${frames[frames.length - 1].file}'`);
            const concat = path.join(dir, 'frames.txt');
            fs.writeFileSync(concat, list.join('\n') + '\n');
            const out = path.join(RAW, 'clips', name + '.mp4');
            execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', concat,
                '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-crf', '18', '-preset', 'slow', out]);
            console.log('clip', name, frames.length, 'frames,', (end - startedAt).toFixed(1) + 's →', path.relative(process.cwd(), out));
        },
    };
}

(async () => {
    fs.mkdirSync(path.join(RAW, 'stills'), { recursive: true });
    fs.mkdirSync(path.join(RAW, 'clips'), { recursive: true });
    const browser = await puppeteer.launch({
        executablePath: process.env.BROWSER_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        headless: 'new',
        userDataDir: path.join(__dirname, '..', 'ui-test', '.profile'),
        args: [`--window-size=${W},${H}`, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--hide-scrollbars', '--mute-audio'],
    });
    try {
        // Public media must never show an account or torrent / debrid sources: the profile has to be a guest with
        // Stremio's default addons (+ Rotten Tomatoes). Refuse to capture otherwise.
        const check = await browser.newPage();
        // fresh catalogs (e.g. a Spotlight lead set through STREMIO_PLUS_SPOTLIGHT_LEAD on the server)
        const cdp = await check.target().createCDPSession();
        await cdp.send('Network.clearBrowserCache');
        await check.goto(UI, { waitUntil: 'networkidle2' });
        const prof = await check.evaluate(() => {
            const k = Object.keys(localStorage).find((x) => /profile$/.test(x));
            const p = k ? JSON.parse(localStorage.getItem(k)) : null;
            return p ? { auth: !!p.auth, addons: p.addons.map((a) => a.manifest.name) } : null;
        });
        await check.close();
        const banned = /torrent|debrid|comet|mediafusion|jackett|knightcrawler|orion|peerflix|annatar|stremthru|easynews|usenet/i;
        if (!prof || prof.auth || prof.addons.some((n) => banned.test(n))) {
            throw new Error('capture profile must be a guest without torrent/debrid addons: ' + JSON.stringify(prof));
        }
        if (what === 'stills' || what === 'all') {
            const page = await browser.newPage();
            await page.setViewport({ width: W, height: H, deviceScaleFactor: 2 });
            for (const [name, fn] of Object.entries(STILLS)) {
                if (!want(name)) continue;
                await fn(page);
                await page.screenshot({ path: path.join(RAW, 'stills', name + '.png') });
                console.log('still', name);
                await page.mouse.move(5, 5);
            }
            await page.close();
        }
        if (what === 'clips' || what === 'all') {
            for (const [name, fn] of Object.entries(CLIPS)) {
                if (!want(name)) continue;
                const page = await browser.newPage();
                await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
                await page.evaluateOnNewDocument(`document.addEventListener('DOMContentLoaded', ${CURSOR});`);
                const rec = await recorder(page, name);
                await fn(page, rec);
                await rec.stop();
                await page.close();
            }
        }
    } finally {
        await browser.close();
    }
})().catch((e) => { console.error(e); process.exit(1); });
