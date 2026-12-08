// A saddle drawn on its creature as every client sees it (D491): put on and taken off by its owner through the game's
// own commands, named by the creature's gear on the wire, and drawn by each client from it.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { RecordCodec, idMap } from "../../server/persist/codec.ts";
import { savedAs, savedId } from "../../server/saved.ts";
import { joinClips } from "../../shared/anim/clip.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { AnimState, CUE_ROAR } from "../../shared/anim/pose.ts";
import { BTN_MELEE, BTN_PRIMARY, BTN_SECONDARY } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { App } from "../../client/core/app.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DRAW_SKINNED, TRANSIENT_BUFFER, type FramePacket } from "../../client/core/render/packet.ts";
import { Scene } from "../../client/core/render/scene.ts";
import "../../client/core/render/city-late.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { BOX_OPEN, BOX_SELF, CMD_CLOSE, CMD_FEED, CMD_MOVE, CMD_OPEN, CMD_ORDER, CMD_SADDLE, EVENT_SHOT, MOVE_AUTO, ORDER_UNSADDLE, RESULT_OK } from "../../shared/net/protocol.ts";
import { QUALITY_MUL } from "../../shared/sim/items.ts";
import { GEAR_COUNT, GEAR_WORN } from "../../shared/sim/entities.ts";
import { Harness } from "../fixtures/net.ts";
import { RAPTOR, SADDLE, WORN, saddledFrozenPack } from "../fixtures/saddles.ts";

/** The meshes drawn on each body in a frame, by its entity, with the first bone of each. */
function drawn(p: FramePacket, meshes: readonly { id: string }[]): Map<number, string[]> {
  const u16 = new Uint16Array(p.transient.buffer, p.transient.byteOffset, p.transient.byteLength >> 1);
  const out = new Map<number, string[]>();
  for (let d = 0; d < p.drawCount; d++) {
    if (p.drawBuffer[d] !== TRANSIENT_BUFFER || (p.drawFlags[d]! & DRAW_SKINNED) === 0) continue;
    for (let i = p.drawFirst[d]!; i < p.drawFirst[d]! + p.drawInstances[d]!; i++) {
      const list = out.get(p.transientIds[i]!) ?? out.set(p.transientIds[i]!, []).get(p.transientIds[i]!)!;
      const one = `${meshes[p.drawMesh[d]!]!.id} on ${u16[i * 10 + 6]}`;
      if (!list.includes(one)) list.push(one);
    }
  }
  return out;
}

