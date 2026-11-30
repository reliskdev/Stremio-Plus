// UI test harness: drives the modded Stremio UI (http://127.0.0.1:7011) in headless Brave and saves screenshots to ./shots.
// Usage: node test.js [all|install|board|discover|details|interact|flix|episode|player|tooltip|episodes|mods|motion|recs|services|scores|heatmap|random|upnext|intro|chrome]  (or: bin/stremio-plus test <step>)
const puppeteer = require('puppeteer-core');
const path = require('path');

const OUT = path.join(__dirname, 'shots');
require('fs').mkdirSync(OUT, { recursive: true });
const UI = 'http://127.0.0.1:7011/';
const MANIFEST = 'http://127.0.0.1:7010/manifest.json'; // the old RT addon (RT is built into Stremio+ now)
const CINEMETA = 'https://v3-cinemeta.strem.io/manifest.json';
const step = process.argv[2] || 'all';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.BROWSER_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    headless: 'new',
    userDataDir: path.join(__dirname, '.profile'),
    args: ['--window-size=1600,1000', '--autoplay-policy=no-user-gesture-required', '--no-first-run'],
    defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  const shot = async (name) => { await page.screenshot({ path: path.join(OUT, name + '.png') }); console.log('shot', name); };
  const clickText = async (text) => page.evaluate((text) => {
    const el = [...document.querySelectorAll('button, [role=button], a, div')].reverse()
      .find((e) => e.textContent.trim() === text && e.offsetParent !== null);
    if (el) { el.click(); return true; }
    return false;
  }, text);

  await page.goto(UI, { waitUntil: 'networkidle2' });
  await sleep(2500);

  if (step === 'all' || step === 'install') {
    // Skip intro / login if shown
    // RT is built into Stremio+: nothing to install (the Board removes an old RT addon from the account)
    console.log('install: nothing to do, RT is built in');
  }

  if (step === 'all' || step === 'board') {
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await sleep(9000);
    await shot('02-board');
    await sleep(5000);
    await shot('03-board-trailer');
  }

  if (step === 'all' || step === 'discover') {
    await page.goto(UI + '#/discover/' + encodeURIComponent(CINEMETA) + '/movie/top', { waitUntil: 'networkidle2' });
    await sleep(7000);
    await shot('04-discover');
    // scroll the poster grid a little to check the fade under the filter row
    await page.evaluate(() => {
      const g = [...document.querySelectorAll('div')].find((e) => getComputedStyle(e).display === 'grid' && e.scrollHeight > e.clientHeight + 50);
      if (g) g.scrollTop = 220;
    });
    await sleep(800);
    await shot('04b-discover-grid-scrolled');
    // scroll the preview panel down to see the trailer/photos/cast
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('[class*="body"]')].find((e) => e.scrollHeight > e.clientHeight + 50);
      if (b) b.scrollTop = 99999;
    });
    await sleep(1500);
    await shot('05-discover-scrolled');
    // scroll-edge fades on the preview body: bottom at the top, both mid-way, top at the end
    const fades = () => page.evaluate(() => {
      const b = [...document.querySelectorAll('[class*="meta-preview"] [class*="body"]')].find((e) => e.scrollHeight > e.clientHeight + 50);
      return b ? `class=${b.className.replace(/-[\w]{5}\b/g, '')} mask=${getComputedStyle(b).maskImage.slice(0, 90)}` : 'no scrollable body';
    });
    console.log('fade at end:', await fades());
    await page.evaluate(() => { const b = [...document.querySelectorAll('[class*="meta-preview"] [class*="body"]')].find((e) => e.scrollHeight > e.clientHeight + 50); if (b) b.scrollTop = 0; });
    await sleep(600);
    console.log('fade at top:', await fades());
    await shot('05b-preview-fade-top');
    await page.evaluate(() => { const b = [...document.querySelectorAll('[class*="meta-preview"] [class*="body"]')].find((e) => e.scrollHeight > e.clientHeight + 50); if (b) b.scrollTop = 380; });
    await sleep(600);
    console.log('fade mid:', await fades());
    await shot('05c-preview-fade-mid');
  }

  if (step === 'flix') {
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await sleep(7000);
    await shot('10-home');
    // scroll down to rows
    await page.evaluate(() => { const c = document.querySelector('[class*="board-content"]'); if (c) c.scrollTop = 520; });
    await sleep(2500);
    await shot('11-home-rows');
    // hover a card in the first flix row
    const cards = await page.$$('section[data-board-row] a[href]');
    console.log('flix cards:', cards.length);
    if (cards[2]) {
      await cards[2].hover();
      await sleep(3500);
      await shot('12-hover-preview');
    }
    await page.mouse.move(5, 5);
    await page.goto(UI + '#/discover/' + encodeURIComponent(CINEMETA) + '/movie/top', { waitUntil: 'networkidle2' });
    await sleep(6000);
    const items = await page.$$('[class*="meta-item-container"]');
    if (items[3]) { await items[3].hover(); await sleep(900); }
    await shot('13-discover-clean');
    await page.goto(UI + '#/settings/mods', { waitUntil: 'networkidle2' });
    await sleep(2500);
    await shot('14-settings-mods');
  }

  if (step === 'interact') {
    await page.goto(UI + '#/discover/' + encodeURIComponent(CINEMETA) + '/movie/top', { waitUntil: 'networkidle2' });
    await sleep(6000);
    const clicked = await page.evaluate(() => {
      const b = document.querySelector('button[aria-label="Play trailer"]');
      if (b) { b.scrollIntoView({ block: 'center' }); b.click(); return true; }
      return false;
    });
    console.log('trailer button clicked:', clicked);
    await sleep(5000);
    const vid = await page.evaluate(() => {
      const v = document.querySelector('video[controls]');
      return v ? { t: v.currentTime, paused: v.paused, ready: v.readyState, err: v.error && v.error.code } : null;
    });
    console.log('trailer video state:', JSON.stringify(vid));
    await shot('07-trailer-playing');
    const opened = await page.evaluate(() => {
      const p = document.querySelector('button[aria-label*="Blue Film"], button[aria-label="Photo"]');
      const any = p || [...document.querySelectorAll('button')].find((b) => b.querySelector('img') && b.closest('[class*="photos"]'));
      if (any) { any.click(); return true; }
      return false;
    });
    console.log('photo opened:', opened);
    await sleep(1500);
    await shot('08-lightbox');
    await page.keyboard.press('Escape');
    // Cinemeta (non-RT catalog) title: does the slug-guess lookup work?
    await page.goto(UI + '#/discover/' + encodeURIComponent('https://v3-cinemeta.strem.io/manifest.json') + '/series/top', { waitUntil: 'networkidle2' });
    await sleep(8000);
    await shot('09-cinemeta-series');
  }

  if (step === 'all' || step === 'details') {
    await page.goto(UI + '#/detail/movie/tt15239678/tt15239678', { waitUntil: 'networkidle2' });
    await sleep(8000);
    await shot('06-details');
  }

  if (step === 'all' || step === 'episode') {
    // Episode hero: IMDb rating + RT Tomatometer (Severance S2E10), IMDb only (Dexter S1E3)
    await page.goto(UI + '#/detail/series/tt11280740/' + encodeURIComponent('tt11280740:2:10'), { waitUntil: 'networkidle2' });
    await sleep(8000);
    await shot('12-episode-rt');
    await page.goto(UI + '#/detail/series/tt0773262/' + encodeURIComponent('tt0773262:1:3'), { waitUntil: 'networkidle2' });
    await sleep(8000);
    await shot('13-episode-imdb');
  }

  if (step === 'all' || step === 'player') {
    // Player header scrim over a bright frame: open the player for an episode, paint the frame light grey, show the overlay
    const stream = Buffer.from(require('zlib').deflateSync(JSON.stringify({ url: 'http://127.0.0.1:7010/none.mp4' }))).toString('base64');
    await page.goto(UI + '#/player/' + encodeURIComponent(stream) + '/' + encodeURIComponent('https://v3-cinemeta.strem.io/manifest.json') + '/' + encodeURIComponent('https://v3-cinemeta.strem.io/manifest.json') + '/series/tt2861424/' + encodeURIComponent('tt2861424:7:7'), { waitUntil: 'networkidle2' });
    await sleep(6000);
    await page.addStyleTag({ content: '[class*="player-container"]{background:#d6d6d6!important} [class*="background-layer"],[class*="error-layer"],[class*="buffering-layer"],video{display:none!important}' });
    await page.mouse.move(800, 400); await sleep(150); await page.mouse.move(820, 420); await sleep(600);
    await shot('22-player-header');
  }

  if (step === 'all' || step === 'tooltip') {
    // Hover tooltip on the Details action buttons (library + like), in the default (monochrome) scheme
    await page.goto(UI + '#/detail/series/tt11280740/' + encodeURIComponent('tt11280740:2:10'), { waitUntil: 'networkidle2' });
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('mods:settings') || '{}'); delete s.accent;
      localStorage.setItem('mods:settings', JSON.stringify(s));
    });
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(6000);
    await page.mouse.move(202, 926);
    await sleep(150);
    await shot('14-tooltip-early');
    await sleep(700);
    await shot('15-tooltip');
    console.log('tooltip:', await page.evaluate(() => {
      const t = [...document.querySelectorAll('[class*=tooltip-container]')].find((e) => e.className.includes('active'));
      return t ? getComputedStyle(t).backgroundColor + ' | ' + getComputedStyle(t).backdropFilter : 'none active';
    }));
  }

  if (step === 'all' || step === 'episodes') {
    // Episode list: IMDb ratings per row, no search, season dropdown
    await page.goto(UI + '#/detail/series/tt0773262', { waitUntil: 'networkidle2' });
    await page.evaluate(() => { // the default accent (monochrome) unless the profile saved another
      const s = JSON.parse(localStorage.getItem('mods:settings') || '{}'); delete s.accent;
      localStorage.setItem('mods:settings', JSON.stringify(s));
    });
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(8000);
    await shot('16-episode-list');
    const radius = () => page.evaluate(() => getComputedStyle(document.querySelector('[class*=seasons-bar] [class*=multiselect-menu]')).borderRadius);
    console.log('closed radius:', await radius());
    // freeze the open/close animations halfway to look at the motion
    const freeze = (t) => page.evaluate((t) => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = t; }), t);
    const resume = () => page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
    await clickText('Season 1');
    await freeze(110);
    await shot('17a-season-dropdown-opening');
    await resume();
    await sleep(600);
    await shot('17-season-dropdown');
    console.log('sheet:', await page.evaluate(() => {
      const m = document.querySelector('[data-side]');
      const l = document.querySelector('[data-popup-side]');
      if (!m || !l) return 'not found';
      const ms = getComputedStyle(m), ls = getComputedStyle(l);
      return JSON.stringify({ side: m.dataset.side, anim: ms.animationName, dur: ms.animationDuration, menuRadius: ms.borderRadius,
        labelRadius: ls.borderRadius, labelBg: ls.backgroundColor, menuBg: ms.backgroundColor, gap: m.getBoundingClientRect().top - l.getBoundingClientRect().bottom });
    }));
    const state = () => page.evaluate(() => {
      const el = document.querySelector('[class*=seasons-bar] [class*=multiselect-menu]');
      return getComputedStyle(el).borderRadius + ' | ' + (el.className.includes('active') ? 'active' : '-') + ' | sheet:' + !!document.querySelector('[data-side]');
    });
    // close by clicking the label again (click + reading inside the page, so the 160ms close timer can't race us)
    console.log('closing via label:', await page.evaluate(() => new Promise((done) => {
      const el = document.querySelector('[class*=seasons-bar] [class*=multiselect-menu]');
      const read = () => getComputedStyle(el).borderRadius + ' | ' + (el.className.includes('active') ? 'active' : '-') + ' | sheet:' + !!document.querySelector('[data-side]');
      document.elementFromPoint(1380, 128).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      document.elementFromPoint(1380, 128).click();
      setTimeout(() => { const mid = read(); setTimeout(() => done('80ms: ' + mid + ' || 400ms: ' + read()), 320); }, 80);
    })));
    await resume();
    await sleep(500);
    // reopen and pick another season
    await page.mouse.click(1380, 128);
    await sleep(500);
    await clickText('Season 2');
    await freeze(80);
    console.log('closing via option:', await state());
    await resume();
    await sleep(500);
    console.log('after close:', await radius(), await page.evaluate(() => !!document.querySelector('[data-side]')));
  }

  if (step === 'all' || step === 'mods') {
    await page.goto(UI + '#/settings', { waitUntil: 'networkidle2' });
    await sleep(3000);
    await clickText('Mods');
    await sleep(1500);
    await shot('18-settings-mods');
    // Streams group (stream preferences)
    await page.evaluate(() => document.querySelector('[data-row-id="mods-streamQuality"], #mods-streamQuality')?.scrollIntoView({ block: 'start' }) ?? [...document.querySelectorAll('div')].find((e) => e.textContent.trim() === 'Preferred quality')?.scrollIntoView({ block: 'center' }));
    await sleep(800);
    await shot('18b-settings-streams');
    await clickText('1080p');
    await clickText('10 GB');
    await sleep(500);
    console.log('saved prefs:', await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('mods:settings') || '{}'); return JSON.stringify({ q: s.streamQuality, gb: s.streamMaxGb }); }));
    await shot('18c-settings-streams-set');
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('mods:settings') || '{}'); delete s.streamQuality; delete s.streamMaxGb; localStorage.setItem('mods:settings', JSON.stringify(s)); });
  }

  if (step === 'all' || step === 'motion') {
    // dropdown curves + reopen + reduced motion, instant neighbour tooltips, lightbox, score fade
    await page.goto(UI + '#/detail/series/tt0773262', { waitUntil: 'networkidle2' });
    await sleep(8000);
    const anim = () => page.evaluate(() => document.getAnimations().map((a) => `${a.animationName || a.transitionProperty}:${a.effect.getTiming().duration}ms:${a.effect.getTiming().easing}`).join(' , '));
    await page.mouse.click(1380, 128); await sleep(30);
    console.log('open:', await anim(), '| sheet timing:', await page.evaluate(() => { const m = document.querySelector('[data-side]'); return getComputedStyle(m).animationName + ' ' + getComputedStyle(m).animationTimingFunction; }));
    await sleep(400);
    // two real clicks on the label: the first closes, the second lands while the sheet is still folding away
    const t0 = Date.now();
    await page.mouse.click(1380, 128);
    await page.mouse.click(1380, 128);
    const gap = Date.now() - t0;
    await sleep(400);
    console.log(`reopen mid-close (2nd click ${gap}ms after the 1st):`, 'sheet open after 400ms: ' + await page.evaluate(() => !!document.querySelector('[data-side]')));
    // and a single click still closes
    await page.mouse.click(1380, 128); await sleep(400);
    console.log('single click closes:', await page.evaluate(() => !document.querySelector('[data-side]')));
    await page.mouse.click(1380, 128); await sleep(400);
    await page.keyboard.press('Escape'); await sleep(500);
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.mouse.click(1380, 128); await sleep(30);
    console.log('reduced:', await anim());
    await page.keyboard.press('Escape'); await sleep(500);
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
    // lightbox
    await page.mouse.click(110, 943);
    await sleep(60);
    const opened = await page.evaluate(() => !!document.querySelector('[class*=lightbox]'));
    const lbAnim = () => page.evaluate(() => document.getAnimations().filter((a) => /lightbox/.test(a.animationName)).map((a) => `${a.animationName}:${getComputedStyle(a.effect.target).animationDuration}:${getComputedStyle(a.effect.target).animationTimingFunction}`).join(' , '));
    console.log('lightbox:', opened, await lbAnim());
    await sleep(400);
    await shot('19-lightbox');
    await page.keyboard.press('Escape'); await sleep(60);
    console.log('lightbox closing:', await lbAnim());
    await sleep(300);
    console.log('lightbox gone:', await page.evaluate(() => !document.querySelector('[class*=lightbox]')));
    // tooltips: first waits, the neighbour is instant
    await page.goto(UI + '#/detail/series/tt11280740/' + encodeURIComponent('tt11280740:2:10'), { waitUntil: 'networkidle2' });
    await sleep(6000);
    const tip = () => page.evaluate(() => { const t = [...document.querySelectorAll('[class*=tooltip-container]')].find((e) => e.className.includes('active'));
      return t ? `${t.textContent} instant=${t.className.includes('instant')} opacity=${getComputedStyle(t).opacity}` : 'none'; });
    await page.mouse.move(202, 926); await sleep(100);
    console.log('first tooltip @100ms:', await tip());
    await sleep(600);
    console.log('first tooltip @700ms:', await tip());
    await page.mouse.move(251, 926); await sleep(60);
    console.log('neighbour @60ms:', await tip());
    await page.mouse.move(800, 500); await sleep(1500);
    await page.mouse.move(202, 926); await sleep(100);
    console.log('fresh hover after a pause @100ms:', await tip());
  }

  if (step === 'all' || step === 'recs') {
    // Board recommendations. The guest profile's library is empty, so seed taste the way useTaste caches it.
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await page.evaluate(() => localStorage.removeItem('mods:taste'));
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(5000);
    console.log('taste read from library:', await page.evaluate(() => localStorage.getItem('mods:taste')));
    await page.evaluate(() => localStorage.setItem('mods:taste', JSON.stringify({
      seeds: [{ id: 'tt15239678', type: 'movie', name: 'Dune: Part Two' }, { id: 'tt11280740', type: 'series', name: 'Severance' }],
      exclude: ['tt15239678', 'tt11280740'], at: Date.now(),
    })));
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(8000);
    const rows = () => page.evaluate(() => [...document.querySelectorAll('[data-board-row]')].map((r) => r.getAttribute('data-board-row')).join(' | '));
    console.log('rows:', await rows());
    await shot('23-recs-board');
    await page.evaluate(() => { const r = document.querySelector('[data-board-row="Picked for you"]'); r && r.scrollIntoView({ block: 'start' }); });
    await sleep(1200);
    await shot('24-recs-rows');
    await page.evaluate(() => { const r = document.querySelector('[data-board-row^="Top this week on HBO"]'); r && r.scrollIntoView({ block: 'center' }); });
    await sleep(1200);
    await shot('25-recs-rows-2');
    await page.evaluate(() => { const r = document.querySelector('[data-board-row^="Because you watched"]'); r && r.scrollIntoView({ block: 'center' }); });
    await sleep(1200);
    await shot('25b-recs-because');
    await page.evaluate(() => { const a = document.querySelector('[data-board-row^="Because you watched"] a[href]'); a && a.click(); });
    await sleep(2500);
    console.log('card opened:', await page.evaluate(() => location.hash));
    await page.goto(UI + '#/settings/mods', { waitUntil: 'networkidle2' });
    await sleep(2000);
    await page.evaluate(() => { const r = document.querySelector('[data-row-id=mods-services], #mods-services') || [...document.querySelectorAll('div')].find((d) => d.textContent.trim() === 'Your services'); r && r.scrollIntoView({ block: 'center' }); });
    await sleep(600);
    await shot('29-mods-home');
    // Genres page
    await page.goto(UI + '#/genres?genre=hrr', { waitUntil: 'networkidle2' });
    await sleep(5000);
    await shot('26-genres');
    console.log('clicked service menu:', await clickText('All services'));
    await sleep(1200);
    console.log('menu:', await page.evaluate(() => { const d = [...document.querySelectorAll('[class*=dropdown]')].map((e) => { const r = e.getBoundingClientRect(); return `${e.className.slice(0,60)} ${Math.round(r.top)},${Math.round(r.height)} op=${getComputedStyle(e).opacity} vis=${getComputedStyle(e).visibility}`; }); return d.join(' || ') + ' top@=' + (document.elementFromPoint(340, 300)?.className || '') + ' clip=' + getComputedStyle(document.querySelector('[class*=dropdown]')).clipPath + ' parentOverflow=' + [...(function*(e){while(e){yield e; e=e.parentElement;}})(document.querySelector('[class*=dropdown]'))].slice(0,6).map(e=>e.className.slice(0,25)+':'+getComputedStyle(e).overflow+':'+getComputedStyle(e).zIndex).join(' > '); }));
    await shot('27-genres-service-menu');
    console.log('picked Netflix:', await clickText('Netflix'));
    await sleep(4000);
    console.log('url:', await page.evaluate(() => location.hash));
    await shot('28-genres-netflix');
    const count = () => page.evaluate(() => document.querySelectorAll('[class*=grid] [class*=meta-item-container]').length);
    console.log('items before scroll:', await count());
    await page.evaluate(() => { const c = document.querySelector('[class*=genres-content]'); c.scrollTop = c.scrollHeight; });
    await sleep(4000);
    console.log('items after scroll:', await count());
  }

  if (step === 'all' || step === 'services') {
    // Streaming services row on the Board and a service page (#/service/netflix).
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await page.evaluate(() => localStorage.setItem('mods:taste', JSON.stringify({
      seeds: [{ id: 'tt15239678', type: 'movie', name: 'Dune: Part Two' }, { id: 'tt11280740', type: 'series', name: 'Severance' }],
      exclude: ['tt15239678', 'tt11280740'], at: Date.now(),
    })));
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(8000);
    console.log('rows:', await page.evaluate(() => [...document.querySelectorAll('[data-board-row]')].map((r) => r.getAttribute('data-board-row')).join(' | ')));
    await page.evaluate(() => { const r = document.querySelector('[data-board-row="Streaming services"]'); r && r.scrollIntoView({ block: 'center' }); });
    await sleep(1500);
    await shot('30-services-row');
    // Cinemeta cards carry no RT scores; hovering one looks them up.
    await page.evaluate(() => { const r = document.querySelector('[data-board-row="Popular - Movie"]'); r && r.scrollIntoView({ block: 'center' }); });
    await sleep(1200);
    const cm = await page.evaluate(() => { const el = document.querySelector('[data-board-row="Popular - Movie"] [class*=meta-item-container]'); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await page.mouse.move(cm.x, cm.y);
    await sleep(6000);
    console.log('cinemeta hover:', await page.evaluate(() => document.querySelector('[data-board-row="Popular - Movie"] [class*=meta-item-container] [class*=mod-hover]')?.innerText.replace(/\s+/g, ' ')));
    await shot('30b-cinemeta-hover');
    await page.mouse.move(5, 500);
    await page.evaluate(() => { const a = document.querySelector('[data-board-row="Streaming services"] a[href="#/service/netflix"]'); a && a.click(); });
    await sleep(7000);
    console.log('opened:', await page.evaluate(() => location.hash));
    console.log('sections:', await page.evaluate(() => [...document.querySelectorAll('[data-board-row]')].map((r) => `${r.getAttribute('data-board-row')} (${r.querySelectorAll('[class*=meta-item-container]').length})`).join(' | ')));
    await shot('31-service-page');
    // Hover strip: Tomatometer left, Popcornmeter right (first card, then one further along that may need a lookup)
    for (const [i, name] of [[0, '31b-hover-scores'], [5, '31c-hover-scores-lazy']]) {
      const box = await page.evaluate((i) => { const el = document.querySelectorAll('[class*=service-content] [class*=meta-item-container]')[i]; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, i);
      await page.mouse.move(box.x, box.y);
      await sleep(2500);
      console.log(name, await page.evaluate((i) => document.querySelectorAll('[class*=service-content] [class*=meta-item-container]')[i].querySelector('[class*=mod-hover]')?.innerText.replace(/\s+/g, ' '), i));
      await shot(name);
    }
    await page.mouse.move(5, 500);
    await page.evaluate(() => { const t = document.querySelector('[class*=service-content] [class*=track]'); t.scrollLeft = 900; });
    await sleep(800);
    await shot('32-service-row-scrolled');
    // Award icons: first card of "Top rated movies" (Oscar winners) and "Top rated shows" (Emmys)
    for (const [title, name] of [['Top rated movies', '31d-award-movie'], ['Top rated shows', '31e-award-show']]) {
      await page.evaluate((t) => { const r = [...document.querySelectorAll('[class*=service-content] [data-board-row]')].find((x) => x.getAttribute('data-board-row') === t); r.scrollIntoView({ block: 'center' }); }, title);
      await sleep(800);
      const b = await page.evaluate((t) => { const r = [...document.querySelectorAll('[class*=service-content] [data-board-row]')].find((x) => x.getAttribute('data-board-row') === t); const el = r.querySelector('[class*=meta-item-container]').getBoundingClientRect(); return { x: el.x + el.width / 2, y: el.y + el.height / 2 }; }, title);
      await page.mouse.move(b.x, b.y);
      await sleep(4000);
      console.log(name, await page.evaluate((t) => { const r = [...document.querySelectorAll('[class*=service-content] [data-board-row]')].find((x) => x.getAttribute('data-board-row') === t); const h = r.querySelector('[class*=mod-hover]'); return h?.innerText.replace(/\s+/g, ' ') + ' | award title=' + (h?.querySelector('[title]')?.getAttribute('title') || '-'); }, title));
      await shot(name);
      await page.mouse.move(5, 500);
    }
    await page.evaluate(() => { const c = document.querySelector('[class*=service-content]'); c.scrollTop = c.scrollHeight; });
    await sleep(1500);
    await shot('33-service-page-bottom');
    // Back button (top-left chevron) returns to the Board
    console.log('back button:', await page.evaluate(() => !!document.querySelector('[class*=service-container] [class*=back-button-container]')));
    await page.evaluate(() => document.querySelector('[class*=service-container] [class*=back-button-container]')?.click());
    await sleep(2500);
    console.log('after back:', await page.evaluate(() => location.hash));
  }

  if (step === 'all' || step === 'scores') {
    // Hover scores on Search results and Library cards (same /api/card lookup as the Board).
    const hoverFirst = async (scope, name) => {
      const b = await page.evaluate((scope) => { const el = document.querySelector(scope + ' [class*=meta-item-container]'); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, scope);
      if (!b) { console.log(name, 'no card'); await shot(name); return; }
      await page.mouse.move(b.x, b.y);
      await sleep(5000);
      console.log(name, await page.evaluate((scope) => document.querySelector(scope + ' [class*=meta-item-container] [class*=mod-hover]')?.innerText.replace(/\s+/g, ' ') || '(no hover strip)', scope));
      await shot(name);
      await page.mouse.move(5, 500);
    };
    await page.goto(UI + '#/search?search=' + encodeURIComponent('dune part two'), { waitUntil: 'networkidle2' });
    await sleep(6000);
    await hoverFirst('[class*=search-container]', '40-search-hover');
    // Put a known title in the library, then hover it there.
    await page.goto(UI + '#/detail/movie/tt0110912/tt0110912', { waitUntil: 'networkidle2' });
    await sleep(5000);
    console.log('library add:', await page.evaluate(() => { const els = [...document.querySelectorAll('[title], [aria-label]')]; const b = els.find((e) => /library/i.test(e.getAttribute('title') || e.getAttribute('aria-label') || '')); if (!b) return 'no button; titles: ' + els.map((e) => e.getAttribute('title') || e.getAttribute('aria-label')).slice(0, 30).join(' / '); const t = b.getAttribute('title') || b.getAttribute('aria-label'); if (/remove/i.test(t)) return 'already in'; b.click(); return 'added (' + t + ')'; }));
    await sleep(1500);
    await page.goto(UI + '#/library', { waitUntil: 'networkidle2' });
    await sleep(5000);
    await hoverFirst('[class*=library-container]', '41-library-hover');
  }

  if (step === 'all' || step === 'heatmap') {
    // Episode ratings: strip on series Details → popup (SeriesGraph scores, watched ticks, Mark watched)
    const q = (sel) => page.evaluate((sel) => !!document.querySelector(sel), sel);
    await page.goto(UI + '#/detail/series/tt0773262', { waitUntil: 'networkidle2' });
    await sleep(8000);
    console.log('strip:', await page.evaluate(() => { const s = document.querySelector('button[class*=strip]'); if (!s) return null; s.scrollIntoView({ block: 'center' }); return s.innerText.replace(/\s+/g, ' '); }));
    await sleep(600);
    await shot('42-ratings-strip');
    await page.evaluate(() => document.querySelector('button[class*=strip]')?.click());
    await sleep(1500);
    console.log('popup:', await page.evaluate(() => { const p = document.querySelector('[data-episode-ratings]'); return p ? { cells: p.querySelectorAll('button[class*=cell]').length, first: p.querySelector('button[class*=cell]')?.title, progress: p.querySelector('[class*=progress]')?.innerText } : null; }));
    await shot('43-ratings-popup');
    // Tick off S1 E1 and S1 E2, check the count, then untick them again
    await clickText('Mark watched');
    await sleep(300);
    for (const t of ['S1 E1', 'S1 E2']) await page.evaluate((t) => [...document.querySelectorAll('[data-episode-ratings] [class*=cell]')].find((b) => b.title.startsWith(t + ' '))?.click(), t);
    await sleep(1500);
    console.log('after tick:', await page.evaluate(() => ({ progress: document.querySelector('[data-episode-ratings] [class*=progress]')?.innerText, ticks: document.querySelectorAll('[data-episode-ratings] button[class*=watched]').length })));
    await shot('44-ratings-ticked');
    await clickText('SeriesGraph community');
    await sleep(600);
    console.log('community first:', await page.evaluate(() => document.querySelector('[data-episode-ratings] button[class*=cell]')?.title));
    await shot('45-ratings-community');
    for (const t of ['S1 E1', 'S1 E2']) await page.evaluate((t) => [...document.querySelectorAll('[data-episode-ratings] [class*=cell]')].find((b) => b.title.startsWith(t + ' '))?.click(), t);
    await sleep(1200);
    console.log('after untick:', await page.evaluate(() => document.querySelector('[data-episode-ratings] [class*=progress]')?.innerText));
    await clickText('Done');
    // Normal click opens the episode and closes the popup
    await page.evaluate(() => [...document.querySelectorAll('[data-episode-ratings] [class*=cell]')].find((b) => b.title.startsWith('S2 E3 '))?.click());
    await sleep(2500);
    console.log('opened:', await page.evaluate(() => decodeURIComponent(location.hash)), 'popup open:', await q('[data-episode-ratings]'));
    // Long seasons: Breaking Bad strip
    await page.goto(UI + '#/detail/series/tt0903747', { waitUntil: 'networkidle2' });
    await sleep(7000);
    await page.evaluate(() => document.querySelector('button[class*=strip]')?.click());
    await sleep(1500);
    await shot('46-ratings-popup-bb');
  }


  if (step === 'all' || step === 'random') {
    // Random great episode (Details strip). Nothing watched → any Great+ episode; partway → only watched ones.
    const DEX = UI + '#/detail/series/tt0773262';
    const press = async () => {
      await page.goto(DEX, { waitUntil: 'networkidle2' });
      await sleep(5000);
      await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'Random great episode'); b.scrollIntoView({ block: 'center' }); b.click(); });
      await sleep(2000);
      return page.evaluate(() => decodeURIComponent(location.hash).split('/').pop());
    };
    await page.goto(DEX, { waitUntil: 'networkidle2' });
    await sleep(6000);
    await page.evaluate(() => [...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'Random great episode')?.scrollIntoView({ block: 'center' }));
    await sleep(500);
    await shot('47-random-button');
    const picks = [];
    for (let i = 0; i < 4; i++) picks.push(await press());
    console.log('picks (none watched):', picks.join(' '));
    await shot('48-random-opened');
    // Tick S1 E1-E3 in the popup, then every pick must be one of those
    await page.goto(DEX, { waitUntil: 'networkidle2' });
    await sleep(5000);
    await page.evaluate(() => document.querySelector('button[class*=strip]')?.click());
    await sleep(1200);
    await clickText('Mark watched');
    const cells = (t) => page.evaluate((t) => [...document.querySelectorAll('[data-episode-ratings] button[class*=cell]')].find((b) => b.title.startsWith(t + ' '))?.click(), t);
    for (const t of ['S1 E1', 'S1 E2', 'S1 E3']) await cells(t);
    await sleep(1500);
    const partial = [];
    for (let i = 0; i < 4; i++) partial.push(await press());
    console.log('picks (S1 E1-3 watched):', partial.join(' '));
    // untick
    await page.goto(DEX, { waitUntil: 'networkidle2' });
    await sleep(5000);
    await page.evaluate(() => document.querySelector('button[class*=strip]')?.click());
    await sleep(1200);
    await clickText('Mark watched');
    for (const t of ['S1 E1', 'S1 E2', 'S1 E3']) await cells(t);
    await sleep(1500);
    console.log('after untick:', await page.evaluate(() => document.querySelector('[data-episode-ratings] [class*=progress]')?.innerText));
  }

  if (step === 'rt-native') {
    // RT is built in: the old addon leaves the account, the Spotlight and RT rows come from the Stremio+ server
    const addons = () => page.evaluate(() => { const k = Object.keys(localStorage).find((x) => /profile$/.test(x)); return JSON.parse(localStorage.getItem(k)).addons.map((a) => a.manifest.name).join(', '); });
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await sleep(9000);
    console.log('addons:', await addons());
    console.log('spotlight:', await page.evaluate(() => [...document.querySelectorAll('[class*=spotlight] [class*=pager] [aria-label]')].map((e) => e.getAttribute('aria-label')).filter((l) => !/Previous|Next|slideshow|Spotlight/.test(l)).slice(0, 4).join(' | ')));
    console.log('rows:', await page.evaluate(() => [...document.querySelectorAll('[class*=board-content] h2, [class*=board-content] [class*=header-container] [class*=title]')].map((e) => e.textContent.trim()).filter(Boolean).join(' | ')));
    await shot('62a-board-native');
    await page.evaluate(() => { const r = [...document.querySelectorAll('[class*=board-content] [class*=title]')].find((e) => /Certified Fresh movies/.test(e.textContent)); r && r.scrollIntoView({ block: 'center' }); });
    await sleep(2500);
    await shot('62b-rt-rows');
  }

  if (step === 'chrome') {
    // Transparent header (+ button backing once scrolled), Spotlight art to the top edge, rows to the window edge,
    // service banner fade, Details padding + coloured Resume, Search tab + search page.
    const backing = () => page.evaluate(() => { const b = document.querySelector('nav[data-chrome-bar] [class*=button-container]'); return b ? getComputedStyle(b).backgroundColor : '-'; });
    const scroll = (sel, y) => page.evaluate((sel, y) => { const c = [...document.querySelectorAll(sel)].find((e) => e.scrollHeight > e.clientHeight + 20); if (!c) return; c.scrollTop = y === 'end' ? c.scrollHeight : y; c.dispatchEvent(new Event('scroll')); }, sel, y);
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await sleep(9000);
    console.log('board top backing:', await backing());
    await shot('61a-board-top');
    await scroll('[class*=board-content]', 700);
    await sleep(1200);
    console.log('board scrolled backing:', await backing());
    await shot('61b-board-scrolled');
    await page.goto(UI + '#/service/netflix', { waitUntil: 'networkidle2' });
    await sleep(8000);
    await shot('61c-service-top');
    await scroll('[class*=service-content]', 520);
    await sleep(1200);
    await shot('61d-service-scrolled');
    console.log('track right edge:', await page.evaluate(() => { const t = document.querySelector('[class*=service-content] [class*=track]'); return Math.round(t.getBoundingClientRect().right) + ' / ' + innerWidth; }));
    await page.goto(UI + '#/detail/series/tt2861424', { waitUntil: 'networkidle2' });
    await sleep(8000);
    await scroll('[class*=hero]', 'end');
    await sleep(800);
    console.log('play button:', await page.evaluate(() => { const b = document.querySelector('[class*=play-button]'); if (!b) return '-'; const r = b.getBoundingClientRect(); return getComputedStyle(b).backgroundColor + ' bottom gap ' + Math.round(innerHeight - r.bottom) + 'px'; }));
    await shot('61e-details');
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await sleep(3000);
    await page.evaluate(() => document.querySelector('a[href="#/search"]')?.click());
    await sleep(1500);
    console.log('search route:', await page.evaluate(() => location.hash), 'focused input:', await page.evaluate(() => document.activeElement?.tagName));
    await shot('61f0-search-empty');
    console.log('tab order:', await page.evaluate(() => [...document.querySelectorAll('nav a[href^="#/"]')].slice(0, 3).map((a) => a.getAttribute('href')).join(' ')));
    await page.keyboard.type('severance', { delay: 60 });
    await sleep(4000);
    console.log('live search hash:', await page.evaluate(() => decodeURIComponent(location.hash)));
    await shot('61f-search');
    await page.mouse.move(800, 600);
    await scroll('[class*=search-content]', 300);
    await sleep(1000);
    console.log('search scrolled backing:', await backing(), 'field top:', await page.evaluate(() => Math.round(document.querySelector('nav [class*=search-bar-container]').getBoundingClientRect().top)));
    await shot('61g-search-scrolled');
  }

  if (step === 'all' || step === 'upnext') {
    // Up next card: needs a local mp4 on :7099 with Range support (serve any file; ~3 min works best).
    const CM = encodeURIComponent('https://v3-cinemeta.strem.io/manifest.json');
    const stream = encodeURIComponent(Buffer.from(require('zlib').deflateSync(JSON.stringify({ url: 'http://127.0.0.1:7099/test.mp4' }))).toString('base64'));
    const nearEnd = async (left) => {
      await page.waitForFunction(() => { const v = document.querySelector('video'); return v && v.duration > 0; }, { timeout: 20000 });
      await page.evaluate((left) => { const v = document.querySelector('video'); v.currentTime = v.duration - left; v.play(); }, left);
    };
    // Episode (Rick and Morty S7 E7 → E8)
    await page.goto(UI + '#/player/' + stream + '/' + CM + '/' + CM + '/series/tt2861424/' + encodeURIComponent('tt2861424:7:7'), { waitUntil: 'networkidle2' });
    await nearEnd(25);
    await sleep(3500);
    console.log('episode card:', await page.evaluate(() => document.querySelector('[class*=up-next]')?.innerText.replace(/\n/g, ' | ')));
    await shot('49-upnext-episode');
    console.log('focused:', await page.evaluate(() => document.activeElement?.innerText));
    // Movie (The Shawshank Redemption → similar title)
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await sleep(1500);
    await page.goto(UI + '#/player/' + stream + '/' + CM + '/' + CM + '/movie/tt0111161/tt0111161', { waitUntil: 'networkidle2' });
    await nearEnd(40);
    await sleep(5000);
    console.log('movie card:', await page.evaluate(() => document.querySelector('[class*=up-next]')?.innerText.replace(/\n/g, ' | ')));
    await shot('50-upnext-movie');
    await page.mouse.move(800, 300);
    await sleep(4500); // controls fade; the movie card stays
    await shot('51-upnext-movie-immersed');
    // Thumbs: rate the movie, check storage, then Picked for you on the Board is seeded from it
    await page.evaluate(() => localStorage.removeItem('mods:ratings'));
    await page.evaluate(() => document.querySelector('[class*=up-next] [title="I liked it"]')?.click());
    await sleep(500);
    await shot('52-upnext-rated');
    console.log('rate row:', await page.evaluate(() => document.querySelector('[class*=up-next] [class*=rate]')?.innerText));
    console.log('stored:', await page.evaluate(() => localStorage.getItem('mods:ratings')));
    await clickText('Dismiss');
    await sleep(800);
    console.log('after dismiss, card shown:', await page.evaluate(() => !!document.querySelector('[class*=up-next]')));
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await sleep(8000);
    console.log('board rows:', await page.evaluate(() => Array.from(document.querySelectorAll('[class*=header] [class*=title], h2')).map((e) => e.textContent.trim()).filter(Boolean).slice(0, 6).join(' | ')));
    await shot('53-board-after-rating');
    await page.evaluate(() => localStorage.removeItem('mods:ratings'));
  }


  if (step === 'intro') {
    // Needs a Range-capable server on :7099 with ep7.mp4 / ep8.mp4: two synthetic episodes that share a
    // 50 s theme (at 40 s and at 95 s): tools/ui-test/make-intro-episodes.sh + range-server.js. Settings rows, country switch, Skip intro learned from audio, seek preview.
    const scrollTo = (text) => page.evaluate((text) => [...document.querySelectorAll('div')].find((e) => e.textContent.trim() === text)?.scrollIntoView({ block: 'center' }), text);
    await page.goto(UI + '#/settings', { waitUntil: 'networkidle2' });
    await sleep(3000);
    await clickText('Mods');
    await sleep(1500);
    await scrollTo('Skip intro'); await sleep(600);
    await shot('60-settings-player');
    await scrollTo('Country'); await sleep(600);
    await shot('61-settings-home');
    await scrollTo('Data sources'); await sleep(6000);
    await shot('62-settings-health');
    // Country: United Kingdom → the services row drops US-only services
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('mods:settings') || '{}'); s.country = 'GB'; localStorage.setItem('mods:settings', JSON.stringify(s)); });
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(9000);
    console.log('services (GB):', await page.evaluate(() => Array.from(document.querySelectorAll('[class*=service-card] img, [class*=service] img')).map((i) => i.alt).filter(Boolean).join(', ')));
    await page.evaluate(() => [...document.querySelectorAll('*')].find((e) => e.textContent.trim() === 'Streaming services')?.scrollIntoView({ block: 'center' }));
    await sleep(1200);
    await shot('63-board-gb');
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('mods:settings') || '{}'); delete s.country; localStorage.setItem('mods:settings', JSON.stringify(s)); });
    // Skip intro: episode 7 teaches, episode 8 finds the shared theme (store reset before and after)
    const introStore = path.join(__dirname, '..', '..', 'addon', 'data', 'intro', 'tt2861424.json');
    require('fs').rmSync(introStore, { force: true });
    const CM = encodeURIComponent('https://v3-cinemeta.strem.io/manifest.json');
    const play = async (file, id) => {
      const stream = encodeURIComponent(Buffer.from(require('zlib').deflateSync(JSON.stringify({ url: `http://127.0.0.1:7099/${file}` }))).toString('base64'));
      await page.goto(UI + '#/player/' + stream + '/' + CM + '/' + CM + '/series/tt2861424/' + encodeURIComponent(id), { waitUntil: 'networkidle2' });
      await page.waitForFunction(() => { const v = document.querySelector('video'); return v && v.duration > 0; }, { timeout: 20000 });
    };
    await play('ep7.mp4', 'tt2861424:7:7');
    await sleep(12000);
    await page.goto(UI + '#/', { waitUntil: 'networkidle2' });
    await sleep(1000);
    await play('ep8.mp4', 'tt2861424:7:8');
    await sleep(8000);
    await page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 97; v.play(); });
    await page.mouse.move(800, 400); await sleep(150); await page.mouse.move(820, 420);
    await sleep(2500);
    console.log('skip pill:', await page.evaluate(() => document.querySelector('[class*=skip]')?.innerText));
    await shot('64-skip-intro');
    await clickText('Skip intro');
    await sleep(1200);
    console.log('time after skip:', await page.evaluate(() => document.querySelector('video')?.currentTime.toFixed(1)));
    // Seek preview: hover the seek bar at ~40 %
    const bar = await page.evaluate(() => { const r = document.querySelector('[class*=slider-wrapper]')?.getBoundingClientRect(); return r && { x: r.x, y: r.y, w: r.width, h: r.height }; });
    if (bar) {
      await page.mouse.move(bar.x + bar.w * 0.4, bar.y + bar.h / 2); await sleep(100);
      await page.mouse.move(bar.x + bar.w * 0.4 + 2, bar.y + bar.h / 2);
      await sleep(4000);
      console.log('preview img:', await page.evaluate(() => !!document.querySelector('[class*=seek-tooltip] img')));
      await shot('65-seek-preview');
    }
    require('fs').rmSync(introStore, { force: true });
  }

  console.log('errors:', errors.slice(0, 15).join('\n'));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
