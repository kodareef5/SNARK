// The contracts the creature packages build on: in place, and doing nothing yet unless their package has been built.

import { breachStep } from "../../shared/sim/breach-params.ts";
import { expect, test } from "bun:test";
import { CORE_CONTENT, TAME_XP } from "../../content/core.ts";
import { DODO_EGG, DODO_EGG_FERTILE } from "../../content/creatures/dodo.ts";
import { WYVERNS } from "../../content/creatures/wyvern.ts";
import { ANIM_FLYING, AnimState, BANK_STEP, BANK_STEPS, CLIMB_DIVE, CLIMB_DOWN, CLIMB_LEVEL, CLIMB_UP, CUE_BITS, CUE_DEAD, CUE_HELD, CUE_LAND, CUE_NONE, CUE_OUT, CUE_ROLL, CUE_STARTLE, CUE_TAKEOFF, CUE_TORPOR, FLY_SPEED_STEP, LAYER_FLINCH, MATING_STEPS, SPEED_MAX, STAGE_WORST, hurtStage } from "../../shared/anim/pose.ts";
import { RIG_CLIPS } from "../../shared/anim/rigs.ts";
import { FIELDS, classRow, defFaults } from "../../shared/content/classes.ts";
import type { Def, SpeciesDef } from "../../shared/content/defs.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { slotsOf } from "../../shared/content/slots.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { BTN_SPRINT, Body, FLIGHT_TICKS_MAX, MODE_FLY, MODE_FLYER, MODE_GHOST, MODE_NONE, MODE_SWIM, MODE_WALK, STANCE_STAND, stepBody } from "../../shared/sim/character.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { EntityStore } from "../../shared/sim/entities.ts";
import { GAME_HOUR_TICKS } from "../../shared/sim/lazy.ts";
import { HOLD_CARRY } from "../../shared/sim/weapon.ts";
import * as P from "../../shared/net/protocol.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const reg = coreRegistry();
const wyvernIds = new Set(WYVERNS.map(d => d.id));
const at = (id: string): number => reg.index.get(id)!;

test("the cue word keeps a knock-out where it was, and carries held, dead, hurt, decay and mating beside it", () => {
  const st = new AnimState();
  st.out = true;
  st.cue = CUE_TORPOR;
  st.cueStart = 200;
  st.layer = LAYER_FLINCH;
  st.layerStart = 17;
  const before = st.packCue();
  expect(before).toBe(CUE_OUT | (CUE_TORPOR << 1) | (200 << 4) | (LAYER_FLINCH << 12) | (17 << 14));
  Object.assign(st, { held: true, dead: true, hurt: STAGE_WORST, decay: 2, mating: MATING_STEPS });
  const word = st.packCue();
  expect(word & (CUE_HELD | CUE_DEAD)).toBe(CUE_HELD | CUE_DEAD);
  expect(word < 2 ** CUE_BITS && (word & ((1 << 22) - 1)) === before).toBe(true);
  const back = new AnimState();
  back.unpackCue(word);
  expect([back.out, back.cue, back.cueStart, back.layer, back.layerStart, back.held, back.dead, back.hurt, back.decay, back.mating]).toEqual([true, CUE_TORPOR, 200, LAYER_FLINCH, 17, true, true, STAGE_WORST, 2, MATING_STEPS]);
});

test("a hurt stage is a quarter of health wide, and never more than a glance shows", () => {
  expect([100, 76, 75, 74, 50, 49, 25, 24, 0].map((h) => hurtStage(h, 100))).toEqual([0, 0, 0, 1, 1, 2, 2, 3, 3]);
  expect(hurtStage(5, 0)).toBe(0);
});

test("order and carry codes are distinct, and every order is below ORDER_LEVEL", () => {
  const orders = [P.ORDER_STAY, P.ORDER_FOLLOW, P.ORDER_STANCE, P.ORDER_STANCE + 1, P.ORDER_STANCE + 2, P.ORDER_UNSADDLE, P.ORDER_MATE, P.ORDER_UNMATE, P.ORDER_WANDER, P.ORDER_ATTACK, P.ORDER_YOURS, P.ORDER_LAND];
  expect(new Set(orders).size).toBe(orders.length);
  expect(Math.max(...orders)).toBeLessThan(P.ORDER_LEVEL);
  expect(new Set([P.CARRY_PICK_UP, P.CARRY_DROP, P.CARRY_THROW, P.CARRY_GRAB, P.CARRY_RELEASE]).size).toBe(5);
});

