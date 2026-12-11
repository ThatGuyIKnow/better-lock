#!/usr/bin/env bash
# Build the user-installable npm tarball, including the Zed adapter and shared helper.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=/build --remap-path-prefix=$PWD=/src/zed" cargo build --locked --release --target wasm32-wasip2
cp target/wasm32-wasip2/release/better_lock.wasm "$tmp/extension.wasm"
cp extension.toml install.cjs "$tmp/"
../../node_modules/.bin/esbuild ../../lsp.js --bundle --platform=node --format=esm --outfile="$tmp/helper.mjs"
chmod +x "$tmp/helper.mjs"
version=$(sed -n 's/^version = "\(.*\)"/\1/p' extension.toml)
cat > "$tmp/package.json" <<JSON
{
  "name": "better-lock-zed",
  "version": "$version",
  "bin": { "better-lock-lsp": "./helper.mjs" },
  "engines": { "node": ">=22.13" },
  "scripts": { "postinstall": "node install.cjs" }
}
JSON
npm pack "$tmp" --pack-destination .
