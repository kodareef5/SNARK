import { expect } from "bun:test";
import { sampleClip } from "../../shared/anim/clip.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { WYVERNS, ROYAL_SCALE } from "../../content/creatures/wyvern.ts";
import { EVENT_BREATH } from "../../shared/net/protocol.ts";
import { BTN_BRAKE, BTN_JUMP, BTN_SECONDARY, MODE_FLYER, MODE_WALK } from "../../shared/sim/character.ts";
import { BTN_POUNCE } from "../../shared/sim/soar.ts";
import { ACT_DRAW, ACT_RELOAD } from "../../shared/sim/weapon.ts";
import { BREATHS, LAUNCH, STREAM_HIT } from "../../shared/sim/wyvern.ts";
import { camp, creature } from "../kit/kit.ts";
import { agrees, held, tap } from "../fixtures/griffin-ridden.ts";
import { test } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { checkCast, checkRig, mount } from "../fixtures/wyvern.ts";

test("a Fire Wyvern has its dye regions, mesh levels and riding sockets", () => {
  checkRig(WYVERNS.find(d => d.id === "core:wyvern_fire")!);
});

test("Fire breath launches at the jaw and hits on the host", () => checkCast("fire"));

test("rider and host agree through takeoff, breath, tail vault and landing", () => {
  const {h,ada,e,p,ents} = mount("lightning");
  expect(tap(h,ada,BTN_POUNCE)).toBe(22);
  expect(ents.act[e]).toBe(ACT_RELOAD);
  h.run(2100);
  p.buttons = BTN_JUMP | BTN_BRAKE;
  h.run(3100);
  expect(ents.mode[e]).toBe(MODE_FLYER);
  const target = held(h,e,0,0,13,"rex");
  tap(h,ada,BTN_SECONDARY);
  expect(ents.act[e]).toBe(ACT_DRAW);
  h.run(1950);
  expect(target.lost()).toBeGreaterThan(0);
  target.gone();
  tap(h,ada,BTN_POUNCE);
  expect(ents.act[e]).toBe(ACT_RELOAD);
  h.run(2050);
  expect(agrees(h,ada,e)).toBe(true);
  p.buttons = 0;
  h.run(3500);
  expect(ents.mode[e]).toBe(MODE_WALK);
  expect(ada.driving).toBe(e);
  expect(agrees(h,ada,e)).toBe(true);
});

test("wild bosses match their hit volumes, drop crystal and refuse taming", () => {
  const {h,me,at} = camp({ tribe: "Keepers" });
  const {reg,anims} = h.world;
  for (const [rank,scale] of Object.entries(ROYAL_SCALE)) {
    const {rec,e} = creature(h,rank+"_wyvern_ice",{x:at.x,z:at.z+14});
    const def = WYVERNS.find(d => d.id===reg.ids[rec.kind])!;
    const base = anims[reg.index.get("core:wyvern_ice")!]!.rig;
    expect(anims[rec.kind]!.rig.sockets.get("mouth")!.z/base.sockets.get("mouth")!.z).toBeCloseTo(scale,4);
    expect(def.height).toBeCloseTo(scale * 3.28);
    expect(def.drops!.some(d=>d.item==="core:crystal")).toBe(true);
    expect(def.seats).toBeUndefined();
    expect(reg.taming[rec.kind]).toBeNull();
    expect(h.host.taming.tryGive(rec,me,0,"forced")).toContain("stays wild");
    expect(rec.team).toBe(0);
    h.host.creatures.remove(e);
  }
});

test("a wild Alpha hunts an unmounted survivor with aimed elemental breath", () => {
  const { h, ada, at, me } = camp({ tribe: "Scouts" });
  const full = h.host.survival.value(me, V_HEALTH);
  const e = h.host.spawnCreature("core:alpha_wyvern_fire", at.x, at.z - 16, 1, "wild");
  expect(e).toBeGreaterThanOrEqual(0);
  h.world.ents.yaw[e] = 0;
  const launched = new Set<number>();
  h.run(4700, () => {
    for (const ev of ada.events) if (ev.kind === EVENT_BREATH && (ev.id === LAUNCH || ev.id === STREAM_HIT)) launched.add(ev.seed);
  });
  expect(launched.size).toBeGreaterThan(0);
  expect(me.dead || h.host.survival.value(me, V_HEALTH) < full).toBe(true);
});

