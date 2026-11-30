// Measure the Stremio+ TV app on the real TV over its web inspector. Setup:
//   sdb shell 0 was_kill StrmPlusTV.StremioPlus; sdb shell 0 debug StrmPlusTV.StremioPlus   → "port: NNNNN"
//   sdb forward tcp:9222 tcp:NNNNN
//   node tools/tv-probe.js [load|move|layers]      (default: all)
// Raw DevTools protocol over Node's WebSocket (the TV runs Chromium 69; puppeteer-core is too new for it).
const http = require('http');

const what = process.argv[2] || 'all';
const json = (url) => new Promise((res, rej) => http.get(url, (r) => { let s = ''; r.on('data', (d) => s += d); r.on('end', () => res(JSON.parse(s))); }).on('error', rej));

(async () => {
    const pages = (await json('http://localhost:9222/json')).filter((p) => p.type === 'page'); const page = pages.find((p) => process.env.PAGE && p.url.includes(process.env.PAGE)) || pages[0]; console.log('page', page.url);
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.onopen = r);
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
        else if (msg.method) events.push(msg);
    };
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalJs = async (expression, awaitPromise = false) => {
        const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
        if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception || r.result.exceptionDetails));
        return r.result && r.result.result ? r.result.result.value : r;
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    await send('Runtime.enable');
    await send('Page.enable');
    console.log('ua', await evalJs('navigator.userAgent'));

    if (what === 'all' || what === 'load') {
        // reload and time the stages: scripts parsed, first React render, service answering, splash gone, rows painted
        await send('Network.enable');
        await send('Page.reload', { ignoreCache: false });
        const t0 = Date.now();
        const stage = {};
        const probe = `(function(){
            var app = document.getElementById('app');
            return {
                ready: document.readyState,
                react: !!(app && app.children.length),
                splash: !!document.getElementById('splash'),
                rows: document.querySelectorAll('[class*="meta-row-container"]').length,
                posters: Array.prototype.filter.call(document.querySelectorAll('[class*="poster-image"] img, img[class*="poster"]'), function (i) { return i.complete && i.naturalWidth > 0; }).length,
                service: window.__svc || null,
                now: performance.now(),
                nav: performance.timing.domContentLoadedEventEnd - performance.timing.navigationStart,
                loadEvt: performance.timing.loadEventEnd - performance.timing.navigationStart
            };
        })()`;
        await sleep(500);
        try { await evalJs(`fetch('http://127.0.0.1:7010/manifest.json').then(function(r){ window.__svc = performance.now(); }).catch(function(){ window.__svc = 'err'; })`); } catch { /* page may still be loading */ }
        for (let i = 0; i < 120; i++) {
            let s;
            try { s = await evalJs(probe); } catch (e) { await sleep(250); continue; }
            const t = ((Date.now() - t0) / 1000).toFixed(1);
            if (s.ready === 'complete' && !stage.ready) { stage.ready = t; console.log(`${t}s  document complete (DOMContentLoaded at ${s.nav} ms, load at ${s.loadEvt} ms from navigation)`); }
            if (s.react && !stage.react) { stage.react = t; console.log(`${t}s  React rendered`); }
            if (!s.splash && stage.react && !stage.splash) { stage.splash = t; console.log(`${t}s  splash gone`); }
            if (s.rows > 0 && !stage.rows) { stage.rows = t; console.log(`${t}s  first rows in the DOM (${s.rows})`); }
            if (s.posters >= 5 && !stage.posters) { stage.posters = t; console.log(`${t}s  5+ posters decoded`); }
            if (typeof s.service === 'number' && !stage.service) { stage.service = t; console.log(`${t}s  service answered manifest.json (${Math.round(s.service)} ms after reload)`); }
            else if (s.service === 'err' && !stage.service) { stage.service = t; console.log(`${t}s  service NOT answering yet`); try { await evalJs(`fetch('http://127.0.0.1:7010/manifest.json').then(function(r){ window.__svc = performance.now(); }).catch(function(){ window.__svc = 'err'; })`); } catch { /* */ } delete stage.service; }
            if (stage.splash && stage.posters && stage.service) break;
            await sleep(250);
        }
        const net = events.filter((e) => e.method === 'Network.responseReceived').map((e) => e.params.response.url.replace(/^file:\/\//, '')).slice(0, 12);
        console.log('first responses:', net.join(', '));
        const timing = events.filter((e) => e.method === 'Network.loadingFinished');
        console.log('resources loaded:', timing.length);
    }

    if (what === 'all' || what === 'move') {
        // focus a card, then press Down and sample rAF timestamps + the page scrollTop for 900 ms
        await evalJs(`(function(){ var a = document.querySelector('[class*="board-row-poster"] [class*="meta-item-link"], [class*="meta-item-link"]'); if (a) a.focus(); return !!a; })()`);
        await sleep(300);
        const sampler = `window.__frames = []; (function tick(){ var sc = document.querySelector('[class*="board-content"]:not([class*="board-content-container"])'); window.__frames.push([performance.now(), sc ? sc.scrollTop : -1]); if (window.__frames.length < 120) requestAnimationFrame(tick); })(); 'sampling'`;
        for (const key of ['Down', 'Down', 'Right']) {
            await evalJs(sampler);
            const code = key === 'Down' ? 40 : 39;
            await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, key: 'Arrow' + key, code: 'Arrow' + key });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, key: 'Arrow' + key, code: 'Arrow' + key });
            await sleep(1200);
            const frames = await evalJs('window.__frames');
            const gaps = frames.slice(1).map((f, i) => Math.round(f[0] - frames[i][0]));
            const moving = frames.slice(1).map((f, i) => f[1] !== frames[i][1]);
            const firstMove = moving.indexOf(true), lastMove = moving.lastIndexOf(true);
            console.log(`${key}: ${frames.length} frames over ${Math.round(frames[frames.length - 1][0] - frames[0][0])} ms; gaps ms: ${gaps.slice(0, 40).join(' ')}`);
            console.log(`   scroll moved from frame ${firstMove} to ${lastMove} (${firstMove >= 0 ? Math.round(frames[firstMove][0] - frames[0][0]) : '-'} ms after start, ${lastMove >= 0 ? Math.round(frames[lastMove + 1][0] - frames[firstMove][0]) : '-'} ms long); frames > 40 ms: ${gaps.filter((g) => g > 40).length}; max gap ${Math.max(...gaps)} ms`);
        }
    }

    if (what === 'all' || what === 'layers') {
        await send('DOM.enable');
        await send('LayerTree.enable');
        await sleep(800);
        const ev = events.filter((e) => e.method === 'LayerTree.layerTreeDidChange').pop();
        const layers = ev ? ev.params.layers : [];
        const doc = await send('DOM.getDocument', { depth: 0 });
        const ids = {};
        for (const sel of ['[class*="board-content"]:not([class*="board-content-container"])', '[class*="meta-items-container"]']) {
            const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: sel });
            if (q.result && q.result.nodeId) { const d = await send('DOM.describeNode', { nodeId: q.result.nodeId }); ids[sel] = d.result.node.backendNodeId; }
        }
        console.log('layers:', layers.length, 'scrollers with own layer:', JSON.stringify(Object.entries(ids).map(([sel, b]) => [sel, layers.filter((l) => l.backendNodeId === b).map((l) => ({ w: l.width, h: l.height, scrolls: l.scrollRects && l.scrollRects.length }))])));
        console.log('big layers:', layers.filter((l) => l.width * l.height > 1920 * 1080).length, 'of', layers.length);
    }
    if (what === 'experiment' || what === 'profile') {
        // 'experiment': force the scrollers onto their own compositor layers (will-change: transform) and measure Down again
        if (what === 'experiment') {
            await evalJs(`(function(){ var st = document.createElement('style'); st.id = '__exp'; st.textContent = process.env_CSS; document.head.appendChild(st); return 'injected'; })()`.replace('process.env_CSS', JSON.stringify(process.env.CSS || '[class*="board-content"]:not([class*="board-content-container"]), [class*="meta-items-container"] { will-change: transform !important; }')));
            await sleep(800);
            await send('DOM.enable'); await send('LayerTree.enable'); await sleep(800);
            const ev = events.filter((e) => e.method === 'LayerTree.layerTreeDidChange').pop();
            console.log('layers now:', ev ? ev.params.layers.length : 0, 'scroll layers:', ev ? ev.params.layers.filter((l) => l.scrollRects && l.scrollRects.length).length : 0);
        }
        await evalJs(`(function(){ var a = document.querySelector('[class*="board-row-poster"] [class*="meta-item-link"], [class*="meta-item-link"]'); if (a) a.focus(); return !!a; })()`);
        await sleep(400);
        if (what === 'profile') { await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 500 }); await send('Profiler.start'); }
        for (const key of ['Down', 'Down']) {
            await evalJs(`window.__frames = []; window.__stop = false; (function tick(){ var sc = document.querySelector('[class*="board-content"]:not([class*="board-content-container"])'); window.__frames.push([performance.now(), sc ? sc.scrollTop : -1]); if (!window.__stop) requestAnimationFrame(tick); })(); 'sampling'`);
            await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, key: 'ArrowDown', code: 'ArrowDown' });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, key: 'ArrowDown', code: 'ArrowDown' });
            await sleep(1200);
            await evalJs('window.__stop = true');
            const frames = await evalJs('window.__frames');
            const gaps = frames.slice(1).map((f, i) => Math.round(f[0] - frames[i][0]));
            const moving = frames.slice(1).map((f, i) => f[1] !== frames[i][1]);
            const firstMove = moving.indexOf(true), lastMove = moving.lastIndexOf(true);
            console.log(`${key}: gaps ms: ${gaps.slice(0, 45).join(' ')}`);
            console.log(`   scroll ${firstMove >= 0 ? Math.round(frames[firstMove][0] - frames[0][0]) : '-'} ms after start, ${lastMove >= 0 ? Math.round(frames[lastMove + 1][0] - frames[firstMove][0]) : '-'} ms long; frames > 40 ms: ${gaps.filter((g) => g > 40).length}; max gap ${Math.max(...gaps)} ms`);
        }
        if (what === 'profile') {
            const { result } = await send('Profiler.stop');
            const prof = result.profile;
            const self = new Map();
            const dt = prof.timeDeltas; const samples = prof.samples;
            const byId = new Map(prof.nodes.map((n) => [n.id, n]));
            for (let i = 0; i < samples.length; i++) {
                const n = byId.get(samples[i]);
                const key = `${n.callFrame.functionName || '(anon)'} ${(n.callFrame.url || '').split('/').pop()}:${n.callFrame.lineNumber}`;
                self.set(key, (self.get(key) || 0) + (dt[i] || 0));
            }
            const total = dt.reduce((a, b) => a + b, 0) / 1000;
            console.log(`profile: ${total.toFixed(0)} ms sampled; top self time:`);
            Array.from(self.entries()).sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, v]) => console.log(`  ${(v / 1000).toFixed(0).padStart(5)} ms  ${k}`));
        }
        if (what === 'experiment') await evalJs(`(function(){ var s = document.getElementById('__exp'); if (s) s.remove(); return 'removed'; })()`);
    }

    if (what === 'trace') {
        // where the native time goes during a Down press: durations by event name from the devtools timeline
        await evalJs(`(function(){ var a = document.querySelector('[class*="board-row-poster"] [class*="meta-item-link"], [class*="meta-item-link"]'); if (a) a.focus(); return !!a; })()`);
        await sleep(600);
        await send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,disabled-by-default-devtools.timeline.frame', transferMode: 'ReportEvents' });
        await sleep(200);
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, key: 'ArrowDown', code: 'ArrowDown' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, key: 'ArrowDown', code: 'ArrowDown' });
        await sleep(1200);
        await send('Tracing.end');
        await new Promise((r) => { const check = () => events.some((e) => e.method === 'Tracing.tracingComplete') ? r() : setTimeout(check, 100); check(); });
        const ev = events.filter((e) => e.method === 'Tracing.dataCollected').flatMap((e) => e.params.value);
        const byName = new Map();
        const counts = new Map();
        ev.filter((e) => e.ph === 'X' && e.dur).forEach((e) => { byName.set(e.name, (byName.get(e.name) || 0) + e.dur); counts.set(e.name, (counts.get(e.name) || 0) + 1); });
        console.log('trace events:', ev.length, '; threads:', Array.from(new Set(ev.map((e) => e.tid))).length);
        Array.from(byName.entries()).sort((a, b) => b[1] - a[1]).slice(0, 22).forEach(([k, v]) => console.log(`  ${(v / 1000).toFixed(0).padStart(5)} ms  x${String(counts.get(k)).padStart(4)}  ${k}`));
        const paints = ev.filter((e) => e.name === 'Paint' && e.args && e.args.data && e.args.data.clip).map((e) => { const c = e.args.data.clip; return `${Math.round(c[2] - c[0])}x${Math.round(c[5] - c[1])}:${Math.round(e.dur / 1000)}ms`; });
        console.log('paints (w x h : ms):', paints.slice(0, 20).join(' '));
        const t0 = Math.min(...ev.filter((e) => e.name === 'EventDispatch' && e.args && e.args.data && e.args.data.type === 'keydown').map((e) => e.ts));
        console.log('long events after the keydown (ms after key : dur : name/type):');
        ev.filter((e) => e.ph === 'X' && e.dur > 8000 && e.ts >= t0 - 1000).sort((a, b) => a.ts - b.ts).slice(0, 30).forEach((e) => console.log(`  ${String(Math.round((e.ts - t0) / 1000)).padStart(5)} : ${String(Math.round(e.dur / 1000)).padStart(4)} ms : ${e.name}${e.args && e.args.data && e.args.data.type ? '/' + e.args.data.type : ''}${e.args && e.args.data && e.args.data.functionName ? ' ' + e.args.data.functionName : ''}`));
        const decodes = ev.filter((e) => /Decode|ImageDecode/.test(e.name));
        console.log('image decodes:', decodes.length, 'total', Math.round(decodes.reduce((a, e) => a + (e.dur || 0), 0) / 1000), 'ms');
        const layouts = ev.filter((e) => e.name === 'Layout' && e.args && e.args.beginData).map((e) => `${e.args.beginData.dirtyObjects}/${e.args.beginData.totalObjects}:${Math.round(e.dur / 1000)}ms`);
        console.log('layouts (dirty/total : ms):', layouts.slice(0, 12).join(' '));
        const styles = ev.filter((e) => e.name === 'UpdateLayoutTree' || e.name === 'RecalculateStyles').map((e) => `${e.args && e.args.elementCount}:${Math.round(e.dur / 1000)}ms`);
        console.log('style recalcs (elements : ms):', styles.slice(0, 12).join(' '));
    }

    if (what === 'marks') {
        // boot marks the app records (service.ts / index.html / index.js) on the real launch, no reload
        const m = await evalJs('JSON.stringify(window.__spMarks || {})');
        const marks = JSON.parse(m);
        console.log('boot marks (ms since navigation):', Object.entries(marks).map(([k, v]) => `${k} ${Math.round(v)}`).join(', '));
        const rows = await evalJs(`(function(){ return { rows: document.querySelectorAll('[class*="meta-row-container"]').length, placeholders: document.querySelectorAll('[class*="meta-row-container"] [class*="meta-item-placeholder"], [class*="skeleton"]').length, errors: Array.prototype.filter.call(document.querySelectorAll('[class*="message-container"]'), function (e) { return e.textContent; }).length, service: window.__spServiceLaunch }; })()`);
        console.log('now:', JSON.stringify(rows));
    }

    if (what === 'walk') {
        // 8 Downs 900 ms apart with continuous rAF sampling: per press, when the scroll started, how long it ran, the
        // worst frame during it and the worst frame in the 500 ms after it (new rows / posters arriving)
        await evalJs(`(function(){ var a = document.querySelector('[class*="board-row-poster"] [class*="meta-item-link"], [class*="meta-item-link"]'); if (a) a.focus(); return !!a; })()`);
        await sleep(500);
        console.log('spotlight:', await evalJs(`!!document.querySelector('[class*="board-spotlight"]')`), 'rows:', await evalJs(`document.querySelectorAll('[class*="meta-row-container"], [class*="scroll-row"]').length`), 'imgs:', await evalJs(`document.images.length`));
        await evalJs(`window.__frames = []; window.__stop = false; window.__keys = []; (function tick(){ var sc = document.querySelector('[class*="board-content"]:not([class*="board-content-container"])'); var tr = sc && sc.firstElementChild && sc.firstElementChild.hasAttribute('data-tv-track') ? sc.firstElementChild : null; var ty = 0; if (tr) { var t = getComputedStyle(tr).transform; var m = t && t !== 'none' ? t.match(/matrix\\(([^)]+)\\)/) : null; ty = m ? parseFloat(m[1].split(',')[5]) || 0 : 0; } window.__frames.push([performance.now(), sc ? Math.round(sc.scrollTop - ty) : -1]); if (!window.__stop) requestAnimationFrame(tick); })(); 'sampling'`);
        for (let i = 0; i < 8; i++) {
            await evalJs('window.__keys.push(performance.now())');
            await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, key: 'ArrowDown', code: 'ArrowDown' });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, key: 'ArrowDown', code: 'ArrowDown' });
            await sleep(900);
        }
        await sleep(600);
        await evalJs('window.__stop = true');
        const frames = await evalJs('window.__frames');
        const keys = await evalJs('window.__keys');
        keys.forEach((k, i) => {
            const end = keys[i + 1] || k + 1500;
            const idx = frames.map((f, j) => j).filter((j) => frames[j][0] >= k && frames[j][0] < end);
            const gaps = idx.slice(1).map((j) => frames[j][0] - frames[j - 1][0]);
            const moving = idx.filter((j, n) => n > 0 && frames[j][1] !== frames[idx[n - 1]][1]);
            const start = moving.length ? frames[moving[0]][0] - k : null;
            const endMove = moving.length ? frames[moving[moving.length - 1]][0] - k : null;
            const during = gaps.filter((g, n) => moving.length && frames[idx[n + 1]][0] <= frames[moving[moving.length - 1]][0] + 20);
            const after = gaps.filter((g, n) => moving.length && frames[idx[n + 1]][0] > frames[moving[moving.length - 1]][0] + 20);
            console.log(`Down ${i + 1}: scroll ${start === null ? 'none' : Math.round(start) + ' ms after key, ' + Math.round(endMove - start) + ' ms long'}; worst frame during ${during.length ? Math.round(Math.max(...during)) : '-'} ms, after ${after.length ? Math.round(Math.max(...after)) : '-'} ms; frames > 40 ms: ${gaps.filter((g) => g > 40).length}`);
        });
    }

    if (what === 'resources') {
        // what the page fetched since navigation (resource timing), biggest first
        const list = await evalJs(`JSON.stringify(performance.getEntriesByType('resource').map(function (e) { return [e.name.replace(/^file:\\/\\//, '').replace(/^.*\\/scripts\\//, 'scripts/'), Math.round(e.transferSize || e.encodedBodySize || e.decodedBodySize || 0), Math.round(e.startTime), Math.round(e.duration)]; }))`);
        const rows = JSON.parse(list);
        console.log('resources:', rows.length);
        rows.sort((a, b) => a[2] - b[2]).slice(0, 60).forEach((r) => console.log(`  at ${String(r[2]).padStart(6)} ms  ${String(r[3]).padStart(5)} ms  ${String(r[1]).padStart(9)} B  ${r[0].slice(0, 90)}`));
        console.log('memory:', await evalJs(`performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) + ' MB used of ' + Math.round(performance.memory.jsHeapSizeLimit / 1048576) + ' MB' : 'n/a'`));
        console.log('dom nodes:', await evalJs('document.getElementsByTagName("*").length'), 'images:', await evalJs('document.images.length'));
    }

    if (what === 'console') {
        // reload and print console messages, exceptions and when #app first has content
        await send('Log.enable');
        const t0 = Date.now();
        await send('Page.reload');
        let reactAt = null;
        for (let i = 0; i < 80; i++) {
            await sleep(250);
            try {
                const r = await evalJs(`(function(){ var a = document.getElementById('app'); return { react: !!(a && a.children.length), marks: JSON.stringify(window.__spMarks || {}), rows: document.querySelectorAll('[class*="meta-row-container"]').length }; })()`);
                if (r.react && reactAt === null) { reactAt = Date.now() - t0; console.log(`${(reactAt / 1000).toFixed(1)}s  React content; marks ${r.marks}`); }
                if (r.rows > 0) { console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s  rows ${r.rows}`); break; }
            } catch { /* loading */ }
        }
        const msgs = events.filter((e) => e.method === 'Runtime.consoleAPICalled' || e.method === 'Runtime.exceptionThrown' || e.method === 'Log.entryAdded');
        console.log('console / exceptions:', msgs.length);
        msgs.slice(0, 40).forEach((e) => {
            if (e.method === 'Runtime.consoleAPICalled') console.log(`  [${e.params.type}] ${e.params.args.map((a) => a.value !== undefined ? String(a.value) : a.description || a.type).join(' ').slice(0, 220)}`);
            else if (e.method === 'Runtime.exceptionThrown') console.log(`  [exception] ${(e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description || e.params.exceptionDetails.text || '').slice(0, 300)}`);
            else console.log(`  [log ${e.params.entry.level}] ${String(e.params.entry.text).slice(0, 200)} ${e.params.entry.url || ''}`);
        });
    }

    if (what === 'screen' || what === 'click' || what === 'type') {
        // screen: screenshot + visible clickable texts. click <text>: click the element whose text matches. type <text>: type into the focused field
        if (what === 'click') {
            const target = process.argv.slice(3).join(' ');
            const r = await evalJs(`(function(){ var want = ${JSON.stringify(target)}.toLowerCase(); var els = Array.prototype.slice.call(document.querySelectorAll('a, button, [role=button], [tabindex], input, label, div, span')); var hit = els.filter(function (e) { var t = (e.textContent || e.value || e.placeholder || '').trim().toLowerCase(); return t === want || (t.indexOf(want) >= 0 && t.length < want.length + 20); }).sort(function (a, b) { return a.textContent.length - b.textContent.length; })[0]; if (!hit) return 'no element with text ' + want; var c = hit.closest('a, button, [role=button], [tabindex], input, label') || hit; c.focus && c.focus(); c.click(); return 'clicked <' + c.tagName.toLowerCase() + '> ' + (c.textContent || c.value || '').trim().slice(0, 60); })()`);
            console.log(r);
            await sleep(1200);
        }
        if (what === 'type') {
            const text = process.argv.slice(3).join(' ');
            await send('Input.insertText', { text });
            console.log('typed', text.length, 'chars into', await evalJs('document.activeElement && (document.activeElement.tagName + " " + (document.activeElement.type || "") + " " + (document.activeElement.placeholder || ""))'));
            await sleep(400);
        }
        const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 });
        const fs = require('fs');
        const out = process.env.OUT || require('path').join(require('os').tmpdir(), 'tv-screen.jpg');
        fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
        console.log('screenshot', out, 'hash', await evalJs('location.hash'));
        const texts = await evalJs(`JSON.stringify(Array.prototype.slice.call(document.querySelectorAll('a, button, [role=button], [tabindex], input')).filter(function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; }).map(function (e) { return (e.tagName.toLowerCase() + (e.type ? ':' + e.type : '') + ' "' + (e.textContent || e.value || e.placeholder || e.title || e.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 50) + '"' + (document.activeElement === e ? ' [focused]' : '')); }).slice(0, 40))`);
        console.log('clickable:', JSON.parse(texts).join(' | '));
    }

    ws.close();
})().catch((e) => { console.error(e); process.exit(1); });
