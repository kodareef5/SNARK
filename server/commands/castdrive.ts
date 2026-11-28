// Cheats to watch Cast's drivers by what they mean to do: a person of Cast's in a car near the admin chases it, gets
// away from it, parks where it looks, or drives to a point; caststop takes them away. The stage drives them as it
// drives everyone (server/cast/stage.ts), and keeps them while the admin is near.

import { parseNumber } from "../../shared/console.ts";
import type { Traits } from "../../shared/cast/catalogue.ts";
import { isWheelVehicle } from "../../shared/sim/vehicle.ts";
import type { Errand } from "../cast/stage.ts";
import type { Intent } from "../cast/style.ts";
import { named, type CommandContext, type ConsoleCommand } from "../console.ts";
import { lookPlace } from "../pins.ts";

const needsBody = "this needs a body; you have none right now";

/** Who drives for an intent, and in what, unless a vehicle is named. */
const WHO: Record<Intent, { archetype: string; kind: string; who: string }> = {
  chase: { archetype: "cast:cop", kind: "core:patrol_sedan", who: "an officer" },
  getaway: { archetype: "cast:gang_red", kind: "core:muscle_car", who: "a gang member" },
  park: { archetype: "cast:worker", kind: "core:compact", who: "a worker" },
  cruise: { archetype: "cast:pedestrian", kind: "core:compact", who: "someone" },
  hurry: { archetype: "cast:worker", kind: "core:fastback", who: "a worker" },
  highway: { archetype: "cast:worker", kind: "core:berlinetta", who: "a worker" },
  creep: { archetype: "cast:pedestrian", kind: "core:panel_van", who: "someone" },
};
/** Words that make the driver one of a character, each a trait set near an end. */
const CHARACTER: Record<string, Partial<Traits>> = {
  bold: { bold: 0.95 }, timid: { bold: 0.05 }, calm: { calm: 0.95 }, wild: { calm: 0.05 }, playful: { playful: 0.95 },
};
const CHARACTER_WORDS = Object.keys(CHARACTER).join(", ");
/** Metres a drive goes ahead when no point is looked at or named, and the most a look reaches for one. */
const AHEAD_M = 100, LOOK_M = 300;

interface Read {
  kind: string;
  traits: Partial<Traits>;
  back: boolean;
  here: boolean;
  metres: number;
  place: string;
}

/** The words after a command: a vehicle, character words, `back`, `here`, metres, or the name of a place. */
function read(ctx: CommandContext, words: readonly string[], intent: Intent, places: boolean): Read | string {
  const reg = ctx.host.world.reg;
  const out: Read = { kind: WHO[intent].kind, traits: {}, back: false, here: false, metres: NaN, place: "" };
  for (const w of words) {
    const word = w.toLowerCase();
    if (CHARACTER[word]) Object.assign(out.traits, CHARACTER[word]);
    else if (word === "back") out.back = true;
    else if (word === "here") out.here = true;
    else if (places && parseNumber(word) > 0) out.metres = parseNumber(word);
    else if (places && ctx.host.cast.cast.world.places().some((p) => p.name.toLowerCase().startsWith(word))) out.place = word;
    else {
      const kind = named(reg, w, "species");
      if (typeof kind === "string") return kind;
      const v = reg.vehicle[kind];
      if (!v || !isWheelVehicle(v) || !v.seats.some((s) => s.driver)) return `${reg.ids[kind]} is not a car`;
      out.kind = reg.ids[kind]!;
    }
  }
  return out;
}

/** Puts a driver of Cast's in a car `ahead` metres from the admin, its look turned by `from` (else about it where that
 * has no room), facing its look turned by `turn`, with the order; what was done, or why not. */
function put(ctx: CommandContext, intent: Intent, r: Read, ahead: number, turn: number, errand: Omit<Errand, "by" | "intent">, from = 0): string {
  const c = ctx.client!, host = ctx.host;
  const look = (c.heldYaw / 65536) * 2 * Math.PI;
  const at: { x: number; z: number; yaw: number }[] = [];
  // That way first, then to its right, its left and opposite, as far.
  for (const side of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const a = look + from + side;
    at.push({ x: c.body.x + Math.sin(a) * ahead, z: c.body.z + Math.cos(a) * ahead, yaw: look + turn });
  }
  const o: Errand = { by: c.name, intent, ...errand };
  const pid = host.cast.stage.errand(o, r.kind, WHO[intent].archetype, at, r.traits);
  if (typeof pid === "string") return pid;
  const traits = Object.keys(r.traits).length ? ` (${Object.entries(r.traits).map(([k, v]) => `${k} ${v}`).join(", ")})` : "";
  return `${WHO[intent].who}${traits} in a ${r.kind} near you, getting in`;
}

/** Where the admin looks on the ground within LOOK_M, else where it stands. */
function looked(ctx: CommandContext): { x: number; z: number; at: boolean } {
  const c = ctx.client!, out = { x: 0, z: 0 };
  return lookPlace(ctx.host.world, c.ent, LOOK_M, out) ? { ...out, at: true } : { x: c.body.x, z: c.body.z, at: false };
}

