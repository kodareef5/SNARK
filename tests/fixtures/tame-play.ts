// A survivor with a tame of hers kept in the soul ball in her hand, the throw armed to play it (server/play.ts), and the
// moves its tests make: a click, a press, steering the tame, a command and its answer.

import { expect } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { PLAY_PASS_TICKS } from "../../server/play.ts";
import type { EntityRecord } from "../../server/records.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_PLAY, PLAY_PLAY, RESULT_OK, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { flatGround } from "./arena.ts";
import { takeInHand } from "./gather.ts";
import { Harness } from "./net.ts";
import { coreRegistry } from "./world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
export const BALL = id("soul_ball");
export const FULL = id("soul_ball_full");
export type Pilot = Harness["pilots"][number];

/**
 * Ada with cheats on level ground, a raptor of hers (or a `species`) kept in the soul ball in her hand, the throw armed
 * to play. `mates` join her tribe before she has the tame; `others` stand by in no tribe of hers. All stand a few metres
 * east of her.
 */
export function kept(opts: { arm?: boolean; mates?: string[]; others?: string[]; dbPath?: string; species?: string } = {}) {
  const h = new Harness({}, 1, 60, { dev: true, ...(opts.dbPath ? { dbPath: opts.dbPath } : {}) });
  const ada = h.join("ada");
  const by = new Map<string, ClientSession>();
  for (const name of [...(opts.mates ?? []), ...(opts.others ?? [])]) by.set(name, h.join(name));
  h.run(500);
  const g = flatGround(h, 60, 40);
  const at = { x: g.x + 30, z: g.z + 8, y: g.y };
  h.say(ada, "enablecheats");
  h.say(ada, `tp ${at.x.toFixed(3)} ${at.z.toFixed(3)}`);
  let east = 3;
  if ((opts.mates?.length ?? 0) > 0) h.say(ada, "tribe create Pack");
  for (const [name, s] of by) {
    h.say(s, "enablecheats");
    h.say(s, `tp ${(at.x + east).toFixed(3)} ${at.z.toFixed(3)}`);
    east += 2;
    if (!opts.mates?.includes(name)) continue;
    h.say(ada, `tribe invite ${name}`);
    h.say(s, "tribe accept");
  }
  h.say(ada, "give soul_ball 1");
  h.run(200);
  takeInHand(h, ada, BALL);
  h.run(700);
  const me = h.host.records.byPid.get(h.client(ada)!.pid)!;
  const pilot = h.pilots[0]!;
  const kind = id(opts.species ?? "raptor"), ahead = 3 + reg.bodyRadius[kind]!;
  let e = -1;
  for (let k = 0; k < 6 && e < 0; k++) e = h.host.spawnCreature(`core:${opts.species ?? "raptor"}`, at.x + (k % 3 - 1), at.z + ahead + Math.floor(k / 3), 12);
  expect(e).toBeGreaterThanOrEqual(0);
  const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  h.host.taming.give(rec, me, 0.75);
  rec.name = "Bitey";
  rec.stance = 0;
  h.run(100);
  // Each tame holds still to be aimed at.
  h.host.creatures.mind.stay(e, 0xffffffff);
  // A pit bull comes as a pup and bonded at heel; this one is grown and told to stay, so it holds still to be aimed at.
  rec.grown = h.world.ents.grown[e] = 0;
  rec.follow = 0;
  for (let tries = 0; tries < 3 && rec.stored === 0; tries++) {
    lookAt(h, ada, pilot, h.host.records.entOf.get(rec.pid)!);
    click(h, pilot);
  }
  expect(rec.stored).toBeGreaterThan(0);
  if (opts.arm !== false) expect(send(h, ada, CMD_PLAY, (w) => w.u8(PLAY_PLAY))).toBe(RESULT_OK);
  pilot.yaw = 0;
  pilot.pitch = -0.2;
  return { h, ada, at, me, rec, pilot, c: h.client(ada)!, by };
}

/** Looks at the body `e` from where she stands, at `up` of its height. */
export function lookAt(h: Harness, s: ClientSession, pilot: Pilot, e: number, up = 0.5): void {
  const ents = h.world.ents, me = h.ent(s);
  const dx = ents.x[e]! - ents.x[me]!, dz = ents.z[e]! - ents.z[me]!;
  pilot.yaw = Math.atan2(dx, dz);
  pilot.pitch = Math.atan2(ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! * up - (ents.y[me]! + 1.62), Math.hypot(dx, dz));
  h.run(200);
}

/** One click: the button down past the throw's strike, let go, and the act waited out. */
export function click(h: Harness, pilot: Pilot): void {
  pilot.buttons |= BTN_PRIMARY;
  h.run(300);
  pilot.buttons &= ~BTN_PRIMARY;
  h.run(1600);
}

/** Steers the driven body `e` toward (x, z) until it is within `near` metres, and stops it. */
export function runTo(h: Harness, pilot: Pilot, e: number, x: number, z: number, near: number): void {
  const ents = h.world.ents;
  for (let i = 0; i < 60 && Math.hypot(ents.x[e]! - x, ents.z[e]! - z) > near; i++) {
    pilot.yaw = Math.atan2(x - ents.x[e]!, z - ents.z[e]!);
    pilot.moveZ = 1;
    h.run(100);
  }
  pilot.moveZ = 0;
  h.run(500);
}

/** A press of `button` long enough to be seen, and let go. */
export function press(h: Harness, pilot: Pilot, button: number): void {
  pilot.buttons |= button;
  h.run(100);
  pilot.buttons &= ~button;
  h.run(100);
}

/** Sends a command and waits for its result. */
export function send(h: Harness, s: ClientSession, op: number, write: (w: BitWriter) => void): number {
  let result = -1;
  const before = s.onResult;
  const seq = s.command(op, write);
  s.onResult = (n, code) => {
    before?.(n, code);
    if (n === seq) result = code;
  };
  for (let i = 0; i < 40 && result < 0; i++) h.run(50);
  s.onResult = before;
  return result;
}

export const notices = (s: ClientSession, from: number): string[] => s.log.slice(Math.max(0, s.log.length - (s.logVersion - from))).filter((l) => l.channel === TEXT_NOTICE).map((l) => l.text);
export const entOf = (h: Harness, rec: EntityRecord): number => h.host.records.entOf.get(rec.pid) ?? -1;
export const inHand = (h: Harness, me: EntityRecord): number => h.host.items.inv(me).item[h.host.combat.heldSlot(me)] ?? 0;

/** The armed throw: the tame comes out, and as the catch ends its thrower plays it. */
export function throwToPlay(h: Harness, pilot: Pilot, c: { drive: number }): number {
  click(h, pilot);
  h.run((PLAY_PASS_TICKS / 30) * 1000);
  expect(c.drive).toBeGreaterThanOrEqual(0);
  return c.drive;
}