test("the new columns change nothing for content that does not use them", () => {
  for (let i = 1; i < reg.defs.length; i++) {
    const d = reg.defs[i]!;
    // A tame stands on steeper ground than a wild one; past that, its numbers are its species' but for a tamed sprint, on
    // the ground and in the air.
    const sprints = d.type === "species" ? { ...(d.tamedWalkSpeed === undefined ? {} : { walkSpeed: d.tamedWalkSpeed }), ...(d.tamedSwimSpeed === undefined ? {} : { swimSpeed: d.tamedSwimSpeed }), ...(d.aquatic && d.tamedSprintMul !== undefined ? { swimSprintMul: d.tamedSprintMul } : {}), ...(d.tamedSprintMul === undefined ? {} : { sprintMul: d.tamedSprintMul }), ...(d.fly?.tamedSprintMul === undefined ? {} : { flySprintMul: d.fly.tamedSprintMul }) } : {};
    const reverse = d.type === "species" && d.tamedSwimBackSpeed !== undefined ? { swimBackSpeed: d.tamedSwimBackSpeed } : {};
    // A breaching swimmer's tame also takes its breach: the surge and leap, and the hop ashore (shark-breach.md).
    const tm = reg.tamedMove[i], leaps = d.type === "species" && d.breach !== undefined && tm != null;
    const leap = leaps && tm ? { breach: tm.breach, gravity: tm.gravity, accelGround: tm.accelGround, jumpSpeed: tm.jumpSpeed, staminaJump: tm.staminaJump } : {};
    if (leaps) {
      const step = breachStep(d.breach!);
      expect(leap).toEqual({ breach: step, gravity: step.raw.gravity, accelGround: step.raw.beachStop, jumpSpeed: step.raw.hopUp, staminaJump: step.hopCost });
    }
    if (d.type === "species") expect({ ...reg.tamedMove[i]!, slopeCos: 0 }).toEqual({ ...reg.move[i]!, slopeCos: 0, ...sprints, ...reverse, ...leap });
    // The pteranodon is carried as 149 of drag weight by what can lift it, its mass is 190, and its kind takes fright with
    // it within 15 m. A vehicle's mass is its curb mass.
    const dragged = d.type === "species" && d.vehicle ? [0, 0, Math.fround(d.vehicle.spec.mass ?? 1100), 0, 0] : ({
      "core:iguanodon": [11, 125, 1350, 0, 0], "core:hyaenodon": [0, 40, 66, 0, 0],
      "core:kentrosaurus": [14, 250, 1820, 0, 0], "core:giga": [0, 950, 18500, 0, 0], "core:ichthyornis": [16, 25, 3, 1, 0],
      "core:kaprosuchus": [0, Math.fround(410.23), 425, 0, 0], "core:karkinos": [0, 500, 1720, 0, 0],
      "core:equus": [10, 350, 510, 0, 0], "core:gallimimus": [16, 410, 415, 0, 0],
      "core:bronto": [22, 1000, 23000, 0, 0], "core:dimorph": [16, 25, 4, 1, 0],
      "core:coelacanth": [0, 12, 7, 0, 0], "core:cnidaria": [0, 30, 28, 0, 0],
      "core:electrophorus": [0, 45, 58, 0, 0], "core:kairuku": [12, 25, 24, 1, 0],
      "core:carno": [0, 250, 1450, 0, 0], "core:deinonychus": [12, 85, 110, 0, 0],
      "core:dilophosaur": [0, 35, 35, 0, 0], "core:direbear": [14, 295, 1050, 0, 0],
      "core:direwolf": [0, 120, 210, 0, 0], "core:dimetrodon": [14, 140, 120, 0, 0],
      "core:ammonite": [0, 60, 95, 0, 0], "core:arthropluera": [0, 150, 420, 0, 0], "core:archaeopteryx": [0, 15, 4, 0, 0], "core:basilosaurus": [0, 800, 7800, 0, 0], "core:basilisk": [0, 425, 1500, 0, 0], "core:allosaur": [0, 250, 1800, 0, 0], "core:ankylo": [18, 150, 1800, 0, 0], "core:anglerfish": [0, 100, 225, 0, 0], "core:trilobite": [12, 30, 30, 1, 0], "core:great_white_shark": [12, 300, 1100, 0, 0], "core:grayzer": [0, 1750, 46000, 0, 0], "core:griffin": [0, 200, 400, 0, 0], "core:argentavis": [0, 125, 220, 0, 0], "core:brachio": [0, 1100, 26000, 0, 0], "core:carbonemys": [12, 250, 800, 0, 0], "core:castoroides": [18, 120, 320, 0, 0], "core:baryonyx": [0, 210, 1200, 0, 0], "core:yutyrannus": [0, 500, 3800, 0, 0], "core:daeodon": [0, 250, 950, 0, 0], "core:rex": [0, 550, 8300, 0, 0], "core:pteranodon": [15, 149, 190, 0, 0], "core:trike": [22, 300, 6000, 0, 0], "core:spino": [0, 550, 6200, 0, 0], "core:stego": [15, 250, 5000, 0, 0], "core:raptor": [0, 0, 150, 0, 0], "core:parasaur": [0, 0, 900, 0, 0], "core:grazer": [0, 0, 220, 0, 0], "core:pitbull": [0, 35, 34, 0, 0], "core:civilian": [0, 0, 80, 0, 0], "core:tek_anky": [0, 1500, 18000, 0, 0] } as Record<string, number[]>)[d.type === "species" ? d.family?.base ?? d.id : d.id];
    const queen = d.id.startsWith("core:queen_"), alpha = d.id.startsWith("core:alpha_");
    const wyvern = wyvernIds.has(d.id) ? [0, queen ? 1450 : alpha ? 890 : 310, Math.fround(620 * (queen ? 1.7 : alpha ? 1.35 : 1) ** 3), 0, 0] : undefined;
    if (d.id !== "core:dodo") expect([reg.alarm[i], reg.drag[i], reg.mass[i], reg.carriable[i], reg.eggChance[i]]).toEqual(wyvern ?? dragged ?? [0, 0, 0, 0, 0]);
    expect(reg.drawSize[i]).toBe(1);
    // The blocked-out metal pick and electric prod have theirs (tests/items/blockouts.test.ts).
    if (!["core:survivor", "core:club", "core:pick", "core:pick_metal", "core:prod"].includes(d.id)) expect(reg.meleeTorpor[i]).toBe(0);
    // Prime meat (content/corpses.ts) is what the young give in place of raw meat.
    if (d.id !== "core:meat") expect(reg.youngItem[i]).toBe(0);
    // Eggs, feces, prime meat and jerky (decomposesin 120, Cooked Meat Jerky, Prime Meat Jerky) lie on the ground for a time;
    // nothing else declares one yet.
    // The stimulant too, blocked out (Stimulant: gone from the ground in 120 s).
    const prime = ["core:meat_prime", "core:meat_prime_cooked", "core:jerky", "core:jerky_prime", "core:stimulant"].includes(d.id);
    if (!(d.type === "item" && (d.class === "egg" || d.class === "feces")) && !prime) expect(reg.decomposeTicks[i]).toBe(0);
  }
});

