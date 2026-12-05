// Pickup, repair, demolition and decay of built pieces.

import { expect, test } from "bun:test";
import { rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { App } from "../../client/core/app.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { KEY_PROMPT } from "../../client/core/ui/hud.ts";
import { KEY_STRUCT_BUTTON, KEY_STRUCT_DETAIL, KEY_STRUCT_HEALTH, KEY_STRUCT_PANEL, KEY_STRUCT_TITLE } from "../../client/core/ui/structure.ts";
import { STRUCT_REASONS, structName } from "../../client/core/ui/structure-base.ts";
import { DECAY_EVERY } from "../../server/decay.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { Rules } from "../../server/settings/rules.ts";
import { STRUCT_UNITS, TICK_RATE } from "../../shared/coords.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_PLACE, CMD_SELECT, CMD_STRUCT, RESULT_DAMAGED, RESULT_FAR, RESULT_FULL, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OK, RESULT_SHORT, RESULT_WAIT } from "../../shared/net/protocol.ts";
import { writeNew } from "../../shared/net/place.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { ACT_REACH, STRUCT_DEMOLISH, STRUCT_PICKUP, STRUCT_REPAIR, cost, refundOf, repairCostOf } from "../../shared/world/upkeep.ts";
import { EMOTE_FADE, EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { emotePose } from "../../shared/anim/emote.ts";
import { HUMAN_BONES } from "../../shared/anim/human.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { coreAnim, corePackBytes } from "../fixtures/pack.ts";
import { flatGround } from "../fixtures/arena.ts";
import { PIECES, STOCK, builder } from "../fixtures/build.ts";
import { Harness } from "../fixtures/net.ts";
import { SOUTH, join as joinTo, start } from "../fixtures/slots.ts";
import { coreRegistry } from "../fixtures/world.ts";
import type { StructMenu } from "../../client/core/ui/structure.ts";

/** What a server waits before a harmed piece may be mended, as its settings have it unless changed. */
const REPAIR_WAIT = Math.round(new Rules().num("StructureDamageRepairCooldown") * TICK_RATE);

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
const U = STRUCT_UNITS;

/** Places a piece on open ground `dx`, `dz` metres from the builders. Returns its ref. */
function found(made: ReturnType<typeof builder>, s: ClientSession, dx: number, dz: number, piece = "foundation"): number {
  const { h, at } = made;
  s.command(CMD_SELECT, (w: BitWriter) => w.u8(PIECES.indexOf(piece)));
  h.run(100);
  const before = h.host.build.placed;
  s.command(CMD_PLACE, (w: BitWriter) => writeNew(w, 0, Math.round((at.x + dx) * U), Math.round((at.z + dz) * U), 0));
  h.run(200);
  expect(h.host.build.placed).toBe(before + 1);
  return h.host.build.last;
}

test("the arithmetic of it: half back for taking down, the missing part for mending, each thing rounded its own way", () => {
  // A wooden wall is 40 wood, 10 thatch and 7 fiber.
  const wall = id("wall_wood");
  const named = (): [string, number][] => Array.from({ length: cost.n }, (_, k) => [reg.ids[cost.item[k]!]!, cost.count[k]!]);
  expect(refundOf(reg, wall)).toBe(true);
  expect(named()).toEqual([["core:wood", 20], ["core:thatch", 5], ["core:fiber", 3]]);
  // A quarter gone costs a quarter of each, rounded up, and never less than one.
  expect(repairCostOf(reg, wall, 7500)).toBe(true);
  expect(named()).toEqual([["core:wood", 10], ["core:thatch", 3], ["core:fiber", 2]]);
  expect(repairCostOf(reg, wall, 9999)).toBe(true);
  expect(named()).toEqual([["core:wood", 1], ["core:thatch", 1], ["core:fiber", 1]]);
  // A doorframe is placed from a wall item, so it refunds as a wall.
  expect(repairCostOf(reg, wall, 10000)).toBe(false);
  expect(refundOf(reg, id("doorframe_wood"))).toBe(true);
  expect(named()[0]).toEqual(["core:wood", 20]);
  // A structure with no recipe refunds nothing.
  expect(refundOf(reg, id("block"))).toBe(false);
  expect([structName(reg, wall), structName(reg, id("doorframe_wood")), structName(reg, id("foundation_stone")), structName(reg, id("block"))]).toEqual(["wooden wall", "wooden doorframe", "stone foundation", "block"]);
  expect([REPAIR_WAIT, ACT_REACH]).toEqual([180 * TICK_RATE, 4]);
});

artTest("a repair fades the hammer back to idle for its owner and a late watcher", () => {
  const made = builder(), { h, sessions: [ada], structs, act } = made;
  const ref = found(made, ada!, 2, 2);
  h.world.anim = coreAnim();
  const e = h.ent(ada!), hammer = EMOTE_NUMBER.get("work_hammer")!, repair = EMOTE_NUMBER.get("repair")!;
  structs.damage(ref, 100, h.world.tick);
  h.host.build.hurt(ref, h.world.tick - REPAIR_WAIT);
  h.run(1000);
  expect(act(ada!, ref, STRUCT_REPAIR)).toBe(RESULT_SHORT);
  expect(h.host.emotes.playingOf(e)).toBe(0);
  for (const material of ["wood", "thatch", "fiber"]) h.say(ada!, `give ${material} 10`);
  expect(act(ada!, ref, STRUCT_REPAIR)).toBe(RESULT_OK);
  expect(h.host.emotes.playingOf(e)).toBe(repair);
  const clips = h.world.anim.emotes;
  expect(clips[repair]).toBe(clips[hammer]);
  const observer = h.join("Observer");
  h.run(400);
  const sample = new RemoteSample(), word = h.world.ents.emote[e]!;
  ada!.sampleRemote(sample);
  expect(sample.ownEmote).toBe(word);
  observer.sampleRemote(sample);
  const row = sample.id.subarray(0, sample.count).indexOf(e);
  expect(row).toBeGreaterThanOrEqual(0);
  expect(sample.emote[row]).toBe(word);
  const st = new AnimState(), pose = new Pose(HUMAN_BONES);
  st.unpackEmote(word);
  const last = st.emoteStart + clips[repair]!.frames - 1;
  for (let left = EMOTE_FADE; left >= 0; left--) {
    pose.rest();
    expect(emotePose(clips, st, last - left, pose)).toBeCloseTo(left / EMOTE_FADE);
  }
  st.emote = hammer;
  expect(emotePose(clips, st, last + 1, pose)).toBe(1);
  h.run((clips[repair]!.frames + 2) * 1000 / TICK_RATE);
  expect(h.host.emotes.playingOf(e)).toBe(0);
});

test("a piece is taken back while it is whole, mended for the part that is missing once it has been left alone, and taken down for half of what it is made of", () => {
  const made = builder(["ada", "bob"]);
  const { h, sessions, at, join, count, structs, act, has } = made;
  const [ada, bob] = sessions as [ClientSession, ClientSession];
  const there = (ref: number): boolean => structs.chunks[Math.floor(ref / 65536)]!.kind[ref & 0xffff] !== 0;
  const hp = (ref: number): number => structs.chunks[Math.floor(ref / 65536)]!.hp[ref & 0xffff]!;
  const f = found(made, ada, 0, 5);
  const wall = join(ada, "wall", f, 2).ref;
  expect([count(ada, "foundation"), count(ada, "wall")]).toEqual([STOCK - 1, STOCK - 1]);

  expect(act(ada, wall, STRUCT_PICKUP)).toBe(RESULT_OK);
  expect([there(wall), count(ada, "wall"), h.host.build.pickedUp]).toEqual([false, STOCK, 1]);
  expect(bob.world!.structs.chunks[Math.floor(wall / 65536)]!.kind[wall & 0xffff]).toBe(0);
  for (const action of [STRUCT_PICKUP, STRUCT_DEMOLISH, STRUCT_REPAIR]) expect(act(bob, f, action)).toBe(RESULT_NOT_YOURS);
  expect([act(ada, wall, STRUCT_PICKUP), act(ada, f, 9), act(ada, 0x7fff0000, STRUCT_DEMOLISH)]).toEqual([RESULT_INVALID, RESULT_INVALID, RESULT_INVALID]);
  h.say(ada, `tp ${at.x.toFixed(3)} ${(at.z + 16).toFixed(3)}`);
  expect(act(ada, f, STRUCT_PICKUP)).toBe(RESULT_FAR);
  h.say(ada, `tp ${at.x.toFixed(3)} ${at.z.toFixed(3)}`);

  const second = join(ada, "wall", f, 2).ref;
  structs.damage(second, 2500, h.world.tick);
  h.host.build.hurt(second);
  h.run(100);
  expect([act(ada, second, STRUCT_PICKUP), act(ada, second, STRUCT_REPAIR)]).toEqual([RESULT_DAMAGED, RESULT_WAIT]);
  // The harm is backdated so that the three minute wait ends in one second.
  h.host.build.hurt(second, h.world.tick - REPAIR_WAIT + TICK_RATE);
  expect(act(ada, second, STRUCT_REPAIR)).toBe(RESULT_WAIT);
  h.run(1000);
  expect(act(ada, second, STRUCT_REPAIR)).toBe(RESULT_SHORT);
  for (const what of ["wood", "thatch", "fiber"]) h.say(ada, `give ${what} 50`);
  expect(act(ada, second, STRUCT_REPAIR)).toBe(RESULT_OK);
  // A quarter was missing, so it cost a quarter of 40, 10 and 7, each rounded up.
  expect([hp(second), has(ada, "wood"), has(ada, "thatch"), has(ada, "fiber")]).toEqual([10000, 40, 47, 48]);
  expect(bob.world!.structs.chunks[Math.floor(second / 65536)]!.hp[second & 0xffff]).toBe(10000);
  expect([act(ada, second, STRUCT_REPAIR), act(ada, second, STRUCT_PICKUP)]).toEqual([RESULT_INVALID, RESULT_OK]);

  // Demolition refunds half: 20 wood, 5 thatch and 3 fiber.
  const third = join(ada, "wall", f, 2).ref;
  expect(act(ada, third, STRUCT_DEMOLISH)).toBe(RESULT_OK);
  expect([there(third), count(ada, "wall"), has(ada, "wood"), has(ada, "thatch"), has(ada, "fiber")]).toEqual([false, STOCK - 1, 60, 52, 51]);
  expect([h.host.build.pickedUp, h.host.build.demolished, h.host.build.repaired, h.host.build.fallen]).toEqual([2, 1, 1, 0]);

  // StructurePickupTimeAfterPlacement is in seconds. Once it has passed the piece can still be demolished.
  h.say(ada, "setting StructurePickupTimeAfterPlacement 2");
  const late = join(ada, "wall", f, 2).ref;
  const soon = join(ada, "wall", f, 1).ref;
  expect(act(ada, soon, STRUCT_PICKUP)).toBe(RESULT_OK);
  h.run(2500);
  expect([act(ada, late, STRUCT_PICKUP), act(ada, late, STRUCT_DEMOLISH)]).toEqual([RESULT_WAIT, RESULT_OK]);
  expect(h.host.items.audit()).toEqual([]);
  expect([STRUCT_REASONS[RESULT_DAMAGED], STRUCT_REASONS[RESULT_SHORT]]).toEqual(["It is damaged: mend it first", "Not enough for that"]);
});

test("what stood on a piece that is taken back or taken down comes back the same way and does not break; what does not fit in the hands lies in a cache", () => {
  const made = builder(["ada", "bob"]);
  const { h, sessions, join, count, structs, act, has } = made;
  const [ada, bob] = sessions as [ClientSession, ClientSession];
  const team = h.host.records.byPid.get(h.client(ada)!.pid)!.team;
  const mine = (): number => {
    let n = 0;
    for (const t of structs.chunks) if (t) for (let k = 0; k < t.high; k++) if (t.kind[k] !== 0 && t.owner[k] === team) n++;
    return n;
  };
  /** A foundation with a wall on each side, a wall on one of those, and a ceiling: seven pieces. */
  const hut = (dx: number): number => {
    const f = found(made, ada, dx, 5);
    const walls = [0, 1, 2, 3].map((k) => join(ada, "wall", f, k).ref);
    expect(join(ada, "wall", walls[0]!, 0).code).toBe(RESULT_OK);
    expect(join(ada, "ceiling", walls[1]!, 1).code).toBe(RESULT_OK);
    return f;
  };
  const first = hut(0);
  expect([mine(), count(ada, "foundation"), count(ada, "wall"), count(ada, "ceiling")]).toEqual([7, STOCK - 1, STOCK - 5, STOCK - 1]);
  // Picking up the foundation returns the six pieces that stood on it as items.
  const seen = bob.rubble.length;
  expect(act(ada, first, STRUCT_PICKUP)).toBe(RESULT_OK);
  h.run(1500);
  expect([mine(), count(ada, "foundation"), count(ada, "wall"), count(ada, "ceiling")]).toEqual([0, STOCK, STOCK, STOCK]);
  expect([h.host.build.pickedUp, h.host.build.returned, h.host.build.fallen, h.host.build.collapse.claimed, h.host.build.pending]).toEqual([1, 6, 0, 6, 0]);
  // Returned pieces are removed without rubble.
  expect(bob.rubble.length).toBe(seen);
  expect(bob.world!.structs.chunks.every((t) => !t || t.kind.subarray(0, t.high).every((k, s) => k === 0 || t.owner[s] !== team))).toBe(true);

  // Demolished, each piece refunds half its cost. A foundation costs 80/20/15, a wall 40/10/7 and a ceiling 60/15/10.
  const next = hut(0);
  expect(act(ada, next, STRUCT_DEMOLISH)).toBe(RESULT_OK);
  h.run(1500);
  expect(mine()).toBe(0);
  expect([has(ada, "wood"), has(ada, "thatch"), has(ada, "fiber")]).toEqual([40 + 5 * 20 + 30, 10 + 5 * 5 + 7, 7 + 5 * 3 + 5]);
  expect([h.host.build.demolished, h.host.build.returned, h.host.build.fallen]).toEqual([1, 12, 0]);

  // Her inventory is full of hatchets, which do not stack, and she holds no pillar item to stack onto.
  const rec = h.host.records.byPid.get(h.client(ada)!.pid)!;
  const third = hut(6);
  const pillar = found(made, ada, 2, 3, "pillar");
  h.say(ada, `tp ${(made.at.x + 4).toFixed(3)} ${(made.at.z + 2).toFixed(3)}`);
  h.host.items.burnItem(rec, id("piece_pillar_wood"), count(ada, "pillar"));
  while (h.host.items.mint(rec, id("hatchet"), 1) === 1);
  h.run(300);
  expect(act(ada, pillar, STRUCT_PICKUP)).toBe(RESULT_FULL);
  expect(mine()).toBe(8);
  // What does not fit goes into a cache where the hut stood.
  const wood = has(ada, "wood");
  const caches = (): { name: string; inv: ReturnType<typeof h.host.items.inv> }[] => [...h.host.records.byPid.values()].filter((r) => r.name === "building materials").map((r) => ({ name: r.name, inv: h.host.items.inv(r) }));
  expect(caches().length).toBe(0);
  expect(act(ada, third, STRUCT_DEMOLISH)).toBe(RESULT_OK);
  h.run(1500);
  expect(mine()).toBe(1);
  const spilled = caches();
  expect(spilled.length).toBe(1);
  // Her partly filled stack of wood took some. The rest is in the cache.
  const back = { wood: 40 + 5 * 20 + 30 };
  expect(has(ada, "wood") - wood + spilled[0]!.inv.total(id("wood"))).toBe(back.wood);
  expect(spilled[0]!.inv.total(id("wood"))).toBeGreaterThan(0);
  expect(h.host.items.audit()).toEqual([]);
  expect(ada.stats.undecodable + bob.stats.undecodable).toBe(0);
});

test("pickup and repair use the piece's own timer after it crosses a chunk border", () => {
  const made = builder(), { h, sessions: [ada], structs, act } = made;
  const floor = found(made, ada!, 0, 5), wall = made.join(ada!, "wall", floor, SOUTH).ref;
  const f = structs.frames.get(structs.frameAt(floor))!;
  const wallKey = { fr: 0, k0: 0, k1: 0 }, floorKey = { ...wallKey };
  structs.keyAt(wall, wallKey);
  structs.keyAt(floor, floorKey);
  f.carrier = h.client(ada!)!.pid;
  structs.damage(wall, 2500);
  h.host.build.hurt(wall, h.world.tick - REPAIR_WAIT);
  expect(structs.moveFrame(f.gid, f.ox - U, f.oy, f.oz, f.yaw)).toBe(true);
  const movedWall = structs.refAt(f.gid, wallKey.k0, wallKey.k1), movedFloor = structs.refAt(f.gid, floorKey.k0, floorKey.k1);
  expect(movedWall).not.toBe(wall);
  expect(movedFloor).not.toBe(floor);
  expect(act(ada!, movedWall, STRUCT_REPAIR)).toBe(RESULT_SHORT);
  expect(act(ada!, movedFloor, STRUCT_PICKUP)).toBe(RESULT_OK);
});

test("what its tribe has not come near decays: anyone may take it down then, a piece by itself soonest; coming near winds the clock; and the clocks are kept with the world", () => {
  const dir = mkdtempSync(joinPath(tmpdir(), "snark-decay-"));
  const dbPath = joinPath(dir, "world.db");
  // ARK's -AutoDestroyStructures flag lets the server take down what has decayed.
  let made = builder(["ada", "bob"], 40, 40, { dbPath, config: loadConfig({}, ["-AutoDestroyStructures"]).rules });
  let { h, sessions, join, structs, act, has } = made;
  let [ada, bob] = sessions as [ClientSession, ClientSession];
  const decay = () => h.host.build.decay;
  const f = found(made, ada, 0, 5);
  const wall = join(ada, "wall", f, 2).ref;
  const alone = found(made, ada, 6, 5);
  // A box on the ground by itself is no foundation or pillar: it keeps its whole period.
  const team = structs.chunks[Math.floor(alone / 65536)]!.owner[alone & 0xffff]!, box = id("storage_box");
  const boxed = structs.add(box, made.at.x + 3, h.world.hf.heightAt(made.at.x + 3, made.at.z + 8) + h.reg.halfY[box]!, made.at.z + 8, 0, team, h.reg.maxHp[box]!);
  h.say(bob, `tp ${(made.at.x + 5).toFixed(3)} ${(made.at.z + 2).toFixed(3)}`);
  // As in ARK, a non-PvE server has no decay unless PvPStructureDecay is on, and a lone foundation decays no sooner
  // than other pieces unless FastDecayUnsnappedCoreStructures is on.
  expect([decay().active(), decay().period(id("foundation_wood"), true) === decay().period(id("foundation_wood"), false)]).toEqual([false, true]);
  expect(h.say(ada, "setting PvPStructureDecay True")[0]).toContain("PvPStructureDecay=True");
  expect(decay().active()).toBe(true);
  h.say(ada, "setting FastDecayUnsnappedCoreStructures True");
  expect(decay().period(id("foundation_wood"), true)).toBe(43200 * TICK_RATE);
  // Wood lasts eight days unvisited. A ten-thousandth of that is 69 s. A lone foundation gets FastDecayInterval, four seconds.
  h.say(ada, "setting PvEStructureDecayPeriodMultiplier 0.0001");
  h.say(ada, "setting FastDecayInterval 4");
  expect([decay().period(id("wall_wood"), false), decay().period(id("foundation_wood"), true), decay().period(id("wall_thatch"), false), decay().period(id("wall_stone"), false), decay().period(id("wall_metal"), true)]).toEqual([2074, 120, 1037, 3110, 120]);
  // Nothing of hers decays while she is near.
  h.run(8000);
  expect([decay().expired(alone, h.world.tick), act(bob, alone, STRUCT_DEMOLISH)]).toEqual([false, RESULT_NOT_YOURS]);
  // She leaves. The wait covers the four seconds plus one DECAY_EVERY interval between checks.
  h.ends[0]!.close();
  h.run(4400 + (DECAY_EVERY / TICK_RATE) * 1000);
  expect([alone, f, wall, boxed].map((ref) => decay().expired(ref, h.world.tick))).toEqual([true, false, false, false]);
  // The decay clocks are saved, so a restart does not reset them.
  expect(structs.chunks[Math.floor(alone / 65536)]!.kind[alone & 0xffff]).toBe(id("foundation_wood"));
  h.host.shutdown();
  h = new Harness({}, 1, 60, { dev: true, dbPath, config: h.host.rules });
  bob = h.join("bob");
  h.run(600);
  structs = h.world.structs;
  expect(structs.chunks[Math.floor(alone / 65536)]!.kind[alone & 0xffff]).toBe(id("foundation_wood"));
  expect([alone, f, wall].map((ref) => decay().expired(ref, h.world.tick))).toEqual([true, false, false]);
  // Anyone may demolish a decayed piece and gets its refund.
  act = (s, ref, action) => {
    let code = -1;
    s.onResult = (_seq, c) => void (code = c);
    s.command(19, (w: BitWriter) => (w.u32(ref), w.u8(action)));
    h.run(150);
    return code;
  };
  has = (s, name) => s.inventory!.total(id(name));
  expect([act(bob, alone, STRUCT_PICKUP), act(bob, wall, STRUCT_DEMOLISH)]).toEqual([RESULT_NOT_YOURS, RESULT_NOT_YOURS]);
  const wood = has(bob, "wood");
  expect(act(bob, alone, STRUCT_DEMOLISH)).toBe(RESULT_OK);
  expect(has(bob, "wood") - wood).toBe(40);
  // Her visit resets the clock, so 45 s after she leaves nothing has expired.
  h.run(30000);
  ada = h.join("ada");
  h.run(6000);
  h.ends[h.ends.length - 1]!.close();
  h.run(45000);
  expect([f, wall].map((ref) => decay().expired(ref, h.world.tick))).toEqual([false, false]);
  // After the full period it expires, and with AutoDestroyOldStructuresMultiplier the server removes it itself.
  h.run(30000);
  expect([f, wall].map((ref) => decay().expired(ref, h.world.tick))).toEqual([true, true]);
  h.say(bob, "enablecheats");
  h.say(bob, "setting AutoDestroyOldStructuresMultiplier 1");
  h.run(6000);
  expect([f, wall].map((ref) => structs.chunks[Math.floor(ref / 65536)]!.kind[ref & 0xffff])).toEqual([0, 0]);
  expect([decay().destroyed, h.host.build.fallen]).toEqual([2, 0]);
  h.say(bob, "setting DisableStructureDecayPvE True");
  expect([decay().active(), h.host.rules.on("DisableStructureDecayPvE")]).toEqual([false, true]);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
  rmSync(dir, { recursive: true, force: true });
  void made;
  void sessions;
  void flatGround;
});

test("a repair is charged what the menu shows, worked from the stage of health a client holds", () => {
  const made = builder(["ada"]);
  const { h, sessions, join, structs, act, has } = made;
  const ada = sessions[0]!;
  const wall = join(ada, "wall", found(made, ada, 0, 5), 2).ref;
  // 2,510 of 10,000 gone is 10.04 of 40 wood, 11 rounded up. The stage a client holds has 2,480 gone, which is 10.
  structs.damage(wall, 2510, h.world.tick);
  h.host.build.hurt(wall, h.world.tick - REPAIR_WAIT);
  for (const what of ["wood", "thatch", "fiber"]) h.say(ada, `give ${what} 50`);
  const [t, slot] = [ada.world!.structs.chunks[Math.floor(wall / 65536)]!, wall & 0xffff];
  expect(repairCostOf(reg, t.kind[slot]!, t.hp[slot]!)).toBe(true);
  const shown = Array.from({ length: cost.n }, (_, k) => [reg.ids[cost.item[k]!]!, cost.count[k]!]);
  expect(shown).toEqual([["core:wood", 10], ["core:thatch", 3], ["core:fiber", 2]]);
  expect(act(ada, wall, STRUCT_REPAIR)).toBe(RESULT_OK);
  expect([has(ada, "wood"), has(ada, "thatch"), has(ada, "fiber")]).toEqual([40, 47, 48]);
  // Harm under half a stage still costs one of each, shown and charged.
  structs.damage(wall, 3, h.world.tick);
  h.host.build.hurt(wall, h.world.tick - REPAIR_WAIT);
  h.run(200);
  expect([t.hp[slot]! < 10000, repairCostOf(reg, t.kind[slot]!, t.hp[slot]!), cost.count[0]]).toEqual([true, true, 1]);
  expect([act(ada, wall, STRUCT_PICKUP), act(ada, wall, STRUCT_REPAIR), has(ada, "wood")]).toEqual([RESULT_DAMAGED, RESULT_OK, 39]);
});

test("a harmed piece waits out the repair cooldown again after a restart", () => {
  const dir = mkdtempSync(joinPath(tmpdir(), "snark-cooldown-"));
  const dbPath = joinPath(dir, "world.db");
  const made = builder(["ada"], 40, 40, { dbPath });
  let { h, act } = made;
  let ada = made.sessions[0]!;
  const wall = made.join(ada, "wall", found(made, ada, 0, 5), 2).ref;
  made.structs.damage(wall, 2500, h.world.tick);
  // The wait is over: only the materials are missing.
  h.host.build.hurt(wall, h.world.tick - REPAIR_WAIT);
  expect(act(ada, wall, STRUCT_REPAIR)).toBe(RESULT_SHORT);
  h.run(1500);
  h.host.shutdown();
  h = new Harness({}, 1, 60, { dev: true, dbPath, config: h.host.rules });
  ada = h.join("ada");
  h.run(600);
  act = (s, ref, action) => {
    let code = -1;
    s.onResult = (_seq, c) => void (code = c);
    s.command(CMD_STRUCT, (w: BitWriter) => (w.u32(ref), w.u8(action)));
    h.run(150);
    return code;
  };
  expect(h.world.structs.chunks[Math.floor(wall / 65536)]!.hp[wall & 0xffff]).toBe(7500);
  expect(act(ada, wall, STRUCT_REPAIR)).toBe(RESULT_WAIT);
  h.say(ada, "enablecheats");
  h.say(ada, "setting StructureDamageRepairCooldown 20");
  expect(act(ada, wall, STRUCT_REPAIR)).toBe(RESULT_WAIT);
  h.run(20000);
  expect(act(ada, wall, STRUCT_REPAIR)).toBe(RESULT_SHORT);
  h.host.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

test("a raid's thousands of harmed pieces are kept without each hit walking them all", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  // Each hit past 8,192 once walked every piece harmed within the wait: 30,000 more were hundreds of millions of steps.
  const t = performance.now();
  for (let ref = 1; ref <= 40000; ref++) h.host.build.hurt(ref);
  expect(performance.now() - t).toBeLessThan(500);
  h.host.shutdown();
});

test("in the whole client: a piece looked at is named with how whole it is; the use key held on it lists what can be done, and a digit does it", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const pack = parsePack(corePackBytes());
  const app = new App(h.join("ada", {}, { manual: true }), h.reg, pack);
  const run = (ms: number): void => h.run(ms, (now) => void app.frame(now, 1280, 720));
  run(600);
  const s = app.session;
  s.text("enablecheats");
  run(300);
  const g = flatGround(h, 14, 14);
  s.text(`tp ${(g.x + 7).toFixed(3)} ${(g.z + 2).toFixed(3)}`);
  run(300);
  // Team 99999 is no tribe she belongs to.
  const rec = h.host.records.byPid.get(h.client(s)!.pid)!;
  // Each wall is on the south edge of a foundation, so that it has support.
  const mine = start(h.world, id("foundation_wood"), g.x + 7, g.y + 0.1875, g.z + 6.5, 0, rec.team, 15000);
  const other = start(h.world, id("foundation_wood"), g.x + 11, g.y + 0.1875, g.z + 6.5, 0, 99999, 15000);
  const wall = joinTo(h.world, mine, id("wall_wood"), SOUTH, 1, 10000);
  const theirs = joinTo(h.world, other, id("wall_wood"), SOUTH, 1, 10000);
  expect([wall, theirs].map((ref) => h.host.build.support.standsRef(ref))).toEqual([true, true]);
  app.controls.yaw = 0;
  app.controls.pitch = 0;
  run(400);
  const f = app.ui.frame;
  expect([app.aimed, f.find(KEY_PROMPT)!.text]).toEqual([wall, "hold E  wooden wall  10000/10000"]);
  expect(f.find(KEY_STRUCT_PANEL)).toBeNull();
  // A tap of the use key does not open the list. Holding it does, and frees the mouse.
  app.key("KeyE", true);
  run(100);
  app.key("KeyE", false);
  run(400);
  expect(app.ui.screen<StructMenu>("structure").open).toBe(false);
  app.key("KeyE", true);
  run(500);
  expect([app.ui.screen<StructMenu>("structure").open, app.ui.screen<StructMenu>("structure").ref, app.ui.wantsPointerLock]).toEqual([true, wall, false]);
  expect([f.find(KEY_STRUCT_TITLE)!.text, f.find(KEY_STRUCT_HEALTH)!.text]).toEqual(["wooden wall", "Health 10000 of 10000"]);
  expect([0, 1, 2].map((n) => f.find(KEY_STRUCT_BUTTON + n)!.text)).toEqual(["1  Take it back", "2  Mend it", "3  Take it down"]);
  expect(f.find(KEY_STRUCT_DETAIL)).toBeNull();
  expect([1, 2].map((n) => f.find(KEY_STRUCT_DETAIL + n)!.text)).toEqual(["it is whole", "gives 20 wood, 5 thatch, 3 fiber"]);
  app.key("KeyE", false);
  expect(app.key("Escape", true)).toBe(true);
  run(100);
  expect([app.ui.screen<StructMenu>("structure").open, f.find(KEY_STRUCT_PANEL), h.host.build.demolished]).toEqual([false, null, 0]);
  h.world.structs.damage(wall, 5000, h.world.tick);
  run(300);
  expect(f.find(KEY_PROMPT)!.text).toBe("hold E  wooden wall  5000/10000");
  app.key("KeyE", true);
  run(500);
  app.key("KeyE", false);
  expect([0, 1].map((n) => f.find(KEY_STRUCT_DETAIL + n)!.text)).toEqual(["not while it is damaged", "costs 20 wood, 5 thatch, 4 fiber"]);
  expect(app.key("Digit1", true)).toBe(true);
  run(300);
  expect([app.ui.screen<StructMenu>("structure").open, f.find(KEY_PROMPT)!.text, h.host.build.pickedUp]).toEqual([false, "It is damaged: mend it first", 0]);
  run(3000);
  expect(f.find(KEY_PROMPT)!.text).toBe("hold E  wooden wall  5000/10000");
  app.key("KeyE", true);
  run(500);
  app.key("KeyE", false);
  app.pointer(0, KEY_STRUCT_BUTTON + 2, 0, 0, 0);
  run(300);
  expect([h.host.build.demolished, s.inventory!.total(id("wood")), h.world.structs.chunks[Math.floor(wall / 65536)]!.kind[wall & 0xffff]]).toEqual([1, 20, 0]);
  expect(f.find(KEY_PROMPT)).toBeNull();
  // Another tribe's wall shows no "hold E" hint.
  s.text(`tp ${(g.x + 11).toFixed(3)} ${(g.z + 2).toFixed(3)}`);
  run(400);
  expect([app.aimed, f.find(KEY_PROMPT)!.text]).toEqual([theirs, "wooden wall  10000/10000"]);
  app.key("KeyE", true);
  run(500);
  app.key("KeyE", false);
  app.key("Digit3", true);
  run(300);
  expect(f.find(KEY_PROMPT)!.text).toBe("That is not your tribe's");
  expect(h.host.items.audit()).toEqual([]);
});
