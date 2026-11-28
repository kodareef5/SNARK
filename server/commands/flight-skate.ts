// A cheat to watch the server ride a skateboard (server/flight-skate.ts): a board and a civilian on it are put down beside
// the admin, and the board is ridden by the pilot to the point the admin looks at, along a way a board can ride there.

import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { castWorld, HIT_NONE, lookDirection, rayHit } from "../../shared/world/ray.ts";
import type { Console, ConsoleCommand } from "../console.ts";
import { openAt, rideRoute, type Skater } from "../flight-skate.ts";
import type { Host } from "../host.ts";
import type { Client } from "../game.ts";

/** Metres the look reaches for the point to ride to, and from the admin the board is put down. */
const REACH = 160, AHEAD = 3;
/** Metres ahead of the admin a show's circuit goes round where the look meets nothing. */
const SHOW_AHEAD = 30;

/** Each admin's board, by session pid, so a second command sends the same board on. */
const boards = new WeakMap<Host, Map<number, Skater>>();

/** Where `c` looks, on the ground or what is built, within REACH; null where the look meets nothing. */
function lookedAt(host: Host, c: Client): { x: number; z: number } | null {
  const ents = host.world.ents, e = c.ent, d = [0, 0, 0];
  lookDirection(c.heldYaw, c.heldPitch, d);
  const y = ents.y[e]! + stanceEye(host.world.reg.move[ents.kind[e]!]!, ents.stance[e]!);
  if (castWorld(host.world, ents.x[e]!, y, ents.z[e]!, d[0]!, d[1]!, d[2]!, REACH) === HIT_NONE) return null;
  return { x: ents.x[e]! + d[0]! * rayHit.t, z: ents.z[e]! + d[2]! * rayHit.t };
}

/** The height of the ground or the floor a board would ride on at (x, z). */
function floorAt(host: Host, x: number, z: number): number {
  const ground = host.world.hf.heightAt(x, z);
  return castWorld(host.world, x, ground + 1.2, z, 0, -1, 0, 2.2, true) !== HIT_NONE ? ground + 1.2 - rayHit.t : ground;
}

/** Sends `s` from where its board is to (x, z): gates along a way it can ride, a stop at the end. Returns the metres of it. */
function sendTo(host: Host, s: Skater, x: number, z: number): number {
  const ents = host.world.ents, bx = ents.x[s.board]!, bz = ents.z[s.board]!;
  const env = s.craft.env, end = openAt(host.world, env, x, z) ?? { x, z };
  const r = rideRoute(host.world, env, bx, bz, end.x, end.z);
  const c = s.course.clear();
  s.lap = 0;
  let way = 0, px = bx, pz = bz;
  for (let i = 0; r && i < r.x.length; i++) {
    way += Math.hypot(r.x[i]! - px, r.z[i]! - pz);
    px = r.x[i]!;
    pz = r.z[i]!;
    c.add(GATE_PASS, px, floorAt(host, px, pz) + 0.9, pz, 0, 1, 2, 1.6);
  }
  c.add(GATE_STOP, end.x, floorAt(host, end.x, end.z) + 0.9, end.z, 0, 1, 2, 2, 2);
  c.faceAlong(bx, bz);
  return Math.round(way + Math.hypot(end.x - px, end.z - pz));
}

export function addSkateCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    {
      name: "skate",
      usage: "[show|stop]",
      examples: ["skate", "skate show", "skate stop"],
      help: "Put down a board beside you with a civilian on it, ridden by the server's pilot to where you look; again sends the same board on. show rides it round and round a circuit about where you look, showing off, until stop; stop lets it roll to a stop.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client, host = ctx.host;
        if (!c || c.ent < 0) return "this needs a body; you have none right now";
        let mine = boards.get(host);
        if (!mine) boards.set(host, (mine = new Map()));
        const had = mine.get(c.pid), ents = host.world.ents;
        const alive = had && host.skating.get(had.board) === had;
        if (args[0] === "stop") {
          if (!alive) return "you have no board riding";
          had!.course.clear();
          mine.delete(c.pid);
          host.skating.stop(had!.board);
          return "the board rolls to a stop";
        }
        const show = args[0] === "show";
        const yaw = (c.heldYaw / 65536) * 2 * Math.PI;
        // A show goes round a circuit about where the admin looks, or about a point ahead where the look meets nothing.
        const to = lookedAt(host, c) ?? (show ? { x: ents.x[c.ent]! + Math.sin(yaw) * SHOW_AHEAD, z: ents.z[c.ent]! + Math.cos(yaw) * SHOW_AHEAD } : null);
        if (!to) return `look at the ground within ${REACH} m`;
        let s = alive && (had!.craft.show > 0) === show ? had! : null;
        if (!s) {
          let board = alive ? had!.board : -1, rider = alive ? had!.rider : -1;
          if (alive) host.skating.stop(board);
          if (board < 0) {
            const a = (c.heldYaw / 65536) * 2 * Math.PI, x = ents.x[c.ent]! + Math.sin(a) * AHEAD, z = ents.z[c.ent]! + Math.cos(a) * AHEAD;
            board = host.spawnVehicle(BOARD_ID, x, z, 0, a);
            if (board < 0) return `no room for a board ${AHEAD} m ahead`;
            const door = [0, 0, 0];
            const reg = host.world.reg, civilian = reg.index.get("core:civilian")!;
            host.urban.door(board, reg.vehicle[ents.kind[board]!]!.seats[0]!, reg.move[civilian]!.radius, door);
            rider = host.spawnCreature("core:civilian", door[0]!, door[2]!, 1, "admin");
            if (rider < 0) return "no room for a rider beside the board";
          }
          s = host.skating.ride(board, rider, show);
          if (!s) return "the rider could not get on the board";
          mine.set(c.pid, s);
        }
        if (show) {
          const lap = host.skating.circuit(s, to.x, to.z, yaw);
          if (lap > 0) return `${alive ? "the board" : "a board and its rider"} goes round a circuit of ${lap} m about ${Math.round(to.x)}, ${Math.round(to.z)}, showing off, until skate stop`;
        }
        const way = sendTo(host, s, to.x, to.z);
        return `${alive ? "the board rides on" : "a board and its rider"} to ${Math.round(to.x)}, ${Math.round(to.z)}, ${way} m${show ? ", showing off" : ""}`;
      },
    },
  ];
  con.add(...commands);
}