test("a raptor its tribe saddles is drawn with the saddle by every client, one that joins after too, and by its rider's own while ridden; unsaddled, by none", () => {
  const pack = saddledFrozenPack("worn");
  const meshes = pack.header.meshes;
  const h = new Harness({}, 1, 60, { dev: true, clips: pack.clips, rigs: pack.header.rigs });
  const app = new App(h.join("ada", {}, { manual: true }), h.reg, pack);
  const ada = app.session;
  let own: FramePacket | null = null;
  const run = (ms: number): void => h.run(ms, (now) => void (own = app.frame(now, 640, 360)));
  const bob = h.join("bob");
  run(800);
  const ents = h.world.ents;
  const me = h.host.records.byPid.get(h.client(ada)!.pid)!;
  const a = h.ent(ada);
  const saddle = h.reg.index.get(SADDLE)!;
  // Her own raptor stands three metres before her, and she looks at it.
  const e = h.host.spawnCreature(RAPTOR, ents.x[a]!, ents.z[a]! + 3, 1);
  const rec = h.host.records.byPid.get(ents.pid[e]!)!;
  h.host.taming.give(rec, me, 1);
  h.host.creatures.mind.stay(e, 0xffffffff);
  app.controls.yaw = 0;
  app.controls.pitch = -0.3;
  run(400);

  /** What a client that is not riding draws of the raptor, from a camera six metres behind it. */
  const scenes = new Map<ClientSession, Scene>();
  const remote = new RemoteSample();
  const sees = (s: ClientSession): string[] => {
    const scene = scenes.get(s) ?? scenes.set(s, new Scene(s.world!, h.reg, pack)).get(s)!;
    scene.assets.tier = tierOf("medium");
    s.sampleRemote(remote);
    const cam = new Camera();
    [cam.x, cam.y, cam.z, cam.pitch] = [ents.x[e]!, ents.y[e]! + 2, ents.z[e]! - 6, -0.2];
    return drawn(scene.build(cam, remote), meshes).get(e) ?? [];
  };
  const body = (list: string[]): string => list.find((m) => m.startsWith(`${RAPTOR} on`))!.split(" on ")[1]!;
  const withSaddle = (list: string[]): string[] => [`${RAPTOR} on ${body(list)}`, `${WORN} on ${body(list)}`];
  expect([sees(bob), drawn(own!, meshes).get(e)].map((l) => l!.length)).toEqual([1, 1]);
  // Wild or tame, a creature with no saddle has no gear on the wire.
  expect(ents.gears.get(e)).toBeUndefined();

  // She puts the saddle on it from its inventory, as a player does.
  h.host.items.mint(me, saddle, 1);
  run(200);
  ada.command(CMD_OPEN, (w: BitWriter) => w.u32(e));
  run(200);
  ada.command(CMD_MOVE, (w: BitWriter) => (w.bits(BOX_SELF, 1), w.varint(ada.inventory!.item.indexOf(saddle)), w.bits(BOX_OPEN, 1), w.varint(0), w.u16(0), w.u16(saddle)));
  run(150);
  ada.command(CMD_FEED, (w: BitWriter) => (w.varint(0), w.u16(saddle)));
  run(300);
  ada.command(CMD_CLOSE);
  run(300);
  expect([rec.saddle, [...ents.gears.get(e)!]]).toEqual([saddle, [0, saddle, 0, 0, 0, 0]]);
  // Each client draws it on the raptor's own bones: hers, Bob's, and Carol's, who joins after it was put on.
  const carol = h.join("carol");
  run(1200);
  for (const list of [drawn(own!, meshes).get(e)!, sees(bob), sees(carol)]) expect(list).toEqual(withSaddle(list));

  // Riding it, her own client draws the raptor as the body it predicts, and draws it saddled, as the others do.
  expect(h.host.riding.mount(h.client(ada)!, e)).toBe(RESULT_OK);
  run(600);
  expect([ada.driving, h.client(ada)!.drive]).toEqual([e, e]);
  for (const list of [drawn(own!, meshes).get(e)!, sees(bob), sees(carol)]) expect(list).toEqual(withSaddle(list));
  // Off it, she takes the saddle off, and nobody draws it.
  h.host.riding.dismount(h.client(ada)!);
  run(400);
  expect(ada.driving).toBe(-1);
  ada.command(CMD_ORDER, (w: BitWriter) => (w.u32(e), w.u8(ORDER_UNSADDLE)));
  run(400);
  expect([rec.saddle, ents.gears.get(e)![GEAR_WORN]]).toEqual([0, 0]);
  for (const list of [drawn(own!, meshes).get(e)!, sees(bob), sees(carol)]) expect(list).toEqual([`${RAPTOR} on ${body(list)}`]);
  // Each client's copy of its gear says so.
  for (const s of [bob, carol]) {
    s.sampleRemote(remote);
    const i = Array.from(remote.id.subarray(0, remote.count)).indexOf(e);
    expect(remote.gear[i * GEAR_COUNT + GEAR_WORN]).toBe(0);
  }
  h.host.shutdown();
});

