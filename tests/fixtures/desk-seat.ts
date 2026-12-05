// A survivor at the tek workstation's chair, for the tests of it: a host with the chair takes and the desk's holds,
// a desk set down, acting on it, and where the hips and the body are against it.

import { expect } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import type { HostOptions } from "../../server/host.ts";
import { authoredClips } from "../../shared/anim/authored.ts";
import { Pose, joinClips, sampleClip } from "../../shared/anim/clip.ts";
import { DESK } from "../../shared/anim/desk.ts";
import { CHAINS, EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { B_HIPS, HUMAN } from "../../shared/anim/human.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import type { StructureDef } from "../../shared/content/defs.ts";
import { TAU } from "../../shared/math/scalar.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { buildPack } from "../../tools/pack/write.ts";
import { bedArt, builder, setDown } from "./beds.ts";
import type { Harness } from "./net.ts";
import { coreRegistry } from "./world.ts";

const reg = coreRegistry();
export const DESK_KIND = reg.index.get("core:workstation")!;
const def = reg.defs[DESK_KIND] as StructureDef, seat = def.seat!;
export const IDLE = EMOTE_NUMBER.get("desk_idle")!, TYPE = EMOTE_NUMBER.get("desk_type")!, MOUSE = EMOTE_NUMBER.get("desk_mouse")!;
export const EXIT = CHAINS.desk.exit;

// The chair takes are the art's, and typing and the mouse are written in code: a test's host has both.
export const deskArt: HostOptions = { ...bedArt, clips: joinClips([bedArt.clips!, parsePack(buildPack([], defaultPalette(), authoredClips().filter((c) => !bedArt.clips!.index.has(c.id)))).clips]) };
export const seated = (names: string[], host: HostOptions = {}) => builder(names, 40, 40, { ...deskArt, ...host });

type Made = ReturnType<typeof builder>;

/** A workstation set down on the ground at (x, z), its chair toward +Z. Returns its ref. */
export function deskAt(made: Made, s: ClientSession, x: number, z: number): number {
  const placed = setDown(made, s, "piece_workstation", x, z);
  expect(placed.code).toBe(RESULT_OK);
  return placed.ref;
}

/** Sends a command and waits for its answer. Returns the code. */
export function send(h: Harness, s: ClientSession, cmd: number, write: (w: BitWriter) => void, ms = 100): number {
  let code = -1;
  s.onResult = (seq, c) => void (seq !== 0 && (code = c));
  s.command(cmd, write);
  h.run(ms);
  return code;
}

/** Acts on the desk from where `s` stands, as the client's E (STRUCT_USE, no PIN) or menu does. Returns the code. */
export function press(h: Harness, s: ClientSession, ref: number, action: number): number {
  return send(h, s, CMD_STRUCT, (w) => (w.u32(ref), w.u8(action), action === STRUCT_USE && w.u16(NO_PIN)), 150);
}

/** Walks up to the desk at `ref`, by cheat, `dx` along it from its middle and `dz` out, and acts on it. Returns the code. */
export function use(h: Harness, s: ClientSession, ref: number, action = STRUCT_USE, dx = 2, dz = 0): number {
  const t = h.world.structs.chunks[ref >>> 16]!;
  h.say(s, `tp ${(t.x[ref & 0xffff]! + dx).toFixed(3)} ${(t.z[ref & 0xffff]! + dz).toFixed(3)}`, 200);
  return press(h, s, ref, action);
}

/** The world point of the desk's seat, and where the hips of the body `e` are now, as its emote poses them. */
export function hips(h: Harness, ref: number, e: number): { seat: number[]; at: number[] } {
  const t = h.world.structs.chunks[ref >>> 16]!, i = ref & 65535, turn = t.yaw[i]! * TAU / 65536;
  const co = Math.cos(turn), si = Math.sin(turn), [x, y, z] = seat.at;
  const ents = h.world.ents, n = h.host.emotes.playingOf(e), clip = h.world.anim.emotes[n]!;
  const pose = new Pose(HUMAN.bones), solved = new Solved(HUMAN.bones);
  sampleClip(clip, h.world.tick, pose);
  solve(HUMAN, pose, solved);
  const mx = solved.pos[B_HIPS * 3]!, my = solved.pos[B_HIPS * 3 + 1]!, mz = solved.pos[B_HIPS * 3 + 2]!;
  const yaw = ents.yaw[e]! * TAU / 65536;
  return {
    seat: [t.x[i]! + co * x + si * z, t.y[i]! + y, t.z[i]! - si * x + co * z],
    at: [ents.x[e]! + Math.cos(yaw) * mx + Math.sin(yaw) * mz, ents.y[e]! + my, ents.z[e]! - Math.sin(yaw) * mx + Math.cos(yaw) * mz],
  };
}

/** How far the hips of the body `e` are from the desk's seat, in metres. */
export function offSeat(h: Harness, ref: number, e: number): number {
  const { seat: s, at: a } = hips(h, ref, e);
  return Math.hypot(a[0]! - s[0]!, a[1]! - s[1]!, a[2]! - s[2]!);
}

/** Runs until the body `e` plays `n`, at most `ms`. Returns whether it came to. */
export function until(h: Harness, e: number, n: number, ms = 8000): boolean {
  for (let t = 0; t < ms; t += 100) {
    if (h.host.emotes.playingOf(e) === n) return true;
    h.run(100);
  }
  return h.host.emotes.playingOf(e) === n;
}

/** Whether the body `e` stands on the floor beside the desk (unturned), clear of its desk and its chair. */
export function beside(h: Harness, ref: number, e: number): boolean {
  const t = h.world.structs.chunks[ref >>> 16]!, i = ref & 65535, ents = h.world.ents;
  const lx = ents.x[e]! - t.x[i]!, lz = ents.z[e]! - t.z[i]!;
  const r = h.world.reg.move[ents.kind[e]!]!.radius;
  const inChair = Math.abs(lx - seat.at[0]) < DESK.side + r && lz > seat.at[2] - DESK.front - r && lz < seat.at[2] + DESK.back + r;
  const inDesk = Math.abs(lx) < def.half[0] + r && Math.abs(lz) < 0.4736 + r;
  return !inChair && !inDesk && Math.abs(ents.y[e]! - (t.y[i]! - def.half[1])) < 0.05;
}
