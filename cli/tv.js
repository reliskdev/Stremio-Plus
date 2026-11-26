// Samsung TV (Tizen) app: builds the modded UI as a packaged TV app (.wgt) with the UI inside, signs it
// with your Samsung certificate and installs it over the LAN. The TV app talks to this Mac for everything that needs
// a computer (the Stremio+ addon server :7010, Stremio's streaming server :11470), so the Mac's LAN address is baked
// into the build (Settings → Mods → TV on the TV overrides it).
//
//   stremio-plus tv build [--server <mac-ip>]   web/build-tizen + dist/tv/StremioPlus.wgt (unsigned)
//   stremio-plus tv install <tv-ip> [--cert <profile>]   sign with Tizen CLI, connect, install, start
//   stremio-plus tv run <tv-ip>                 start the installed app
//   stremio-plus tv doctor                      what's missing (Tizen CLI, certificate, Stremio+ server)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const P = require('./paths');
const { readConfig, writeConfig } = require('./util');

const APP_ID = 'StrmPlusTV.StremioPlus'; // keep forever: a new id is a new app on the TV
const BUILD = path.join(P.WEB, 'build-tizen');
const OUT = path.join(P.ROOT, 'dist', 'tv');
const WGT = path.join(OUT, 'StremioPlus.wgt');

const flag = (args, name) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : null;
};

// The Mac's address on the LAN the TV shares: first private IPv4 on an up interface (en0 / Wi-Fi first).
const lanAddress = () => {
    const ifs = os.networkInterfaces();
    const names = Object.keys(ifs).sort((a, b) => (a === 'en0' ? -1 : b === 'en0' ? 1 : a.localeCompare(b)));
    for (const name of names) {
        for (const a of ifs[name] || []) {
            if (a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) return a.address;
        }
    }
    return null;
};

// Tizen Studio's CLI: on PATH, else the default install folders.
const tizenTool = (name) => {
    const found = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
    if (found.status === 0) return found.stdout.split('\n')[0].trim();
    const home = os.homedir();
    const sub = name === 'sdb' ? ['tools', name] : ['tools', 'ide', 'bin', name];
    for (const root of [path.join(home, 'tizen-studio'), path.join(home, 'tizen'), 'C:\\tizen-studio']) {
        const p = path.join(root, ...sub) + (process.platform === 'win32' ? (name === 'sdb' ? '.exe' : '.bat') : '');
        if (fs.existsSync(p)) return p;
    }
    return null;
};

const sh = (cmd, args, opts = {}) => new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: opts.quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit', ...opts });
    let out = '';
    if (opts.quiet) { child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; }); }
    child.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`${path.basename(cmd)} ${args.join(' ')} failed (exit ${code})${out ? '\n' + out.trim() : ''}`))));
});

const stampVersion = () => {
    const file = path.join(BUILD, 'config.xml');
    const version = P.version().replace(/[^0-9.]/g, '') || '0.1.0';
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/(<widget[^>]*\sversion=")[^"]*"/, `$1${version}"`));
};

const zip = async (dir, out) => {
    fs.rmSync(out, { force: true });
    if (process.platform === 'win32') {
        await sh('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${dir}\\*' -DestinationPath '${out}.zip'; Move-Item '${out}.zip' '${out}'`]);
    } else {
        await sh('zip', ['-qr', '-X', out, '.'], { cwd: dir });
    }
};

