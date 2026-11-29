// Records a scripted flying survivor on a loopback server and the turret head drawn by its observer.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import type { CombatEvent } from "../../client/core/session.ts";
import { TURRET_MODELS } from "../../shared/content/turret-models.ts";
import { EVENT_BLAST, EVENT_ROCKET } from "../../shared/net/protocol.ts";
import { LOOK_BYTES } from "../../shared/anim/look.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { MountView } from "../../tests/fixtures/mount-view.ts";
import { load, turretCamp } from "../../tests/fixtures/turrets.ts";
import { id, survivor } from "../../tests/kit/kit.ts";

type Point = [number, number, number];
type Fixture = { kind: string; at: Point; yaw: number };
const stand: Point = [128, 6, 128];
const cover: Fixture[] = [
  { kind: "core:wall", at: [128, 6, 134], yaw: 0 },
  { kind: "core:wall", at: [128, 3, 134], yaw: 0 },
  { kind: "core:wall", at: [128, 0, 134], yaw: 0 },
  { kind: "core:pillar", at: [127.34, 2.55, 127.34], yaw: 0 },
];
const route: { phase: string; offset: Point; ticks: number }[] = [
  { phase: "front", offset: [6, 0, 8], ticks: 34 },
  { phase: "right", offset: [10, 1, 0], ticks: 38 },
  { phase: "rear", offset: [0, 1, -10], ticks: 44 },
  { phase: "rising", offset: [-6, 5, -4], ticks: 35 },
  { phase: "overhead", offset: [0, 7, 0], ticks: 28 },
  { phase: "overhead", offset: [0, 7, 0], ticks: 23 },
  { phase: "descending", offset: [7, 0, 1], ticks: 35 },
  { phase: "underneath", offset: [0, -5.99, 0], ticks: 32 },
  { phase: "underneath", offset: [0, -5.99, 0], ticks: 23 },
  { phase: "approach", offset: [6, 0, 10], ticks: 42 },
  { phase: "cover", offset: [0, 0, 10], ticks: 22 },
  { phase: "cover", offset: [0, 0, 10], ticks: 42 },
  { phase: "reacquire", offset: [-8, 0, 8], ticks: 38 },
  { phase: "off", offset: [-8, 0, 8], ticks: 37 },
  { phase: "online", offset: [-8, 0, 8], ticks: 40 },
];
const duration = route.reduce((sum, r) => sum + r.ticks, 0);

function course(tick: number, out: Point): string {
  let start = 0, last = route[0]!.offset;
  for (const row of route) {
    if (tick < start + row.ticks) {
      const t = Math.max(0, (tick - start + 1) / row.ticks);
      for (let i = 0; i < 3; i++) out[i] = stand[i]! + last[i]! + (row.offset[i]! - last[i]!) * t;
      return row.phase;
    }
    start += row.ticks;
    last = row.offset;
  }
  return "online";
}

