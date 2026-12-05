// The console's fields (server/fields.ts): list them, raise one where the admin stands or at a place, set, strike, break
// or take one away, and set the orb's mode. Behind Fields.Admin, or an admin's cheats. A spawn's safe zone is
// `field here 40 safe`; a dome on the seabed, whose inside is air, `field here 40 shots dry`.

import { parseNumber } from "../../shared/console.ts";
import { FIELD_DRY, FIELD_HIDDEN, OWNER_WORLD } from "../../shared/sim/field-flags.ts";
import type { CommandContext, ConsoleCommand } from "../console.ts";
import { ORB_MODES, modeOf } from "../fields.ts";

/** The permission the console's fields need. */
export const FIELDS_ADMIN = "Fields.Admin";
/** The permission that passes an admin's sealed field. */
const ADMIN_ENTER = "Fields.Enter";
const MODES = ["shots", "sealed", "safe", "wall", "arena"];
const USAGE = `usage: field list | here <radius> [${MODES.join(" | ")}] [dry] | add <x> <y> <z> <radius> [mode] [dry] | set <id> <mode | radius <m> | visible <rim | shell | hidden>> | hit <id> <points> | break <id> | remove <id> | orb [${ORB_MODES.join(" | ")}]`;

function allowed(ctx: CommandContext): boolean {
  const c = ctx.client;
  if (!c || c.passwordCheats || ctx.host.creative.forAll) return true;
  const subject = ctx.host.subjectOf(c);
  return !!subject && (ctx.host.permissions.has(subject, FIELDS_ADMIN) || ctx.host.permissions.mayRun(subject, "field"));
}

export function fieldCommands(): ConsoleCommand[] {
  return [
    {
      name: "field",
      usage: USAGE.slice("usage: field ".length),
      help: "Fields. `list` shows each; `here` raises one where you stand, `add` at a place, in a mode (shots stops shots from outside; sealed also bars bodies but those holding Fields.Enter; safe harms nothing inside; wall bars everyone; arena holds everyone in), and `dry` after it holds the water out; `set` changes one; `hit` and `break` strike one; `remove` takes it away; `orb` sets the orbs' mode.",
      examples: ["field list", "field here 40 safe", "field here 30 shots dry", "field add 1200 30 900 25 sealed", "field set 3 radius 30", "field remove 3", "field orb sealed"],
      admin: false,
      run(ctx, args) {
        if (!allowed(ctx)) return `denied: this needs ${FIELDS_ADMIN}`;
        const { fieldEngine: fields, world, records } = ctx.host;
        const verb = args[0];
        const id = parseNumber(args[1]);
        if (verb === "list") {
          const rows = fields.rows();
          if (rows.length === 0) return "no fields";
          return rows.map((i) => {
            const f = fields.view(i)!;
            const owner = f.owner === OWNER_WORLD ? "the world" : `team ${f.owner}`;
            return `${i}: ${f.tag} of ${owner}, ${f.state}, ${f.now.toFixed(1)} m at ${f.x.toFixed(0)} ${f.y.toFixed(0)} ${f.z.toFixed(0)}, ${Number.isFinite(f.left) ? `${Math.round(f.left)} of ${Math.round(f.pool)}` : "no pool"}`;
          }).join("\n");
        }
        if (verb === "here" || verb === "add") {
          let x: number, y: number, z: number, rest: string[];
          if (verb === "here") {
            const rec = ctx.client ? records.byPid.get(ctx.client.pid) : undefined;
            const e = rec ? records.entOf.get(rec.pid) : undefined;
            if (e === undefined) return "this needs a survivor in the world";
            [x, y, z, rest] = [world.ents.x[e]!, world.ents.y[e]!, world.ents.z[e]!, args.slice(1)];
          } else [x, y, z, rest] = [parseNumber(args[1]), parseNumber(args[2]), parseNumber(args[3]), args.slice(4)];
          const radius = parseNumber(rest[0]);
          const dry = rest[rest.length - 1] === "dry" && rest.length > 1;
          const mode = (dry ? rest.slice(1, -1) : rest.slice(1))[0] ?? "shots";
          const kind = modeOf(mode, ADMIN_ENTER);
          if (![x, y, z, radius].every(Number.isFinite) || !kind) return USAGE;
          const made = fields.raise("admin", { x, y, z, radius, owner: OWNER_WORLD, ...kind, flags: kind.flags | (dry ? FIELD_DRY : 0), pool: Infinity, takes: [0, 0, 0, 0, 0, 0], regen: 0, tag: "admin", look: 2 });
          return typeof made === "string" ? made : `field ${made} raised: ${radius} m, ${mode}${dry ? ", dry" : ""}`;
        }
        if (verb === "orb") {
          if (args[1] === undefined) return `the orbs' fields are ${ctx.host.rules.on("OrbShield") ? ctx.host.rules.text("OrbShieldMode") : "off"}`;
          if (!(ORB_MODES as readonly string[]).includes(args[1])) return USAGE;
          const why = ctx.host.setSetting("OrbShieldMode", args[1]) || (args[1] !== "off" ? ctx.host.setSetting("OrbShield", "True") : "");
          if (why) return why;
          fields.layOrbs();
          return `the orbs' fields are ${args[1]}`;
        }
        if (!fields.view(id)) return verb === undefined ? USAGE : `no field ${args[1] ?? ""}`;
        if (verb === "remove") {
          fields.remove(id);
          return `field ${id} removed`;
        }
        if (verb === "break") {
          fields.breakRow(id, ctx.client?.pid ?? 0);
          return `field ${id} broken`;
        }
        if (verb === "hit") {
          const points = parseNumber(args[2]);
          if (!(points > 0)) return USAGE;
          fields.hit(id, points, ctx.client?.pid ?? 0);
          return `field ${id} struck for ${points}`;
        }
        if (verb === "set") {
          const what = args[2];
          if (what === "radius") {
            const r = parseNumber(args[3]);
            if (!(r > 0)) return USAGE;
            fields.resize(id, r, 0);
            return `field ${id} is ${r} m`;
          }
          if (what === "visible") {
            const look = args[3] === "rim" ? 1 : args[3] === "shell" ? 2 : args[3] === "hidden" ? -1 : NaN;
            if (Number.isNaN(look)) return USAGE;
            const f = fields.view(id)!;
            fields.set(id, look < 0 ? { flags: f.flags | FIELD_HIDDEN } : { look, flags: f.flags & ~FIELD_HIDDEN });
            return `field ${id} is drawn ${args[3]}`;
          }
          const kind = what ? modeOf(what, ADMIN_ENTER) : null;
          if (!kind) return USAGE;
          // A dry field stays dry in its new mode.
          fields.set(id, { rule: kind.rule, perm: kind.perm ?? "", flags: kind.flags | (fields.view(id)!.flags & FIELD_DRY) });
          return `field ${id} is ${what}`;
        }
        return USAGE;
      },
    },
  ];
}
