import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { CreatureAnim, creaturePose } from "../../shared/anim/creature.ts";
import { AnimState, CUE_TAKEOFF, PITCH_STEPS, TURN_STEPS } from "../../shared/anim/pose.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { breachStep } from "../../shared/sim/breach-params.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { BTN_ROLL, Body, MODE_SWIM, MODE_WALK, breachLimb, breachLimbCount, stepBody, stepOut } from "../../shared/sim/character.ts";
import { test } from "../fixtures/needs-art.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";
import { riddenShark, sharkBridges } from "../fixtures/shark-breach.ts";
import { FIELD_BAR_OUT } from "../../shared/sim/field-flags.ts";
import { V_HEALTH, V_OXYGEN } from "../../shared/sim/vitals.ts";

test("the collision spheres fit the posed shark through every air frame", () => {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/creatures/great_white_shark/great_white_shark.snpk", import.meta.url)));
  const rig = buildRig(pack.header.rigs[0]!, pack.clips)!, reg = coreRegistry();
  const p = reg.tamedMove[reg.index.get("core:great_white_shark")!]!;
  const anim = new CreatureAnim(rig, 4.8, 3.2, undefined, true, true);
  const st = new AnimState(), b = new Body(), limb = new Float64Array(4);
  const a = new Float64Array(3), end = new Float64Array(3);
  st.mode = MODE_WALK; st.grounded = false; st.cue = CUE_TAKEOFF; st.speed = 12;
  let outside = -Infinity, far = 0;
  for (const tilt of [-80, -60, -30, 0, 30, 60, 80]) for (const turn of [-TURN_STEPS, 0, TURN_STEPS]) {
    b.tilt = Math.round(tilt * 65536 / 360);
    st.pitch = Math.round(tilt * PITCH_STEPS / 90); st.dir = 0; st.setTurn(turn);
    for (let tick = 0; tick < rig.clips.get("jump")!.frames + rig.clips.get("fall")!.frames; tick++) {
      creaturePose(anim, st, tick, rig.a); solve(rig, rig.a, rig.solved);
      for (let i = 0; i < breachLimbCount(p); i++) {
        breachLimb(b, p, i, limb);
        let nearest = Infinity;
        for (let bone = 0; bone < rig.bones; bone++) {
          if (!rig.zone[bone]) continue;
          const row = bone * 3, radius = rig.capR[bone]!;
          boneToModel(rig.solved, bone, rig.capA[row]!, rig.capA[row + 1]!, rig.capA[row + 2]!, a);
          boneToModel(rig.solved, bone, rig.capB[row]!, rig.capB[row + 1]!, rig.capB[row + 2]!, end);
          const dx = end[0]! - a[0]!, dy = end[1]! - a[1]!, dz = end[2]! - a[2]!;
          const x = limb[0]! - a[0]!, y = limb[1]! - a[1]!, z = limb[2]! - a[2]!;
          const u = Math.max(0, Math.min(1, (x * dx + y * dy + z * dz) / (dx * dx + dy * dy + dz * dz || 1)));
          nearest = Math.min(nearest, Math.hypot(x - u * dx, y - u * dy, z - u * dz) + limb[3]! - radius);
          far = Math.max(far, Math.hypot(a[0]!, a[1]! - rig.mid, a[2]!) + radius, Math.hypot(end[0]!, end[1]! - rig.mid, end[2]!) + radius);
        }
        outside = Math.max(outside, nearest);
      }
    }
  }
  expect(outside).toBeLessThanOrEqual(.05);
  expect(rig.reach - far).toBeGreaterThanOrEqual(.1);
});


test("breaches at the fastest settings stay on the near side of a thin deck", () => {
  const w = flatWorld(), kind = w.kind("core:great_white_shark"), base = w.reg.tamedMove[kind]!;
  w.hf.seaLevel = 12;
  for (let x = 61; x <= 67; x += 3) for (let z = 61; z < 115; z += 3) {
    w.structs.add(w.kind("core:ceiling"), x, 15.6, z, 0, 0, 1);
  }
  let fastest = 0, impacts = 0;
  for (const speed of [8, 16, 24]) for (const degrees of [20, 45, 60, 80]) {
    const b = new Body(), p = { ...base, breach: breachStep({ surgeSpeed: speed, surgeAccel: 40 }) };
    Object.assign(b, { x: 64, y: .4, z: 64, mode: MODE_SWIM, stamina: 600000, staminaMax: 600 });
    let launched = false;
    for (let t = 0; t < 120; t++) {
      stepBody(w, b, 0, 0, 0, Math.round(degrees * 65536 / 360), launched ? 0 : BTN_ROLL, p, TICK_DT);
      if (stepOut.jumped) { launched = true; fastest = Math.max(fastest, Math.hypot(b.vx, b.vy, b.vz)); }
      expect(capsuleFree(w, b.x, b.y, b.z, p.radius, p.height)).toBe(true);
      if (b.z < 114) expect(b.y + p.height).toBeLessThan(15.61);
      if (stepOut.breachHit) impacts++;
      if (launched && b.mode === MODE_SWIM) break;
    }
  }
  expect(fastest).toBeCloseTo(24, 2);
  expect(impacts).toBeGreaterThan(0);
});


