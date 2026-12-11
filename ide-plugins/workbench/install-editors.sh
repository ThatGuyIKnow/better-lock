#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p editors
tmp=$(mktemp -d editors/.install-XXXXXX)
trap 'rm -rf "$tmp"' EXIT

install_editor() {
  local name=$1 version=$2 url=$3 digest=$4
  local dest="editors/$name-$version"
  ln -sfn "$name-$version" "editors/$name"
  if [[ -x "$dest/bin/$name" ]]; then return; fi
  curl -fL --retry 3 "$url" -o "$tmp/editor.tar.gz"
  echo "$digest  $tmp/editor.tar.gz" | sha256sum --check
  mkdir "$tmp/unpacked"
  tar xzf "$tmp/editor.tar.gz" -C "$tmp/unpacked"
  local cli
  cli=$(find "$tmp/unpacked" -path "*/bin/$name" -print -quit)
  test -x "$cli"
  mv "$(dirname "$(dirname "$cli")")" "$dest"
  rm -rf "$tmp/unpacked"
}

install_editor code 1.150.0 \
  https://update.code.visualstudio.com/1.150.0/linux-x64/stable \
  eec9b2fef7f202ea964c29f4ad27a0925f5980e4b9932207a6555cd875661105
install_editor codium 1.143.17232 \
  https://github.com/VSCodium/vscodium/releases/download/1.143.17232/VSCodium-linux-x64-1.143.17232.tar.gz \
  ca1895aa040bd91a09c709d79eac7862d8c1aa0237fdc25b503deeb8bcd87efd
