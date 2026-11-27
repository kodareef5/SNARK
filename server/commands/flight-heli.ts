// Cheats to watch the server fly a helicopter (server/flight-heli.ts): one put down ahead of the admin and sent round a
// slalom laid where they look, then landed where they look, or let go.

import { GATE_LAND, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { castWorld, HIT_NONE, lookDirection, rayHit } from "../../shared/world/ray.ts";
import type { Console, ConsoleCommand } from "../console.ts";
import type { Client } from "../game.ts";
import { heliFlight, type HeliFlown } from "../flight-heli.ts";
import type { Host } from "../host.ts";
import { parkAhead } from "./admin.ts";

const needsBody = "this needs a body; you have none right now";
const HELI = "core:helicopter";
/** The farthest a landing spot is looked for along the admin's view. */
const LOOK = 400;

const dir = [0, 0, 0];

/** The point the admin looks at, out to LOOK metres, and whether it is flat enough to land on; null where the view meets nothing. */
function lookedAt(host: Host, c: Client): { x: number; y: number; z: number; flat: boolean } | null {
  const ents = host.world.ents, e = c.ent;
  const eye = ents.y[e]! + stanceEye(host.world.reg.move[ents.kind[e]!]!, ents.stance[e]!);
  lookDirection(c.heldYaw, c.heldPitch, dir);
  if (castWorld(host.world, ents.x[e]!, eye, ents.z[e]!, dir[0]!, dir[1]!, dir[2]!, LOOK) === HIT_NONE) return null;
  const t = rayHit.t;
  return { x: ents.x[e]! + dir[0]! * t, y: eye + dir[1]! * t, z: ents.z[e]! + dir[2]! * t, flat: rayHit.ny > 0.94 };
}

/** The flown helicopter nearest the admin. */
function nearest(host: Host, c: Client): HeliFlown | undefined {
  const ents = host.world.ents;
  let best: HeliFlown | undefined, far = Infinity;
  for (const f of heliFlight(host).all()) {
    const d = Math.hypot(ents.x[f.e]! - ents.x[c.ent]!, ents.z[f.e]! - ents.z[c.ent]!);
    if (d < far) {
      far = d;
      best = f;
    }
  }
  return best;
}

export function addHeliCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    {
      name: "helislalom",
      usage: "[points] [metres]",
      examples: ["helislalom", "helislalom 8 70"],
      help: "Put a helicopter down ahead of you, cold, and have the server fly it round a slalom of points (6 by default, 2 to 12) laid ahead of where you look, the metres apart you say (60 by default), then hover at the last. heliland lands it, helistop lets it go.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client, host = ctx.host;
        const me = c ? host.records.byPid.get(c.pid) : undefined;
        if (!c || c.ent < 0 || !me) return needsBody;
        const n = args[0] === undefined ? 6 : Number(args[0]), spacing = args[1] === undefined ? 60 : Number(args[1]);
        if (!Number.isInteger(n) || n < 2 || n > 12) return "points must be a whole number from 2 to 12";
        if (!Number.isFinite(spacing) || spacing < 30 || spacing > 150) return "metres must be from 30 to 150";
        const kind = host.world.reg.index.get(HELI);
        if (kind === undefined) return `no ${HELI} in this world's content`;
        const parked = parkAhead(host, c, kind, me.team);
        if (parked.e < 0) return parked.said;
        const f = heliFlight(host).fly(parked.e);
        if (!f) return "it could not be flown";
        const ents = host.world.ents, hf = host.world.hf, a = (c.heldYaw / 65536) * 2 * Math.PI;
        const fx = Math.sin(a), fz = Math.cos(a), x0 = ents.x[parked.e]!, z0 = ents.z[parked.e]!;
        f.course.clear();
        for (let i = 1; i <= n; i++) {
          const side = i === n ? 0 : (i % 2 === 0 ? 1 : -1) * 15;
          const x = x0 + fx * spacing * i + fz * side, z = z0 + fz * spacing * i - fx * side;
          const ground = hf.heightAt(Math.max(0, Math.min(hf.sizeX, x)), Math.max(0, Math.min(hf.sizeZ, z)));
          if (i === n) f.course.add(GATE_STOP, x, ground + 18, z, 0, 1, 2, 2, 4);
          else f.course.add(GATE_PASS, x, ground + 15 + (i % 3) * 3, z, 0, 1, 10, 6, 0);
        }
        f.course.faceAlong(x0, z0);
        return `${parked.said}, flown by the server round ${n - 1} points ${spacing} m apart to a hover; heliland lands it where you look, helistop lets it go`;
      },
    },
    {
      name: "heliland",
      usage: "",
      help: "The flown helicopter nearest you lands where you look, out to 400 metres, if that is flat enough; else on the ground 40 metres ahead of you.",
      admin: true,
      run(ctx) {
        const c = ctx.client, host = ctx.host;
        if (!c || c.ent < 0) return needsBody;
        const f = nearest(host, c);
        if (!f) return "no helicopter is flown by the server; helislalom puts one down";
        const ents = host.world.ents, hf = host.world.hf;
        let at = lookedAt(host, c);
        let said = "where you look";
        if (!at || !at.flat) {
          const a = (c.heldYaw / 65536) * 2 * Math.PI, x = ents.x[c.ent]! + Math.sin(a) * 40, z = ents.z[c.ent]! + Math.cos(a) * 40;
          at = { x, y: hf.heightAt(x, z), z, flat: true };
          said = "40 m ahead of you, where you look being no place to land";
        }
        f.course.clear();
        f.course.add(GATE_LAND, at.x, at.y, at.z, 0, 1, 2, 2, 3);
        return `landing ${said}, at ${at.x.toFixed(0)}, ${at.y.toFixed(1)}, ${at.z.toFixed(0)}`;
      },
    },
    {
      name: "helistop",
      usage: "",
      help: "The flown helicopter nearest you is let go: with nobody at its controls it comes down and shuts down, as any empty aircraft does.",
      admin: true,
      run(ctx) {
        const c = ctx.client, host = ctx.host;
        if (!c || c.ent < 0) return needsBody;
        const f = nearest(host, c);
        if (!f) return "no helicopter is flown by the server";
        heliFlight(host).stop(f.e);
        return "let go";
      },
    },
  ];
  con.add(...commands);
}
