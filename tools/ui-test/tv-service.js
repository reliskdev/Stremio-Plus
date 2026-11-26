// Runs the Samsung TV service bundle (web/build-tizen/service/index.js) like the TV's service runtime would: calls its
// onStart() with Node 18+ globals removed, so the old-Node fallbacks (node-fetch etc.) are what gets exercised.
// Usage: node tv-service.js <bundle> <data dir>   (started by `stremio-plus test tv`)
delete global.fetch;
delete global.Headers;
delete global.Request;
delete global.Response;
process.env.STREMIO_PLUS_DATA = process.argv[3];
require(process.argv[2]).onStart();
