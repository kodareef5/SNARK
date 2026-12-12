#!/bin/bash
# Serve the self-contained yard on the local machine only.
set -eu
cd "$(dirname "$0")"
exec python3 -m http.server "${PORT:-8796}" --bind 127.0.0.1 --directory "${1:-review}"
