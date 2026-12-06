import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClientSession } from "../../client/core/session.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { EVENT_GAINED, EVENT_GATHER_NOTICE, EVENT_STRIKE, GATHER_BROKE, GATHER_EMPTY, GATHER_FULL, S_EVENT } from "../../shared/net/protocol.ts";
import { SWING_TICKS } from "../../shared/sim/weapon.ts";
import { WorldStore } from "../../server/persist/store.ts";
import { CMD_CRAFT, CMD_LEARN, CMD_REPAIR, CMD_SPEND, RESULT_DENIED, RESULT_INVALID, RESULT_OK, RESULT_SHORT } from "../../shared/net/protocol.ts";
import { BTN_USE } from "../../shared/sim/character.ts";
import { STAT_NAMES } from "../../shared/sim/genome.ts";
import { GAME_HOUR_TICKS } from "../../shared/sim/lazy.ts";
import { nodesOf, standFacing, swing as holdSwing, takeInHand } from "../fixtures/gather.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import type { NodeDef } from "../../shared/content/defs.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { NODES_TOLD } from "../../server/harvest.ts";
import { TIERS } from "../../client/core/assets/tiers.ts";
import { chunkCx } from "../../shared/coords.ts";
import * as kit from "../kit/kit.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-harvest-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// A node grows back an hour after it is used up. Here the server's rule makes that a twentieth of an hour.
const QUICK = 0.05;
const FAST = loadConfig({ gus: `[ServerSettings]\nResourcesRespawnPeriodMultiplier=${QUICK}`, game: "" }).rules;
const REGROW = Math.round((coreRegistry().defs[coreRegistry().index.get("core:tree")!] as NodeDef).respawnHours * GAME_HOUR_TICKS * QUICK);

function setup(host = {}, name = "ada") {
  const h = new Harness({}, 1, 30, { dev: true, config: FAST, ...host });
  const s = h.join(name, { latencyMs: 30 });
  h.run(500);
  expect(h.say(s, "enablecheats")).toEqual(["cheats enabled"]);
  const rec = h.host.records.byPid.get(h.client(s)!.pid)!;
  const id = (item: string) => h.reg.index.get(item)!;
  const have = (item: string) => h.host.items.inv(rec).total(id(item));
  return { h, s, rec, id, have, pilot: h.pilots[0]!, ents: h.world.ents, items: h.host.items, harvest: h.host.harvest! };
}
const SPEED = STAT_NAMES.indexOf("speed");
const learn = (s: ClientSession, engram: number) => s.command(CMD_LEARN, (w) => w.u16(engram));
const craft = (s: ClientSession, item: number, count = 1) => s.command(CMD_CRAFT, (w) => (w.u16(item), w.u8(count)));

