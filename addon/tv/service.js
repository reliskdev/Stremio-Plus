// Samsung TV (Tizen) web service entry. The TV app's config.xml declares this as a background service that
// runs on the TV's Node.js runtime, so the Stremio+ server (addon + /api for the modded UI) answers on
// 127.0.0.1:7010 on the TV itself: no Mac. It is addon/server.js with STREMIO_PLUS_LITE=1 (no ffmpeg, sharp posters
// or IMDb dataset build), bundled by webpack with Express 4 and transpiled for old Node versions.
'use strict';
var fs = require('fs');
var os = require('os');
var path = require('path');

// Node 4.0–4.4 (the 2020 TV's runtime): Buffer.from is TypedArray.from there and throws "this is not a typed array."
// for a string, which broke every POST (JustWatch's GraphQL: logos, service pages, picks). Buffer.alloc /
// allocUnsafe arrived in 4.5 too.
(function() {
    try {
        var broken = false;
        try { Buffer.from('a'); } catch (e) { broken = true; }
        var define = function(name, fn) {
            try { Object.defineProperty(Buffer, name, { value: fn, writable: true, configurable: true }); } catch (e) { Buffer[name] = fn; }
        };
        if (broken || typeof Buffer.from !== 'function') {
            define('from', function(value, encodingOrOffset, length) {
                if (typeof value === 'string') return new Buffer(value, encodingOrOffset);
                if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) return new Buffer(new Uint8Array(value, encodingOrOffset || 0, length));
                return new Buffer(value);
            });
        }
        if (typeof Buffer.alloc !== 'function') {
            define('alloc', function(size, fill) { var b = new Buffer(size); b.fill(fill === undefined ? 0 : fill); return b; });
        }
        if (typeof Buffer.allocUnsafe !== 'function') define('allocUnsafe', function(size) { return new Buffer(size); });
    } catch (e) {
        console.error('[stremio+ service] Buffer shim failed', e);
    }
})();

// Older Node: no global fetch (18), no recursive mkdir (10.12)
if (typeof global.fetch !== 'function') {
    var nodeFetch = require('node-fetch');
    nodeFetch = nodeFetch.default || nodeFetch; // bundled as an ES module namespace
    global.fetch = nodeFetch;
    global.Headers = require('node-fetch').Headers;
    global.Request = require('node-fetch').Request;
    global.Response = require('node-fetch').Response;
}
(function() {
    var mkdirSync = fs.mkdirSync;
    var mkdirp = function(dir) {
        if (fs.existsSync(dir)) return;
        mkdirp(path.dirname(dir));
        mkdirSync.call(fs, dir);
    };
    fs.mkdirSync = function(dir, opts) {
        if (opts && opts.recursive) return mkdirp(dir);
        return mkdirSync.apply(fs, arguments);
    };
})();

// A folder the service may write its caches to: the app's data folder on the TV, else a temp folder.
var writable = function(dir) {
    try {
        fs.mkdirSync(dir, { recursive: true });
        var probe = path.join(dir, '.probe');
        fs.writeFileSync(probe, '1');
        fs.unlinkSync(probe);
        return true;
    } catch (e) {
        return false;
    }
};
var dataDir = function() {
    var candidates = [
        process.env.STREMIO_PLUS_DATA,
        '/opt/usr/home/owner/apps_rw/StrmPlusTV/data/stremio-plus',
        path.join(os.homedir ? os.homedir() : '/tmp', '.stremio-plus'),
        path.join(os.tmpdir(), 'stremio-plus'),
    ];
    for (var i = 0; i < candidates.length; i++) if (candidates[i] && writable(candidates[i])) return candidates[i];
    return path.join(os.tmpdir(), 'stremio-plus');
};

// Current root certificates: the TV's Node 4.4.3 store is from 2016, so Let's Encrypt and current Google
// chains fail. Bundled at build time (webpack DefinePlugin); replaces the defaults for every https request the service
// makes (node-fetch and the stream relay use https.globalAgent's options).
(function() {
    try {
        if (typeof __STREMIO_PLUS_CA__ !== 'undefined' && __STREMIO_PLUS_CA__.length) {
            require('https').globalAgent.options.ca = __STREMIO_PLUS_CA__;
        }
    } catch (e) {
        console.error('[stremio+ service] root certificates not installed', e);
    }
})();

var started = null;
function start() {
    if (started) return started;
    process.env.STREMIO_PLUS_LITE = '1';
    process.env.STREMIO_PLUS_DATA = dataDir();
    process.env.PORT = process.env.PORT || '7010';
    console.log('[stremio+ service] node ' + process.version + ', data in ' + process.env.STREMIO_PLUS_DATA);
    started = require('../server.js');
    return started;
}

module.exports.onStart = function() { start(); };
module.exports.onRequest = function() { start(); };
module.exports.onExit = function() {
    try { if (started && started.server) started.server.close(); } catch (e) { /* exiting anyway */ }
};