test("a wild anglerfish and a bare-ridden tame reach their swim speeds", () => {
  const world = flatWorld(), kind = world.kind("core:anglerfish");
  world.hf.seaLevel = 9;
  expect(reg.speciesSeats[kind]?.[0]).toMatchObject({ driver: true, socket: "seat" });
  for (const [move, cruise, sprint] of [
    [reg.move[kind]!, 3.3, 4.7], [reg.tamedMove[kind]!, 8, 18.4],
  ] as const) {
    const body = new Body();
    Object.assign(body, { x: 32, y: 4, z: 32, mode: MODE_SWIM });
    for (const [buttons, speed] of [[0, cruise], [BTN_SPRINT, sprint]] as const) {
      for (let t = 0; t < 40; t++) stepBody(world, body, 0, 127, 0, 0, buttons, move, TICK_DT);
      expect(body.vz).toBeCloseTo(speed, 4);
    }
  }
});

test("every species that lays an egg leaves feces, and its egg is an item, fertilised or not", () => {
  const layers = reg.defs.filter((d) => d?.type === "species" && d.breeds?.egg !== undefined).map((d) => d!.id);
  const sizes: Record<string, string> = {
    allosaur: "medium", ankylo: "medium", baryonyx: "medium", brachio: "large",
    kentrosaurus: "medium", iguanodon: "medium", giga: "large", ichthyornis: "small", kaprosuchus: "medium",
    gallimimus: "medium", bronto: "large", carbonemys: "medium", carno: "medium", deinonychus: "small",
    dilophosaur: "small", dimetrodon: "small", dimorph: "small", dodo: "small",
    kairuku: "small", parasaur: "medium", pteranodon: "small", raptor: "small",
    rex: "large", spino: "large", stego: "large", tek_parasaur: "medium",
    tek_stego: "large", tek_trike: "medium", trike: "medium", yutyrannus: "large",
  };
  expect(layers.sort()).toEqual(Object.keys(sizes).map(name => "core:" + name).sort());
  for (const [name, size] of Object.entries(sizes)) {
    const i = at("core:" + name), prop = reg.breedEgg[i]!;
    expect(reg.ids[reg.feces[i]!]).toBe("core:feces_" + size);
    expect(reg.ids[reg.propItem[prop]!]).toBe("core:" + name + "_egg");
    expect(reg.ids[reg.propFertile[prop]!]).toBe("core:" + name + "_egg_fertile");
  }
  const ids = (col: Uint16Array, i: number): string => (col[i] === 0 ? "" : reg.ids[col[i]!]!);
  for (const id of layers) {
    const prop = reg.breedEgg[at(id)]!;
    const item = reg.defs[reg.propItem[prop]!]!;
    const fertile = reg.defs[reg.propFertile[prop]!]!;
    expect(item.type === "item" && (item.eat?.food ?? 0) > 0).toBe(true);
    expect(fertile.type === "item" && (fertile.eat?.food ?? 0) > 0).toBe(true);
    expect(reg.decomposeTicks[reg.propFertile[prop]!]).toBe(0);
  }
  // Only an egg prop names items, and only a species leaves feces. Live bearers and some flyers leave feces without laying eggs.
  for (let i = 1; i < reg.defs.length; i++) {
    const d = reg.defs[i]!;
    if (!(d.type === "prop" && d.class === "egg")) expect([reg.propItem[i], reg.propFertile[i]]).toEqual([0, 0]);
    if (d.id === "core:hyaenodon" || wyvernIds.has(d.id)) expect(ids(reg.feces, i)).toBe("core:feces_small");
    else if (d.id === "core:arthropluera" || d.id === "core:castoroides" || ["core:equus", "core:daeodon", "core:direwolf", "core:direbear"].includes(d.id)) expect(ids(reg.feces, i)).toBe("core:feces_medium");
    else if (d.id === "core:basilisk" || d.id === "core:karkinos") expect(ids(reg.feces, i)).toBe("core:feces_large");
    else if (!layers.includes(d.id) && d.id !== "core:griffin") expect(reg.feces[i]).toBe(0);
  }
  // A fertilised egg is one of a kind.
  const egg = CORE_CONTENT.find((d) => d.id === "core:egg_dodo")!;
  expect(compileContent(CORE_CONTENT.map((d): Def => (d === egg ? { ...egg, fertile: "core:dodo_egg" } as Def : d))).errors).toEqual(["core:egg_dodo: its fertile item must stack to 1"]);
});

