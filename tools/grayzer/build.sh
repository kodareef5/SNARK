#!/bin/bash
set -euo pipefail
src=$(realpath "${1:?Supply the high-resolution Grayzer GLB}")
test -f "$src"
cd "$(dirname "$0")/../.."
mkdir -p .cache
export GRAYZER_WORK OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
GRAYZER_WORK=$(mktemp -d "$PWD/.cache/grayzer.XXXXXX")
printf 'Keeping intermediates under %s\n' "$GRAYZER_WORK"
dest=assets/source/core/creatures/grayzer
mkdir -p "$dest/tex"
python3 tools/grayzer/source.py "$src"
python3 tools/grayzer/unwrap.py
for stage in bake rig mesh; do python3 "tools/grayzer/$stage.py" "$dest"; done
bun run art -- core:grayzer --no-sheet --relayout
bun run art -- core:grayzer --check
