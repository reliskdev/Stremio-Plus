// Bundles service.js (+ addon/server.js and lib/) into one file for the TV's service runtime:
// Express 4 instead of 5, everything (node_modules too) transpiled for Node 4 with core-js for missing built-ins,
// Mac-only modules left out. Output: web/build-tizen/service/index.js (run after the UI build, which cleans the folder).
const path = require('path');
const webpack = require('webpack');

module.exports = (env = {}) => ({
    mode: 'production',
    target: ['node', 'es5'], // plain ES5 out, so the oldest TV runtimes parse it
    entry: path.join(__dirname, 'service.js'),
    output: {
        path: env.out || path.join(__dirname, '..', '..', 'web', 'build-tizen', 'service'),
        filename: 'index.js',
        library: { type: 'commonjs2' },
        clean: true,
    },
    node: { __dirname: false, __filename: false },
    optimization: { minimize: false },
    resolve: {
        alias: { express: path.join(__dirname, 'node_modules', 'express') },
        modules: [path.join(__dirname, 'node_modules'), 'node_modules'],
    },
    externals: { sharp: 'commonjs sharp' },
    module: {
        rules: [{
            test: /\.[cm]?js$/,
            exclude: /node_modules[\\/](core-js|@babel|webpack)[\\/]/,
            use: {
                loader: 'babel-loader',
                options: {
                    sourceType: 'unambiguous',
                    presets: [['@babel/preset-env', { targets: { node: '4' }, useBuiltIns: 'usage', corejs: '3.51' }]],
                },
            },
        }],
    },
    plugins: [
        new webpack.IgnorePlugin({ resourceRegExp: /^\.\/mac-routes$/ }),
        // The TV's Node 4.4.3 ships a 2016 root store (no ISRG / Let's Encrypt, no current Google roots): https to the
        // debrid CDNs fails with "unable to get local issuer certificate". Bundle the build machine's Mozilla roots
        // service.js installs them on https.globalAgent.
        new webpack.DefinePlugin({ __STREMIO_PLUS_CA__: JSON.stringify(require('tls').rootCertificates) }),
    ],
    performance: { hints: false },
});
