// A suit flown round a looping slalom for 30 s, as the `flyer slalom` cheat flies one: the gates passed, and the seconds
// it stood still and stood on the ground, which a course longer than one reserve brings; with `--kite`, a kite in its bag
// as the cheat gives one, and the seconds it glided. It plays scene seeds 305 to 308 unless `--seeds` names others (from
// 401 on they are held out); `--sheet <folder>` writes and draws each as play.ts's do (sheet.py).
//
//   bun tools/flight/loop.ts [--kite] [--seconds 30] [--family slalom|laps] [--seeds 3,17] [--sheet <folder>]
import { mkdirSync, writeFileSync } from "node:fs";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../decide/world.ts";
import { SUIT_KEYS, SUIT_MODES, suitFeed, suitKind, suitUp } from "./lab.ts";
import { LAB_SHEET } from "./sheet.ts";
import { scene, type Family } from "./scenes.ts";
import { SheetKeeper } from "./sheet.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { JET_UP } from "../../shared/sim/character.ts";
const arg = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const kite = process.argv.includes("--kite"), seconds = Number(arg("--seconds") ?? 30);
const family = (arg("--family") ?? "slalom") as Family, dir = arg("--sheet");
const seeds = arg("--seeds") ? arg("--seeds")!.split(",").map(Number) : [305, 306, 307, 308];
LAB_SHEET.on = dir !== undefined;
const files: string[] = [];
if (dir) mkdirSync(dir, { recursive: true });
for (const seed of seeds) {
  const l = lab(flatMap(6), seed % 100), w = l.world, reg = w.reg, ents = w.ents;
  const s = scene(family, seed);
  for (const p of s.pieces) w.structs.add(reg.index.get(p.id)!, p.x, p.y, p.z, Math.round((p.yaw / (2 * Math.PI)) * 65536), 0, 10000);
  const e = suitUp(l, s.start.x, 0, s.start.z, false, s.start.yaw, 31, 0, kite);
  const f = l.host.flight.fly(e)!;
  for (const g of s.gates) f.course.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  f.course.faceAlong(s.start.x, s.start.z);
  f.loop = true;
  const keeper = new SheetKeeper(w, `suit loop ${family}:${seed}${kite ? " kite" : ""} ${seconds} s`, "suit", family, seed, SUIT_MODES, SUIT_KEYS, [suitFeed(w, "flyer", f)], f.course, { burstFrom: JET_UP, kind: suitKind(w, e, kite) });
  let still = 0, ground = 0, glided = 0, reserve = 0, last = ents.jetSpent[e]!;
  for (let t = 0; t < seconds * 30; t++) {
    l.tick();
    keeper.tick(t);
    if (Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) < 0.5) still++;
    if (ents.flags[e]! & F_GROUNDED) ground++;
    if (ents.glide[e] !== 0) glided++;
    if (ents.jetSpent[e]! > last) reserve += ents.jetSpent[e]! - last;
    last = ents.jetSpent[e]!;
  }
  const c = f.pilot.counts;
  const watch = keeper.finish({ gates: c.gates, contacts: c.hits, worst: Math.round(c.worst * 100) / 100, reserve, stopped: still, glided: Math.round(glided / 3) / 10, rests: c.rests, arrived: true, seconds });
  console.log("seed", seed, "gates", c.gates, "still s", (still / 30).toFixed(1), "ground s", (ground / 30).toFixed(1), "glided s", (glided / 30).toFixed(1), "reserve", reserve, "hits", c.hits, "worst", c.worst.toFixed(1), "rests", c.rests, "coast s", watch.coast, "longest", watch.coastMost, "held still s", watch.still, "shuffle s", watch.shuffle);
  if (dir && LAB_SHEET.last) {
    files.push(`${dir}/loop-${family}-${seed}${kite ? "-kite" : ""}.json`);
    writeFileSync(files[files.length - 1]!, JSON.stringify(LAB_SHEET.last));
  }
  l.host.shutdown();
}
if (files.length) process.exit(Bun.spawnSync(["python3", `${import.meta.dir}/sheet.py`, ...files], { stdout: "inherit", stderr: "inherit" }).exitCode ?? 1);