test("prime meat from the young: an item given in place of another, and only one for each", () => {
  expect(reg.youngItem[at("core:meat")]).toBe(at("core:meat_prime"));
  const prime: Def = { type: "item", class: "consumable", id: "test:prime", stack: 40, eat: { food: 50 }, youngFor: "core:meat" };
  expect(compileContent([...CORE_CONTENT, prime]).errors).toEqual(['test:prime: core:meat_prime is already given in place of "core:meat"']);
});

test("the dodo's numbers: runs at 95.55 units a second tamed, weighs 25 to a carrier, may be carried, lays in place of 13% of its feces, and its egg is the extra small one, 11 cm tall", () => {
  const dodo = at("core:dodo");
  expect(reg.move[dodo]!.walkSpeed * reg.tamedMove[dodo]!.sprintMul).toBeCloseTo(0.9555, 6);
  expect(reg.move[dodo]!.walkSpeed * reg.move[dodo]!.sprintMul).toBeCloseTo(1.365, 6);
  expect({ ...reg.tamedMove[dodo]!, sprintMul: 0, slopeCos: 0 }).toEqual({ ...reg.move[dodo]!, sprintMul: 0, slopeCos: 0 });
  expect([reg.alarm[dodo], reg.drag[dodo], reg.mass[dodo], reg.carriable[dodo], reg.eggChance[dodo]]).toEqual([15, 25, 50, 1, Math.fround(0.13)]);
  const egg = at("core:egg_dodo");
  expect([(reg.defs[egg] as Extract<Def, { type: "prop" }>).mesh, reg.drawSize[egg]]).toEqual(["core:egg_xs", 1]);
  expect([reg.bodyRadius[egg], reg.bodyHeight[egg]].map((v) => Math.round(v! * 100) / 100)).toEqual([0.04, 0.11]);
});

test("the dodo's egg items are joined, and the tames' 88 levels are ready to be", () => {
  expect([defFaults(DODO_EGG), defFaults(DODO_EGG_FERTILE)]).toEqual([[], []]);
  const r = reg;
  const item = r.index.get(DODO_EGG.id)!;
  const fertile = r.index.get(DODO_EGG_FERTILE.id)!;
  expect([r.propItem[r.index.get("core:egg_dodo")!], r.propFertile[r.index.get("core:egg_dodo")!]]).toEqual([item, fertile]);
  // Eight days and thirty minutes, real time.
  expect([r.spoilTicks[item]! / GAME_HOUR_TICKS * 140, r.decomposeTicks[item]! / GAME_HOUR_TICKS * 140].map(Math.round)).toEqual([8 * 86400, 1800]);
  expect([r.stack[item], r.weight[item]]).toEqual([100, 3]);
  // Fertilised, one of a kind that spoils as slowly, and lies until it hatches.
  expect([r.stack[fertile], r.weight[fertile], r.spoilTicks[fertile], r.decomposeTicks[fertile]]).toEqual([1, 3, r.spoilTicks[item], 0]);

  expect(TAME_XP.length).toBe(89);
  expect(TAME_XP[88]).toBe(22213960);
  const levels = CORE_CONTENT.find((d) => d.type === "levels")!;
  expect(compileContent(CORE_CONTENT.map((d): Def => (d === levels ? { ...levels, tame: { xp: TAME_XP } } as Def : d))).errors).toEqual([]);
});

