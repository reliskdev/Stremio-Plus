// Samsung TV (Tizen) web service entry. The TV app's config.xml declares this as a background service that
// runs on the TV's Node.js runtime, so the Stremio+ server (addon + /api for the modded UI) answers on
// 127.0.0.1:7010 on the TV itself: no Mac. It is addon/server.js with STREMIO_PLUS_LITE=1 (no ffmpeg, sharp posters
// or IMDb dataset build), bundled by webpack with Express 4 and transpiled for old Node versions.
'use strict';
var fs = require('fs');
var os = require('os');
var path = require('path');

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
