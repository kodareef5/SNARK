// A dev world on a map with player bases laid on it, for a flight bench toward them (tools/bench/flight.ts): one giant
// base and smaller ones, turrets round each, as the bench's own box bases (base.ts). It prints its address and stays up
// until stopped. Nothing is saved.
//
//   bun tools/bench/base-world.ts <map.snmap> [--port 18890] [--client-dir client/dist]
//       [--base x,z[,pieces[,side]]] ...   default: 20,000 pieces, 40 foundations a side, at 5150,5800, and three of 2,000
//       [--turrets n]                      turrets round each base, default 12
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startServer } from "../../server/main.ts";
import type { StructureDef } from "../../shared/content/defs.ts";
import { BASE_TIERS, boxBase, layBase } from "./base.ts";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? fallback : args.splice(at, 2)[1]!;
};
const flags = (name: string): string[] => {
  const out: string[] = [];
  for (let at = args.indexOf(`--${name}`); at >= 0; at = args.indexOf(`--${name}`)) out.push(args.splice(at, 2)[1]!);
  return out;
};
const port = Number(flag("port", "18890")), clientDir = resolve(flag("client-dir", "client/dist")), turrets = Number(flag("turrets", "12"));
const given = flags("base").map((b) => b.split(",").map(Number));
const [map] = args;
if (!map) {
  console.error("usage: bun tools/bench/base-world.ts <map.snmap> [--port p] [--client-dir dir] [--base x,z[,pieces[,side]]] ... [--turrets n]");
  process.exit(2);
}
const bases = given.length > 0 ? given : [[5150, 5800, 20000, 40], [5600, 5350, 2000, 14], [5900, 5000, 2000, 14], [6150, 4850, 2000, 14]];

const server = startServer({ map, port, hostname: "127.0.0.1", dev: true, clientDir, dbPath: join(mkdtempSync(join(tmpdir(), "snark-base-world-")), "world.db") });
const host = server.host, world = host.world, reg = world.reg;
/** The bases' tribe: no survivor's, so nothing of them is the bench survivor's own. */
const OWNER = 999_002;
const hp = (kind: number): number => (reg.defs[kind] as StructureDef).hp ?? 1000;
const turret = reg.index.get("core:turret_auto")!;
let pieces = 0, planted = 0;
bases.forEach(([x, z, n = 2000, side = 14], b) => {
  const y = world.hf.heightAt(x!, z!);
  const half = side * 1.5;
  const laid = layBase(world.structs, boxBase(reg, BASE_TIERS[b % 3]!, x! - half, y, z! - half, side, 3, n), OWNER, hp);
  pieces += laid.length;
  // A ring of turrets just outside the walls, unpowered, so their heads are parked and none fires at the flight.
  for (let i = 0; i < turrets; i++) {
    const a = (i / turrets) * Math.PI * 2, r = half + 4;
    const tx = x! + Math.sin(a) * r, tz = z! + Math.cos(a) * r;
    const ref = world.structs.add(turret, tx, world.hf.heightAt(tx, tz) + reg.halfY[turret]!, tz, 0, OWNER, hp(turret));
    host.fixtures.ensure(ref);
    host.devices.placed(0, ref);
    planted++;
  }
});
console.log(`base world: ${bases.length} bases, ${pieces} pieces, ${planted} turrets; ${bases.map(([x, z, n]) => `${n ?? 2000} at ${x},${z}`).join("; ")}`);
console.log(`listening on http://127.0.0.1:${server.port}/`);