test("a stranded tame turns toward the water and hops back into swimming depth", () => {
  const { h, a, e, c, air } = riddenShark();
  try {
    h.host.riding.dismount(c);
    const hf = h.world.hf;
    for (let z = 0; z < hf.nz; z++) for (let x = 0; x < hf.nx; x++) {
      hf.setSample(x, z, Math.min(13, Math.max(0, (z * hf.cell - 83) * .8)));
    }
    air(13, 124, 0, 0);
    h.run(30000);
    expect(a.mode[e]).toBe(MODE_SWIM);
    expect(a.z[e]).toBeLessThan(98);
  } finally { h.host.shutdown(); }
});

test("a beached base shark runs out of oxygen and dies in about two minutes", () => {
  const { h, a, rec, e, air } = riddenShark([{ kind: "core:ceiling", x: 96, y: 18, z: 98, yaw: 0 }]);
  try {
    air(18.6, 98, -.5, 0);
    h.run(55000);
    expect(a.mode[e]).toBe(MODE_WALK);
    expect(h.host.survival.value(rec, V_OXYGEN)).toBe(0);
    const hp = h.host.survival.value(rec, V_HEALTH);
    expect(hp).toBeGreaterThan(0);
    expect(hp).toBeLessThan(rec.vitals!.max[V_HEALTH]! / 1e6);
    h.run(55000);
    expect(h.host.records.entOf.get(rec.pid)).toBe(e);
    h.run(16000);
    expect(h.host.records.entOf.has(rec.pid)).toBe(false);
  } finally { h.host.shutdown(); }
});

test("eight simultaneous impacts throw every shark and rider on the same tick", () => {
  const { h, falls, pairs, strike } = sharkBridges(8);
  try {
    strike();
    for (let i = 0; i < 3 && !falls.count; i++) h.server.tick();
    expect(falls.count).toBe(16);
    for (const { e, c } of pairs) {
      expect([falls.isDown(e), falls.isDown(c.ent), c.drive]).toEqual([true, true, -1]);
      expect(falls.motion(e)).toBeTruthy();
    }
  } finally { h.host.shutdown(); }
});

test("a fallen shark swims out from under a low shelf once its field opens", () => {
  const { h, e, a, air } = riddenShark();
  try {
    const kind = h.reg.index.get("core:ceiling")!, p = h.reg.tamedMove[a.kind[e]!]!;
    for (let x = -6; x <= 6; x += 3) for (let z = -6; z <= 6; z += 3) {
      h.world.structs.add(kind, 96 + x, 12, 98 + z, 0, 7, 1);
      if (Math.abs(x) <= 3 && Math.abs(z) <= 3) h.world.structs.add(kind, 96 + x, 10.2, 98 + z, 0, 7, 1);
    }
    h.host.setSetting("BreachHopSpeed", "0");
    const field = h.world.shells!.add(96, 11, 98, 3, 7, 0, FIELD_BAR_OUT, h.world.tick);
    air(10.6, 98, -.3, 0);
    Object.assign(stepOut, { breachHit: 8, breachNx: 0, breachNy: 1, breachNz: 0, breachRef: -1 });
    h.server.players.onMountBreachHit.emit(e, -1);
    for (let t = 0; t < 180; t++) {
      h.server.tick();
      expect(h.host.falls.isDown(e)).toBe(true);
      expect(Math.hypot(a.x[e]! - 96, a.z[e]! - 98)).toBeLessThan(3);
    }
    h.world.shells!.free(field);
    for (let t = 0; t < 360 && h.host.falls.isDown(e); t++) {
      const x = a.x[e]!, z = a.z[e]!;
      h.server.tick();
      expect(Math.hypot(a.x[e]! - x, a.z[e]! - z)).toBeLessThan(.5);
    }
    expect(h.host.falls.isDown(e)).toBe(false);
    expect(a.mode[e]).toBe(MODE_SWIM);
    expect(capsuleFree(h.world, a.x[e]!, a.y[e]!, a.z[e]!, p.radius, p.height)).toBe(true);
    expect(Math.max(Math.abs(a.x[e]! - 96), Math.abs(a.z[e]! - 98))).toBeGreaterThan(4.5);
  } finally { h.host.shutdown(); }
});