test("a feces item, and melee and fist torpor, compile where named, and are checked", () => {
  const dodo = CORE_CONTENT.find((d) => d.id === "core:dodo")!;
  const survivor = CORE_CONTENT.find((d) => d.id === "core:survivor")!;
  const pick = CORE_CONTENT.find((d) => d.id === "core:pick")!;
  const dung: Def = { type: "item", class: "feces", id: "test:dung", stack: 100 };
  const swap = (pairs: [Def, Def][]): Def[] => [...CORE_CONTENT.map((d) => pairs.find(([from]) => from === d)?.[1] ?? d), dung];
  const pickWeapon = (pick as Extract<Def, { type: "item" }>).weapon!;
  const made = compileContent(swap([
    [dodo, { ...dodo, feces: "test:dung" } as Def],
    [survivor, { ...survivor, fistsTorpor: 1.5 } as Def],
    [pick, { ...pick, weapon: { ...pickWeapon, torpor: 2 } } as Def],
  ]));
  expect(made.errors).toEqual([]);
  const r = made.registry!;
  expect([r.feces[r.index.get("core:dodo")!], r.meleeTorpor[r.index.get("core:survivor")!], r.meleeTorpor[r.index.get("core:pick")!]]).toEqual([r.index.get("test:dung")!, 1.5, 2]);
  expect(compileContent(swap([[dodo, { ...dodo, feces: "core:thatch", eggChance: 2, alarm: -1 } as Def]])).errors).toEqual([
    "core:dodo: alarm must be in (0, 1000], got -1",
    "core:dodo: eggChance must be from 0 to 1",
    'core:dodo: "core:thatch" is not an item/feces',
  ]);
});

// The flyers' contracts (planning/reference/flyers-plan.md, FL0): the fields, codes and state FL1 to FL7 build on, each
// read by nothing until its package builds it.

test("the flyers' codes: a creature's own flight is mode 5 of a body's three bits, take-off and the roll are cues, a carry grabs and lets go, and a tame is told to land", () => {
  expect(MODE_FLYER).toBe(5);
  expect(new Set([MODE_NONE, MODE_WALK, MODE_SWIM, MODE_GHOST, MODE_FLY, MODE_FLYER]).size).toBe(6);
  expect(MODE_FLYER).toBeLessThan(8);
  expect([CUE_TAKEOFF, CUE_ROLL]).toEqual([4, 5]);
  expect(new Set([CUE_NONE, CUE_STARTLE, CUE_LAND, CUE_TORPOR, CUE_TAKEOFF, CUE_ROLL]).size).toBe(6);
  expect([P.CARRY_GRAB, P.CARRY_RELEASE, P.ORDER_LAND]).toEqual([3, 4, 11]);
  // Both counters of a body hold 10 bits, more than ARK's 10 s wait and 7 s between rolls.
  expect(FLIGHT_TICKS_MAX).toBe(1023);
  expect(FLIGHT_TICKS_MAX).toBeGreaterThan(Math.max(...reg.move.map((m) => Math.max(m?.regenWaitTicks ?? 0, m?.rollTicks ?? 0))));
  // A flyer carrying in its feet holds as a survivor holding a creature does.
  expect(HOLD_CARRY).toBe(7);
});

test("a body's flight counters travel with it, and every body today has none", () => {
  const a = new Body();
  a.regenWait = 300;
  a.rollWait = FLIGHT_TICKS_MAX;
  const w = new BitWriter(64);
  P.writeBody(w, a);
  const b = new Body();
  const r = new BitReader(w.bytes());
  P.readBody(r, b);
  expect([r.overflow, b.regenWait, b.rollWait, b.equals(a)]).toEqual([false, 300, FLIGHT_TICKS_MAX, true]);
  const c = new Body();
  c.copy(a);
  expect([c.regenWait, c.rollWait]).toEqual([300, FLIGHT_TICKS_MAX]);
  c.rollWait = 0;
  expect(c.equals(a)).toBe(false);
  // The entity store keeps them for the server, and stores what the step left.
  const ents = new EntityStore({ chunksX: 1, chunksZ: 1 }, 4);
  const e = ents.create(1, 1, 1, 1, 0);
  ents.storeBody(e, a);
  const back = new Body();
  ents.loadBody(e, back);
  expect([back.regenWait, back.rollWait]).toEqual([300, FLIGHT_TICKS_MAX]);
  expect([new Body().regenWait, new Body().rollWait, ents.regenWait[ents.create(1, 2, 1, 2, 0)], ents.rollWait[1]]).toEqual([0, 0, 0, 0]);
});

