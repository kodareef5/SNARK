import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActionSounds, type OwnState } from "../../client/core/sound/actions.ts";
import type { Hear } from "../../client/core/sound/bodies.ts";
import { RemoteSample, type CombatEvent } from "../../client/core/session.ts";
import { ZONE_TORSO } from "../../shared/anim/human.ts";
import { EVENT_HIT, EVENT_SPORT_CONTACT } from "../../shared/net/protocol.ts";
import { decodeTake } from "../../shared/pack/sound.ts";
import { ACT_COOL, ACT_DRAW, ACT_HOLD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { KEYS } from "../../shared/sound/cues.ts";
import { soundsHeard } from "../../shared/sound/reach.ts";
import { buildSounds, findSheets } from "../../tools/pack/sound.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry(), basketball = reg.index.get("core:basketball")!;

function event(kind: number, more: Partial<CombatEvent>): CombatEvent {
  return { kind, x: 4, y: 1, z: -3, zone: 0, damage: 0, kill: false, blocked: false, bearing: 0, side: false, silenced: false,
    name: "", item: basketball, far: 0, level: 0, xp: 0, flies: false, vx: 0, vy: 0, vz: 0, back: 0, rays: 1, seed: 0,
    id: 0, own: false, surface: 0, made: 0, ...more };
}

test("the thrower hears one release and one physical sound per reported contact", () => {
  const sounds = new ActionSounds(reg, id => id === "core:basketball" ? 7 : -1), remote = new RemoteSample();
  const own: OwnState = { alive: true, x: 0, y: 0, z: 0, act: 0, actTicks: 0, sportGrip: 3, held: basketball,
    female: false, vitals: null, tick: 0, level: 1, engrams: 0 };
  const heard: { key: string; owner: number; x: number; level: number; flat: boolean }[] = [];
  const hear: Hear = (owner, key, _e, x, _y, _z, _lift, level, flat) => heard.push({ key: KEYS[key]!.key, owner, x, level, flat });
  const frame = () => sounds.update(remote, 0, 2, 0, own, 6, 2, 1, () => false, hear, () => {});
  frame();
  own.act = ACT_DRAW; frame();
  own.act = ACT_HOLD; frame();
  own.act = ACT_SWING; frame();
  expect(heard).toEqual([]);
  own.act = ACT_COOL; frame(); frame();
  expect(heard.map(h => [h.key, h.flat])).toEqual([["sport/release", true]]);
  heard.length = 0;
  sounds.absorb([event(EVENT_HIT, { sportHit: true, zone: ZONE_TORSO }), event(EVENT_SPORT_CONTACT, { contactBody: true, contactSpeed: 13 })], [], 0);
  frame(); frame();
  expect(heard.map(h => [h.key, h.owner, h.x, h.flat])).toEqual([["hit/marker", 2, 0, true], ["sport/body", 7, 4, false]]);
  heard.length = 0;
  sounds.absorb([event(EVENT_SPORT_CONTACT, { contactSpeed: 10 }), event(EVENT_SPORT_CONTACT, { contactSpeed: 2 })], [], 0);
  frame();
  expect(heard.map(h => [h.key, h.owner, h.x])).toEqual([["sport/bounce", 7, 4], ["sport/bounce", 7, 4]]);
  expect(heard[1]!.level).toBeLessThan(heard[0]!.level);
});

test("each ball material, the body and the release have distinct packed takes", () => {
  const root = mkdtempSync(join(tmpdir(), "sport-foley-"));
  try {
    mkdirSync(join(root, "core"));
    cpSync(join(import.meta.dir, "../../assets/source/core/sfx/sports"), join(root, "core/sports"), { recursive: true });
    const sheet = findSheets(root)[0]!;
    const ids = Object.keys(sheet.sheet.sounds).map(name => sheet.owner + "/sound/" + name);
    const heard = soundsHeard(ids, reg);
    expect([...heard].sort()).toEqual(ids.sort());
    const bank = buildSounds(0, root, null, heard)!;
    expect(bank.loose?.sounds).toEqual([]);
    expect(new Set(bank.sounds.map(s => s.takes[0]!.hash)).size).toBe(8);
    for (const s of bank.sounds) {
      const take = s.takes[0]!, pcm = new Float32Array(take.samples);
      expect(decodeTake(bank.bytes.subarray(s.at, s.at + take.bytes), take.samples, pcm)).toBe(true);
      expect(pcm.some(v => Math.abs(v) > 0.01)).toBe(true);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
