// The glider's cheat, to see the glider's pilot (shared/flight/glider.ts) in the game: a civilian with a frond glider in
// its bag is set high up beside the admin, its glider folded, and the server's flight row (server/flight.ts) flies it
// down to land where the admin looks.

import { GATE_LAND } from "../../shared/flight/course.ts";
import { SEEK } from "../../shared/flight/glider.ts";
import { gliderEnvelope, reachOf } from "../../shared/flight/glider-measure.ts";
import { parseNumber } from "../../shared/console.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { castWorld, lookDirection, rayHit } from "../../shared/world/ray.ts";
import type { Console, ConsoleCommand } from "../console.ts";

/** Metres up it starts at unless told, the most it may, and the farthest the admin's look is followed. */
const UP = 40, MOST_UP = 300, LOOK = 400;
/** Metres beside the admin it is set, and the least upward part of a face's normal that it may land on. */
const BESIDE = 6, FLOOR = 0.7;

export function addGliderCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    {
      name: "glider",
      usage: "[metres up] [plain]",
      examples: ["glider", "glider 80", "glider 40 plain"],
      help: "Set a civilian with a frond glider high up beside you, folded, and have it glide down to land where you look. With plain it flies straight at the spot, with no look ahead.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        if (!c || c.ent < 0) return "this needs a body; you have none right now";
        const host = ctx.host, w = host.world, reg = w.reg, ents = w.ents;
        const up = args[0] === undefined ? UP : parseNumber(args[0]);
        if (!(up >= 2 && up <= MOST_UP)) return `metres up must be from 2 to ${MOST_UP}`;
        const plain = args[1] === "plain";
        if (args[1] !== undefined && !plain) return `"${args[1]}" is not plain`;
        // Where the look meets something turned up to land on.
        const eye = reg.move[c.body.kind]?.eyeHeight ?? 1.6, d = [0, 0, 0];
        lookDirection(c.heldYaw, c.heldPitch, d);
        if (castWorld(w, c.body.x, c.body.y + eye, c.body.z, d[0]!, d[1]!, d[2]!, LOOK, true) === 0) return `look at somewhere within ${LOOK} m to land it`;
        if (rayHit.ny < FLOOR) return "look at somewhere flat to land it, not a wall";
        const t = rayHit.t, lx = c.body.x + d[0]! * t, ly = c.body.y + eye + d[1]! * t, lz = c.body.z + d[2]! * t;
        // Beside the admin, to the right of the look, or to the left where that is not free.
        const kind = reg.index.get("core:civilian"), glider = reg.index.get("core:frond_glider");
        if (kind === undefined || glider === undefined) return "this world has no civilians or no frond gliders";
        const p = reg.move[kind]!, a = (c.heldYaw / 65536) * 2 * Math.PI;
        let x = NaN, z = NaN;
        for (const side of [1, -1]) {
          const sx = c.body.x - Math.cos(a) * BESIDE * side, sz = c.body.z + Math.sin(a) * BESIDE * side;
          if (capsuleFree(w, sx, c.body.y + up, sz, p.radius + 0.5, p.height)) {
            x = sx;
            z = sz;
            break;
          }
        }
        if (!(x === x)) return "no room for it up there beside you";
        const e = host.creatures.spawn(kind, x, z, 1, "admin", c.body.y + up);
        if (e < 0) return "no room for it up there";
        const rec = host.records.byPid.get(ents.pid[e]!)!;
        if (host.items.mint(rec, glider, 1) !== 1) return "it could not carry a glider";
        host.refreshBody(rec);
        ents.yaw[e] = c.heldYaw;
        ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
        const f = host.flight.fly(e, "glider");
        if (!f) return "the server cannot fly it";
        if (plain) f.pilot.only = SEEK;
        f.course.add(GATE_LAND, lx, ly, lz, 0, 1, 2, 2, 2);
        const far = Math.hypot(lx - x, lz - z), over = c.body.y + up - ly;
        const reach = reachOf(gliderEnvelope(p), over);
        const note = far > reach ? `; that is beyond its reach of about ${Math.round(reach)} m, so it comes down as near as it can` : "";
        return `a glider ${Math.round(up)} m up beside you, to land ${Math.round(far)} m off where you look${plain ? ", flown straight" : ""}${note}`;
      },
    },
  ];
  con.add(...commands);
}