test("a flyer's pose packs its speed through the air, its bank and its climb in the motion bits, and every other body packs as it did", () => {
  // Every body that does not fly packs exactly as before: speed, direction, stance, swimming and airborne, the look, the action.
  const st = new AnimState();
  for (let k = 0; k < 2000; k++) {
    st.mode = k % 3 === 0 ? MODE_SWIM : k % 3 === 1 ? MODE_WALK : MODE_FLY;
    st.grounded = k % 5 !== 0;
    st.speed = k % 16;
    st.dir = (k * 7) % 16;
    st.stance = k % 3;
    st.pitch = (k % 63) - 31;
    st.setAction(k % 7, (k >> 3) % 8, k * 13);
    const old = (st.speed | (st.dir << 4) | (st.stance << 8) | (st.mode === MODE_SWIM ? 1 << 10 : 0) | (st.grounded ? 0 : 1 << 11) | ((st.pitch & 63) << 12) | (st.action << 18) | ((st.actionStart & 255) << 24)) >>> 0;
    expect(st.pack()).toBe(old);
    const back = new AnimState();
    back.unpack(old);
    expect([back.mode === MODE_FLYER, back.bank, back.climb, back.stance, back.dir]).toEqual([false, 0, CLIMB_LEVEL, st.stance, st.dir]);
  }
  // In flight: 2 m/s steps to 30, the way it travels against level, and how far it faces to the left of its travel.
  const fly = (vx: number, vy: number, vz: number, yaw: number): AnimState => {
    const f = new AnimState();
    f.mode = MODE_FLYER;
    f.setMotion(vx, vz, yaw, 0.3, vy);
    return f;
  };
  const level = fly(0, 0, 19, 0);
  expect([level.speed * FLY_SPEED_STEP, level.bank, level.climb, level.dir]).toEqual([20, 0, CLIMB_LEVEL, 0]);
  expect([fly(0, 6, 10, 0).climb, fly(0, -4, 10, 0).climb, fly(0, -15, 10, 0).climb, fly(0, 0, 0, 0).climb]).toEqual([CLIMB_UP, CLIMB_DOWN, CLIMB_DIVE, CLIMB_LEVEL]);
  expect(fly(0, 0, 40, 0).speed).toBe(SPEED_MAX);
  // Faced 3 steps to the left of where it goes, as when it turns left; to its right; past the most; and at no speed none.
  expect([fly(0, 0, 10, 3 * BANK_STEP).bank, fly(0, 0, 10, -2 * BANK_STEP).bank, fly(0, 0, 10, 20 * BANK_STEP).bank, fly(0, 0, 0, 1).bank]).toEqual([3, -2, BANK_STEPS, 0]);
  // It goes over the wire and back: flying in the stance bits, never grounded, standing, its look and action kept.
  const turning = fly(0, -4, 10, -5 * BANK_STEP);
  turning.setAction(2, 0, 77);
  const word = turning.pack();
  expect((word >>> 8) & 3).toBe(ANIM_FLYING);
  const back = new AnimState();
  back.unpack(word);
  expect([back.mode, back.grounded, back.stance, back.speed, back.bank, back.climb, back.pitch, back.action, back.actionStart]).toEqual([MODE_FLYER, false, STANCE_STAND, turning.speed, -5, CLIMB_DOWN, turning.pitch, 2, 77]);
  // The entity store poses a flyer with its vertical speed.
  const ents = new EntityStore({ chunksX: 1, chunksZ: 1 }, 4);
  const e = ents.create(1, 10, 50, 10, 0);
  ents.mode[e] = MODE_FLYER;
  ents.vy[e] = -15;
  ents.vz[e] = 10;
  ents.pose(e);
  back.unpack(ents.anim[e]!);
  expect([back.mode, back.climb]).toEqual([MODE_FLYER, CLIMB_DIVE]);
});

test("a flyer's clips are named among a rig's, each once, and asked for of a species that flies; a saddled model of one that has a skeleton", () => {
  const flight = ["take_off", "hover", "fly", "fly_fast", "glide", "dive", "attack_air", "barrel_roll", "grab", "carry", "release", "torpor_fall", "death_air"];
  expect(flight.every((c) => (RIG_CLIPS as readonly string[]).includes(c))).toBe(true);
  expect(new Set(RIG_CLIPS).size).toBe(RIG_CLIPS.length);
  const row = classRow("species/creature")!;
  expect([row.slots.flight!.keys, row.slots.flight!.when, row.slots.saddled!.from, row.slots.saddled!.when, row.slots.saddled!.fallback]).toEqual([flight, "fly", "{mesh}/saddled", "skeleton", ["#body"]]);
  const uses = slotsOf(CORE_CONTENT);
  const flyers = ["core:ichthyornis", "core:argentavis", "core:dimorph", "core:griffin", "core:pteranodon", ...wyvernIds].sort();
  expect([...new Set(uses.filter((u) => u.slot === "flight").map((u) => u.owner))].sort()).toEqual(flyers);
  for (const owner of flyers) expect(uses.filter((u) => u.slot === "flight" && u.owner === owner).length).toBe(flight.length);
  const skeletons = CORE_CONTENT.flatMap(d => d.type === "species" && d.class === "creature" && d.skeleton ? [[d.id, d.mesh + "/saddled"]] : []);
  expect(uses.filter(u => u.slot === "saddled").map(u => [u.owner, u.id]).sort()).toEqual(skeletons.sort());
  expect(classRow("item/saddle")!.slots.worn!.from).toBe("{id}/worn");
});

