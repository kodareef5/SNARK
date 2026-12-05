#!/usr/bin/env bash
# From a fresh clone to running worlds on a Mac or Linux machine, in one command (deploy/README.md).
#
#   deploy/host.sh miami [tampa ...]              Bun checked, the packages, the art, each map, the client, then the worlds
#   TUNNEL=quick LIST=1 deploy/host.sh miami      what deploy/mac/cluster.sh takes, it passes on
#   deploy/host.sh --build miami tampa            the steps alone, to start the worlds some other way
#
# Each step prints what it does, and a step already done is skipped. deploy/linux/test.sh builds with the same steps.
set -eu
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.."
export PATH="$HOME/.bun/bin:$PATH"

# A figure of distribution/release.json: the art's id, or the size in GiB or MiB of the art or of one city's kit.
release() {
  python3 -c 'import json, sys
r = json.load(open("distribution/release.json"))
what, rest = sys.argv[1], sys.argv[2:]
if what == "id": print(r["art"]["id"])
elif what == "art": print("%d archives, %.1f GiB" % (len(r["art"]["files"]), sum(f["bytes"] for f in r["art"]["files"]) / 2**30))
else: print(" ".join("%.0f MiB" % (f["bytes"] / 2**20) for f in r["kits"]["files"] if f["city"] == rest[0]))' "$@"
}

step_bun() {
  local want have
  want=$(sed -n 's/.*"bun": *"\([0-9.]*\)".*/\1/p' package.json | head -1)
  command -v bun >/dev/null || { echo "Bun is not installed: curl -fsSL https://bun.com/install | bash -s bun-v$want"; exit 1; }
  have=$(bun --version)
  [ "$have" = "$want" ] || { echo "Bun $have is installed and this checkout needs $want: curl -fsSL https://bun.com/install | bash -s bun-v$want"; exit 1; }
  echo "Bun $have, as pinned"
}

step_tools() {
  local tool
  for tool in python3 zstd tar; do
    command -v "$tool" >/dev/null || { echo "the art needs $tool: install it (brew install $tool, or apt install $tool)"; exit 1; }
  done
}

step_packages() {
  if [ -d node_modules ] && [ node_modules -nt bun.lock ] && [ node_modules -nt package.json ]; then echo "packages: installed"; return; fi
  echo "packages: bun install"
  bun install --frozen-lockfile
  touch node_modules
}

step_art() {
  if [ "$(cat assets/.art-installed 2>/dev/null)" = "$(release id)" ]; then echo "the art: installed"; return; fi
  echo "the art: $(release art) to download once into ${SNARK_CACHE:-~/.cache/snark}, and about as much again unpacked"
  python3 tools/release/media.py art
}

# One city's map, built from its kit where var/maps/<city>.snmap is missing.
step_map() {
  if [ -f "var/maps/$1.snmap" ]; then echo "$1: var/maps/$1.snmap is built; rm it to build it again"; return; fi
  echo "$1: its kit, $(release kit "$1"), then its map, bun tools/maps/city.ts $1"
  python3 tools/release/media.py kit "$1"
  bun tools/maps/city.ts "$1"
}

# The client, built where it is missing or older than a file it is built from.
step_client() {
  local newer=
  if [ -f client/dist/index.html ]; then
    newer=$(find client shared content assets tools server modules package.json bun.lock -path client/dist -prune -o -type f -newer client/dist/index.html -print 2>/dev/null | head -1)
    [ -n "$newer" ] || { echo "the client: built, and newer than its source"; return; }
    echo "the client: $newer changed since the last build; bun run build, about five minutes"
  else
    echo "the client: bun run build, about five minutes"
  fi
  mkdir -p var && touch var/.client-build-start
  if ! bun run build; then
    # The build reports its size budgets after it writes the client; a miss there still leaves a client to run.
    [ client/dist/index.html -nt var/.client-build-start ] || exit 1
    echo "bun run build reported problems (above), but wrote the client"
  fi
}

step_password() {
  [ -f var/admin-password.txt ] && return
  mkdir -p var
  (umask 077 && head -c 18 /dev/urandom | base64 | tr -d '/+=' > var/admin-password.txt)
  echo "made var/admin-password.txt: the password enablecheats asks for"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  build=
  [ "${1:-}" = --build ] && build=1 && shift
  [ $# -ge 1 ] || { sed -n '2,8p' "$0"; exit 2; }
  step_bun
  step_tools
  for map in "$@"; do
    [ -f "var/maps/$map.snmap" ] || [ -n "$(release kit "$map")" ] || { echo "$map: no such city (bun run media list names them)"; exit 1; }
  done
  step_packages
  step_art
  for map in "$@"; do step_map "$map"; done
  step_client
  [ -n "${DEV:-}" ] || step_password
  [ -z "$build" ] || exit 0
  exec deploy/mac/cluster.sh "$@"
fi