test("a tree is gathered by hand until it is used up, leaves its stump for everyone, and grows back when nobody is near", () => {
  const { h, s, have, pilot, harvest, rec } = setup();
  const tree = nodesOf(h, "core:tree", 256, 256).find((t) => standFacing(h, s, pilot, t));
  const table = () => harvest.field.store.chunks[tree!.chunk]!;
  expect([table().kind[tree!.index], harvest.field.standing(tree!.chunk, tree!.index)]).toEqual([tree!.form, h.reg.index.get("core:tree")!]);
  expect(table().hp[tree!.index]).toBe(12);
  expect(s.world!.nodes!.chunks[tree!.chunk]!.kind[tree!.index]).toBe(table().kind[tree!.index]!); // the client has the same tree

  // Three seconds of holding the button is six swings, half a second apart.
  holdSwing(h, pilot, 6, SWING_TICKS);
  expect(harvest.hits).toBe(6);
  expect(table().hp[tree!.index]).toBe(6);
  expect(have("core:thatch")).toBeGreaterThanOrEqual(12);
  expect(have("core:thatch")).toBeLessThanOrEqual(24);
  expect(have("core:wood")).toBeLessThanOrEqual(6); // by hand, at most one a hit
  expect(rec.xp).toBe(6);
  expect(s.inventory!.total(h.reg.index.get("core:thatch")!)).toBe(have("core:thatch"));
  expect(s.progress.xp).toBe(6);
  expect(s.progress.level).toBe(2);

  // Six more hits and it is used up. Its stump stands for everyone, and the client walks against it as the server does.
  holdSwing(h, pilot, 7, SWING_TICKS); // the seventh meets the stump, which gives nothing
  const forms = harvest.field.forms;
  const stump = forms.left[tree!.form]!;
  expect(harvest.hits).toBe(12);
  expect([table().kind[tree!.index], s.world!.nodes!.chunks[tree!.chunk]!.kind[tree!.index], harvest.field.standing(tree!.chunk, tree!.index), s.nodeField!.standing(tree!.chunk, tree!.index)]).toEqual([stump, stump, 0, 0]);
  expect([forms.mesh[tree!.form]!.startsWith("core:tree_"), forms.mesh[stump], forms.size[stump]]).toEqual([true, `${forms.mesh[tree!.form]}_depleted`, forms.size[tree!.form]]);
  expect(harvest.goneCount).toBe(1);
  // A body cannot stand in the stump, as one could where a tree that left nothing had been.
  const p = h.reg.move[h.reg.index.get("core:survivor")!]!;
  expect(capsuleFree(h.world, tree!.x, h.world.hf.heightAt(tree!.x, tree!.z), tree!.z, p.radius, p.height)).toBe(false);
  const corrections = s.stats.corrections;
  pilot.pitch = 0;
  pilot.moveZ = 1;
  h.run(1500);
  pilot.moveZ = 0;
  h.run(300);
  const e = h.ent(s);
  expect(capsuleFree(h.world, h.world.ents.x[e]!, h.world.ents.y[e]!, h.world.ents.z[e]!, p.radius, p.height)).toBe(true);
  expect(s.stats.corrections).toBe(corrections);
  const bo = h.join("bo");
  h.run(500);
  expect(bo.world!.nodes!.chunks[tree!.chunk]!.kind[tree!.index]).toBe(stump);

  // It grows back when its time is up, but not while someone stands by it.
  h.say(s, `tp ${tree!.x.toFixed(2)} ${(tree!.z + 3).toFixed(2)}`);
  const due = h.world.tick + REGROW;
  while (h.world.tick < due + 60) h.server.tick();
  expect(table().kind[tree!.index]).toBe(stump);
  h.say(s, "tp 256 240");
  h.say(bo, "enablecheats");
  h.say(bo, "tp 256 244");
  while (h.world.tick < due + 60 * 30 + 120) h.server.tick();
  h.run(500);
  expect(harvest.goneCount).toBe(0);
  expect(h.host.items.audit()).toEqual([]);
  h.say(s, `tp ${tree!.x.toFixed(2)} ${(tree!.z + 3).toFixed(2)}`);
  h.run(500);
  expect([table().kind[tree!.index], harvest.field.standing(tree!.chunk, tree!.index)]).toEqual([tree!.form, h.reg.index.get("core:tree")!]);
  expect(table().hp[tree!.index]).toBe(12);
  expect(s.world!.nodes!.chunks[tree!.chunk]!.kind[tree!.index]).toBe(table().kind[tree!.index]!);
});

