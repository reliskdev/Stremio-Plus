// Windows window chrome: one long-lived PowerShell process compiles lib/win-chrome.cs (Add-Type, no SDK) and answers
// one command per stdin line with one JSON line. Started on first use, restarted if it dies.
const { spawn } = require('child_process');
const path = require('path');
const readline = require('readline');

const CS = path.join(__dirname, 'win-chrome.cs');
const HOST = `$ErrorActionPreference = 'Stop'
Add-Type -Path $env:SP_CHROME_CS
[Console]::Out.WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
    try { $out = [StremioPlusWin]::Run($line.Trim()) } catch { $out = '{"ok":false,"error":"' + ($_.Exception.Message -replace '["\\\\]', ' ') + '"}' }
    [Console]::Out.WriteLine($out)
}`;

let host = null; // { child, waiting: [resolve...], ready: Promise }

const startHost = () => {
    // The script goes in as -EncodedCommand so stdin stays free for the commands.
    const encoded = Buffer.from(HOST, 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
        windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, SP_CHROME_CS: CS },
    });
    const h = { child, waiting: [] };
    let markReady;
    h.ready = new Promise((resolve) => { markReady = resolve; });
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (msg.ready) return markReady(true);
        const next = h.waiting.shift();
        if (next) next(msg);
    });
    const fail = () => {
        if (host === h) host = null;
        markReady(false);
        h.waiting.splice(0).forEach((resolve) => resolve({ ok: false, error: 'window helper exited' }));
    };
    child.on('exit', fail);
    child.on('error', fail);
    child.stdin.on('error', () => {});
    return h;
};

const COMMANDS = new Set(['chrome-on', 'chrome-off', 'minimize', 'maximize', 'close', 'drag', 'state']);
const valid = (cmd) => COMMANDS.has(cmd) || /^resize-(n|s|e|w|ne|nw|se|sw)$/.test(cmd);

const run = async (cmd) => {
    if (!valid(cmd)) return { ok: false, error: 'unknown command' };
    if (!host) host = startHost();
    const h = host;
    if (!await h.ready) return { ok: false, error: 'window helper failed to start' };
    return new Promise((resolve) => {
        h.waiting.push(resolve);
        h.child.stdin.write(`${cmd}\n`);
    });
};

const stop = () => { if (host) host.child.kill(); host = null; };

module.exports = { run, stop, valid };