test("flyers have distinct abilities and the Stego defends eggs and bites", () => {
  const ptera = at("core:pteranodon");
  const m = reg.move[ptera]!;
  expect([m.flies, m.flySpeed, m.flySprintMul, reg.tamedMove[ptera]!.flySprintMul, m.accelFly, m.flyTurnRate, m.staminaFly, m.staminaFlySprint, m.staminaRoll, m.staminaGrab, m.regenWaitTicks, m.rollBurst, m.rollTicks]).toEqual([true, 6, 2.75, 3.1625, 12, 728, 11, 200, 90000, 40000, 300, 10, 210]);
  const none = { flies: false, flySpeed: 0, flySprintMul: 0, accelFly: 0, flyTurnRate: 0, staminaFly: 0, staminaFlySprint: 0, staminaRoll: 0, staminaGrab: 0, regenWaitTicks: 0, rollBurst: 0, rollTicks: 0 };
  for (let i = 1; i < reg.defs.length; i++) {
    if (i === ptera) continue;
    const flies = ["core:ichthyornis", "core:dimorph", "core:griffin", "core:argentavis"].includes(reg.ids[i]!) || wyvernIds.has(reg.ids[i]!);
    if (reg.move[i] && !flies) expect([reg.ids[i], reg.move[i]!]).toMatchObject([reg.ids[i], none]);
    // A Tek variant bites and defends its eggs as its base species does; the Tek Anky has a bite of its own.
    const d = reg.defs[i], as = d?.type === "species" ? d.family?.base ?? d.id : reg.ids[i]!;
    expect([reg.ids[i], reg.flies[i] === (flies ? 1 : 0) ? 0 : 1, reg.grabDrag[i], reg.grabReach[i], reg.defendsEgg[i], reg.riderWeight[i], reg.biteStamina[i], reg.rollDamage[i], reg.missileMul[i], reg.biteStructureMul[i]]).toEqual([reg.ids[i], 0, as === "core:argentavis" ? 150 : 0, as === "core:argentavis" ? 5 : 0, ["core:ichthyornis", "core:kentrosaurus", "core:stego", "core:carbonemys", "core:dimorph", "core:deinonychus"].includes(as) ? 1 : 0, 1, as === "core:bronto" ? 24000 :
      as === "core:kentrosaurus" ? 12000 : as === "core:kaprosuchus" ? 5000 : as === "core:ichthyornis" ? 2000 : as === "core:karkinos" ? 8000 :
      as === "core:hyaenodon" ? 3000 : as === "core:giga" ? 13000 : as === "core:iguanodon" ? 5000 :
      as === "core:equus" || as === "core:dimorph" ? 4000 : as === "core:dilophosaur" ? 3000 :
      ["core:gallimimus", "core:direwolf", "core:direbear", "core:dimetrodon"].includes(as) ? 5000 :
      as === "core:carno" ? 6000 : as === "core:deinonychus" || as === "core:basilisk" ? 10000 : as === "core:allosaur" || as === "core:arthropluera" ? 7000 : as === "core:grayzer" ? 18000 : as === "core:carbonemys" || as === "core:baryonyx" ? 6000 : as === "core:basilosaurus" || as === "core:great_white_shark" || wyvernIds.has(as) ? 8000 : ["core:anglerfish", "core:argentavis", "core:castoroides", "core:daeodon", "core:griffin"].includes(as) ? 5000 : ["core:ankylo", "core:stego", "core:rex", "core:spino", "core:brachio", "core:tek_anky", "core:yutyrannus"].includes(as) ? 12000 : 0, 0, 1, 1]);
  }
  // ARK's roll does 50 to what it passes, and a rider weighs 0.85 on it (FL2).
  expect([reg.rollDamage[ptera], reg.riderWeight[ptera]]).toEqual([50, Math.fround(0.85)]);
  const def = CORE_CONTENT.find((d) => d.id === "core:pteranodon")! as SpeciesDef;
  const faults = (more: Partial<SpeciesDef>): string[] => compileContent(CORE_CONTENT.map((d): Def => (d === def ? ({ ...def, ...more } as Def) : d))).errors;
  expect(faults({ fly: { ...def.fly!, speed: 0, wait: 40, roll: { burst: -1, every: 0, damage: -1 } } })).toEqual([
    "core:pteranodon: fly.speed must be above 0 and at most 40, got 0",
    "core:pteranodon: fly.wait must be at least 0 and at most 34.1, got 40",
    "core:pteranodon: fly.roll.burst must be at least 0 and at most 40, got -1",
    "core:pteranodon: fly.roll.every must be above 0 and at most 34.1, got 0",
    "core:pteranodon: fly.roll.damage must be at least 0 and at most 1000000, got -1",
  ]);
  expect(faults({ grab: { drag: 0, reach: 5 }, riderWeight: 2, missiles: -1, tameBonus: { luck: [1, 0] } as SpeciesDef["tameBonus"], tamedHealth: 0 })).toEqual([
    "core:pteranodon: grab needs a drag above 0 and a reach above 0 and at most 100 m",
    "core:pteranodon: riderWeight must be from 0 to 1",
    "core:pteranodon: missiles must not be negative",
    "core:pteranodon: tameBonus.luck must name a stat and be [add >= 0, mult >= 0]",
    "core:pteranodon: tamedHealth must be above 0 and at most 10",
  ]);
});

