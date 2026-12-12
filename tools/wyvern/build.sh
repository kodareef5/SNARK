#!/bin/bash
# Re-import the supplied Blender library. All intermediates are local.
set -euo pipefail
source_file=$(realpath "${1:?Pass the path to Wyvern - Animation Library.blend}")
test -f "$source_file"
cd "$(dirname "$0")/../.."
mkdir -p .cache
export WYVERN_WORK
WYVERN_WORK=$(mktemp -d "$PWD/.cache/wyvern.XXXXXX")
printf 'Intermediate directory for this import is %s\n' "$WYVERN_WORK"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
dest=assets/source/core/creatures/wyvern
python tools/wyvern/extract.py "$source_file" "$WYVERN_WORK"
for stage in bind unwrap bake mesh motion; do
    python "tools/wyvern/$stage.py" "$WYVERN_WORK" "$dest"
done
bun run art -- core:wyvern --no-sheet
bun run art -- core:wyvern --check
