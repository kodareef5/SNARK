import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { App } from "../../client/core/app.ts";
import { DRAW_ONE_BONE, DRAW_SKINNED, TRANSIENT_BUFFER, type FramePacket } from "../../client/core/render/packet.ts";
import type { Combat } from "../../server/combat.ts";
import { Past } from "../../server/history.ts";
import { poseCreatureOn } from "../../shared/anim/creature.ts";
import { HUMAN, SOCKET_EYE } from "../../shared/anim/human.ts";
import { defaultLook, LOOK_SEX, SEX_IDS } from "../../shared/anim/look.ts";
import { AnimState, bodySeed } from "../../shared/anim/pose.ts";
import { boneToModel, rayCapsule, type Skeleton } from "../../shared/anim/skeleton.ts";
import { INSTANCE_BYTES, parsePack } from "../../shared/pack/pack.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
import { corePack } from "../snap/files.ts";
import { broadside, poolAssets } from "./view.ts";
import { breachCourse } from "./course.ts";

type Point = [number, number, number];
interface Capsule { a: Point; b: Point; radius: number; id: number; zone: number }

function palette(p: FramePacket, id: number): number {
  const i = p.transientIds.subarray(0, p.transientCount).indexOf(id);
  if (i < 0) return -1;
  for (let d = 0; d < p.drawCount; d++) {
    if (p.drawBuffer[d] !== TRANSIENT_BUFFER || !(p.drawFlags[d]! & DRAW_SKINNED)
      || i < p.drawFirst[d]! || i >= p.drawFirst[d]! + p.drawInstances[d]!) continue;
    if (p.drawFlags[d]! & DRAW_ONE_BONE) throw new Error("The near camera drew a rigid body");
    return new DataView(p.transient.buffer, p.transient.byteOffset).getUint16(i * INSTANCE_BYTES + 12, true);
  }
  return -1;
}

function point(p: FramePacket, first: number, rest: ArrayLike<number>, b: number, x = 0, y = 0, z = 0): Point {
  const m = p.bones, j = (first + b) * 12;
  x += rest[b * 3]!; y += rest[b * 3 + 1]!; z += rest[b * 3 + 2]!;
  return [p.camX + m[j]! * x + m[j + 1]! * y + m[j + 2]! * z + m[j + 3]!,
    p.camY + m[j + 4]! * x + m[j + 5]! * y + m[j + 6]! * z + m[j + 7]!,
    p.camZ + m[j + 8]! * x + m[j + 9]! * y + m[j + 10]! * z + m[j + 11]!];
}

function appendCapsules(out: Capsule[], p: FramePacket, first: number, sk: Skeleton, rest: ArrayLike<number>, id: number) {
  for (let b = 0; b < sk.zoneBones; b++) {
    if (!sk.zone[b]) continue;
    const j = b * 3, a = sk.capA, e = sk.capB;
    out.push({ id, zone: sk.zone[b]!, radius: sk.capR[b]!,
      a: point(p, first, rest, b, a[j]!, a[j + 1]!, a[j + 2]!), b: point(p, first, rest, b, e[j]!, e[j + 1]!, e[j + 2]!) });
  }
}

interface Sample {
  tick: number; phase: string; trunk: number; head: number; drawnTrunk: Point; drawnEye: Point;
  hits: number; misses: number; heads: number; serverHits: number; disagree: number; zones: number;
}

function measureRays(combat: Combat, observer: number, riderId: number, row: Sample, volumes: readonly Capsule[]) {
  for (const side of [0, Math.PI / 3, Math.PI * 2 / 3, Math.PI]) {
    const dx = Math.cos(side), dz = Math.sin(side);
    for (const grid of [{ center: row.drawnTrunk, w: 13, h: 9, step: .27 }, { center: row.drawnEye, w: 3, h: 3, step: .12 }]) {
      for (let i = -grid.w; i <= grid.w; i++) for (let j = -grid.h; j <= grid.h; j++) {
        const ox = grid.center[0] - 7 * dx - i * grid.step * dz, oy = grid.center[1] + j * grid.step;
        const oz = grid.center[2] - 7 * dz + i * grid.step * dx;
        let id = -1, zone = 0, distance = 14;
        for (const v of volumes) {
          const t = rayCapsule(ox, oy, oz, dx, 0, dz, ...v.a, ...v.b, v.radius);
          if (t >= 0 && t < distance) { id = v.id; zone = v.zone; distance = t; }
        }
        const actual = combat.castBodies(observer, ox, oy, oz, dx, 0, dz, 14, 0, row.tick);
        if (id !== actual) row.disagree++;
        else if (id >= 0 && zone !== combat.zone) row.zones++;
        if (id >= 0) row.hits++; else row.misses++;
        if (actual >= 0) row.serverHits++;
        if (id === riderId && zone === HUMAN.zone[SOCKET_EYE.bone]) row.heads++;
      }
    }
  }
}

