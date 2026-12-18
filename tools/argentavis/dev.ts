// The real client and server in a separate local save, on the paddock course: each survivor gets a tamed, saddled
// Argentavis beside the spawn and three more in their wild colours, and two wild ones hunt on the rise to the west.
//   bun tools/argentavis/dev.ts [--dist var/argentavis/client] [--port 8797] [--built]
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Host } from "../../server/host.ts";
import type { EntityRecord } from "../../server/records.ts";
import { DEV_CONFIG, liveFileOf, startServer } from "../../server/main.ts";
import { formatReport, loadConfigFolder } from "../../server/settings/config.ts";
import { stopOnSignals } from "../../server/signals.ts";
import { buildDinosaurReviewClient, requireDinosaurReviewArt } from "../carbonemys-rex/dev.ts";
import { DINOSAUR_COURSE, writeDinosaurCourse } from "../carbonemys-rex/course.ts";

const ARGY = "core:argentavis";
const { spawn, slope } = DINOSAUR_COURSE;

/** A tamed Argentavis wearing its saddle, through the normal tame path, so riding and orders work as in play. */
export function seedArgentavis(host: Host, owner: EntityRecord, made: Set<number>): boolean {
  if (!host.dev || !owner.team || made.has(owner.pid)) return false;
  const e = host.spawnCreature(ARGY, spawn.x + 6, spawn.z + 4, 30, "admin");
  if (e < 0) return false;
  const bird = host.records.byPid.get(host.world.ents.pid[e]!)!;
  if (!host.taming.give(bird, owner, 0, "forced")) throw new Error("The demo Argentavis was not tamed");
  const reg = host.world.reg, kind = reg.index.get(ARGY)!;
  bird.saddle = Math.max(0, reg.saddleFits.indexOf(reg.family[kind]!));
  bird.name = "Demo argy";
  host.items.mint(owner, reg.index.get("core:meat")!, 40);
  // Three more beside it, each with the colours it rolled wild, to show the dye regions side by side.
  for (const dx of [10, 14, 18]) {
    const more = host.spawnCreature(ARGY, spawn.x + dx, spawn.z + 4, 20, "admin");
    const other = more < 0 ? undefined : host.records.byPid.get(host.world.ents.pid[more]!);
    if (other) host.taming.give(other, owner, 0, "forced");
  }
  host.records.dirty.add(bird.pid); host.records.dirty.add(owner.pid); host.refreshBody(bird);
  made.add(owner.pid);
  return true;
}

export function installArgentavisDemo(host: Host): void {
  if (!host.dev) throw new Error("The Argentavis demo is development-only");
  const made = new Set<number>();
  let wild = false;
  host.game.sessions.onBody.on(client => {
    const owner = host.records.byPid.get(client.pid);
    if (owner) seedArgentavis(host, owner, made);
    if (wild) return;
    wild = true;
    for (const dz of [-10, 10]) host.spawnCreature(ARGY, slope.x, slope.z + dz, 20, "wild");
  });
}

if (import.meta.main) {
  const args = process.argv.slice(2), value = (key: string): string | undefined => { const at = args.indexOf(key); return at < 0 ? undefined : args[at + 1]; };
  const root = resolve(import.meta.dir, "../..");
  const dist = resolve(value("--dist") ?? resolve(root, "var/argentavis/client"));
  if (args.includes("--built")) {
    if (!existsSync(resolve(dist, "assets/manifest.json")) || !existsSync(resolve(dist, "main.js"))) throw new Error("No prepared client build. Run without --built first.");
  } else await buildDinosaurReviewClient({ quick: true, dist });
  requireDinosaurReviewArt(dist, []);
  const folder = value("--config") ?? DEV_CONFIG, { rules, report } = loadConfigFolder(folder, args);
  for (const line of formatReport(report, rules)) console.log(line);
  const dbPath = resolve(value("--db") ?? resolve(root, "var/argentavis/world.db")); mkdirSync(dirname(dbPath), { recursive: true });
  const live = liveFileOf(folder), map = writeDinosaurCourse(resolve(root, "var/argentavis/course.snmp"));
  const server = startServer({ dev: true, clientDir: dist, hostname: value("--host") ?? "127.0.0.1", port: Number(value("--port") ?? 8797), dbPath, config: rules, map, ...(live ? { live } : {}) });
  if (!server.host.world.reg.index.has(ARGY) || !server.host.world.rigs.get(ARGY)) throw new Error("The client has no Argentavis");
  installArgentavisDemo(server.host);
  stopOnSignals(() => server.stop());
  console.log(`Argentavis demo: http://localhost:${server.port}\nSeparate save: ${dbPath}`);
}
