// The real client and server in a separate local save, on the paddock course: each survivor gets a tamed anglerfish to
// ride in the pool east of the spawn, and two wild ones hunt at its deep end.
//   bun tools/anglerfish/dev.ts [--dist var/anglerfish/client] [--port 8797] [--built]
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Host } from "../../server/host.ts";
import type { EntityRecord } from "../../server/records.ts";
import { DEV_CONFIG, liveFileOf, startServer } from "../../server/main.ts";
import { formatReport, loadConfigFolder } from "../../server/settings/config.ts";
import { stopOnSignals } from "../../server/signals.ts";
import { buildDinosaurReviewClient, requireDinosaurReviewArt } from "../carbonemys-rex/dev.ts";
import { DINOSAUR_COURSE, writeDinosaurCourse } from "../carbonemys-rex/course.ts";

const ANGLER = "core:anglerfish";
const { pool } = DINOSAUR_COURSE;

/** A tamed angler in the pool, through the normal tame path, so riding and orders work as in play. */
export function seedAngler(host: Host, owner: EntityRecord, made: Set<number>): boolean {
  if (!host.dev || !owner.team || made.has(owner.pid)) return false;
  const e = host.spawnCreature(ANGLER, pool.x - 14, pool.z - 30, 30, "admin");
  if (e < 0) return false;
  const fish = host.records.byPid.get(host.world.ents.pid[e]!)!;
  if (!host.taming.give(fish, owner, 0, "forced")) throw new Error("The demo anglerfish was not tamed");
  fish.name = "Demo angler";
  host.items.mint(owner, host.world.reg.index.get("core:meat")!, 40);
  host.records.dirty.add(fish.pid); host.records.dirty.add(owner.pid); host.refreshBody(fish);
  made.add(owner.pid);
  return true;
}

export function installAnglerDemo(host: Host): void {
  if (!host.dev) throw new Error("The anglerfish demo is development-only");
  const made = new Set<number>();
  let wild = false;
  host.game.sessions.onBody.on(client => {
    const owner = host.records.byPid.get(client.pid);
    if (owner) seedAngler(host, owner, made);
    if (wild) return;
    wild = true;
    for (const dx of [-6, 6]) host.spawnCreature(ANGLER, pool.x + dx, pool.z + 10, 20, "wild");
  });
}

if (import.meta.main) {
  const args = process.argv.slice(2), value = (key: string): string | undefined => { const at = args.indexOf(key); return at < 0 ? undefined : args[at + 1]; };
  const root = resolve(import.meta.dir, "../..");
  const dist = resolve(value("--dist") ?? resolve(root, "var/anglerfish/client"));
  if (args.includes("--built")) {
    if (!existsSync(resolve(dist, "assets/manifest.json")) || !existsSync(resolve(dist, "main.js"))) throw new Error("No prepared client build. Run without --built first.");
  } else await buildDinosaurReviewClient({ quick: true, dist });
  requireDinosaurReviewArt(dist, []);
  const folder = value("--config") ?? DEV_CONFIG, { rules, report } = loadConfigFolder(folder, args);
  for (const line of formatReport(report, rules)) console.log(line);
  const dbPath = resolve(value("--db") ?? resolve(root, "var/anglerfish/world.db")); mkdirSync(dirname(dbPath), { recursive: true });
  const live = liveFileOf(folder), map = writeDinosaurCourse(resolve(root, "var/anglerfish/course.snmp"));
  const server = startServer({ dev: true, clientDir: dist, hostname: value("--host") ?? "127.0.0.1", port: Number(value("--port") ?? 8797), dbPath, config: rules, map, ...(live ? { live } : {}) });
  if (!server.host.world.reg.index.has(ANGLER) || !server.host.world.rigs.get(ANGLER)) throw new Error("The client has no anglerfish");
  installAnglerDemo(server.host);
  stopOnSignals(() => server.stop());
  console.log(`Anglerfish demo: http://localhost:${server.port}\nSeparate save: ${dbPath}`);
  console.log("Walk east to the pool. Your angler waits at the near end; look at it and press E to ride. Two wild ones hunt at the deep end.");
}
