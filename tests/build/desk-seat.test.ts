// The tek workstation's chair as a player meets it: the box opens and she sits, one at a time, gets up by moving or
// closing it, is stood up when hurt or when the desk goes, types and uses the mouse as her commands do, and is never
// saved inside the desk.

import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { BOX_OPEN, BOX_SELF, CMD_CRAFT_AT, CMD_MOVE, RESULT_BUSY, RESULT_OBSTRUCTED, RESULT_OK } from "../../shared/net/protocol.ts";
import type { StructureDef } from "../../shared/content/defs.ts";
import { STRUCT_PICKUP, STRUCT_SIT, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { builder, setDown } from "../fixtures/beds.ts";
import { DESK_KIND, EXIT, IDLE, MOUSE, TYPE, beside, deskArt, deskAt, offSeat, press, seated, send, until, use } from "../fixtures/desk-seat.ts";
import { Harness } from "../fixtures/net.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
const def = reg.defs[DESK_KIND] as StructureDef, seat = def.seat!;

artTest("she opens the desk, walks to its chair and sits; her hips on the seat and still till she moves, then beside it", () => {
  const made = seated(["ada"]);
  const { h, sessions: [ada], at } = made, e = h.ent(ada!), ents = h.world.ents;
  const ref = deskAt(made, ada!, at.x, at.z + 6);
  const box = h.host.fixtures.ensure(ref);
  expect(use(h, ada!, ref)).toBe(RESULT_OK);
  expect(h.client(ada!)!.open).toBe(box.pid);
  expect(h.host.rest.deskOf(h.client(ada!)!)).toBe(ref);
  expect(until(h, e, IDLE)).toBe(true);
  h.run(500);
  expect(offSeat(h, ref, e)).toBeLessThan(0.01);
  const still = [ents.x[e]!, ents.y[e]!, ents.z[e]!];
  h.run(3000);
  expect([ents.x[e]!, ents.y[e]!, ents.z[e]!]).toEqual(still);
  expect(h.host.rest.seatedAt(h.client(ada!)!)).toBe(ref);
  // Moving gets her up and out beside the chair, on the floor; the box stays open.
  h.pilots[0]!.moveZ = 127;
  h.run(200);
  h.pilots[0]!.moveZ = 0;
  expect(h.host.emotes.playingOf(e)).toBe(EXIT);
  h.run(4000);
  expect(h.host.rest.deskOf(h.client(ada!)!)).toBe(-1);
  expect(h.host.emotes.playingOf(e)).toBe(0);
  expect(beside(h, ref, e)).toBe(true);
  h.host.shutdown();
});

artTest("one sits at a time: the second's box opens and he stays standing; Sit answers that it is taken", () => {
  const made = seated(["ada", "bob"]);
  const { h, sessions: [ada, bob], at } = made, ents = h.world.ents;
  h.say(ada!, "tribe create Desk");
  const ref = deskAt(made, ada!, at.x, at.z + 6);
  h.host.fixtures.ensure(ref).team = 0;
  h.world.structs.chunks[ref >>> 16]!.owner[ref & 65535] = 0;
  expect(use(h, ada!, ref)).toBe(RESULT_OK);
  expect(until(h, h.ent(ada!), IDLE)).toBe(true);
  const box = h.host.fixtures.find(ref)!;
  const b = h.ent(bob!), where = () => [ents.x[b]!, ents.z[b]!];
  expect(use(h, bob!, ref, STRUCT_SIT)).toBe(RESULT_BUSY);
  expect(h.client(bob!)!.open).toBe(box.pid);
  const stood = where();
  h.run(1000);
  expect([where(), h.host.emotes.playingOf(b)]).toEqual([stood, 0]);
  h.host.shutdown();
});

artTest("closing the box gets her up; a blocked way to the chair leaves her standing with the box open", () => {
  const made = seated(["ada"]);
  const { h, sessions: [ada], at } = made, e = h.ent(ada!);
  const ref = deskAt(made, ada!, at.x, at.z + 6);
  const c = h.client(ada!)!;
  expect(use(h, ada!, ref)).toBe(RESULT_OK);
  expect(until(h, e, IDLE)).toBe(true);
  // E again, from the chair, shuts the box, and she gets up.
  expect(press(h, ada!, ref, STRUCT_USE)).toBe(RESULT_OK);
  expect(c.open).toBe(0);
  expect(until(h, e, EXIT, 1000)).toBe(true);
  h.run(4000);
  expect([h.host.rest.deskOf(c), h.host.emotes.playingOf(e), beside(h, ref, e)]).toEqual([-1, 0, true]);
  // Ammo boxes either side of the chair, where one would get up: she may not sit. The box opens all the same.
  const walled = deskAt(made, ada!, at.x + 8, at.z + 6);
  for (const dx of [-1.6, 1.1]) expect(setDown(made, ada!, "piece_ammo_box", at.x + 8 + dx, at.z + 7.4).code).toBe(RESULT_OK);
  expect(use(h, ada!, walled, STRUCT_SIT)).toBe(RESULT_OBSTRUCTED);
  expect(c.open).toBe(h.host.fixtures.find(walled)!.pid);
  h.run(1000);
  expect(h.host.emotes.playingOf(e)).toBe(0);
  h.host.shutdown();
});

artTest("hurt, or the desk taken up, she stands beside where it was at once", () => {
  const made = seated(["ada"]);
  const { h, sessions: [ada], at } = made, e = h.ent(ada!), ents = h.world.ents;
  h.say(ada!, "setting AlwaysAllowStructurePickup True");
  const ref = deskAt(made, ada!, at.x, at.z + 6);
  expect(use(h, ada!, ref)).toBe(RESULT_OK);
  expect(until(h, e, IDLE)).toBe(true);
  const rec = h.host.records.byPid.get(h.client(ada!)!.pid)!;
  h.host.combat.onHarm.emit(rec, 5);
  expect([h.host.emotes.playingOf(e), beside(h, ref, e)]).toEqual([0, true]);
  // Her box is still open; Sit takes her back to the chair.
  h.run(500);
  expect(press(h, ada!, ref, STRUCT_SIT)).toBe(RESULT_OK);
  expect(until(h, e, IDLE)).toBe(true);
  const t = h.world.structs.chunks[ref >>> 16]!, i = ref & 65535, floor = t.y[i]! - def.half[1];
  // She takes it up from where she sits.
  expect([press(h, ada!, ref, STRUCT_PICKUP), t.kind[i]]).toEqual([RESULT_OK, 0]);
  expect(h.host.emotes.playingOf(e)).toBe(0);
  expect(h.host.rest.deskOf(h.client(ada!)!)).toBe(-1);
  expect(Math.abs(ents.y[e]! - floor)).toBeLessThan(0.05);
  expect(Math.hypot(ents.x[e]! - t.x[i]!, ents.z[e]! - t.z[i]!)).toBeGreaterThan(0.7);
  h.host.shutdown();
});

artTest("from the chair she crafts at the desk and moves its things: her hands type, then take the mouse, then rest", () => {
  const made = seated(["ada"]);
  const { h, sessions: [ada], at } = made, e = h.ent(ada!), ents = h.world.ents;
  const ref = deskAt(made, ada!, at.x, at.z + 6);
  const box = h.host.fixtures.ensure(ref);
  h.host.items.mint(box, id("flint"), 4);
  h.host.items.mint(box, id("stone"), 4);
  const me = h.host.records.byPid.get(h.client(ada!)!.pid)!;
  me.engrams.push(h.reg.defs.findIndex((d) => d?.type === "engram" && d.item === "core:sparkpowder"));
  expect(use(h, ada!, ref)).toBe(RESULT_OK);
  expect(until(h, e, IDLE)).toBe(true);
  h.run(1500);
  const still = [ents.x[e]!, ents.y[e]!, ents.z[e]!];
  // Crafting is typed at once.
  expect(send(h, ada!, CMD_CRAFT_AT, (w) => (w.u16(id("sparkpowder")), w.u8(1)))).toBe(RESULT_OK);
  expect(h.host.emotes.playingOf(e)).toBe(TYPE);
  const typed = h.world.tick;
  // Moving a thing is the mouse's, but only once the typing has gone on a second.
  const flint = box.inv!.item.indexOf(id("flint"));
  expect(send(h, ada!, CMD_MOVE, (w) => (w.bits(BOX_OPEN, 1), w.varint(flint), w.bits(BOX_SELF, 1), w.varint(ada!.inventory!.hotbar + 8), w.u16(0), w.u16(id("flint"))))).toBe(RESULT_OK);
  const moved = h.world.tick;
  expect(h.host.emotes.playingOf(e)).toBe(TYPE);
  expect(until(h, e, MOUSE, 1500)).toBe(true);
  expect(h.world.tick - typed).toBeGreaterThanOrEqual(30);
  const moused = h.world.tick;
  // Two seconds without a command, and the mouse kept a second, the hands rest again.
  expect(until(h, e, IDLE, 3000)).toBe(true);
  expect([h.world.tick - moved >= 55, h.world.tick - moused >= 30]).toEqual([true, true]);
  // Made from the chair: the sparkpowder lies in the desk, and she never left her seat.
  h.run(1500);
  expect(box.inv!.total(id("sparkpowder"))).toBe(2);
  expect([ents.x[e]!, ents.y[e]!, ents.z[e]!, h.client(ada!)!.open]).toEqual([...still, box.pid]);
  h.host.shutdown();
});

artTest("leaving while seated, or the server stopping, she comes back on her feet beside the desk, not in it", () => {
  const dir = mkdtempSync(joinPath(tmpdir(), "snark-desk-"));
  const dbPath = joinPath(dir, "world.db");
  try {
    const made = builder(["ada"], 40, 40, { ...deskArt, dbPath });
    let { h } = made;
    const { at } = made;
    const ada = made.sessions[0]!;
    const ref = deskAt(made, ada, at.x, at.z + 6);
    expect(use(h, ada, ref)).toBe(RESULT_OK);
    expect(until(h, h.ent(ada), IDLE)).toBe(true);
    h.ends[0]!.close();
    h.run(300);
    let again = h.join("ada");
    h.run(600);
    let e = h.ent(again);
    expect([h.host.emotes.playingOf(e), h.host.rest.deskOf(h.client(again)!), beside(h, ref, e)]).toEqual([0, -1, true]);
    // Seated again, the server stops and starts: she is beside the desk.
    h.say(again, "enablecheats");
    expect(use(h, again, ref)).toBe(RESULT_OK);
    expect(until(h, e, IDLE)).toBe(true);
    // Saved while she sits, her record has her where she stands up.
    const rec = h.host.records.byPid.get(h.client(again)!.pid)!, t = h.world.structs.chunks[ref >>> 16]!, i = ref & 65535;
    h.host.persistence!.capture(rec, e);
    expect([Math.abs(rec.x - t.x[i]! - seat.at[0]) > seat.side, rec.z - t.z[i]! > def.half[2] - 0.6]).toEqual([true, true]);
    h.host.shutdown();
    h = new Harness({}, 1, 60, { ...deskArt, dev: true, dbPath, config: h.host.rules });
    again = h.join("ada");
    h.run(600);
    e = h.ent(again);
    expect([h.host.emotes.playingOf(e), beside(h, ref, e)]).toEqual([0, true]);
    h.host.shutdown();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

artTest("led, as Sir. EE is, the desk opens and he stays standing, his next walk not refused; to Sit still seats him", () => {
  const made = seated(["ada"]);
  const { h, sessions: [ada], at } = made, c = h.client(ada!)!, e = h.ent(ada!);
  const ref = deskAt(made, ada!, at.x, at.z + 6);
  const box = h.host.fixtures.ensure(ref);
  expect(h.host.led.take(c)).toBe("");
  expect(use(h, ada!, ref)).toBe(RESULT_OK);
  expect(c.open).toBe(box.pid);
  expect(h.host.rest.deskOf(c)).toBe(-1);
  h.run(1000);
  expect(h.host.emotes.playingOf(e)).toBe(0);
  expect(h.host.led.refuse(c)).toBe("");
  // Asked for, the chair is his.
  expect(use(h, ada!, ref, STRUCT_SIT)).toBe(RESULT_OK);
  expect(h.host.rest.deskOf(c)).toBe(ref);
  h.host.shutdown();
});