export function recordTracking(kind = "core:turret_auto") {
  const statics: MapStatic[] = cover.map(({ kind, at: [x, y, z], yaw }) => ({ kind, x, y, z, yaw }));
  const place = { map: writeMap(flatMap(4, { statics })), at: () => ({ x: 121, z: 119 }) };
  const { h, ada, me } = turretCamp({ tribe: "Reds", place, rules: { TurretDamageMultiplier: 0.001 } });
  const bob = survivor(h, "bob", { tribe: "Blues", god: true });
  if (h.say(bob, "fly")[0] !== "flying") throw new Error("target could not enter flight");
  const e = h.ent(bob), structs = h.world.structs, targetKind = h.reg.ids[h.world.ents.kind[e]!]!;
  const point: Point = [0, 0, 0];
  course(0, point);
  h.world.ents.setPosition(e, ...point);
  const ref = structs.add(id(kind), ...stand, 0, me.team, 3000);
  const rec = h.host.fixtures.ensure(ref);
  h.host.devices.placed(0, ref);
  load(h, rec, 1000);
  const view = new MountView(ada);
  h.run(1200, (now) => view.step(now));
  const start = h.world.tick + 1;
  ada.events.length = 0;
  const events: { tick: number; event: CombatEvent }[] = [];
  const shots: { tick: number; from: Point; to: Point; hit: boolean }[] = [];
  const frames: { tick: number; phase: string; target: Point; targetYaw: number; anim: number; cue: number; yaw: number; pitch: number; state: number; online: boolean }[] = [];
  const projectiles = h.host.projectiles, round = projectiles.mountRound.bind(projectiles);
  projectiles.mountRound = (...args) => {
    const travel = round(...args);
    const [, , , , x, y, z, d] = args;
    const tick = h.world.tick - start;
    if (tick >= 0 && tick < duration) shots.push({ tick, from: [x, y, z], to: [x + travel * d[0]!, y + travel * d[1]!, z + travel * d[2]!], hit: projectiles.lastShot.hits > 0 });
    return travel;
  };
  const bolt = projectiles.mountBolt.bind(projectiles);
  const bolts: { tick: number; from: Point; direction: Point }[] = [];
  const impacts: { tick: number; at: Point; hit: boolean }[] = [];
  let blasts = projectiles.blasts;
  projectiles.mountBolt = (...args) => {
    const [, , , , x, y, z, d] = args, tick = h.world.tick - start;
    if (tick >= 0 && tick < duration) bolts.push({ tick, from: [x, y, z], direction: [d[0]!, d[1]!, d[2]!] });
    bolt(...args);
  };
  let last = -1;
  const target = { kind: targetKind, id: e, gen: h.world.ents.gen[e]!, flags: 0, look: [] as number[], colors: [] as number[] };
  h.run((duration + 24) * 1000 / TICK_RATE, (now) => {
    for (const event of ada.events) {
      const tick = h.world.tick - start;
      if (tick >= 0 && tick < duration && (event.kind === EVENT_ROCKET || event.kind === EVENT_BLAST)) events.push({ tick, event });
    }
    ada.events.length = 0;
    if (projectiles.blasts !== blasts) {
      blasts = projectiles.blasts;
      const tick = h.world.tick - start;
      if (tick >= 0 && tick < duration) {
        const { x, y, z, on } = projectiles.lastEnd;
        impacts.push({ tick, at: [x, y, z], hit: on === e });
      }
    }
    const next = h.world.tick + 1 - start;
    if (next < duration && next !== last) {
      const phase = course(next, point);
      h.world.ents.setPosition(e, ...point);
      h.host.mounts.enable(rec.pid, phase !== "off");
      last = next;
    }
    view.step(now);
    const shown = Math.floor(ada.shown), tick = shown - start;
    if (tick < 0 || tick >= duration || frames.at(-1)?.tick === tick) return;
    const r = view.remote, j = r.id.subarray(0, r.count).indexOf(e);
    if (j < 0) throw new Error("target missing from the observer's snapshot");
    if (frames.length === 0) {
      target.flags = r.flags[j]!;
      if (r.hasLook[j]) target.look = Array.from(r.look.subarray(j * LOOK_BYTES, (j + 1) * LOOK_BYTES));
      target.colors = Array.from(r.colors.subarray(j * 6, (j + 1) * 6));
    }
    const m = view.late.mounts.get(ref), chunk = ada.world!.structs.chunks[Math.floor(ref / 65536)]!;
    frames.push({ tick, phase: course(tick, point), target: [r.x[j]!, r.y[j]!, r.z[j]!], targetYaw: r.yaw[j]!, anim: r.anim[j]!, cue: r.cue[j]!, yaw: m?.yaw ?? 0, pitch: m?.pitch ?? 0, state: m?.at(shown)?.state ?? 0, online: chunk.mountOnline?.has(ref & 65535) === true });
  });
  h.host.shutdown();
  return { tickRate: TICK_RATE, mount: { kind, ref, at: stand, yaw: 0 }, target, cover, frames, shots, bolts, impacts, events };
}

if (import.meta.main) {
  const {values, positionals} = parseArgs({ options: {kind: {type:"string",default:"core:turret_auto"}}, allowPositionals:true });
  const model = TURRET_MODELS.find(m => m.id === values.kind);
  if (!model) throw new Error("Unknown turret " + values.kind);
  const file = positionals[0] ?? "var/turret-tracking.json";
  const capture = recordTracking(model.id);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(capture) + "\n");
  console.log(`${file}: ${capture.frames.length} frames, ${capture.shots.length + capture.bolts.length} server shots`);
}
