// The real client and server in a separate local save, on the paddock course: each survivor gets a bonded adult dog,
// and stray pups wait near the spawn to be tamed.
//   bun tools/pitbull/dev.ts [--dist var/pitbull/client] [--port 8797] [--built]
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Host } from "../../server/host.ts";
import type { EntityRecord } from "../../server/records.ts";
import { DEV_CONFIG, liveFileOf, startServer } from "../../server/main.ts";
import { formatReport, loadConfigFolder } from "../../server/settings/config.ts";
import { stopOnSignals } from "../../server/signals.ts";
import { PITBULL_BODY, PITBULL_PUP } from "../../shared/pitbull.ts";
import { buildDinosaurReviewClient, requireDinosaurReviewArt } from "../carbonemys-rex/dev.ts";
import { DINOSAUR_COURSE, writeDinosaurCourse } from "../carbonemys-rex/course.ts";

const PUPS = 3;

function open(host: Host, x: number, z: number): boolean {
  const { hf } = host.world;
  return hf.heightAt(x, z) > hf.waterAt(x, z);
}

/** The owner's dog through the normal tame path, so the bond, heel and whistle work as in play. */
export function seedDog(host: Host, owner: EntityRecord): boolean {
  if (!host.dev || !owner.team) throw new Error("The dog demo needs a local development host and a real survivor");
  if (host.pitbull.dogOf(owner.pid)) return false;
  const { world, records, items } = host, reg = world.reg;
  const x = owner.x + 2, z = owner.z + 2;
  const e = host.spawnCreature(PITBULL_BODY, open(host, x, z) ? x : owner.x, open(host, x, z) ? z : owner.z, 30, "admin");
  if (e < 0) return false;
  const dog = records.byPid.get(world.ents.pid[e]!)!;
  if (!host.taming.give(dog, owner, 0, "forced")) throw new Error("The demo dog was not tamed");
  dog.name = "Demo dog";
  items.mint(owner, reg.index.get("core:meat")!, 40);
  records.dirty.add(dog.pid); records.dirty.add(owner.pid); host.refreshBody(dog);
  return true;
}

/** Wild dogs spawn as newborn strays (server/host.ts), so these grow and can be tamed with meat. */
export function seedPups(host: Host): number {
  let made = 0;
  for (let i = 0; i < PUPS; i++) {
    const x = DINOSAUR_COURSE.spawn.x - 6 + i * 6, z = DINOSAUR_COURSE.spawn.z + 9;
    if (host.spawnCreature(PITBULL_BODY, x, z, 5, "wild") >= 0) made++;
  }
  return made;
}

export function installDogDemo(host: Host): void {
  if (!host.dev) throw new Error("The dog demo is development-only");
  let pups = false;
  host.game.sessions.onBody.on(client => {
    const owner = host.records.byPid.get(client.pid);
    if (!owner) return;
    seedDog(host, owner);
    if (!pups) pups = seedPups(host) > 0;
  });
}

if (import.meta.main) {
  const args = process.argv.slice(2), value = (key: string): string | undefined => { const at = args.indexOf(key); return at < 0 ? undefined : args[at + 1]; };
  const root = resolve(import.meta.dir, "../..");
  const dist = resolve(value("--dist") ?? resolve(root, "var/pitbull/client"));
  if (args.includes("--built")) {
    if (!existsSync(resolve(dist, "assets/manifest.json")) || !existsSync(resolve(dist, "main.js"))) throw new Error("No prepared client build. Run without --built first.");
  } else await buildDinosaurReviewClient({ quick: true, dist });
  requireDinosaurReviewArt(dist, []);
  const folder = value("--config") ?? DEV_CONFIG, { rules, report } = loadConfigFolder(folder, args);
  for (const line of formatReport(report, rules)) console.log(line);
  const dbPath = resolve(value("--db") ?? resolve(root, "var/pitbull/world.db")); mkdirSync(dirname(dbPath), { recursive: true });
  const live = liveFileOf(folder), map = writeDinosaurCourse(resolve(root, "var/pitbull/course.snmp"));
  const server = startServer({ dev: true, clientDir: dist, hostname: value("--host") ?? "127.0.0.1", port: Number(value("--port") ?? 8797), dbPath, config: rules, map, ...(live ? { live } : {}) });
  if (!server.host.world.reg.index.has(PITBULL_BODY) || !server.host.world.rigs.get(PITBULL_PUP)) throw new Error("The client has no dog");
  installDogDemo(server.host);
  stopOnSignals(() => server.stop());
  console.log(`Dog demo: http://localhost:${server.port}\nSeparate save: ${dbPath}`);
  console.log("Your dog heels beside you. Look at it and press E for its orders · pups by the spawn take meat · the pool is east, the slope west");
}
