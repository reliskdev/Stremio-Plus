// README / GitHub page media: turns capture.js's raw stills and clips into .github/media.
//   node tools/brand/compose.js [logo|banner|social|stills|clips|all]
// Banners are HTML rendered in the ui-test browser (Stremio's own font, page background and surfaces, DESIGN.md:
// no glows, strokes or eyebrow labels). Stills become rounded-corner WebP (they sit on GitHub's light and dark
// themes alike); clips become looping animated WebP through Stremio's bundled ffmpeg.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const puppeteer = require(path.join(__dirname, '..', 'ui-test', 'node_modules', 'puppeteer-core'));
const sharp = require(path.join(__dirname, '..', '..', 'addon', 'node_modules', 'sharp'));

const FFMPEG = process.env.STREMIO_PLUS_FFMPEG || '/Applications/Stremio.app/Contents/MacOS/ffmpeg';
const ROOT = path.join(__dirname, '..', '..');
const RAW = path.join(__dirname, '.raw');
const OUT = path.join(ROOT, '.github', 'media');
const FONT = path.join(ROOT, 'web', 'assets', 'fonts', 'PlusJakartaSans.ttf');
const LOGO = path.join(OUT, 'logo.svg');
const what = process.argv[2] || 'all';
const on = (k) => what === 'all' || what === k;

const TAGLINE = 'Stremio, plus everything you check before you press play.';
const SUB = 'An improvement to your movie night in every way.';

// Stills: [raw name, output name]
const STILLS = [['board', 'home'], ['details', 'details'], ['ratings', 'episode-ratings'], ['service', 'service-page'],
    ['discover', 'discover'], ['home', 'services-row'], ['episode', 'episode'], ['genres', 'genres']];
// Clips: crop is in the 1440x900 capture's pixels (x, y, w, h); trim = [start, end] seconds.
const CLIPS = {
    hero: { width: 1200 },
    hover: { crop: [0, 330, 1440, 430], width: 1200, trim: [0.3, 9.6] },
    ratings: { crop: [100, 180, 1240, 560], width: 1100, trim: [0.4] },
    details: { width: 1200, trim: [0.8] },
};

const css = `
@font-face { font-family: Jakarta; src: url('file://${FONT}'); font-weight: 200 800; }
* { box-sizing: border-box; margin: 0; }
html, body { width: 100%; height: 100%; }
body { font-family: Jakarta, sans-serif; color: rgba(255,255,255,.9); overflow: hidden;
  background: linear-gradient(41deg, rgb(12,11,17) 0%, rgb(12,11,17) 55%, rgb(26,23,62) 100%); }
.mark { display: block; }
.word { font-weight: 700; letter-spacing: -0.02em; line-height: 1; }
.word b { font-weight: 700; color: #a63ff0; }
.tag { font-weight: 600; letter-spacing: -0.01em; color: rgba(255,255,255,.9); }
.sub { color: rgba(255,255,255,.64); line-height: 1.6; }
.pills { display: flex; flex-wrap: wrap; }
.pill { height: 2.5em; padding: 0 1.25em; border-radius: 999px; display: inline-flex; align-items: center;
  background: rgba(255,255,255,.05); color: rgba(255,255,255,.64); font-weight: 600; margin: 0 .6em .6em 0; }
.shot { position: absolute; border-radius: 18px; overflow: hidden; box-shadow: 0 30px 80px rgba(0,0,0,.55); }
.shot img { display: block; width: 100%; }
`;

const img = (f) => 'file://' + f;
const brand = (size) => `<div style="display:flex;align-items:center;gap:${size * 0.34}px">
  <img class="mark" src="${img(LOGO)}" style="width:${size * 1.25}px;height:${size * 1.25}px;margin:-${size * 0.08}px -${size * 0.1}px 0 -${size * 0.18}px">
  <div class="word" style="font-size:${size}px">Stremio<b>+</b></div></div>`;

