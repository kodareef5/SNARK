#!/bin/bash
# Serve just the turntable and model files on loopback.
set -euo pipefail
cd "$(dirname "$0")"
test -f review/wyvern.snpk || { echo "Run this from the unpacked review package." >&2; exit 1; }
exec python3 -m http.server "${1:-8794}" --bind 127.0.0.1 --directory review
