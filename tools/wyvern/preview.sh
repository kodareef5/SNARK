#!/bin/bash
# Build static assets on this machine. Serving is an explicit, loopback-only step.
set -eu
cd "$(dirname "$0")/../.."
out="${1:?Usage: tools/wyvern/preview.sh OUTPUT_DIRECTORY}"
mkdir -p "$out/tex"
cp tools/wyvern/review/{index.html,style.css} assets/source/core/creatures/wyvern/wyvern.snpk "$out/"
cp assets/source/core/creatures/wyvern/tex/*.png "$out/tex/"
cp tools/wyvern/node_modules/three/LICENSE "$out/three-LICENSE.txt"
bun tools/wyvern/rider.ts "$out/rider.json"
tools/wyvern/node_modules/.bin/esbuild tools/wyvern/review/roost.js --bundle --minify --format=esm --outfile="$out/roost.js"
