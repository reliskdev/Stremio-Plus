// Stremio+ brand icons from the stock Stremio artwork: the launch animation's recolour (cli/splash.js:
// hue +32°, saturation 1.08, blue-violet → purple/magenta) plus its dotted white "+" outside the diamond's top-right
// edge, at the video's proportions. Writes web/tizen/icon.png (Samsung Smart Hub, 512) and
// web/assets/images/stremio_symbol.png (nav bar top-left logo, buffering / update marks, 256).
//   node tools/brand/render.js
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const sharp = require(path.join(__dirname, '..', '..', 'addon', 'node_modules', 'sharp'));
const { plusSvg, PLUS_BOX, PLUS_SPAN, HUE } = require('../../cli/splash');

// Same ffmpeg filter as the video (YUV chroma rotation; sharp's LCH hue lands on hot magenta instead).
const FFMPEG = process.env.STREMIO_PLUS_FFMPEG || '/Applications/Stremio.app/Contents/MacOS/ffmpeg';
// In the video the diamond is ~800 px wide, the plus spans 166 px and sits 308 px right / 297 px up of its centre.
const SPAN = 166 / 800, OFF = 302 / 800;

const ICONS = [
    { src: 'stock-tv-icon.png', out: '../../web/tizen/icon.png', diamond: { cx: 256, cy: 256, w: 430 } },
    { src: 'stock-symbol.png', out: '../../web/assets/images/stremio_symbol.png', diamond: { cx: 128, cy: 128, w: 256 } },
];

(async () => {
    for (const icon of ICONS) {
        const d = icon.diamond;
        const box = Math.round(d.w * SPAN * PLUS_BOX / PLUS_SPAN);
        const plus = await sharp(Buffer.from(plusSvg(1, 1, 0, true))).resize(box, box).png().toBuffer();
        const left = Math.round(d.cx + d.w * OFF - box / 2), top = Math.round(d.cy - d.w * OFF - box / 2);
        const out = path.join(__dirname, icon.out);
        const tinted = path.join(os.tmpdir(), `stremio-plus-brand-${process.pid}.png`);
        execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', path.join(__dirname, icon.src), '-vf', `format=yuva444p,${HUE},format=rgba`, tinted]);
        await sharp(tinted)
            .composite([{ input: plus, left, top }])
            .png()
            .toFile(out);
        fs.unlinkSync(tinted);
        console.log(path.relative(process.cwd(), out), `plus ${box}px at ${left},${top}`);
    }
})().catch((e) => { console.error(e); process.exit(1); });