const build = async (args) => {
    if (!P.isDevCheckout()) throw new Error('tv build needs a development checkout with web/ (the stremio-web fork)');
    const server = flag(args, 'server') || readConfig().tvServer || lanAddress();
    if (!server) console.warn('could not find this Mac on a LAN; set the address on the TV (Settings → Mods → TV) or pass --server');
    console.log(`building the TV app${server ? ` (Stremio+ server: ${server})` : ''}…`);
    await new Promise((resolve, reject) => {
        const child = spawn('npx', ['webpack', '--mode', 'production', '--env', 'tizen', ...(server ? ['--env', `STREMIO_PLUS_SERVER=${server}`] : [])], {
            cwd: P.WEB, shell: process.platform === 'win32', env: { ...process.env, SERVICE_WORKER_DISABLED: 'true' },
        });
        let buf = '';
        const filter = (d) => {
            buf += d;
            const lines = buf.split('\n');
            buf = lines.pop();
            lines.filter((l) => /ERROR|Module not found|compiled/.test(l)).forEach((l) => console.log(l));
        };
        child.stdout.on('data', filter);
        child.stderr.on('data', filter);
        child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build failed (exit ${code})`))));
    });
    stampVersion();
    fs.mkdirSync(OUT, { recursive: true });
    await zip(BUILD, WGT);
    // The TV calls subtitle sync / seek previews / skip intro on this Mac; let LAN callers in (addon/server.js).
    writeConfig({ tvLan: true, ...(flag(args, 'server') ? { tvServer: server } : {}) });
    console.log(`unsigned package: ${path.relative(process.cwd(), WGT)} (${(fs.statSync(WGT).size / 1e6).toFixed(1)} MB)`);
    console.log('next: stremio-plus tv install <tv-ip>   (signs it with your Samsung certificate)');
};

const connect = async (sdb, tv) => {
    const target = tv.includes(':') ? tv : `${tv}:26101`;
    const out = await sh(sdb, ['connect', target], { quiet: true });
    if (!/connected/i.test(out) || /fail|unable/i.test(out)) {
        throw new Error(`could not reach the TV at ${target}. On the TV: Apps → type 1 2 3 4 5 → Developer mode On, Host PC IP = ${lanAddress() || 'this Mac'}, then restart the TV.\n${out.trim()}`);
    }
    const devices = await sh(sdb, ['devices'], { quiet: true });
    const line = devices.split('\n').find((l) => l.startsWith(target));
    return line ? line.trim().split(/\s+/).pop() : target; // device name as Tizen CLI wants it
};

const install = async (args) => {
    const tv = args.find((a) => !a.startsWith('--') && a !== flag(args, 'cert'));
    if (!tv) throw new Error('usage: stremio-plus tv install <tv-ip> [--cert <certificate profile>]');
    const tizen = tizenTool('tizen');
    const sdb = tizenTool('sdb');
    if (!tizen || !sdb) throw new Error('Tizen CLI not found. Run `stremio-plus tv doctor` for setup steps.');
    if (!fs.existsSync(path.join(BUILD, 'config.xml'))) await build(args);
    const cert = flag(args, 'cert') || readConfig().tvCert || 'StremioPlus';

    console.log(`signing with certificate profile "${cert}"…`);
    // `tizen package` signs in place and writes <name>.wgt into the folder; package a clean copy
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'stremio-plus-tv-'));
    fs.cpSync(BUILD, stage, { recursive: true });
    await sh(tizen, ['package', '-t', 'wgt', '-s', cert, '--', stage]);
    const signed = fs.readdirSync(stage).find((f) => f.endsWith('.wgt'));
    if (!signed) throw new Error('tizen package made no .wgt (is the certificate profile right? `tizen security-profiles list`)');
    fs.mkdirSync(OUT, { recursive: true });
    const signedOut = path.join(OUT, 'StremioPlus-signed.wgt');
    fs.copyFileSync(path.join(stage, signed), signedOut);
    fs.rmSync(stage, { recursive: true, force: true });

    console.log(`connecting to ${tv}…`);
    const device = await connect(sdb, tv);
    console.log(`installing on ${device}…`);
    await sh(tizen, ['install', '-n', signedOut, '-t', device]);
    writeConfig({ tvCert: cert, tvLast: tv });
    await run([tv]);
};

const run = async (args) => {
    const tv = args[0] || readConfig().tvLast;
    if (!tv) throw new Error('usage: stremio-plus tv run <tv-ip>');
    const tizen = tizenTool('tizen');
    const sdb = tizenTool('sdb');
    if (!tizen || !sdb) throw new Error('Tizen CLI not found. Run `stremio-plus tv doctor`.');
    const device = await connect(sdb, tv);
    await sh(tizen, ['run', '-p', APP_ID, '-t', device]);
    console.log('Stremio+ is open on the TV');
};

const doctor = async () => {
    const tizen = tizenTool('tizen');
    const sdb = tizenTool('sdb');
    const java = spawnSync('java', ['-version'], { encoding: 'utf8' }).status === 0;
    const mac = readConfig().tvServer || lanAddress();
    const line = (ok, text) => console.log(`  ${ok ? 'ok  ' : 'TODO'} ${text}`);
    console.log('Samsung TV app');
    line(!!mac, mac ? `this Mac on the LAN: ${mac}` : 'this Mac has no LAN address');
    line(java, java ? 'Java runtime' : 'Java runtime (Tizen CLI needs one): brew install --cask temurin@17');
    line(!!tizen && !!sdb, tizen ? `Tizen CLI: ${tizen}` :
        'Tizen CLI: install Tizen Studio (CLI only is enough) from https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html,\n' +
        '         then in its Package Manager add "Samsung Certificate Extension" (Extension SDK tab)');
    let profiles = '';
    if (tizen) { try { profiles = await sh(tizen, ['security-profiles', 'list'], { quiet: true }); } catch { /* none */ } }
    const cert = readConfig().tvCert || 'StremioPlus';
    line(profiles.includes(cert), profiles.includes(cert) ? `certificate profile "${cert}"` :
        `Samsung certificate profile "${cert}": open Tizen Studio's Certificate Manager → + → Samsung → TV → name it ${cert},\n` +
        '         sign in with a Samsung account, and add your TV\'s DUID (shown once the TV is connected in Device Manager)');
    console.log('  on the TV: Apps → type 1 2 3 4 5 → Developer mode On, Host PC IP = ' + (mac || 'this Mac') + ', restart the TV');
    console.log('  then: stremio-plus tv build && stremio-plus tv install <tv-ip>');
};

module.exports = async (sub, ...args) => {
    const cmds = { build, install, run, doctor };
    const fn = cmds[sub];
    if (!fn) {
        console.log('usage: stremio-plus tv build [--server <mac-ip>] | install <tv-ip> [--cert <profile>] | run [<tv-ip>] | doctor');
        process.exitCode = 1;
        return;
    }
    await fn(args);
};
