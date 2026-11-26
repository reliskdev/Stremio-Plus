#!/bin/sh
# Rebuilds Stremio's core (stremio-core-web, Rust → WebAssembly) for the Samsung TV build: Tizen 5.5 runs
# Chromium 69, which only has MVP WebAssembly, while the published core uses reference types (externref), bulk
# memory, sign-ext and saturating float conversions. Output: web/tizen/core/{stremio_core_web.js,_bg.wasm}, swapped in
# by webpack for `--env tizen`. Run after the fork moves to a new @stremio/stremio-core-web version.
# Needs: rustup (brew install rustup), wasm-bindgen-cli at the version in stremio-core's Cargo.lock, Node.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
VERSION=$(node -p "require('$ROOT/web/node_modules/@stremio/stremio-core-web/package.json').version")
WORK=${STREMIO_CORE_SRC:-$HOME/code/stremio-plus-core}
export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"

if [ ! -d "$WORK/stremio-core-$VERSION" ]; then
  git clone --depth 1 --branch "stremio-core-web-v$VERSION" https://github.com/Stremio/stremio-core.git "$WORK/stremio-core-$VERSION"
fi
CORE="$WORK/stremio-core-$VERSION/stremio-core-web"
cd "$CORE"
BINDGEN=$(grep -A1 'name = "wasm-bindgen"$' ../Cargo.lock | sed -n 's/version = "\(.*\)"/\1/p')
[ "$(wasm-bindgen --version 2>/dev/null | cut -d' ' -f2)" = "$BINDGEN" ] || cargo install wasm-bindgen-cli --version "$BINDGEN" --locked
[ -d node_modules ] || npm install --no-audit --no-fund
[ -d tv/binaryen ] || (mkdir -p tv/binaryen && cd tv/binaryen && npm init -y >/dev/null && npm install --no-audit --no-fund binaryen@123)
OPT="node tv/binaryen/node_modules/binaryen/bin/wasm-opt"

# 1. MVP codegen for our crates (std still brings newer instructions; lowered in 3)
RUSTFLAGS="-C target-cpu=mvp" cargo build --release --target wasm32-unknown-unknown --lib
# 2. drop the target-features section, so wasm-bindgen emits the classic heap glue instead of externref
$OPT ../target/wasm32-unknown-unknown/release/stremio_core_web.wasm --all-features --strip-target-features -o tv/stripped.wasm
rm -rf wasm_build
wasm-bindgen --target web --no-typescript --out-name stremio_core_web --out-dir wasm_build tv/stripped.wasm
# 3. lower what's left to MVP and check it
$OPT wasm_build/stremio_core_web_bg.wasm --mvp-features --enable-sign-ext --enable-nontrapping-float-to-int \
  --enable-bulk-memory --enable-bulk-memory-opt --enable-mutable-globals --enable-multivalue --enable-reference-types \
  --signext-lowering --llvm-nontrapping-fptoint-lowering --llvm-memory-copy-fill-lowering -O2 --strip-target-features \
  -o tv/lowered.wasm
$OPT tv/lowered.wasm --mvp-features -o /dev/null
# 4. same glue transform as stremio-core-web's scripts/build.sh
mkdir -p "$ROOT/web/tizen/core"
npx babel wasm_build/stremio_core_web.js --config-file ./.babelrc --out-file "$ROOT/web/tizen/core/stremio_core_web.js"
cp tv/lowered.wasm "$ROOT/web/tizen/core/stremio_core_web_bg.wasm"
echo "TV core $VERSION → web/tizen/core/"
