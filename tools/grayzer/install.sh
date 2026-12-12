#!/bin/bash
# Install the SNARK art from the local review package into this checkout.
set -euo pipefail
src=$(realpath "${1:?Pass the path of the unpacked review directory}")
cd "$(dirname "$0")/../.."
sums=$PWD/tools/grayzer/media.sha256
dest=assets/source/core/creatures/grayzer
(cd "$src" && sha256sum -c "$sums")
while read -r hash name; do
    if [[ -e "$dest/$name" ]] && ! cmp -s "$dest/$name" "$src/$name"; then
        echo "Changed file at $dest/$name. Keep a copy and move it aside before installing." >&2
        exit 1
    fi
done < "$sums"
while read -r hash name; do
    if [[ ! -e "$dest/$name" ]]; then
        mkdir -p "$(dirname "$dest/$name")"
        install -m 644 "$src/$name" "$dest/$name"
    fi
done < "$sums"
(cd "$dest" && sha256sum --quiet -c "$sums")
