// A mounted cast and the rig checks shared by the quick case and the full family.
import { expect } from "bun:test";
import { WyvernLight } from "../../client/core/render/wyvern.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import type { WYVERNS } from "../../content/creatures/wyvern.ts";
import { EVENT_BREATH } from "../../shared/net/protocol.ts";
import { BTN_SECONDARY } from "../../shared/sim/character.ts";
import { ACT_DRAW } from "../../shared/sim/weapon.ts";
import { BREATHS, type Element, LAUNCH, CONTACT, STREAM, STREAM_HIT } from "../../shared/sim/wyvern.ts";
import { camp, pilot, ride, tame } from "../kit/kit.ts";
import { agrees, held, tap } from "../fixtures/griffin-ridden.ts";
import { corePack } from "../fixtures/pack.ts";

export function mount(element: string) {
  const { h, ada, me } = camp({ tribe: "Riders" });
  const { e } = tame(h, ada, "wyvern_" + element);
  ride(h, ada, e);
  const p = pilot(h, ada);
  p.yaw = p.pitch = 0;
  h.run(1800);
  return { h, ada, e, p, me, ents: h.world.ents };
}

export function checkRig(d: (typeof WYVERNS)[number]): void {
  const { header, clips } = corePack();
  const mesh = header.meshes.find(m => m.id === d.mesh)!;
  const rig = header.rigs.find(m => m.id === d.mesh)!;
  expect(mesh.lods.map(l => l.indexCount/3)).toEqual([39994,14400,4998,1598,598]);
  expect(rig.names!.length).toBeLessThanOrEqual(127);
  expect(d.regions!.length).toBe(6);
  const s = d.fly!.soar!;
  for (const key of ["take_off","alight","dive","fly","hover","attack","tail_spin","whip","attack_air","breath_"+s.breath!.element]) {
    expect(clips.index.has(d.mesh+"/"+key)).toBe(true);
  }
  expect(rig.sockets!.some(v => v.name === "seat")).toBe(!d.wildOnly);
}

export function checkCast(element: Element): void {
  const { h, ada, e, ents } = mount(element), b = BREATHS[element];
  const target = held(h,e,0,0,11,"rex");
  expect(tap(h,ada,BTN_SECONDARY)).toBe(b.stamina);
  expect(ents.act[e]).toBe(ACT_DRAW);
  const seen = new Set<object>(), launch = new Set<number>(), end = new Set<number>();
  let min = Infinity, max = -Infinity, peak = 0, samples = 0;
  const fx = new WyvernLight();
  const f = { cam: { x: 1, y: 2, z: 3 }, tier: { details: { pool: 800 } }, now: 0 } as unknown as Frame;
  const app = { session: ada, scene: {}, reg: h.world.reg } as unknown as AppFrame;
  h.run(2300, () => {
    app.sceneMs = f.now = h.world.tick * 1000 / 30;
    fx.step(app);
    fx.prepare(f);
    peak = Math.max(peak, fx.count);
    for (const ev of ada.events) if (ev.kind === EVENT_BREATH && !seen.has(ev)) {
      seen.add(ev);
      if (ev.id === LAUNCH || ev.id === STREAM_HIT || ev.id === STREAM) {
        if (ev.id === LAUNCH) launch.add(ev.seed);
        else {
          samples++;
          expect(ev.seed).toBe(e);
          expect(ev.id).toBe(STREAM_HIT);
          expect(ev.vz - ev.z).toBeLessThan(11);
        }
        min = Math.min(min, ev.z - ents.z[e]!);
        max = Math.max(max, ev.z - ents.z[e]!);
      }
      if (ev.id === CONTACT) end.add(ev.seed);
    }
  });
  expect(peak).toBeGreaterThan(0);
  expect(peak).toBeLessThanOrEqual(80);
  f.now += 5000;
  fx.prepare(f);
  expect(fx.count).toBe(0);
  const stream = element === "ice" || element === "lightning";
  expect(launch.size).toBe(stream ? 0 : 1);
  expect(samples).toBe(stream ? b.count : 0);
  if (stream) expect(peak).toBeLessThanOrEqual(3);
  expect(end.size).toBe(launch.size);
  expect(min).toBeGreaterThan(2.5);
  expect(max).toBeLessThan(4);
  expect(target.lost()).toBeGreaterThan(0);
  expect(agrees(h,ada,e)).toBe(true);
  expect(ada.driving).toBe(e);
  if (element === "poison") {
    const before = target.lost();
    expect(tap(h,ada,BTN_SECONDARY)).toBe(0);
    h.run(1100);
    expect(target.lost()).toBeGreaterThan(before);
  }
  target.gone();
  h.host.shutdown();
}
