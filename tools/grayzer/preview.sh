#!/bin/bash
# Build static assets on this machine. Serving is an explicit, loopback-only step.
set -eu
cd "$(dirname "$0")/../.."
out="${1:?Usage: tools/grayzer/preview.sh OUTPUT_DIRECTORY}"
mkdir -p "$out/tex"
cp tools/grayzer/review/{index.html,style.css} assets/source/core/creatures/grayzer/grayzer.snpk "$out/"
cp assets/source/core/creatures/grayzer/tex/*.png "$out/tex/"
cp tools/grayzer/node_modules/three/LICENSE "$out/three-LICENSE.txt"
bun tools/grayzer/rider.ts "$out/rider.json"
bun tools/grayzer/pieces.ts "${SNARK_CORE_PACK:?Set SNARK_CORE_PACK to a built core pack}" "$out/pieces.json"
tools/grayzer/node_modules/.bin/esbuild tools/grayzer/review/yard.js --bundle --minify --format=esm --outfile="$out/yard.js"
