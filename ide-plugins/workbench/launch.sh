#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
name=$1
shift
exec "editors/$name/bin/$name" --user-data-dir "$PWD/profiles/$name" --extensions-dir "$PWD/profiles/$name/extensions" "$@"
