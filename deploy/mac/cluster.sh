#!/usr/bin/env bash
# A SNARK cluster on one Mac or Linux machine, every world at a path of one address, as deploy/windows/cluster.ps1
# runs one on Windows. Plain bash, down to the 3.2 a Mac ships: it was zsh, which a Linux machine seldom has.
#
#   deploy/mac/cluster.sh miami los-angeles            the worlds, the front on 127.0.0.1:8787
#   TUNNEL=quick deploy/mac/cluster.sh miami tampa     and a quick tunnel, whose address it prints
#   LIST=1 TUNNEL=quick deploy/mac/cluster.sh miami    and each world on the official server list (--list)
#   DEV=1 TUNNEL=quick deploy/mac/cluster.sh miami     development worlds: cheats need no password
#   FRONT_PORT=8786 deploy/mac/cluster.sh miami        the front on another port, where 8787 is taken
#   TUNNEL=https://<its address> deploy/mac/cluster.sh miami   a tunnel already running, so a restart keeps the address
#   MAPS=var/maps-game deploy/mac/cluster.sh miami     the maps read from another folder than var/maps
#   SNARK_DIRECTORY_URL=https://<a list>/directory deploy/mac/cluster.sh miami   lists of your own, space-separated
#
#   <host>/               the start screen: every world running, how many play on each
#   <host>/<map>/         a world, at the path named by its map
#   <host>/wiki/          the wiki (bun run wiki)
#
# Each world listens on this machine only, from port 8798 up in the order given, keeps its save in var/cluster/<map>.db
# and reads var/maps/<map>.snmap. Build first: bun run build, bun tools/maps/city.ts <map> for each, bun run wiki;
# deploy/host.sh does all of it and then runs this.
# The one line of var/admin-password.txt is each map's admin password, which enablecheats asks for; a map with a
# var/admin-password.<map>.txt has that one in its place. The one line of var/cluster-password.txt is the cluster's: every
# map takes it, and it stands above a map's own. With no such file cheats are off. That is
# config/official's way: a settings folder that leaves creative mode on, as config/dev does, gives everyone cheats as they join.
# With DEV=1 every world is a development server (--dev): enablecheats asks no password, so anyone who has the address
# can cheat, and a world takes a page only at this machine's own names or at the tunnel's, which it is told.
# A world is told the tunnel's whole address when it is a development world or asks to be listed, since a list reads
# it there; otherwise its path alone, so the host in front may change its name.
# CONFIG names the folder of settings every world starts from (config/official). Logs go to var/logs/<cluster>/.
# FLAGS adds flags to every world's command line, space-separated: FLAGS=-UseDynamicConfig has each world read the
# DynamicConfig.ini in that folder again every AutoSavePeriodMinutes, so an edit to it changes the rates on every world
# without a restart (forceupdatedynamicconfig reads it at once).
# A world that exits starts again after 5 s; one that stops within a minute of starting three times running is given up.
# Ctrl+C stops the tunnel and the front, then every world the way that lets it save.
set -u
cd "$(cd "$(dirname "$0")" && pwd)/../.."
[ $# -ge 1 ] || { echo "usage: deploy/mac/cluster.sh <map> [<map>...]"; exit 2; }
[ -f client/dist/index.html ] || { echo "the client is not built: bun run build"; exit 1; }
[ -f client/dist/wiki/index.html ] || echo "/wiki/ is not found until bun run wiki builds it"
id=${CLUSTER:-main}
front=${FRONT_PORT:-8787}
maps=${MAPS:-var/maps}
logs=var/logs/$id
mkdir -p var/cluster "$logs"
[ -f var/admin-password.txt ] && export SNARK_ADMIN_PASSWORD="$(head -1 var/admin-password.txt)"
[ -f var/cluster-password.txt ] && export SNARK_CLUSTER_PASSWORD="$(head -1 var/cluster-password.txt)"
[ -f var/discord-secret.txt ] && export SNARK_DISCORD_SECRET="$(head -1 var/discord-secret.txt)"
[ -f var/discord-bot-token.txt ] && export SNARK_DISCORD_BOT_TOKEN="$(head -1 var/discord-bot-token.txt)"
[ -f var/admin-password.txt ] || [ -f var/cluster-password.txt ] || [ -n "${DEV:-}" ] || echo "no var/admin-password.txt and no var/cluster-password.txt: enablecheats is refused on a world with no password file of its own"
worlds=()
others=()
address=
if [ "${TUNNEL:-}" = quick ]; then
  : > "$logs/tunnel.log"
  cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$front" > "$logs/tunnel.log" 2>&1 &
  others+=($!)
  for n in {1..60}; do
    address=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$logs/tunnel.log" 2>/dev/null | tail -1)
    [ -n "$address" ] && break
    sleep 1
  done
elif [ -n "${TUNNEL:-}" ]; then
  address=${TUNNEL%/}
fi
flags=()
[ -n "${DEV:-}" ] && flags=(--dev) && unset SNARK_ADMIN_PASSWORD SNARK_CLUSTER_PASSWORD
listed=
[ -n "${LIST:-}" ] && [ "$LIST" != 0 ] && flags+=(--list) && listed=1
if [ -n "${FLAGS:-}" ]; then read -r -a extra <<< "$FLAGS"; flags+=("${extra[@]}"); fi
[ -n "${SNARK_DIRECTORY_URL:-}" ] && listed=1
whole=
[ -n "$address" ] && { [ -n "${DEV:-}" ] || [ -n "$listed" ]; } && whole=$address
[ -n "$listed" ] && [ -z "$address" ] && echo "no list can read a world without its whole HTTPS address: give TUNNEL=quick or TUNNEL=https://<the address>"

# Keeps one world running: starts it again when it exits, and gives up on one that keeps stopping as it starts. TERM
# stops it the way that lets the world save.
keep() {
  local name=$1 log=$2 pid= code started ran quick=0 delay=5 stopping=
  shift 2
  trap 'stopping=1; [ -n "$pid" ] && kill -INT "$pid" 2>/dev/null' TERM
  while :; do
    started=$(date +%s)
    "$@" >>"$log" 2>&1 &
    pid=$!
    wait "$pid"; code=$?
    # A signal ends wait early; the world is still saving.
    while kill -0 "$pid" 2>/dev/null; do wait "$pid"; code=$?; done
    [ -n "$stopping" ] && exit 0
    ran=$(($(date +%s) - started))
    if [ "$ran" -lt 60 ]; then quick=$((quick + 1)); else quick=0; delay=5; fi
    if [ "$quick" -ge 3 ]; then
      echo "$name stopped $quick times within a minute of starting and is given up: read $log"
      exit 1
    fi
    echo "$name exited with code $code after $ran s; starting it again in $delay s"
    sleep "$delay" & wait $!
    [ -n "$stopping" ] && exit 0
    delay=$((delay * 2))
    echo "== started again $(date)" >>"$log"
  done
}

port=8798
for map in "$@"; do
  [ -f "$maps/$map.snmap" ] || { echo "$map left out: $maps/$map.snmap does not exist (bun tools/maps/city.ts $map)"; continue; }
  name=$(printf '%s\n' "$map" | tr - ' ' | awk '{ for (i = 1; i <= NF; i++) $i = toupper(substr($i, 1, 1)) substr($i, 2) } 1')
  own=${SNARK_ADMIN_PASSWORD:-}
  [ -z "${DEV:-}" ] && [ -f "var/admin-password.$map.txt" ] && own=$(head -1 "var/admin-password.$map.txt")
  : > "$logs/$map.log"
  keep "$name" "$logs/$map.log" env SNARK_ADMIN_PASSWORD="$own" bun server/main.ts --map "$maps/$map.snmap" --db "var/cluster/$map.db" --host 127.0.0.1 --port $port --public-url "$whole/$map" "-clusterid=$id" "?SessionName=$name" --config "${CONFIG:-config/official}" ${flags[@]+"${flags[@]}"} &
  worlds+=($!)
  echo "$name at /$map/ on port $port, log $logs/$map.log"
  port=$((port + 1))
done
bun server/front.ts --cluster "var/cluster/clusters/$id" --host 127.0.0.1 --port "$front" > "$logs/front.log" 2>&1 &
others+=($!)
echo "the front at http://127.0.0.1:$front/"
[ -n "${TUNNEL:-}" ] && echo "the tunnel at ${address:-no address yet: see $logs/tunnel.log}"
stop() {
  trap '' INT TERM
  # Every pid of each: an array's bare name in bash is its first element alone.
  kill "${others[@]}" 2>/dev/null
  kill -TERM ${worlds[@]+"${worlds[@]}"} 2>/dev/null
  wait
  exit 0
}
trap stop INT TERM
wait