test("a tree used up and grown back is told past the largest near field a tier holds: to watchers 4 and 5 chunks off, and to one who joins 5 off after", () => {
  const { h, s, pilot, harvest } = setup();
  expect(NODES_TOLD).toBeGreaterThan(Math.max(...TIERS.map((t) => t.nodes.chunks)));
  // A tree in the map's first column of chunks, and land east of it as far as the map's 8 chunks go.
  const tree = nodesOf(h, "core:tree", 0, 224).find((t) => chunkCx(h.world.dims, t.chunk) === 0 && standFacing(h, s, pilot, t))!;
  const kind = h.reg.index.get("core:tree")!;
  const stump = harvest.field.forms.left[tree.form]!;
  // Each watcher's near field holds as many chunks round its own as it stands off, as high's and ultra's do.
  const watch = (name: string, chunks: number): ClientSession => {
    const w = h.join(name);
    w.holdNodes(chunks);
    h.run(500);
    h.say(w, "enablecheats");
    h.say(w, `tp ${chunks * 64 + 2} ${tree.z.toFixed(2)}`);
    return w;
  };
  const watchers = [watch("bo", 4), watch("cy", 5)];
  const seen = (w: ClientSession) => [w.nodeField!.standing(tree.chunk, tree.index), w.world!.nodes!.chunks[tree.chunk]!.kind[tree.index]];
  expect(watchers.map((w) => chunkCx(h.world.dims, h.client(w)!.chunk))).toEqual([4, 5]);
  expect(watchers.map(seen)).toEqual([[kind, tree.form], [kind, tree.form]]);

  // Ada, standing by it, uses it up and goes.
  while (harvest.field.standing(tree.chunk, tree.index) !== 0) harvest.strike(h.client(s)!, tree.chunk, tree.index);
  h.say(s, "tp 256 256");
  expect(watchers.map(seen)).toEqual([[0, stump], [0, stump]]);

  // One who joins 5 chunks off is told at once.
  const saved = h.server.sessions.savedPosition;
  h.server.sessions.savedPosition = (name) => (name === "dee" ? { x: 5 * 64 + 10, y: h.world.hf.heightAt(5 * 64 + 10, tree.z), z: tree.z, yaw: 0 } : (saved?.(name) ?? null));
  const dee = h.join("dee");
  dee.holdNodes(5);
  h.run(500);
  watchers.push(dee);
  expect(watchers.map(seen)).toEqual([[0, stump], [0, stump], [0, stump]]);

  // Nobody is near it, so it grows back when its time is up, and all three are told.
  const due = harvest.regrowsAt(tree.chunk, tree.index);
  while (h.world.tick < due + 30) h.server.tick();
  h.run(300);
  expect(harvest.goneCount).toBe(0);
  expect(watchers.map(seen)).toEqual([[kind, tree.form], [kind, tree.form], [kind, tree.form]]);
});

test("a refused swing rustles a plant and sickles reap extra fiber", () => {
  const { h, s, pilot, have, harvest, items, rec, id } = setup();
  const c = h.client(s)!;
  const strikes: [health: number, refused: boolean, picked: boolean][] = [];
  const gained: [item: number, n: number][] = [], notices: number[] = [];
  const send = c.conn.send.bind(c.conn);
  c.conn.send = (channel, data) => {
    const r = new BitReader(data);
    if (r.u8() === S_EVENT) {
      const event = r.u8();
      if (event === EVENT_STRIKE) {
        r.u32();
        if (r.varint()) {
          r.f32(); r.f32(); r.f32();
          strikes.push([r.u8(), r.bool(), r.bool()]);
        }
      } else if (event === EVENT_GAINED) gained.push([r.varint(), r.varint()]);
      else if (event === EVENT_GATHER_NOTICE) {
        const reason = r.u8();
        notices.push(reason);
        if (reason === GATHER_BROKE) expect(r.varint()).toBe(id("core:sickle_stone"));
      }
    }
    send(channel, data);
  };
  const bush = nodesOf(h, "core:bush", 256, 256).find((b) => standFacing(h, s, pilot, b, 1.4))!;
  const swing = () => holdSwing(h, pilot, 1, SWING_TICKS);
  swing();
  expect(strikes).toEqual([[255, true, false]]);
  expect(gained).toEqual([]);
  expect(harvest.hits).toBe(0);
  for (const [name, power] of [["sickle_stone", 3], ["sickle", 5]] as const) {
    h.say(s, `give ${name}`);
    const slot = takeInHand(h, s, id(`core:${name}`), power === 3 ? 0 : 1);
    if (power === 3) items.setDur(rec, slot, 1);
    const fiber = have("core:fiber"), berry = have("core:berry");
    gained.length = 0;
    swing();
    const extra = have("core:fiber") - fiber;
    expect(extra).toBeGreaterThanOrEqual(2 * power);
    expect(extra % power).toBe(0);
    expect(have("core:berry") - berry).toBeLessThanOrEqual(6);
    expect(gained).toContainEqual([id("core:fiber"), extra]);
    expect(strikes.at(-1)).toEqual([power === 3 ? 191 : 128, false, false]);
  }
  expect(notices).toEqual([GATHER_BROKE]);
  harvest.field.store.chunks[bush.chunk]!.hp[bush.index] = 1;
  const pick = () => {
    pilot.buttons = BTN_USE;
    h.run(120);
    pilot.buttons = 0;
    h.run(180);
  };
  pick();
  expect(strikes.at(-1)).toEqual([0, false, true]);
  pick();
  expect(notices).toEqual([GATHER_BROKE, GATHER_EMPTY]);
  gained.length = 0;
  const fiber = id("core:fiber");
  items.harvest(rec, fiber, 2);
  items.harvest(rec, fiber, 3);
  h.run(100);
  expect(gained).toEqual([[fiber, 5]]);
  h.host.shutdown();
});

