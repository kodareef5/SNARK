import { readFileSync } from "node:fs";
import { joinClips } from "../../shared/anim/clip.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { MODE_WALK } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { flatMap } from "./map.ts";
import { Harness } from "./net.ts";

export function breachArt() {
  const pack = parsePack(readFileSync(new URL("../../assets/source/core/creatures/great_white_shark/great_white_shark.snpk", import.meta.url)));
  const human = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-clips/human-clips.snpk", import.meta.url)));
  return { clips: joinClips([pack.clips, human.clips]), rigs: pack.header.rigs };
}

export function riddenShark(statics: MapStatic[] = []) {
  const h = new Harness({}, 1, 60, { dev: true, wild: false, ...breachArt(),
    map: writeMap(flatMap(3, { seaLevel: 12, statics })) });
  h.host.setSetting("Knockdowns", "true");
  const session = h.join("rider");
  h.run(600);
  const a = h.world.ents, c = h.client(session)!, rider = h.host.records.byPid.get(c.pid)!;
  const e = h.host.spawnCreature("core:great_white_shark", 96, 98, 1);
  const rec = h.host.records.byPid.get(a.pid[e]!)!;
  h.host.taming.give(rec, rider, 0, "forced");
  h.host.creatures.mind.stay(e, 0xffffffff);
  rec.saddle = h.reg.index.get("core:saddle_great_white_shark_tek")!;
  h.host.refreshBody(rec);
  a.setPosition(c.ent, a.x[e]! + 1, a.y[e]!, a.z[e]!);
  h.world.history.discontinuity(c.ent);
  if (h.host.riding.mount(c, e) !== RESULT_OK) throw new Error("The shark could not be mounted");
  h.run(550);
  if (c.drive !== e) throw new Error("The rider did not take control");
  const air = (y: number, z: number, vy: number, vz: number, tilt = 0) => {
    a.setPosition(e, 96, y, z);
    a.mode[e] = MODE_WALK;
    a.flags[e]! &= ~F_GROUNDED;
    a.tilt[e] = tilt; a.yaw[e] = 0;
    a.vx[e] = 0; a.vy[e] = vy; a.vz[e] = vz;
    a.rollWait[e] = 0;
    a.pose(e, h.world.tick);
    h.world.history.discontinuity(e);
  };
  return { h, a, c, rider, e, rec, session, air };
}

/** A bridge over deep water for each pair, at the same height so their impacts share a tick. */
export function sharkBridges(count: number, seed = 1) {
  const decks = Array.from({ length: count }, (_, i) => ({ kind: "core:ceiling", x: 92 + i % 4 * 10, y: 14, z: 92 + Math.floor(i / 4) * 10, yaw: 0 }));
  const h = new Harness({}, seed, 30, { ...breachArt(), wild: false, map: writeMap(flatMap(4, { seaLevel: 12, statics: decks })) });
  h.host.setSetting("Knockdowns", "true");
  const sessions = decks.map((_, i) => h.join("rider" + i));
  h.run(600);
  const a = h.world.ents, falls = h.host.falls;
  const pairs = sessions.map((s, i) => {
    const c = h.client(s)!, rider = h.host.records.byPid.get(c.pid)!, deck = decks[i]!;
    const e = h.host.spawnCreature("core:great_white_shark", deck.x, deck.z, 1);
    const tame = h.host.records.byPid.get(a.pid[e]!)!;
    h.host.taming.give(tame, rider, 0, "forced");
    tame.saddle = h.reg.index.get("core:saddle_great_white_shark_tek")!;
    h.host.refreshBody(tame);
    h.host.creatures.mind.stay(e, 0xffffffff);
    h.host.survival.gods.add(rider.pid);
    return { c, e, tame, deck };
  });
  const strike = () => {
    for (const { c, e, tame, deck } of pairs) {
      h.host.survival.add(tame, V_HEALTH, 200);
      a.setPosition(e, deck.x, 8, deck.z);
      a.setPosition(c.ent, deck.x + 1, 8, deck.z);
      if (h.host.riding.mount(c, e) !== RESULT_OK) throw new Error("The shark could not be mounted");
    }
    h.run(600);
    for (const { e, deck } of pairs) {
      a.setPosition(e, deck.x, 11.7, deck.z);
      a.mode[e] = MODE_WALK; a.flags[e]! &= ~F_GROUNDED;
      a.tilt[e] = a.yaw[e] = 0; a.vx[e] = a.vz[e] = 0; a.vy[e] = 14;
      a.pose(e, h.world.tick);
    }
  };
  return { h, falls, pairs, strike };
}