test("forks seek other targets and spare the caster's element", () => {
  const {h,ada,e} = mount("lightning");
  const main = held(h,e,0,0,13,"rex");
  const neighbor = held(h,e,3,0,12,"rex");
  const immune = held(h,e,-3,0,12,"wyvern_lightning");
  tap(h,ada,BTN_SECONDARY);
  h.run(1800);
  expect(main.lost()).toBeGreaterThan(0);
  expect(neighbor.lost()).toBeGreaterThan(0);
  expect(immune.lost()).toBe(0);
  main.gone(); neighbor.gone(); immune.gone();
});

test("wild bosses spawn at full health and yield rare resources", () => {
  for (const [rank, health] of [["alpha",7400],["queen",18500]] as const) {
    const { h, at, me } = camp({ tribe: "Harvesters" });
    const { rec } = creature(h,rank+"_wyvern_poison",{x:at.x,z:at.z+12});
    expect(h.host.survival.value(rec,V_HEALTH)).toBe(health);
    h.host.survival.hurt(rec,1e6,me.pid);
    const body = [...h.host.corpses.bodies.values()].find(b=>b.kind===rec.kind)!;
    expect(body).toBeDefined();
    const rewards = new Map<string, number>();
    while (h.host.corpses.bodies.has(body.rec.pid)) {
      const taken = h.host.corpses.take(me,body,20,h.world.reg.index.get("core:hatchet")!);
      for (const [i,item] of taken.items.entries()) {
        const name = h.world.reg.ids[item]!;
        rewards.set(name,(rewards.get(name)??0)+taken.got[i]!+taken.bagged[i]!);
      }
    }
    for (const key of ["crystal","electronics","polymer","meat_prime"]) expect(rewards.get("core:"+key)??0).toBeGreaterThan(0);
    if (rank==="queen") expect(rewards.get("core:element")??0).toBeGreaterThan(0);
    else expect(rewards.get("core:element")??0).toBe(0);
  }
});

test("holding through ignition sustains one jet without a fireball", () => {
  const {h,ada,e,p,ents} = mount("fire");
  const target = held(h,e,0,0,10,"rex");
  p.buttons |= BTN_SECONDARY;
  const hits = new Set<object>(), balls = new Set<object>();
  let heldThroughRelease = false;
  h.run(1650, () => {
    for (const ev of ada.events) if (ev.kind===EVENT_BREATH) {
      if (ev.id===STREAM_HIT) hits.add(ev);
      if (ev.id===LAUNCH) balls.add(ev);
    }
    if (ents.actTicks[e]===BREATHS.fire.release) heldThroughRelease=ents.creatureSide[e]===1;
  });
  expect(heldThroughRelease).toBe(true);
  expect(hits.size).toBe(BREATHS.fire.count);
  expect(balls.size).toBe(0);
  expect(target.lost()).toBeGreaterThan(0);
  expect(agrees(h,ada,e)).toBe(true);
  target.gone();
});

test("the aerial whip lifts, reaches through contact and recovers in flight", () => {
  const pack = corePack(), rig = buildRig(pack.header.rigs.find(r=>r.id==="core:wyvern")!,pack.clips)!;
  const clip=rig.clips.get("whip")!, barb=rig.sockets.get("barb")!, tip=new Float64Array(3);
  const hip=rig.names.indexOf("pelvis")*3;
  let high=-Infinity, low=Infinity, reach=0, peak=0;
  for(let t=0;t<clip.frames;t++){
    sampleClip(clip,t,rig.a);
    solve(rig,rig.a,rig.solved);
    low=Math.min(low,rig.solved.pos[hip+1]!);
    high=Math.max(high,rig.solved.pos[hip+1]!);
    const before=tip.slice();
    boneToModel(rig.solved,barb.bone,barb.x,barb.y,barb.z,tip);
    if(t) peak=Math.max(peak,Math.hypot(...tip.map((n,i)=>n-before[i]!)));
    if(t>=28&&t<=39)reach=Math.max(reach,tip[2]!);
  }
  expect(high-low).toBeGreaterThan(1.1);
  expect(low).toBeGreaterThan(1);
  expect(reach).toBeGreaterThan(4);
  expect(peak).toBeLessThan(1.9);
  expect(Math.abs(rig.solved.pos[hip+2]!)).toBeLessThan(.5);
});
