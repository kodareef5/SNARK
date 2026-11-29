// A suit flown round a looping slalom for 30 s, as the `flyer slalom` cheat flies one: the gates passed, and the seconds
// it stood still and stood on the ground, which a course longer than one reserve brings; with `--kite`, a kite in its bag
// as the cheat gives one, and the seconds it glided.
//
//   bun tools/flight/loop.ts [--kite] [--seconds 30] [--family slalom|laps]
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../decide/world.ts";
import { suitUp } from "./lab.ts";
import { scene, type Family } from "./scenes.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
const kite = process.argv.includes("--kite"), at = process.argv.indexOf("--seconds"), seconds = at >= 0 ? Number(process.argv[at + 1]) : 30;
const fam = process.argv.indexOf("--family"), family = (fam >= 0 ? process.argv[fam + 1] : "slalom") as Family;
for (const seed of [1, 2, 3, 4]) {
  const l = lab(flatMap(6), seed), w = l.world, reg = w.reg, ents = w.ents;
  const s = scene(family, 300 + seed);
  for (const p of s.pieces) w.structs.add(reg.index.get(p.id)!, p.x, p.y, p.z, Math.round((p.yaw / (2 * Math.PI)) * 65536), 0, 10000);
  const e = suitUp(l, s.start.x, 0, s.start.z, false, s.start.yaw, 31, 0, kite);
  const f = l.host.flight.fly(e)!;
  for (const g of s.gates) f.course.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  f.course.faceAlong(s.start.x, s.start.z);
  f.loop = true;
  let still = 0, ground = 0, glided = 0, reserve = 0, last = ents.jetSpent[e]!;
  for (let t = 0; t < seconds * 30; t++) {
    l.tick();
    if (Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) < 0.5) still++;
    if (ents.flags[e]! & F_GROUNDED) ground++;
    if (ents.glide[e] !== 0) glided++;
    if (ents.jetSpent[e]! > last) reserve += ents.jetSpent[e]! - last;
    last = ents.jetSpent[e]!;
  }
  console.log("seed", seed, "gates", f.pilot.counts.gates, "still s", (still / 30).toFixed(1), "ground s", (ground / 30).toFixed(1), "glided s", (glided / 30).toFixed(1), "reserve", reserve, "hits", f.pilot.counts.hits, "worst", f.pilot.counts.worst.toFixed(1), "rests", f.pilot.counts.rests);
  l.host.shutdown();
}
