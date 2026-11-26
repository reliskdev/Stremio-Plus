// Where caches live. The Mac server uses addon/data; the Samsung TV service runs from the app's
// read-only package and points STREMIO_PLUS_DATA at the app's writable data folder.
const path = require('path');

const DATA = process.env.STREMIO_PLUS_DATA || path.join(__dirname, '..', 'data');

// The TV service skips what a TV can't do: sharp posters, ffmpeg, the IMDb dataset build (hundreds of MB).
const LITE = process.env.STREMIO_PLUS_LITE === '1';

module.exports = { DATA, LITE, data: (...p) => path.join(DATA, ...p) };