test("a saddle keeps its quality on and off, and its armour grows with it", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  try {
    const ada = h.join("ada");
    h.run(600);
    const ents = h.world.ents, items = h.host.items, a = h.ent(ada);
    const me = h.host.records.byPid.get(h.client(ada)!.pid)!, saddle = h.reg.index.get(SADDLE)!;
    const e = h.host.spawnCreature(RAPTOR, ents.x[a]!, ents.z[a]! + 3, 1);
    const rec = h.host.records.byPid.get(ents.pid[e]!)!;
    h.host.taming.give(rec, me, 1);
    h.host.creatures.mind.stay(e, 0xffffffff);
    // A mastercraft saddle (QUALITY_MUL 2.1) in her bag.
    expect(items.mint(me, saddle, 1, 4)).toBe(1);
    h.run(200);
    const codes = new Map<number, number>();
    ada.onResult = (seq, code) => codes.set(seq, code);
    const send = (op: number, args: (w: BitWriter) => void): number => {
      const seq = ada.command(op, args);
      h.run(200);
      return codes.get(seq) ?? -1;
    };
    const fit = (box: number, slot: number, item: number) => send(CMD_SADDLE, (w) => (w.bits(box, 1), w.varint(slot), w.u16(item)));
    expect(send(CMD_OPEN, (w) => w.u32(e))).toBe(RESULT_OK);
    expect(fit(BOX_SELF, ada.inventory!.item.indexOf(saddle), saddle)).toBe(RESULT_OK);
    h.run(200);
    expect([rec.saddle, rec.saddleQuality, items.inv(me).total(saddle), ada.subject?.saddle, ada.subject?.saddleQuality]).toEqual([saddle, 4, 0, saddle, 4]);
    // Armour divides a blow by 100 + armour: the saddle's 25 counts four times against a blow, and its quality scales it.
    const blow = (): number => {
      const before = h.host.survival.value(rec, V_HEALTH);
      h.host.combat.land({ by: null, x: ents.x[e]!, z: ents.z[e]! - 3, item: 0, base: 20, type: 0, quality: 1, draw: 1, attack: 1, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 }, e, 2, ents.x[e]!, ents.y[e]! + 1, ents.z[e]!, 3);
      return before - h.host.survival.value(rec, V_HEALTH);
    };
    const worn = blow();
    // Off into slot 3 of its own inventory, with its quality; back on from there; then off into her bag.
    expect(fit(BOX_OPEN, 3, 0)).toBe(RESULT_OK);
    expect([rec.saddle, rec.saddleQuality, items.inv(rec).item[3], items.inv(rec).quality[3]]).toEqual([0, 0, saddle, 4]);
    expect(blow() / worn).toBeCloseTo((100 + 25 * 4 * QUALITY_MUL[4]!) / 100, 2);
    expect(fit(BOX_OPEN, 3, saddle)).toBe(RESULT_OK);
    expect(fit(BOX_SELF, MOVE_AUTO, 0)).toBe(RESULT_OK);
    const back = items.inv(me).item.indexOf(saddle);
    expect([rec.saddle, items.inv(me).quality[back]]).toEqual([0, 4]);
    // The order and the old fitting from its inventory keep the quality too.
    expect(fit(BOX_SELF, back, saddle)).toBe(RESULT_OK);
    expect(send(CMD_ORDER, (w) => (w.u32(e), w.u8(ORDER_UNSADDLE)))).toBe(RESULT_OK);
    const own = items.inv(rec).item.indexOf(saddle);
    expect(items.inv(rec).quality[own]).toBe(4);
    expect(send(CMD_FEED, (w) => (w.varint(own), w.u16(saddle)))).toBe(RESULT_OK);
    expect([rec.saddle, rec.saddleQuality]).toEqual([saddle, 4]);
    // A saved tame keeps its saddle's quality, and the ledger balances.
    const codec = new RecordCodec(Uint16Array.from(h.reg.ids, (_, i) => i), idMap(h.reg, h.reg.ids.map((n, i) => [n, i]), h.reg.ids.length), false);
    const restored = codec.decode({ pid: rec.pid, kind: rec.kind, x: 0, y: 0, z: 0, yaw: 0, data: codec.encode(rec) })!;
    expect([restored.saddle, restored.saddleQuality]).toEqual([saddle, 4]);
    // A save written before the quality byte reads as a primitive saddle.
    const row = savedAs(savedId("tame"))!, write = row.write;
    row.write = (r, w, to) => {
      w.f32(r.te); w.bool(false); w.u8(r.stance); w.uint53(r.follow);
      w.varint(to.toSaved[r.saddle]!); w.bool(true);
    };
    let old: Uint8Array;
    try { old = codec.encode(rec); } finally { row.write = write; }
    const before = codec.decode({ pid: rec.pid, kind: rec.kind, x: 0, y: 0, z: 0, yaw: 0, data: old })!;
    expect([before.saddle, before.saddleQuality, before.wander]).toEqual([saddle, 0, true]);
    expect(items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

for (const species of ["great_white_shark", "rex"]) artTest(`a learned ${species} rider upgrades saddles and fires from both apertures`, () => {
  const shark = species === "great_white_shark", button = shark ? BTN_SECONDARY : BTN_MELEE;
  const pack = parsePack(readFileSync(new URL(`../../assets/source/core/creatures/${species}/${species}.snpk`, import.meta.url)));
  const humans = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-clips/human-clips.snpk", import.meta.url)));
  const h = new Harness({}, 1, 60, { dev: true, clips: joinClips([pack.clips, humans.clips]), rigs: pack.header.rigs, map: writeMap(flatMap(3, { seaLevel: shark ? 12 : -10 })) });
  try {
    const ada = h.join("ada"), bob = h.join("bob"); h.run(700);
    const { ents } = h.world, c = h.client(ada)!, survivor = h.host.records.byPid.get(c.pid)!;
    const mount = h.host.spawnCreature("core:" + species, 97, 102, 1);
    const rec = h.host.records.byPid.get(ents.pid[mount]!)!, pilot = h.pilots[0]!;
    h.host.taming.give(rec, survivor, 0, "forced"); h.host.creatures.mind.stay(mount, 0xffffffff);
    ents.setPosition(mount, 97, shark ? 5 : h.world.hf.heightAt(97, 102), 102); ents.yaw[mount] = 0;
    const id = (name: string) => h.reg.index.get("core:" + name)!;
    const basic = id("saddle_" + species), tek = id("saddle_" + species + "_tek"), pulse = h.reg.saddlePulse[tek]!;
    const inv = h.host.items.inv(rec), shots = h.host.projectiles, target = h.ent(bob);
    const victim = h.host.records.byPid.get(ents.pid[target]!)!;
    const click = (button: number) => {
      pilot.buttons = button; h.run(80); pilot.buttons = 0; h.run(80);
    };
    const equip = (item: number) => {
      ents.setPosition(c.ent, ents.x[mount]! + 1.5, ents.y[mount]!, ents.z[mount]!); h.world.history.discontinuity(c.ent);
      ada.command(CMD_OPEN, w => w.u32(mount)); h.run(150);
      ada.command(CMD_FEED, w => { w.varint(inv.item.indexOf(item)); w.u16(item); }); h.run(150);
      ada.command(CMD_CLOSE); h.run(150);
      expect([rec.saddle, ents.gears.get(mount)![GEAR_WORN]]).toEqual([item, item]);
    };
    h.host.items.mint(rec, basic, 1); h.host.items.mint(rec, tek, 1); h.host.items.mint(rec, pulse.fuel, 3);
    equip(basic); expect(h.host.riding.mount(c, mount)).toBe(RESULT_OK); h.run(600);
    click(button); expect([shots.fired, inv.total(pulse.fuel)]).toEqual([0, 3]);
    h.host.riding.dismount(c); h.run(450);
    ada.command(CMD_ORDER, w => { w.u32(mount); w.u8(ORDER_UNSADDLE); }); h.run(200);
    expect(inv.total(basic)).toBe(1);
    equip(tek); expect(h.host.riding.mount(c, mount)).toBe(RESULT_OK); h.run(600);
    click(button); expect([shots.fired, inv.total(pulse.fuel)]).toEqual([0, 3]);
    const item = h.reg.defs[tek]!, learn = h.reg.defs[pulse.engram]!;
    expect(item).toMatchObject({ type: "item", saddle: { armor: 45, fits: "core:" + species }, craft: { at: "core:workstation" } });
    expect(item.type === "item" && item.craft?.needs).toContainEqual({ item: h.reg.ids[basic], count: 1 });
    expect(learn).toMatchObject({ type: "engram", level: 95, requires: ["core:engram-saddle_" + species, "core:engram-piece_workstation", "core:engram-element"] });
    survivor.engrams.push(pulse.engram);
    if (!shark) {
      expect([ents.act[mount], ada.own.act]).toEqual([0, 0]);
      click(BTN_SECONDARY);
      const st = new AnimState(); st.unpackCue(ents.cue[mount]!);
      expect(st.cue).toBe(CUE_ROAR);
      expect(shots.fired).toBe(0);
      pilot.pitch = -.18;
    }
    ents.setPosition(target, ents.x[mount]!, ents.y[mount]! - .12, ents.z[mount]! + (shark ? 17 : 24)); h.world.history.discontinuity(target);
    h.run(200);
    const health = h.host.survival.value(victim, V_HEALTH);
    click(button); click(button); h.run(430);
    expect([shots.fired, inv.total(pulse.fuel)]).toEqual([1, 2]);
    expect([ents.act[mount], ada.own.act]).toEqual([0, 0]);
    const shot = bob.events.find(e => e.kind === EVENT_SHOT && e.item === pulse.ammo);
    expect(shot).toMatchObject({ kind: EVENT_SHOT, flies: true, wet: true, shooter: mount });
    expect(ada.events.some(e => e.kind === EVENT_SHOT && e.item === pulse.ammo && e.mine)).toBe(true);
    expect(h.host.survival.value(victim, V_HEALTH)).toBeLessThan(health - 20);
    click(button); h.run(600);
    const pair = bob.events.filter(e => e.kind === EVENT_SHOT && e.item === pulse.ammo);
    expect(pair).toHaveLength(2);
    if (pair[0]?.kind !== EVENT_SHOT || pair[1]?.kind !== EVENT_SHOT) throw new Error("Missing pulse");
    expect(pair.map(shot => [shot.barrel, shot.silenced])).toEqual([[0, false], [1, false]]);
    expect(Math.abs(pair[0].x - pair[1].x)).toBeGreaterThan(.8);
    click(BTN_PRIMARY); expect(ents.act[mount]).toBeGreaterThan(0); h.run(1250);
    expect(inv.total(pulse.fuel)).toBe(1);
    const codec = new RecordCodec(Uint16Array.from(h.reg.ids, (_, i) => i), idMap(h.reg, h.reg.ids.map((n, i) => [n, i]), h.reg.ids.length), false);
    const restored = codec.decode({ pid: rec.pid, kind: rec.kind, x: 97, y: 5, z: 102, yaw: 0, data: codec.encode(rec) })!;
    expect([restored.saddle, restored.inv!.total(pulse.fuel), restored.inv!.total(basic)]).toEqual([tek, 1, 1]);
    click(button); h.run(650); click(button);
    expect([inv.total(pulse.fuel), shots.fired]).toEqual([0, 3]);
  } finally { h.host.shutdown(); }
});
