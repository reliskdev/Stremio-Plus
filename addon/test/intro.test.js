// node --test test/  (from addon/)
// Skip-intro matcher on synthetic episodes made with Stremio's ffmpeg: the same 60 s "theme" (a chord melody)
// at different points in two episodes, between unrelated noise, the second copy quieter and
// through AAC. The matcher must find it in both, and nothing in unrelated audio.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const { locate } = require('../lib/subsync/ffmpeg');
const { fingerprint, bestMatch } = require('../lib/media/intro');

const ffmpeg = locate('ffmpeg');
// A melody with harmonics over a beat of (seeded, so identical) pink noise: broadband like real theme music.
const MELODY = "aevalsrc='0.25*(sin(2*PI*t*(220*pow(2,floor(mod(t*2,8))/12)))+0.5*sin(4*PI*t*(220*pow(2,floor(mod(t*2,8))/12)))+0.3*sin(6*PI*t*(220*pow(2,floor(mod(t*2,8))/12))))+0.15*sin(2*PI*t*(110+20*floor(mod(t,4))))':s=16000:d=60";
const THEME = `${MELODY}[m];anoisesrc=c=pink:r=16000:a=0.25:seed=42:d=60,tremolo=f=2:d=0.8[d];[m][d]amix=inputs=2:normalize=0`;

function pcm(filter, codecPass = false) {
  let buf = spawnSync(ffmpeg, ['-v', 'error', '-filter_complex', filter, '-ac', '1', '-ar', '16000', ...(codecPass ? ['-c:a', 'aac', '-b:a', '128k', '-f', 'adts'] : ['-f', 's16le']), '-'], { maxBuffer: 1 << 28 }).stdout;
  if (codecPass) buf = spawnSync(ffmpeg, ['-v', 'error', '-f', 'aac', '-i', '-', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { input: buf, maxBuffer: 1 << 28 }).stdout;
  return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 2));
}
const noise = (color, seed, d) => `anoisesrc=c=${color}:r=16000:a=0.3:seed=${seed}:d=${d},lowpass=f=${2000 + seed * 300}`;

const near = (got, want, tol = 1) => assert.ok(Math.abs(got - want) <= tol, `${got} vs ${want}`);

test('finds a shared theme at different points in two episodes', { skip: !ffmpeg && 'no ffmpeg' }, () => {
  const a = fingerprint(pcm(`${noise('brown', 1, 30)}[a];${THEME}[t];${noise('pink', 2, 200)}[b];[a][t][b]concat=n=3:v=0:a=1`));
  const b = fingerprint(pcm(`${noise('pink', 3, 75)}[a];${THEME},volume=0.5[t];${noise('brown', 4, 200)}[b];[a][t][b]concat=n=3:v=0:a=1`, true));
  const m = bestMatch(a, b);
  assert.ok(m, 'no match');
  near(m.a[0], 30); near(m.a[1], 90);
  near(m.b[0], 75); near(m.b[1], 135);
});

test('no intro between unrelated episodes', { skip: !ffmpeg && 'no ffmpeg' }, () => {
  const a = fingerprint(pcm(noise('pink', 5, 200)));
  const b = fingerprint(pcm(`${noise('brown', 6, 100)}[a];${THEME}[t];[a][t]concat=n=2:v=0:a=1`));
  assert.equal(bestMatch(a, b), null);
});

test('digital silence does not count as a shared intro', { skip: !ffmpeg && 'no ffmpeg' }, () => {
  const a = fingerprint(pcm(`anullsrc=r=16000:cl=mono:d=40[s];${noise('pink', 7, 100)}[n];[s][n]concat=n=2:v=0:a=1`));
  const b = fingerprint(pcm(`anullsrc=r=16000:cl=mono:d=40[s];${noise('brown', 8, 100)}[n];[s][n]concat=n=2:v=0:a=1`));
  assert.equal(bestMatch(a, b), null);
});
