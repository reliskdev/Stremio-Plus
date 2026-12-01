// `stremio-plus update`: install the latest release over this copy. The installers already update in place (stop the
// running copy, keep addon/data and the private Node, run setup), so this checks GitHub for a newer release and runs
// that release's own installer, pinned to that release's tarball.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const P = require('./paths');

const REPO = 'reliskdev/Stremio-Plus';

// 1 if a > b, -1 if a < b, 0 if equal ("0.2.10" > "0.2.9"; a pre-release suffix is ignored).
const compare = (a, b) => {
    const pa = a.split('-')[0].split('.').map(Number);
    const pb = b.split('-')[0].split('.').map(Number);
    for (let i = 0; i < 3; i++) {
        if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
    }
    return 0;
};

const latestVersion = async () => {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'stremio-plus' },
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`couldn't check for updates (GitHub answered ${res.status})`);
    const { tag_name: tag } = await res.json();
    if (!/^v?\d+\.\d+\.\d+/.test(tag || '')) throw new Error(`unexpected release tag on GitHub: ${tag}`);
    return tag.replace(/^v/, '');
};

const download = async (url, file) => {
    const res = await fetch(url, { headers: { 'user-agent': 'stremio-plus' }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`couldn't download ${url} (${res.status})`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
};

const update = async (...args) => {
    const force = args.includes('--force');
    const checkOnly = args.includes('--check');
    if (P.isDevCheckout() || fs.existsSync(path.join(P.ROOT, '.git'))) {
        console.error('this is a development checkout: update it with git pull, then stremio-plus apply');
        process.exitCode = 1;
        return;
    }

    const current = P.version();
    const latest = await latestVersion();
    const newer = compare(latest, current) > 0;
    if (checkOnly) {
        console.log(newer ? `Stremio+ ${latest} is available (you have ${current}): stremio-plus update` : `Stremio+ ${current} is up to date`);
        return;
    }
    if (!newer && !force) {
        console.log(`Stremio+ ${current} is up to date${compare(latest, current) < 0 ? ` (newer than the latest release, ${latest})` : ''}`);
        return;
    }
    console.log(newer ? `Updating Stremio+ ${current} → ${latest}` : `Reinstalling Stremio+ ${latest}`);

    // The installer and tarball of that exact release, so the two always match. Env overrides (STREMIO_PLUS_URL)
    // still win for testing.
    const tag = `v${latest}`;
    const env = {
        ...process.env,
        STREMIO_PLUS_DIR: P.ROOT,
        STREMIO_PLUS_URL: process.env.STREMIO_PLUS_URL || `https://github.com/${REPO}/releases/download/${tag}/stremio-plus.tar.gz`,
    };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stremio-plus-update-'));
    const win = process.platform === 'win32';
    const installer = path.join(tmp, win ? 'install.ps1' : 'install.sh');
    await download(`https://raw.githubusercontent.com/${REPO}/${tag}/${win ? 'install.ps1' : 'install.sh'}`, installer);

    if (!win) {
        // The installer replaces this folder; on macOS / Linux the running node keeps working from memory meanwhile.
        const r = spawnSync('bash', [installer], { stdio: 'inherit', env, cwd: os.homedir() });
        fs.rmSync(tmp, { recursive: true, force: true });
        if (r.status !== 0) throw new Error('the update failed (see above); your previous copy is left as it was where possible');
        return;
    }

    // Windows: this node.exe (runtime\node) and the .cmd wrapper live in the folder the installer replaces, and a
    // running .exe can't be deleted. Hand over to PowerShell in its own window, which waits for this process to exit.
    const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
    const script = path.join(tmp, 'run-update.ps1');
    fs.writeFileSync(script, [
        `Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue`,
        'Start-Sleep -Seconds 1',
        `$env:STREMIO_PLUS_DIR = ${q(env.STREMIO_PLUS_DIR)}`,
        `$env:STREMIO_PLUS_URL = ${q(env.STREMIO_PLUS_URL)}`,
        `Set-Location ${q(os.homedir())}`,
        'try {',
        `    & ${q(installer)}`,
        '} catch { Write-Host $_ -ForegroundColor Red }',
        "Read-Host 'Press Enter to close'",
        `Remove-Item ${q(tmp)} -Recurse -Force -ErrorAction SilentlyContinue`,
        '',
    ].join('\r\n'));
    // detached on Windows = its own console window, alive after this process exits.
    spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
        detached: true, stdio: 'ignore', windowsHide: false, cwd: os.homedir(),
    }).unref();
    console.log('The update continues in a new window.');
};

module.exports = { update, compare };
