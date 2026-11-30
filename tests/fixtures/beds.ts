import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import type { ClientSession } from "../../client/core/session.ts";
import { NO_TARGET } from "../../server/build.ts";
import type { HostOptions } from "../../server/host.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { writeNew, writeRest } from "../../shared/net/place.ts";
import { BOX_SELF, CMD_MOVE, CMD_PLACE, CMD_SELECT, CMD_STRUCT, RESULT_OK, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { STRUCT_NAME } from "../../shared/world/upkeep.ts";
import { builder as makeBuilder } from "./build.ts";
import type { Harness } from "./net.ts";
import { fromArt } from "./needs-art.ts";
import { coreRegistry } from "./world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
const U = STRUCT_UNITS;
// The bed needs its real human clips. No other mesh or skeleton takes part in a rest or respawn.
export const bedArt: HostOptions = {
  clips: fromArt(() => parsePack(readFileSync(new URL("../../assets/source/core/humans/human-clips/human-clips.snpk", import.meta.url))).clips) ?? NO_CLIPS,
  rigs: [],
};

export function builder(names: string[], wide = 40, deep = wide, host: HostOptions = {}) {
  return makeBuilder(names, wide, deep, { ...bedArt, ...host });
}

type Made = ReturnType<typeof builder>;

/** Sets down a foundation, given by cheat, on open ground at (x, z). Returns its ref. */
export function foundation(made: Made, s: ClientSession, x: number, z: number): number {
  const { h } = made;
  const item = "piece_foundation_wood";
  h.say(s, `give ${item} 1`);
  const inv = s.inventory!;
  if (inv.item[inv.hotbar + 6] !== id(item)) s.command(CMD_MOVE, (w: BitWriter) => (w.bits(BOX_SELF, 1), w.varint(inv.item.lastIndexOf(id(item))), w.bits(BOX_SELF, 1), w.varint(inv.hotbar + 6), w.u16(0), w.u16(id(item))));
  h.run(100);
  s.command(CMD_SELECT, (w: BitWriter) => w.u8(6));
  h.run(100);
  const before = h.host.build.placed;
  s.command(CMD_PLACE, (w: BitWriter) => writeNew(w, 0, Math.round(x * U), Math.round(z * U), 0));
  h.run(150);
  expect(h.host.build.placed).toBe(before + 1);
  return h.host.build.last;
}

/** Sets down one `item`, given by cheat, at (x, z): on the ground, or on top of `on`. Returns the code and the new ref. */
export function setDown(made: Made, s: ClientSession, item: string, x: number, z: number, on = NO_TARGET): { code: number; ref: number } {
  const { h } = made;
  h.say(s, `give ${item} 1`);
  const inv = s.inventory!;
  s.command(CMD_MOVE, (w: BitWriter) => (w.bits(BOX_SELF, 1), w.varint(inv.item.indexOf(id(item))), w.bits(BOX_SELF, 1), w.varint(inv.hotbar + 7), w.u16(0), w.u16(id(item))));
  h.run(100);
  s.command(CMD_SELECT, (w: BitWriter) => w.u8(7));
  h.run(100);
  let code = -1;
  s.onResult = (seq, c) => void (seq !== 0 && (code = c));
  const before = h.host.build.placed;
  s.command(CMD_PLACE, (w: BitWriter) => {
    if (on === NO_TARGET) writeNew(w, 0, Math.round(x * U), Math.round(z * U), 0);
    else writeRest(w, 0, on, Math.round(x * U), Math.round(z * U), 0);
  });
  h.run(150);
  return { code, ref: h.host.build.placed > before ? h.host.build.last : -1 };
}

/** A bed set down on a new foundation at (x, z). Returns the bed's ref. */
export function bedAt(made: Made, s: ClientSession, item: string, x: number, z: number): number {
  const placed = setDown(made, s, item, x, z, foundation(made, s, x, z));
  expect(placed.code).toBe(RESULT_OK);
  return placed.ref;
}

/** Walks up to the thing at `ref`, by cheat, and acts on it. Returns the code. */
export function act(h: Harness, s: ClientSession, ref: number, action: number, name = ""): number {
  const t = h.world.structs.chunks[Math.floor(ref / 65536)]!;
  if (s.sessionState === SESSION_ALIVE) h.say(s, `tp ${(t.x[ref & 0xffff]! + 2).toFixed(3)} ${t.z[ref & 0xffff]!.toFixed(3)}`, 200);
  let code = -1;
  s.onResult = (seq, c) => void (seq !== 0 && (code = c));
  s.command(CMD_STRUCT, (w: BitWriter) => (w.u32(ref), w.u8(action), action === STRUCT_NAME && w.string(name)));
  h.run(150);
  return code;
}