test("a full bag drops the harvest at the owner's feet and reports it once", () => {
  const { h, s, id, items, rec, pilot } = setup();
  const c = h.client(s)!, inv = items.inv(rec);
  const bush = nodesOf(h, "core:bush", 256, 256).find((b) => standFacing(h, s, pilot, b, 1.4));
  expect(bush).toBeDefined();
  const fiber = id("core:fiber"), berry = id("core:berry");
  items.mint(rec, fiber, items.table.stack[fiber]! - 1);
  items.mint(rec, id("core:waterskin"), inv.bag);
  const start = inv.total(fiber), marks: number[] = [];
  const send = c.conn.send.bind(c.conn);
  c.conn.send = (ch, data) => {
    const r = new BitReader(data);
    if (r.u8() === S_EVENT && r.u8() === EVENT_GATHER_NOTICE) marks.push(r.u8());
    send(ch, data);
  };
  pilot.buttons = BTN_USE;
  h.run(200);
  pilot.buttons = 0;
  const bags = [...h.host.records.byPid.values()].filter((r) => r.kind === id("core:bag"));
  expect(bags).toHaveLength(1);
  const bag = bags[0]!, ents = h.world.ents;
  expect([bag.x, bag.z]).toEqual([ents.x[c.ent], ents.z[c.ent]]);
  expect(inv.total(fiber) - start).toBe(1);
  expect(bag.inv!.total(fiber)).toBeGreaterThanOrEqual(1);
  expect(bag.inv!.total(berry)).toBeGreaterThanOrEqual(3);
  expect(items.minted[fiber]! - start).toBe(bag.inv!.total(fiber) + 1);
  expect(marks).toEqual([GATHER_FULL]);
  const large = items.table.stack[fiber]! * bag.inv!.bag * 5;
  expect(items.harvest(rec, fiber, large)).toEqual({ got: 0, bagged: large });
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("hatchets keep the hand's thatch roll and multiply wood", () => {
  function fell(axe: boolean) {
    const { h, s, have, pilot, id } = setup();
    if (axe) {
      h.say(s, "give hatchet");
      takeInHand(h, s, id("core:hatchet"));
    }
    const tree = nodesOf(h, "core:tree", 256, 256).find((b) => standFacing(h, s, pilot, b));
    expect(tree).toBeDefined();
    holdSwing(h, pilot, 1, SWING_TICKS);
    const result = { thatch: have("core:thatch"), wood: have("core:wood") };
    h.host.shutdown();
    return result;
  }
  const fist = fell(false), axe = fell(true);
  expect(axe.thatch).toBe(fist.thatch);
  expect(axe.wood).toBeGreaterThan(fist.wood);
});

test("a pick gets three times the stone and flint besides, wears with each hit, and breaks; a bush is picked, not struck", () => {
  const { h, s, have, pilot, harvest, rec, items, id } = setup();
  const swing = (n: number): void => holdSwing(h, pilot, n, SWING_TICKS);
  const rocks = nodesOf(h, "core:rock", 256, 256);
  const rock = rocks.find((r) => standFacing(h, s, pilot, r, 1.9))!;
  swing(3);
  const byHand = have("core:stone");
  expect(byHand).toBeGreaterThanOrEqual(3);
  expect(byHand).toBeLessThanOrEqual(6);
  expect(have("core:flint")).toBe(0); // flint needs a tool

  // A pick in the bag does nothing. It works from the hand.
  h.say(s, "give pick");
  swing(1);
  expect(have("core:flint")).toBe(0);
  expect(items.inv(rec).dur[items.inv(rec).item.indexOf(id("core:pick"))]).toBe(60);
  const slot = takeInHand(h, s, id("core:pick"));
  expect(slot).toBe(items.inv(rec).hotbar);
  expect(rec.held).toBe(0);
  items.inv(rec).setDur(slot, 4);
  const withPick = have("core:stone");
  swing(3);
  expect(have("core:stone") - withPick).toBeGreaterThanOrEqual(9);
  expect(have("core:flint")).toBeGreaterThanOrEqual(9);
  expect(items.inv(rec).dur[slot]).toBe(1);
  expect(s.inventory!.dur[slot]).toBe(1); // the client sees the wear
  swing(1);
  // A broken pick stays in the slot, is not burned, and gathers no more than a bare hand.
  expect(have("core:pick")).toBe(1);
  expect(items.inv(rec).dur[slot]).toBe(0);
  expect(items.burned[id("core:pick")]).toBe(0);
  const flint = have("core:flint");
  const before = have("core:stone");
  swing(1);
  expect(have("core:stone") - before).toBeLessThanOrEqual(2);
  expect(have("core:flint")).toBe(flint);
  expect(items.inv(rec).dur[slot]).toBe(0);
  expect(harvest.hits).toBe(9);
  // A repair takes half of what the pick is made of (one stone, one wood, ten thatch), rounded up, and restores full durability.
  const codes: number[] = [];
  s.onResult = (_seq, code) => codes.push(code);
  const repair = (): number => {
    codes.length = 0;
    s.command(CMD_REPAIR, (w) => w.varint(slot));
    h.run(200);
    return codes[0]!;
  };
  expect(repair()).toBe(RESULT_SHORT); // no wood, no thatch
  h.say(s, "give wood 3");
  h.say(s, "give thatch 8");
  const stone = have("core:stone");
  expect(repair()).toBe(RESULT_OK);
  expect(items.inv(rec).dur[slot]).toBe(60);
  expect([stone - have("core:stone"), have("core:wood"), have("core:thatch")]).toEqual([1, 2, 3]);
  expect(repair()).toBe(RESULT_INVALID); // nothing to mend
  expect(items.audit()).toEqual([]);
  swing(1);
  expect(have("core:flint")).toBeGreaterThan(flint);
  expect(harvest.hits).toBe(10);

  // Far from anything, swinging does nothing.
  h.say(s, "tp 256 240");
  swing(4);
  expect(harvest.hits).toBe(10);
  // 6 m from a rock, looking straight at it, is out of reach.
  expect(standFacing(h, s, pilot, nodesOf(h, "core:rock", rock.x + 30, rock.z)[0]!, 6)).toBe(true);
  swing(3);
  expect(harvest.hits).toBe(10);

  const bush = nodesOf(h, "core:bush", 256, 256).find((b) => standFacing(h, s, pilot, b, 1.4))!;
  swing(3);
  expect(have("core:berry")).toBe(0);
  for (let i = 0; i < 4; i++) {
    pilot.buttons = BTN_USE;
    h.run(100);
    pilot.buttons = 0;
    h.run(200);
  }
  expect(have("core:berry")).toBeGreaterThanOrEqual(12);
  expect(have("core:fiber")).toBeGreaterThanOrEqual(8);
  // Four picks and it is stripped.
  expect([harvest.field.store.chunks[bush.chunk]!.kind[bush.index], harvest.field.standing(bush.chunk, bush.index)]).toEqual([harvest.field.forms.left[bush.form], 0]);
  expect(items.audit()).toEqual([]);
});

test("touched nodes are saved and nothing else about nodes is", () => {
  const db = join(dir, "nodes.db");
  const { h, s, pilot, harvest } = setup({ dbPath: db });
  const trees = nodesOf(h, "core:tree", 256, 256)
    .slice(0, 12)
    .filter((t) => standFacing(h, s, pilot, t));
  const [a, b] = trees;
  standFacing(h, s, pilot, a!);
  holdSwing(h, pilot, 5, SWING_TICKS);
  standFacing(h, s, pilot, b!);
  holdSwing(h, pilot, 13, SWING_TICKS);
  expect(harvest.goneCount).toBe(1);
  h.host.shutdown();

  // The save holds only the two touched nodes, out of thousands on the map.
  const store = new WorldStore(db, h.reg);
  const blobs = store.loadBlobs(harvest.tag);
  expect(blobs.length).toBeLessThanOrEqual(2);
  expect(blobs.reduce((n, row) => n + row.data.length, 0)).toBeLessThan(40);
  store.close();

  // After a restart the standing tree keeps its damage, and the felled one stays down and keeps its regrow time.
  const db2 = join(dir, "nodes2.db");
  const w = setup({ dbPath: db2 });
  standFacing(w.h, w.s, w.pilot, a!);
  holdSwing(w.h, w.pilot, 5, SWING_TICKS);
  standFacing(w.h, w.s, w.pilot, b!);
  holdSwing(w.h, w.pilot, 13, SWING_TICKS);
  const felledAt = w.h.world.tick;
  w.h.host.shutdown();
  const h2 = new Harness({}, 1, 30, { dbPath: db2, dev: true, config: FAST });
  const s2 = h2.join("ada");
  h2.run(500);
  const store2 = h2.host.harvest!.field.store;
  expect(store2.chunks[a!.chunk]!.hp[a!.index]).toBe(7);
  const stump = h2.host.harvest!.field.forms.left[b!.form];
  expect([store2.chunks[b!.chunk]!.kind[b!.index], s2.world!.nodes!.chunks[b!.chunk]!.kind[b!.index]]).toEqual([stump, stump]);
  expect(h2.host.harvest!.goneCount).toBe(1);
  h2.say(s2, "enablecheats");
  h2.say(s2, "tp 256 240");
  while (h2.world.tick < felledAt + REGROW + 30) h2.server.tick();
  expect(h2.host.harvest!.goneCount).toBe(0);
  h2.host.shutdown();
});

test("experience earns levels, levels earn points, points buy stats and engrams, and engrams allow crafting", () => {
  const { h, s, rec, id, have, ents, items } = setup();
  const e = h.ent(s);
  const prog = h.host.progression;
  const codes: number[] = [];
  s.onResult = (_seq, code) => codes.push(code);
  const pick = id("core:engram-pick");
  const hatchet = id("core:engram-hatchet");
  const makePick = id("core:pick");
  const send = (f: () => void): number => {
    codes.length = 0;
    f();
    h.run(200);
    return codes[0]!;
  };

  expect([prog.levelOf(0), prog.levelOf(4.9), prog.levelOf(5), prog.levelOf(39), prog.levelOf(40), prog.levelOf(1e9)]).toEqual([1, 1, 2, 3, 4, 105]);
  expect(send(() => s.command(CMD_SPEND, (w) => w.u8(SPEED)))).toBe(RESULT_SHORT);
  expect(send(() => learn(s, hatchet))).toBe(RESULT_SHORT);
  expect(send(() => craft(s, makePick))).toBe(RESULT_DENIED);
  expect(send(() => learn(s, id("core:stone")))).toBe(RESULT_INVALID); // not an engram
  // The pick engram is free at level 1.
  expect(send(() => learn(s, pick))).toBe(RESULT_OK);
  expect(send(() => learn(s, pick))).toBe(RESULT_INVALID);
  expect(send(() => craft(s, makePick))).toBe(RESULT_SHORT);
  expect(s.progress.engrams).toEqual([pick]);

  expect(h.say(s, "addxp 20")[0]).toBe("level 3, 20 experience, 2 stat points and 16 engram points to spend");
  expect(s.progress.level).toBe(3);
  expect([s.progress.statPoints, s.progress.engramPoints]).toEqual([2, 16]);
  expect(ents.level[e]).toBe(3); // what others see
  expect(send(() => s.command(CMD_SPEND, (w) => w.u8(SPEED)))).toBe(RESULT_OK);
  expect(send(() => s.command(CMD_SPEND, (w) => w.u8(SPEED)))).toBe(RESULT_OK);
  expect(send(() => s.command(CMD_SPEND, (w) => w.u8(SPEED)))).toBe(RESULT_SHORT);
  expect(send(() => s.command(CMD_SPEND, (w) => w.u8(200)))).toBe(RESULT_INVALID);
  expect(ents.speedQ[e]).toBe(1030); // 1.5% a point
  expect(s.own.speedQ).toBe(1030);
  expect(send(() => learn(s, hatchet))).toBe(RESULT_OK);
  expect(s.progress.engramPoints).toBe(13);

  // Each pick's ingredients go when it is started, and the pick appears two seconds later.
  h.say(s, "give stone 3");
  h.say(s, "give wood 2");
  h.say(s, "give thatch 30");
  expect(send(() => craft(s, makePick, 3))).toBe(RESULT_OK);
  expect([have("core:stone"), have("core:wood"), have("core:thatch"), have("core:pick")]).toEqual([2, 1, 20, 0]);
  expect(s.progress.jobs.length).toBe(1);
  h.run(2000);
  expect(have("core:pick")).toBe(1);
  expect(have("core:thatch")).toBe(10); // the second is under way
  h.run(2200);
  // The third had no wood, so the job ended and took nothing for it.
  expect([have("core:stone"), have("core:wood"), have("core:thatch"), have("core:pick")]).toEqual([1, 0, 10, 2]);
  expect(rec.jobs.length).toBe(0);
  expect(s.progress.jobs.length).toBe(0);
  expect(rec.xp).toBeCloseTo(23.2, 6);
  expect(items.inv(rec).dur[items.inv(rec).item.indexOf(id("core:pick"))]).toBe(60); // crafted at full durability
  expect(items.audit()).toEqual([]);
  expect(send(() => craft(s, makePick, 0))).toBe(RESULT_INVALID);
  expect(send(() => craft(s, id("core:stone")))).toBe(RESULT_INVALID);
});

test("crafting starter tools gives ARK's XP and shares half with a nearby tribemate", () => {
  const { h, ada, me, at } = kit.camp({
    tribe: "Crew", level: 2, items: { wood: 11, flint: 4, stone: 2, thatch: 20, fiber: 12 },
  });
  const bob = kit.survivor(h, "bob", { tribe: "Crew", at: { x: at.x + 3, z: at.z } });
  const mate = kit.record(h, bob);
  for (const [name, xp] of [["torch", 1.2], ["pick", 1.6], ["hatchet", 1.6], ["spear", 2.4]] as const) {
    const was = me.xp, shared = mate.xp;
    expect(kit.send(h, ada, CMD_LEARN, (w) => w.u16(kit.id(`engram-${name}`)))).toBe(RESULT_OK);
    expect(kit.send(h, ada, CMD_CRAFT, (w) => (w.u16(kit.id(name)), w.u8(1)))).toBe(RESULT_OK);
    expect(kit.until(h, () => kit.count(h, ada, name) === 1, 10)).toBe(true);
    expect(me.xp - was).toBeCloseTo(xp, 6);
    expect(mate.xp - shared).toBeCloseTo(xp / 2, 6);
  }
});

test("a crafting job goes on across a restart, and waits when there is no room for what it makes", () => {
  const db = join(dir, "jobs.db");
  const { h, s, rec, id, have, items } = setup({ dbPath: db });
  learn(s, id("core:engram-pick"));
  h.say(s, "give stone 2");
  h.say(s, "give wood 2");
  h.say(s, "give thatch 20");
  craft(s, id("core:pick"), 2);
  h.run(1000);
  expect(have("core:pick")).toBe(0);
  const doneAt = rec.jobs[0]!.doneAt;
  h.host.shutdown();

  const h2 = new Harness({}, 1, 30, { dbPath: db, dev: true });
  const rec2 = h2.host.records.byPid.get(rec.pid)!;
  expect(rec2.jobs).toEqual([{ item: id("core:pick"), left: 2, doneAt }]);
  expect(rec2.engrams).toEqual([id("core:engram-pick")]);
  // Fill every free slot, so the pick has nowhere to go.
  const inv = h2.host.items.inv(rec2);
  const skin = id("core:waterskin");
  h2.host.items.mint(rec2, skin, inv.cap);
  expect(inv.used()).toBe(inv.bag); // the bag is full, and crafted items do not go to hotbar or armor slots
  while (h2.world.tick < doneAt + 90) h2.server.tick();
  expect(inv.total(id("core:pick"))).toBe(0);
  expect(rec2.jobs[0]!.left).toBe(2); // still waiting, nothing lost
  h2.host.items.burn(rec2, inv.item.indexOf(skin), 1);
  while (h2.world.tick < doneAt + 90 + 31) h2.server.tick();
  expect(inv.total(id("core:pick"))).toBe(1);
  h2.host.items.burn(rec2, inv.item.indexOf(skin), 1);
  while (h2.world.tick < doneAt + 300) h2.server.tick();
  expect(inv.total(id("core:pick"))).toBe(2);
  expect(rec2.jobs.length).toBe(0);
  expect(h2.host.items.audit()).toEqual([]);
  h2.host.shutdown();
  void items;
});
