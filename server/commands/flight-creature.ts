// The flying creature's cheat, to see its pilot (shared/flight/creature.ts) in the game: the admin's tame flyers within
// whistle range, or a pteranodon tamed to her beside her where she has none, are sent where she looks by the same course a
// go-there whistle gives (server/courses.ts), and the server's flight row flies them there.

import { CENTRE } from "../../shared/flight/creature.ts";
import { GOAL_RUN } from "../behavior.ts";
import { WHISTLE_RANGE } from "../../shared/net/protocol.ts";
import { COURSE_ONCE, course } from "../../shared/world/course.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { castWorld, lookDirection, rayHit } from "../../shared/world/ray.ts";
import type { Console, ConsoleCommand } from "../console.ts";

/** The farthest the admin's look is followed, metres; how near counts as there; how far beside her a new one is put. */
const LOOK = 600, NEAR = 2, BESIDE = 5;

export function addCreatureFlightCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    {
      name: "flyto",
      usage: "[metres ahead] [plain|stop]",
      examples: ["flyto", "flyto 60", "flyto plain", "flyto stop"],
      help: `Send your tame flyers within ${WHISTLE_RANGE} m where you look, or the metres given straight ahead of you, as the go-there whistle does; with none, a pteranodon is tamed to you beside you and sent. Each comes down there, or holds over it where there is nowhere to land. With plain they fly straight at it with no look ahead; stop ends their courses.`,
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        if (!c || c.ent < 0) return "this needs a body; you have none right now";
        const host = ctx.host, w = host.world, reg = w.reg, ents = w.ents;
        const me = host.records.byPid.get(c.pid);
        if (!me) return "you have no survivor";
        const ahead = args[0] !== undefined && /^[0-9.]+$/.test(args[0]) ? Number(args[0]) : NaN;
        if (ahead === ahead && !(ahead >= 5 && ahead <= LOOK)) return `metres ahead must be from 5 to ${LOOK}`;
        const mode = ahead === ahead ? args[1] : args[0];
        if (mode !== undefined && mode !== "plain" && mode !== "stop") return `"${mode}" is neither plain nor stop`;
        const near: number[] = [];
        for (const e of host.creatures.mind.owned) {
          if (!reg.flies[ents.kind[e]!] || !w.trust.sameTribe(ents.team[e]!, me.team) || ents.grown[e] !== 0) continue;
          if (Math.hypot(ents.x[e]! - c.body.x, ents.z[e]! - c.body.z) <= WHISTLE_RANGE) near.push(e);
        }
        if (mode === "stop") {
          let n = 0;
          for (const e of near) if (host.courses.stop(e)) n++;
          return `${n} flyer${n === 1 ? "" : "s"} stopped`;
        }
        const eye = reg.move[c.body.kind]?.eyeHeight ?? 1.6, d = [0, 0, 0];
        lookDirection(c.heldYaw, ahead === ahead ? 0 : c.heldPitch, d);
        let x: number, z: number;
        if (ahead === ahead) {
          const l = Math.hypot(d[0]!, d[2]!) || 1;
          x = Math.min(w.hf.sizeX - 2, Math.max(2, c.body.x + (d[0]! / l) * ahead));
          z = Math.min(w.hf.sizeZ - 2, Math.max(2, c.body.z + (d[2]! / l) * ahead));
        } else {
          if (castWorld(w, c.body.x, c.body.y + eye, c.body.z, d[0]!, d[1]!, d[2]!, LOOK, true) === 0) return `look at somewhere within ${LOOK} m`;
          x = c.body.x + d[0]! * rayHit.t;
          z = c.body.z + d[2]! * rayHit.t;
        }
        if (near.length === 0) {
          const kind = reg.index.get("core:pteranodon");
          if (kind === undefined) return "this world has no pteranodons";
          if (me.team === 0) return "you have no tribe to tame one to";
          const p = reg.move[kind]!, a = (c.heldYaw / 65536) * 2 * Math.PI;
          let made = -1;
          for (const side of [1, -1]) {
            const sx = c.body.x - Math.cos(a) * BESIDE * side, sz = c.body.z + Math.sin(a) * BESIDE * side;
            if (!capsuleFree(w, sx, c.body.y + 0.1, sz, p.radius + 0.3, p.height)) continue;
            made = host.spawnCreature(reg.ids[kind]!, sx, sz, 1, "admin");
            if (made >= 0) break;
          }
          if (made < 0) return "no room beside you for a pteranodon";
          const rec = host.records.byPid.get(ents.pid[made]!)!;
          const why = host.taming.tryGive(rec, me, 0.9, "forced");
          if (why !== "") {
            host.discardCreature(rec);
            return why;
          }
          near.push(made);
        }
        let sent = 0;
        for (const e of near) {
          host.creatures.mind.follow(e, -1);
          if (host.courses.give(e, course([{ x, z, radius: NEAR, kind: 0, priority: 0, pull: 0 }], COURSE_ONCE), {}, GOAL_RUN) !== "") continue;
          if (mode === "plain") host.courses.flyOnly(e, CENTRE);
          sent++;
        }
        const far = Math.round(Math.hypot(x - c.body.x, z - c.body.z));
        return `${sent} flyer${sent === 1 ? "" : "s"} sent ${ahead === ahead ? "ahead of you" : "to where you look"}, ${far} m off${mode === "plain" ? ", flown straight" : ""}`;
      },
    },
  ];
  con.add(...commands);
}
