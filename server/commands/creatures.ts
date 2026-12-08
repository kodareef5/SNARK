import { parseNumber } from "../../shared/console.ts";
import { Genome, POINT_CAP, STAT_NAMES } from "../../shared/sim/genome.ts";
import { statOf } from "../survival.ts";
import { named, type Console, type ConsoleCommand } from "../console.ts";
import { parkAhead } from "./admin.ts";

const needsBody = "this needs a body; you have none right now";

export function addCreatureCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    {
      name: "forcetame",
      usage: "",
      help: "The creature you are looking at, up to 30 metres away, is your tribe's: no taming, and nothing for doing it well.",
      admin: true,
      run(ctx) {
        const c = ctx.client;
        const host = ctx.host;
        const me = c ? host.records.byPid.get(c.pid) : undefined;
        if (!c || c.ent < 0 || !me) return needsBody;
        const hit = host.containers.target(c, 30);
        const rec = hit >= 0 ? host.records.byPid.get(host.world.ents.pid[hit]!) : undefined;
        if (!rec || rec.keyHash !== null || rec.egg !== null || !rec.vitals || host.world.reg.defs[rec.kind]?.type !== "species") return "no creature there";
        if (host.world.trust.sameOwner(rec.team, me.team)) return "it is yours already";
        const why = host.taming.tryGive(rec, me, 0, "forced");
        if (why !== "") return why;
        return `tamed ${host.world.reg.ids[rec.kind]} level ${rec.genome ? rec.genome.level : 1}`;
      },
    },
    {
      name: "gmsummon",
      usage: "<species> [level]",
      examples: ["gmsummon pteranodon 150", "gmsummon helicopter"],
      help: "Put a creature four metres in front of you, your tribe's already and wearing its saddle where one is made for it; a vehicle is parked ahead as spawn parks it, your tribe's and fuelled. It may be named without its pack: pteranodon for core:pteranodon.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        const host = ctx.host;
        const me = c ? host.records.byPid.get(c.pid) : undefined;
        if (!c || c.ent < 0 || !me) return needsBody;
        const reg = host.world.reg;
        const kind = named(reg, args[0], "species");
        if (typeof kind === "string") return kind;
        const id = reg.ids[kind]!;
        if (reg.vehicle[kind]) {
          const parked = parkAhead(host, c, kind, me.team);
          return parked.e < 0 ? parked.said : `summoned ${parked.said}, your tribe's`;
        }
        const level = args[1] === undefined ? 1 : parseNumber(args[1]);
        if (!Number.isInteger(level) || level < 1 || level > 1000) return "level must be a whole number from 1 to 1000";
        const a = (c.heldYaw / 65536) * 2 * Math.PI;
        const e = host.spawnCreature(id, c.body.x + Math.sin(a) * 4, c.body.z + Math.cos(a) * 4, level, "admin");
        if (e < 0) return "no room for it there";
        const rec = host.records.byPid.get(host.world.ents.pid[e]!)!;
        const why = host.taming.tryGive(rec, me, 0, "forced");
        if (why !== "") {
          host.discardCreature(rec);
          return why;
        }
        const saddle = reg.saddleFits.indexOf(reg.family[kind]!);
        const tamed = `summoned ${id} level ${rec.genome ? rec.genome.level : level}, tamed`;
        if (saddle <= 0 || rec.grown !== 0) return tamed;
        // Worn as a saddle put on through its inventory is: out of the ledger until it is taken off.
        rec.saddle = saddle;
        host.records.dirty.add(rec.pid);
        host.refreshBody(rec);
        return `${tamed} and saddled`;
      },
    },
    {
      name: "hatch",
      usage: "[all]",
      help: "The egg you are looking at hatches now; with all, every egg in the world, and everything being carried is born.",
      admin: true,
      run(ctx, args) {
        const host = ctx.host;
        let why = "";
        const refused = (reason: string) => { if (why === "") why = reason; };
        if (args[0] === "all") {
          let n = 0;
          for (const rec of [...host.records.byPid.values()]) if (rec.egg && host.breeding.hatchNow(rec, refused)) n++;
          return why === "" ? `${n} hatched` : `${n} hatched. ${why}`;
        }
        const c = ctx.client;
        if (!c || c.ent < 0) return needsBody;
        const hit = host.containers.target(c, 8);
        const rec = hit >= 0 ? host.records.byPid.get(host.world.ents.pid[hit]!) : undefined;
        if (rec && host.breeding.hatchNow(rec, refused)) return "hatched";
        return why || "no egg there";
      },
    },
    {
      name: "destroywilddinos",
      usage: "",
      help: "Every wild creature is gone, with what it carried. The spawn regions fill again a group at each check.",
      admin: true,
      run(ctx) {
        const spawner = ctx.host.spawner;
        if (!spawner) return "the wild are not kept here: the map has no spawn region, or a -NoDinos flag is given";
        return `destroyed ${spawner.wipe()} wild creatures`;
      },
    },
    {
      name: "setwild",
      usage: "<stat> <points>",
      examples: ["setwild health 40"],
      help: `Set the wild points in a stat (0 to ${POINT_CAP}) of the creature of yours you are looking at, up to 30 metres away. Stats: ${STAT_NAMES.join(", ")}.`,
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        const host = ctx.host;
        const me = c ? host.records.byPid.get(c.pid) : undefined;
        if (!c || c.ent < 0 || !me) return needsBody;
        const reg = host.world.reg;
        const stat = STAT_NAMES.indexOf((args[0] ?? "") as (typeof STAT_NAMES)[number]);
        const points = parseNumber(args[1]);
        if (stat < 0) return `unknown stat; one of ${STAT_NAMES.join(", ")}`;
        if (!Number.isInteger(points) || points < 0 || points > POINT_CAP) return `points must be a whole number from 0 to ${POINT_CAP}`;
        const hit = host.containers.target(c, 30);
        const rec = hit >= 0 ? host.records.byPid.get(host.world.ents.pid[hit]!) : undefined;
        if (!rec || rec.keyHash !== null || rec.egg !== null || !rec.vitals || reg.defs[rec.kind]?.type !== "species") return "no creature there";
        if (rec.team === 0 || !host.world.trust.sameOwner(rec.team, me.team)) return "it is not yours";
        if (!reg.wildStats[rec.kind]!.includes(stat)) return `${reg.ids[rec.kind]} takes no wild points in ${STAT_NAMES[stat]}`;
        const g = (rec.genome ??= new Genome());
        g.wild[stat] = points;
        host.records.dirty.add(rec.pid);
        host.refreshBody(rec);
        const value = statOf(reg, rec, stat, 0);
        return `${STAT_NAMES[stat]}: ${points} wild points, value ${Number(value.toFixed(3))}, level ${g.level}`;
      },
    },
    {
      name: "carenow",
      usage: "",
      help: "The young creature of yours you are looking at, up to 30 metres away, wants its care now: a cuddle, a walk or a food. Look at it and press the use key to give it.",
      admin: true,
      run(ctx) {
        const c = ctx.client;
        const host = ctx.host;
        const me = c ? host.records.byPid.get(c.pid) : undefined;
        if (!c || c.ent < 0 || !me) return needsBody;
        const hit = host.containers.target(c, 30);
        const rec = hit >= 0 ? host.records.byPid.get(host.world.ents.pid[hit]!) : undefined;
        if (!rec || rec.keyHash !== null || host.world.reg.defs[rec.kind]?.type !== "species") return "nothing young there";
        if (rec.team !== 0 && !host.world.trust.sameOwner(rec.team, me.team)) return "it is not yours";
        return host.breeding.imprint.dueNow(rec);
      },
    },
    {
      name: "grow",
      usage: "",
      help: "The young creature you are looking at, up to 30 metres away, is grown now.",
      admin: true,
      run(ctx) {
        const c = ctx.client;
        const host = ctx.host;
        if (!c || c.ent < 0) return needsBody;
        const hit = host.containers.target(c, 30);
        const rec = hit >= 0 ? host.records.byPid.get(host.world.ents.pid[hit]!) : undefined;
        return rec && host.breeding.growNow(rec) ? "grown" : "nothing young there";
      },
    },
  ];
  con.add(...commands);
}