test("flyer fields: stubs wait, read ones and tame bonuses do not, creatures only", () => {
  const s = FIELDS.species;
  expect(["fly", "grab", "defendsEgg", "riderWeight", "missiles", "structures", "tameBonus", "tamedHealth"].map((k) => [k, s[k]!.waits])).toEqual([
    ["fly", undefined], ["grab", "flyers"], ["defendsEgg", undefined], ["riderWeight", undefined], ["missiles", "flyers"], ["structures", "flyers"], ["tameBonus", undefined], ["tamedHealth", undefined],
  ]);
  // A ridden bite's stamina is spent (FL2).
  expect(s.bite!.stubs).toBeUndefined();
  const survivor = CORE_CONTENT.find((d) => d.id === "core:survivor")!;
  expect(defFaults({ ...survivor, fly: { speed: 1 } } as Def)).toEqual(['core:survivor: class species/survivor may not declare "fly"']);
});


test("tamed ground and water bases compile independently from wild locomotion and reject invalid authored speeds", () => {
  const base = CORE_CONTENT.find(d => d.id === "core:parasaur") as SpeciesDef;
  const make = (more: Partial<SpeciesDef>) => compileContent(CORE_CONTENT.map(d => d.id === base.id ? { ...base, ...more } : d));
  const changed = make({ tamedWalkSpeed: .765, tamedSwimSpeed: 1.35, tamedSprintMul: 2.104 / .765 });
  expect(changed.errors).toEqual([]);
  const kind = changed.registry!.index.get(base.id)!;
  const wild = changed.registry!.move[kind]!, tame = changed.registry!.tamedMove[kind]!;
  expect(wild).toEqual(reg.move[at(base.id)]!);
  expect([tame.walkSpeed, tame.swimSpeed, tame.walkSpeed * tame.sprintMul]).toEqual([.765, 1.35, 2.104]);
  expect(make({ tamedSwimBackSpeed: 1 }).errors.some(e => e.includes("tamedSwimBackSpeed"))).toBe(true);
  const whale = CORE_CONTENT.find(d => d.id === "core:basilosaurus") as SpeciesDef;
  const fastBack = compileContent(CORE_CONTENT.map(d => d.id === whale.id ? { ...whale, tamedSwimBackSpeed: 7 } : d));
  expect(fastBack.errors.some(e => e.includes("tamedSwimBackSpeed"))).toBe(true);
  for (const value of [0, -1, NaN, Infinity, 101]) for (const field of ["tamedWalkSpeed", "tamedSwimSpeed"] as const) {
    expect(make({ [field]: value }).errors.some(e => e.includes(field))).toBe(true);
  }
});

test("a slow walker can sprint above four times its base speed, with bounded finite wild and tame ratios", () => {
  const base = CORE_CONTENT.find(d => d.id === "core:parasaur") as SpeciesDef;
  const make = (more: Partial<SpeciesDef>) => compileContent(CORE_CONTENT.map(d => d.id === base.id ? { ...base, ...more } : d));
  const built = make({ walkSpeed: 1.5, sprintMul: 4.05, tamedWalkSpeed: 1.2, tamedSprintMul: 5.0625 });
  expect(built.errors).toEqual([]);
  const kind = built.registry!.index.get(base.id)!, w = flatWorld(4);
  for (const p of [built.registry!.move[kind]!, built.registry!.tamedMove[kind]!]) {
    const b = new Body(); b.x = b.z = 40; b.grounded = true;
    for (let i = 0; i < 90; i++) stepBody(w, b, 0, 127, 0, 0, BTN_SPRINT, p, TICK_DT);
    expect(b.vz).toBeCloseTo(6.075, 5);
    expect(b.grounded).toBe(true);
  }
  expect(make({ sprintMul: 8, tamedSprintMul: 8 }).errors).toEqual([]);
  for (const field of ["sprintMul", "tamedSprintMul"] as const) for (const value of [0, -.1, 8.001, NaN, Infinity]) {
    expect(make({ [field]: value }).errors.some(e => e.includes(field))).toBe(true);
  }
});
