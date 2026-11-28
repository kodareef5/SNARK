// Cheats to watch the server fly a suited body (server/flight.ts): one put by the admin and sent round a slalom of points
// ahead of where they look, after them, away from them, or down where they look. The flyer carries a kite, which its
// pilot glides on between thrusts; `bare` puts one up without it.

import { CHUNK_SIZE } from "../../shared/coords.ts";
import { GATE_LAND, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { castWorld, lookDirection, rayHit } from "../../shared/world/ray.ts";
import type { Console, ConsoleCommand, CommandContext } from "../console.ts";
import type { Flown } from "../flight.ts";
import type { Host } from "../host.ts";
import { dress } from "./combat.ts";

const SPECIES = "core:civilian";
const PIECES = ["hat", "shirt", "gloves", "pants", "boots"];
/** The kite a flyer carries in its bag. */
const KITE = "core:frond_glider";
/** Metres round the admin within which `flyer` acts on the bodies it flies. */
const NEAR = 2 * CHUNK_SIZE;

/** A civilian in the full suit at (x, y, z), facing `yaw` (65536ths of a turn), in the air, a kite in its bag or not; -1 where there was no room. */
export function suitedFlyer(host: Host, x: number, y: number, z: number, yaw: number, kite = true): number {
  const reg = host.world.reg, ents = host.world.ents;
  const kind = reg.index.get(SPECIES);
  if (kind === undefined) return -1;
  const e = host.creatures.spawn(kind, x, z, 1, "admin", y);
  if (e < 0) return -1;
  const rec = host.records.byPid.get(ents.pid[e]!)!;
  for (const piece of PIECES) dress(host, rec, reg.index.get(`core:meridian_${piece}`)!);
  const glider = reg.index.get(KITE);
  if (kite && glider !== undefined) host.items.mint(rec, glider, 1);
  host.refreshBody(rec);
  ents.yaw[e] = rec.yaw = yaw & 0xffff;
  ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
  return e;
}

/** The flyers near the caller, nearest first. */
function near(ctx: CommandContext): Flown[] {
  const c = ctx.client!, host = ctx.host, ents = host.world.ents, out: { f: Flown; d: number }[] = [];
  for (let e = 0; e < ents.cap; e++) {
    if ((ents.flags[e]! & F_ALIVE) === 0) continue;
    const f = host.flight.get(e);
    if (!f) continue;
    const d = Math.hypot(ents.x[e]! - c.body.x, ents.z[e]! - c.body.z);
    if (d <= NEAR) out.push({ f, d });
  }
  return out.sort((a, b) => a.d - b.d).map((o) => o.f);
}

/** Where the caller looks: just short of the first thing hit along the look within `reach` (and the height it was hit at), or the point `reach` along it. */
function looked(ctx: CommandContext, reach: number): { x: number; y: number; z: number; hit: boolean; top: number } {
  const c = ctx.client!, host = ctx.host, ents = host.world.ents, e = c.ent;
  const ox = c.body.x, oy = c.body.y + stanceEye(host.world.reg.move[ents.kind[e]!]!, ents.stance[e]!), oz = c.body.z;
  const d = [0, 0, 0];
  lookDirection(c.heldYaw, c.heldPitch, d);
  const hit = castWorld(host.world, ox, oy, oz, d[0]!, d[1]!, d[2]!, reach, true) !== 0;
  const t = hit ? Math.max(0, rayHit.t - 0.5) : reach, top = hit ? oy + d[1]! * rayHit.t : NaN;
  return { x: ox + d[0]! * t, y: oy + d[1]! * t, z: oz + d[2]! * t, hit, top };
}

/** Lays a slalom of `n` gates round an oval ahead of the caller along their look, in and out of its line, as a loop. */
function slalom(ctx: CommandContext, f: Flown, n: number): void {
  const c = ctx.client!, a = (c.heldYaw / 65536) * 2 * Math.PI, fx = Math.sin(a), fz = Math.cos(a), lx = fz, lz = -fx;
  const ground = ctx.host.world.hf.heightAt(c.body.x, c.body.z);
  const along = 8 + 6 * n, across = 4 + 2.5 * n, cx = c.body.x + fx * (along + 6), cz = c.body.z + fz * (along + 6);
  f.course.clear();
  for (let i = 0; i < 2 * n; i++) {
    // From the near end of the oval round its far end and back, every other gate a little in from the line.
    const t = Math.PI + (i / (2 * n)) * 2 * Math.PI, out = i % 2 === 0 ? 1 : 0.7;
    const u = Math.cos(t) * along * out, v = Math.sin(t) * across * out;
    f.course.add(GATE_PASS, cx + fx * u + lx * v, ground + 3 + (i % 3) * 1.5, cz + fz * u + lz * v, 0, 1, 2.5, 2, 0);
  }
  f.course.faceAlong(ctx.host.world.ents.x[f.e]!, ctx.host.world.ents.z[f.e]!);
  f.loop = true;
}

export function addFlightCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    {
      name: "flyer",
      usage: "<slalom [gates] [bare]|chase|flee|here|land|stop|clear>",
      examples: ["flyer slalom", "flyer slalom 8", "flyer slalom 4 bare", "flyer chase", "flyer flee", "flyer land", "flyer clear"],
      help: "Put a person in a flying suit beside you, a kite in their bag to glide on between thrusts (bare: none), and send them round a slalom of twice as many gates round an oval ahead of where you look, again and again; or send the nearest one after you, away from you, to hover by you, or down where you look. stop lets them go; clear takes every one near you away.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        if (!c || c.ent < 0) return "this needs a body; you have none right now";
        const host = ctx.host, flight = host.flight, what = args[0] ?? "slalom";
        if (what === "slalom") {
          const bare = args.includes("bare"), count = args[1] === "bare" ? undefined : args[1];
          const n = Math.max(2, Math.min(8, Math.round(Number(count ?? 4)) || 4));
          const a = (c.heldYaw / 65536) * 2 * Math.PI;
          const e = suitedFlyer(host, c.body.x + Math.sin(a) * 3, host.world.hf.heightAt(c.body.x, c.body.z) + 2, c.body.z + Math.cos(a) * 3, c.heldYaw, !bare);
          if (e < 0) return "no room for a flyer there";
          const f = flight.fly(e);
          if (!f) return "it would not fly";
          slalom(ctx, f, n);
          return `a flyer${bare ? " with no kite" : " with a kite"} going round ${2 * n} gates ahead of you, over and over`;
        }
        const list = near(ctx);
        if (what === "clear") {
          for (const f of list) host.creatures.remove(f.e);
          return `took away ${list.length} flyer${list.length === 1 ? "" : "s"}`;
        }
        const f = list[0];
        if (!f) return "no flyer near you; flyer slalom puts one by you";
        f.loop = false;
        if (what === "chase") {
          flight.follow(f, c.ent, false, 2);
          return "it is coming after you";
        }
        if (what === "flee") {
          flight.follow(f, c.ent, true, 40);
          return "it is getting away from you";
        }
        if (what === "here") {
          f.target = -1;
          f.course.clear().add(GATE_STOP, c.body.x + 2, c.body.y + 2.5, c.body.z + 2, 0, 1, 2, 2, 1.5);
          return "it is coming to hover by you";
        }
        if (what === "land") {
          const at = looked(ctx, 120);
          f.target = -1;
          // On a roof where the look meets one, else on the ground under the point.
          const ground = host.world.hf.heightAt(at.x, at.z), y = at.hit && at.top > ground + 0.3 ? at.top : ground;
          f.course.clear().add(GATE_LAND, at.x, y, at.z, 0, 1, 2, 2, 2.5);
          return at.hit ? "it is coming down where you look" : "it is coming down where you look, as far as you can see";
        }
        if (what === "stop") {
          flight.stop(f.e);
          return "it is on its own again";
        }
        return `no "${what}"; one of slalom, chase, flee, here, land, stop, clear`;
      },
    },
  ];
  con.add(...commands);
}