const TEMPLATES = {
    // README hero, 1280x560 (rendered 2x)
    banner: { w: 1280, h: 560, html: () => `
<div style="position:absolute;left:72px;top:0;bottom:0;width:520px;display:flex;flex-direction:column;justify-content:center">
  ${brand(64)}
  <div class="tag" style="font-size:28px;line-height:1.3;margin-top:34px">${TAGLINE}</div>
  <div class="sub" style="font-size:16px;margin-top:16px">${SUB}</div>
  <div class="pills" style="font-size:14px;margin-top:28px"><span class="pill">macOS</span><span class="pill">Windows · Linux (beta)</span><span class="pill">Free</span></div>
</div>
<div class="shot" style="left:650px;top:70px;width:820px"><img src="${img(path.join(RAW, 'stills', 'board.png'))}"></div>` },
    // GitHub social preview, 1280x640
    social: { w: 1280, h: 640, html: () => `
<div style="position:absolute;left:80px;top:70px;width:560px">
  ${brand(72)}
  <div class="tag" style="font-size:34px;line-height:1.25;margin-top:40px">${TAGLINE}</div>
  <div class="pills" style="font-size:16px;margin-top:36px"><span class="pill">Rotten Tomatoes</span><span class="pill">Episode ratings</span><span class="pill">Where to watch</span></div>
</div>
<div class="shot" style="left:690px;top:90px;width:860px"><img src="${img(path.join(RAW, 'stills', 'details.png'))}"></div>` },
};

async function renderTemplates(browser) {
    for (const [name, t] of Object.entries(TEMPLATES)) {
        if (!on(name)) continue;
        const page = await browser.newPage();
        await page.setViewport({ width: t.w, height: t.h, deviceScaleFactor: 2 });
        const file = path.join(os.tmpdir(), `stremio-plus-${name}-${process.pid}.html`);
        fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>${css}</style><body>${t.html()}</body>`);
        await page.goto('file://' + file, { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        const png = await page.screenshot({ type: 'png' });
        fs.unlinkSync(file);
        await page.close();
        await sharp(png).png({ compressionLevel: 9, palette: false }).toFile(path.join(OUT, name + '.png'));
        await sharp(png).resize(t.w).png({ compressionLevel: 9 }).toFile(path.join(RAW, name + '@1x.png'));
        console.log(name, `${t.w}x${t.h}@2x`);
    }
}

const roundMask = (w, h, r) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" fill="#fff"/></svg>`);

async function stills() {
    const W = 2000;
    for (const [src, out] of STILLS) {
        const file = path.join(RAW, 'stills', src + '.png');
        if (!fs.existsSync(file)) { console.log('missing still', src); continue; }
        const resized = await sharp(file).resize(W).toBuffer({ resolveWithObject: true });
        const { width, height } = resized.info;
        await sharp(resized.data)
            .composite([{ input: roundMask(width, height, 22), blend: 'dest-in' }])
            .webp({ quality: 86, alphaQuality: 100 })
            .toFile(path.join(OUT, out + '.webp'));
        console.log('still', out, `${width}x${height}`);
    }
}

function clips() {
    fs.mkdirSync(path.join(OUT, 'clips'), { recursive: true });
    for (const [name, c] of Object.entries(CLIPS)) {
        const src = path.join(RAW, 'clips', name + '.mp4');
        if (!fs.existsSync(src)) { console.log('missing clip', name); continue; }
        const vf = [];
        if (c.crop) vf.push(`crop=${c.crop[2]}:${c.crop[3]}:${c.crop[0]}:${c.crop[1]}`);
        vf.push(`scale=${c.width}:-2:flags=lanczos`, 'fps=20');
        const trim = c.trim ? ['-ss', String(c.trim[0]), ...(c.trim[1] ? ['-to', String(c.trim[1])] : [])] : [];
        const out = path.join(OUT, 'clips', name + '.webp');
        execFileSync(FFMPEG, ['-v', 'error', '-y', ...trim, '-i', src, '-vf', vf.join(','), '-an',
            '-c:v', 'libwebp_anim', '-lossless', '0', '-quality', '72', '-compression_level', '6', '-loop', '0', out]);
        // mp4 copy for posting elsewhere (Reddit, X, GitHub release notes): full frame, not cropped
        execFileSync(FFMPEG, ['-v', 'error', '-y', ...trim, '-i', src, '-c:v', 'libx264', '-crf', '20', '-preset', 'slow',
            '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', path.join(RAW, name + '.mp4')]);
        console.log('clip', name, (fs.statSync(out).size / 1e6).toFixed(1) + ' MB');
    }
}

(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    if (on('logo')) {
        await sharp(LOGO, { density: 300 }).resize(512, 512).png().toFile(path.join(OUT, 'logo.png'));
        console.log('logo.png 512');
    }
    if (on('stills')) await stills();
    if (on('clips')) clips();
    if (on('banner') || on('social')) {
        const browser = await puppeteer.launch({
            executablePath: process.env.BROWSER_PATH || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
            headless: 'new', args: ['--no-first-run', '--allow-file-access-from-files'],
        });
        try { await renderTemplates(browser); } finally { await browser.close(); }
    }
})().catch((e) => { console.error(e); process.exit(1); });