export function breachAimTrial(out: string) {
  const pack = parsePack(corePack(poolAssets(out))), rows: Sample[] = [];
  const result = breachCourse({ depth: 8, angle: 60, latency: 100 }, (h, latency) => {
    const link = { latencyMs: latency / 2, jitterMs: 5, tcp: true };
    const rider = h.join("rider", link), watcher = h.join("watcher", link, { manual: true }), app = new App(watcher, h.reg, pack);
    app.steer = true; app.ui.settings.tier = "high"; app.ui.settings.steady = false;
    const pilot = h.pilots[0]!, hist = new Past(), st = new AnimState(), eye = new Float64Array(3);
    let active = false, next = 0, enteredAir = false;
    return { session: rider, input: (yaw, pitch, buttons) => { active = true; Object.assign(pilot, { yaw, pitch, buttons }); },
      run: ms => h.run(ms, now => {
        const m = rider.driving, observer = h.ent(watcher), riderId = h.ent(rider), { ents } = h.world;
        broadside(h, app, m);
        const p = app.frame(now, 896, 504), tick = app.remote.tick;
        if (!active || !p || m < 0 || tick < next) return;
        const mf = palette(p, m), rf = palette(p, riderId);
        if (mf < 0 || rf < 0) return;
        next = tick + 2.2;
        if (!h.world.history.sample(tick, m, hist)) throw new Error("The observer outlived the rewind window");
        const kind = ents.kind[m]!, rig = app.scene!.characters.creature(kind)!.rig;
        const sex = SEX_IDS[(ents.looks.get(riderId) ?? defaultLook())[LOOK_SEX]!]!;
        const bind = pack.header.rigs.find(r => r.id === "human_" + sex)!.rest;
        const volumes: Capsule[] = [];
        appendCapsules(volumes, p, mf, rig, rig.rest, m); appendCapsules(volumes, p, rf, HUMAN, bind, riderId);
        const drawnEye = point(p, rf, bind, SOCKET_EYE.bone, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z);
        if (!h.host.combat.seatedTargetEye(riderId, tick, eye)) throw new Error("Missing rewound rider eye");
        const head = Math.hypot(eye[0]! - drawnEye[0], eye[1]! - drawnEye[1], eye[2]! - drawnEye[2]);
        st.unpack(hist.anim, hist.cue); st.seed = bodySeed(m);
        if (Number.isFinite(hist.tilt)) st.pitch = hist.tilt;
        const phase = st.mode === MODE_SWIM ? enteredAir ? "entry" : "approach" : "air";
        if (phase === "air") enteredAir = true;
        const yaw = hist.yaw * Math.PI / 32768;
        const authority = h.world.anims[kind]!;
        poseCreatureOn(authority, st, tick, h.world, hist.x, hist.y, hist.z, yaw);
        const bone = rig.names.indexOf("body");
        if (bone < 0) throw new Error("The shark has no trunk joint");
        const local = new Float64Array(3); boneToModel(authority.rig.solved, bone, 0, 0, 0, local);
        const drawnTrunk = point(p, mf, rig.rest, bone);
        const trunk = Math.hypot(drawnTrunk[0] - (hist.x + local[0]! * Math.cos(yaw) + local[2]! * Math.sin(yaw)),
          drawnTrunk[1] - (hist.y + local[1]!), drawnTrunk[2] - (hist.z - local[0]! * Math.sin(yaw) + local[2]! * Math.cos(yaw)));
        const row = { tick, phase, trunk, head, drawnTrunk, drawnEye, hits: 0, misses: 0, heads: 0, serverHits: 0, disagree: 0, zones: 0 };
        rows.push(row);
        measureRays(h.host.combat, observer, riderId, row, volumes);
      }) };
  });
  if (!result.reentered || new Set(rows.map(r => r.phase)).size !== 3) throw new Error("Missing approach, air or re-entry draw");
  const total = (key: "hits" | "misses" | "heads" | "serverHits" | "disagree" | "zones") => rows.reduce((n, r) => n + r[key], 0);
  const hits = total("hits"), misses = total("misses"), rays = hits + misses, agreed = rays - total("disagree");
  return { rtt: 100, jitter: 5, rays, hits, serverHits: total("serverHits"), heads: total("heads"), misses, agreed, sameZone: agreed - total("zones"),
    trunk: Math.max(...rows.map(r => r.trunk)), head: Math.max(...rows.map(r => r.head)), rows };
}

if (import.meta.main) {
  const out = process.argv[2] ?? "var/shark/breach", m = breachAimTrial(out);
  writeFileSync(join(out, "aim.json"), JSON.stringify(m, null, 2) + "\n");
  console.log(JSON.stringify({ ...m, rows: m.rows.length }));
  if (m.rays < 98912 || !m.heads || !m.misses || m.trunk > .038 || m.head >= .15 || m.sameZone < .99 * m.rays) {
    throw new Error("The rendered and rewound shark or rider fell outside the aim tolerances");
  }
}