export function castDriveCommands(): ConsoleCommand[] {
  return [
    {
      name: "castchase",
      usage: "[vehicle] [bold|timid|calm|wild|playful]",
      examples: ["castchase", "castchase muscle_car bold"],
      help: `One of Cast's officers in a patrol car 30 metres ahead comes after you, on foot or in whatever you drive, as long as you are within 500 metres. A vehicle may be named; ${CHARACTER_WORDS} make who drives it so. caststop takes it away.`,
      admin: true,
      run(ctx, args) {
        if (!ctx.client || ctx.client.ent < 0) return needsBody;
        const r = read(ctx, args, "chase", false);
        if (typeof r === "string") return r;
        return `${put(ctx, "chase", r, 30, Math.PI, {})}; it chases you`;
      },
    },
    {
      name: "castgetaway",
      usage: "[vehicle] [bold|timid|calm|wild|playful]",
      examples: ["castgetaway", "castgetaway fastback calm"],
      help: `One of Cast's gang in a fast car 12 metres ahead gets away from you, the way away from you that it can, while you are within 500 metres: give chase. A vehicle may be named; ${CHARACTER_WORDS} make who drives it so. caststop takes it away.`,
      admin: true,
      run(ctx, args) {
        if (!ctx.client || ctx.client.ent < 0) return needsBody;
        const r = read(ctx, args, "getaway", false);
        if (typeof r === "string") return r;
        return `${put(ctx, "getaway", r, 12, 0, {})}; it runs from you`;
      },
    },
    {
      name: "castpark",
      usage: "[back] [here] [vehicle] [bold|timid|calm|wild|playful]",
      examples: ["castpark", "castpark back", "castpark here taxi"],
      help: `One of Cast's people in a car beside you parks where you look (here: where you stand), facing the way you face; back has it back in. A vehicle may be named; ${CHARACTER_WORDS} make who drives it so. caststop takes it away.`,
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        if (!c || c.ent < 0) return needsBody;
        const r = read(ctx, args, "park", false);
        if (typeof r === "string") return r;
        const p = r.here ? { x: c.body.x, z: c.body.z, at: false } : looked(ctx);
        const spot = { x: p.x, z: p.z, yaw: (c.heldYaw / 65536) * 2 * Math.PI, back: r.back };
        return `${put(ctx, "park", r, 12, 0, { spot }, p.at ? 0 : Math.PI)}; it parks ${r.back ? "backing in " : ""}${p.at ? `where you look, ${Math.round(Math.hypot(p.x - c.body.x, p.z - c.body.z))} m off` : "where you stand"}`;
      },
    },
    {
      name: "castdrive",
      usage: "<cruise|hurry|highway|creep> [metres|place] [vehicle] [bold|timid|calm|wild|playful]",
      examples: ["castdrive highway 600", "castdrive hurry", "castdrive cruise obelisk", "castdrive creep compact timid"],
      help: `One of Cast's people in a car beside you drives as it would on its way somewhere: cruise about town, hurry, take the highway or creep. It goes where you look, or so many metres ahead, or to a place by the start of its name (a spawn point or a landmark), and stays there. A vehicle may be named; ${CHARACTER_WORDS} make who drives it so. caststop takes it away.`,
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        if (!c || c.ent < 0) return needsBody;
        const intent = (args[0] ?? "").toLowerCase() as Intent;
        if (!["cruise", "hurry", "highway", "creep"].includes(intent)) return "say how: castdrive cruise, hurry, highway or creep";
        const r = read(ctx, args.slice(1), intent, true);
        if (typeof r === "string") return r;
        const w = ctx.host.cast.cast.world, look = (c.heldYaw / 65536) * 2 * Math.PI;
        const place = r.place ? w.places().find((p) => p.name.toLowerCase().startsWith(r.place))! : null;
        let to: { x: number; z: number; at: boolean };
        if (place) to = { x: place.x, z: place.z, at: false };
        else if (r.metres > 0) to = { x: c.body.x + Math.sin(look) * r.metres, z: c.body.z + Math.cos(look) * r.metres, at: false };
        else {
          const p = looked(ctx);
          to = p.at ? p : { x: c.body.x + Math.sin(look) * AHEAD_M, z: c.body.z + Math.cos(look) * AHEAD_M, at: false };
        }
        to.x = Math.min(w.sizeX - 8, Math.max(8, to.x));
        to.z = Math.min(w.sizeZ - 8, Math.max(8, to.z));
        const where = place ? place.name : `${Math.round(Math.hypot(to.x - c.body.x, to.z - c.body.z))} m off`;
        return `${put(ctx, intent, r, 8, 0, { to: { x: to.x, z: to.z } })}; it drives to ${where} (${intent})`;
      },
    },
    {
      name: "caststop",
      usage: "[all]",
      examples: ["caststop", "caststop all"],
      help: "Takes the drivers you put with castchase, castgetaway, castpark and castdrive from the world at once, cars and all; all takes everyone's.",
      admin: true,
      run(ctx, args) {
        const all = args[0] === "all";
        if (!all && !ctx.client) return "say caststop all";
        const n = ctx.host.cast.stage.stopOrders(all ? null : ctx.client!.name);
        return n === 0 ? "no drivers of yours about" : `${n} driver${n === 1 ? "" : "s"} taken away`;
      },
    },
  ];
}
