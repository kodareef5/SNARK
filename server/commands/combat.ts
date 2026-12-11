import { parseNumber } from "../../shared/console.ts";
import type { ItemDef, StructureDef } from "../../shared/content/defs.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { V_TORPOR } from "../../shared/sim/vitals.ts";
import { SLOT_OF_ZONE, HUMAN_ZONE_COUNT, ZONE_NAMES } from "../../shared/anim/human.ts";
import { PIECE_SCALE } from "../../shared/sim/damage.ts";
import { QUALITY_MUL } from "../../shared/sim/items.ts";
import { startBase } from "../../shared/world/lattice/place.ts";
import { fortressCommand, furnishCommand, sightCommand } from "./fortress.ts";
import { actorOf, named, type Console, type ConsoleCommand } from "../console.ts";
import type { Host } from "../host.ts";
import type { EntityRecord } from "../records.ts";

/** Item names without their namespace, and a count. */
const KITS: Readonly<Record<string, readonly (readonly [string, number])[]>> = {
  tools: [["hatchet", 1], ["pick", 1], ["spear", 1]],
  bow: [["bow", 1], ["arrow_stone", 40], ["arrow_tranq", 20], ["arrow_flame", 20]],
  crossbow: [["crossbow", 1], ["arrow_stone", 40]],
  rifle: [["rifle", 1], ["round_rifle", 30], ["dart_tranq", 20], ["scope", 1]],
  pistol: [["pistol", 1], ["round_pistol", 60]],
  shotgun: [["shotgun", 1], ["round_shotgun", 40]],
  grenades: [["grenade", 10]],
  bola: [["bola", 10]],
  clouds: [["grenade_smoke", 10], ["grenade_poison", 10]],
  flare: [["flare_gun", 3]],
  plasma: [["rifle_plasma", 1], ["pistol_plasma", 1], ["plasma_cell", 200], ["plasma_charge", 200]],
};
// The practice mannequin has its own fitted meshes. Meridian is cut for the survivor rigs.
const TARGET_ARMOR: readonly string[] = ["cloth", "hide", "chitin", "flak"];
const TIERS: readonly string[] = [...TARGET_ARMOR, "meridian"];
const PIECES: readonly string[] = ["hat", "shirt", "gloves", "pants", "boots"];

/** Mints one of the item and moves it to the armor slot it is worn in. False if the record has no such slot. */
export function dress(host: Host, rec: EntityRecord, item: number): boolean {
  const inv = host.items.inv(rec);
  const slot = host.world.reg.wearSlot[item]!;
  if (inv.armor < 0 || slot < 0 || host.items.mint(rec, item, 1) !== 1) return false;
  for (let s = 0; s < inv.bag; s++) {
    if (inv.item[s] === item) return host.items.move(rec, s, rec, inv.armor + slot, 1) === 1;
  }
  return false;
}

/** Every dev kit's name: a weapon with what it fires, or an armor set. */
const DEV_KITS: readonly string[] = [...Object.keys(KITS), ...TIERS];

/**
 * The shop's kit by its id where the shop is open (server/shop/shop.ts), else a dev kit an admin gives itself. One word
 * serves both, as ArkShop's /kit and the old admin kit each took it.
 */
const kitCommand: ConsoleCommand = {
  name: "kit",
  usage: "[kit]",
  examples: ["kit", "kit starter", "kit bow", "kit meridian"],
  help: `Take a use of one of the shop's kits, or with no name list yours. An admin may also give itself a dev kit: ${DEV_KITS.join(", ")}.`,
  admin: false,
  run(ctx, args) {
    const c = ctx.client;
    const rec = c ? ctx.host.records.byPid.get(c.pid) : undefined;
    if (!c || !rec) return "this needs a survivor";
    const name = (args[0] ?? "").toLowerCase();
    const open = ctx.host.points.enabled();
    if (open && name === "") return ctx.host.shop.kits(c);
    if (open && ctx.host.shop.book().kits.some((k) => k.id === name)) return ctx.host.shop.kit(c, name).text;
    const kit = KITS[name] ?? (TIERS.includes(name) ? PIECES.map((p) => [`${name}_${p}`, 1] as const) : null);
    if (!kit) return open ? `There is no kit called "${name}". Type kit to see yours.` : `no kit "${name}"; one of ${DEV_KITS.join(", ")}`;
    if (!ctx.host.console.isAdmin(ctx) && !ctx.host.console.granted(ctx, kitCommand)) return "denied: cheats are not enabled for you";
    ctx.host.acts.write(actorOf(ctx), `kit ${args.join(" ")}`);
    const reg = ctx.host.world.reg;
    const out: string[] = [];
    for (const [what, n] of kit) {
      const item = reg.index.get(`core:${what}`)!;
      const made = ctx.host.items.mint(rec, item, n);
      const def = reg.defs[item] as ItemDef;
      out.push(`${made} ${def.label ?? what}${made < n ? ` (${n - made} did not fit)` : ""}`);
    }
    return `gave ${out.join(", ")}`;
  },
};

export function addCombatCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    fortressCommand,
    furnishCommand,
    sightCommand,
    {
      name: "dummy",
      usage: `[${TARGET_ARMOR.join("|")}]`,
      examples: ["dummy cloth"],
      help: "Stand a target three metres in front of you, bare or in a full set of armor. It takes hits by zone as a survivor does.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        if (!c || c.ent < 0) return "this needs a body; you have none right now";
        const host = ctx.host;
        const reg = host.world.reg;
        const tier = args[0];
        if (tier !== undefined && !TARGET_ARMOR.includes(tier)) return `no armor "${tier}"; one of ${TARGET_ARMOR.join(", ")}`;
        const a = (c.heldYaw / 65536) * 2 * Math.PI;
        const e = host.spawnCreature("core:dummy", c.body.x + Math.sin(a) * 3, c.body.z + Math.cos(a) * 3, 1);
        if (e < 0) return "no room for it there";
        const ents = host.world.ents;
        const rec = host.records.byPid.get(ents.pid[e]!)!;
        // The dummy faces the caller.
        ents.yaw[e] = rec.yaw = (c.heldYaw + 32768) & 0xffff;
        if (tier !== undefined) for (const piece of PIECES) dress(host, rec, reg.index.get(`core:${tier}_${piece}`)!);
        host.refreshBody(rec);
        return tier === undefined ? "a bare dummy" : `a dummy in ${tier}`;
      },
    },
    kitCommand,
    {
      name: "armor",
      usage: `<${TIERS.join("|")}|off>`,
      examples: ["armor hide", "armor off"],
      help: "Put a full set of armor on yourself, in place of whatever you wear; or take off what you wear.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        const rec = c ? ctx.host.records.byPid.get(c.pid) : undefined;
        if (!c || !rec) return "this needs a survivor";
        const tier = args[0] ?? "";
        if (tier !== "off" && !TIERS.includes(tier)) return `no armor "${tier}"; one of ${TIERS.join(", ")}, or off`;
        const items = ctx.host.items;
        const inv = items.inv(rec);
        if (inv.armor < 0) return "you cannot wear armor";
        for (let k = 0; k < PIECES.length; k++) if (inv.item[inv.armor + k] !== 0) items.burn(rec, inv.armor + k, 1);
        if (tier === "off") return "armor off";
        const reg = ctx.host.world.reg;
        let worn = 0;
        for (const piece of PIECES) if (dress(ctx.host, rec, reg.index.get(`core:${tier}_${piece}`)!)) worn++;
        return worn === PIECES.length ? `wearing ${tier}` : `wearing ${worn} pieces of ${tier}; your bag had no room to make the rest`;
      },
    },
    {
      name: "hitzones",
      usage: "",
      help: "What a hit on each part of your body is multiplied by, the armor over each part, and the last blow the server resolved.",
      admin: false,
      run(ctx) {
        const c = ctx.client;
        const rec = c ? ctx.host.records.byPid.get(c.pid) : undefined;
        if (!c || !rec) return "this needs a survivor";
        const reg = ctx.host.world.reg;
        const zones = reg.zoneMul[rec.kind];
        if (!zones) return "your body has no zones";
        const inv = ctx.host.items.inv(rec);
        const lines: string[] = [];
        for (let z = 1; z < HUMAN_ZONE_COUNT; z++) {
          const at = inv.armor >= 0 ? inv.armor + SLOT_OF_ZONE[z]! : -1;
          const rating = at >= 0 && inv.item[at] !== 0 && inv.dur[at]! > 0 ? reg.armor[inv.item[at]!]! * (QUALITY_MUL[inv.quality[at]!] ?? 1) * PIECE_SCALE : 0;
          lines.push(`${ZONE_NAMES[z]!.padEnd(11)} x${zones[z]}  armor ${Math.round(rating)}  takes ${Math.round((100 / (100 + rating)) * zones[z]! * 100)}%`);
        }
        const last = ctx.host.combat.last;
        if (ctx.host.combat.hits > 0) lines.push(`last blow: ${Number(last.damage.toFixed(1))} to the ${ZONE_NAMES[last.zone] ?? "body"}, ${Number(last.blocked.toFixed(1))} stopped by armor${last.killed ? ", fatal" : ""}`);
        return lines.join("\n");
      },
    },
    {
      name: "audit",
      usage: "",
      help: "Check every item in the world against the ledger of what was made and destroyed.",
      admin: true,
      run(ctx) {
        const wrong = ctx.host.items.audit();
        return wrong.length === 0 ? "the ledger balances" : wrong.join("\n");
      },
    },
    {
      name: "place",
      usage: "<structure>",
      help: "Stand something built three metres in front of you, facing you: wall, wall_wood, wall_thatch, wall_metal, crate, and the rest.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        if (!c || c.ent < 0) return "this needs a body; you have none right now";
        const world = ctx.host.world;
        const reg = world.reg;
        const kind = named(reg, args[0], "structure");
        if (typeof kind === "string") return kind;
        const def = reg.defs[kind] as StructureDef;
        const a = (c.heldYaw / 65536) * 2 * Math.PI;
        const x = c.body.x + Math.sin(a) * 3;
        const z = c.body.z + Math.cos(a) * 3;
        const team = ctx.host.records.byPid.get(c.pid)?.team ?? 0;
        let bottom = -def.half[1];
        if (def.class === "static" && def.shape && !def.paint && !def.bent) {
          const shape = reg.defs[reg.index.get(def.shape)!];
          if (shape?.type === "shape") {
            // A roadside prop's origin may be at its feet or partway up its pillars.
            bottom = 0;
            for (const box of shape.boxes) bottom = Math.min(bottom, box.at[1] - box.half[1]);
            for (const hull of shape.hulls ?? []) for (const corner of hull.corners) bottom = Math.min(bottom, corner[1]);
          }
        }
        const y = world.hf.heightAt(x, z) - bottom;
        // A screen faces the one who set it down, so its picture is what they see.
        const yaw = reg.screenFace[kind] ? (c.heldYaw + 32768) & 0xffff : c.heldYaw & 0xffff;
        // A piece that may begin a base begins one, as one set down by hand does. Any other stands by its pose, in no base.
        const begins = team !== 0 && reg.forms.def[kind]?.root !== undefined;
        const limit = ctx.host.build.limits.words(kind, x, y, z, null, team);
        if (limit) return limit;
        const ref = begins ? startBase(world.structs, kind, { x: Math.round(x * STRUCT_UNITS), y: Math.round(y * STRUCT_UNITS), z: Math.round(z * STRUCT_UNITS), yaw }, team, def.hp) : world.structs.add(kind, x, y, z, yaw, team, def.hp);
        // A bed is one only with its record, as one built is (Build.place).
        if (ref >= 0 && reg.isBed[kind] === 1) ctx.host.fixtures.ensure(ref);
        // A device is one only with its record too, and its def hears it was set down.
        if (ref >= 0 && reg.device[kind] != null) ctx.host.devices.placed(c.pid, ref);
        return ref < 0 ? "this piece does not fit there" : `placed ${def.id} (${def.hp} health)`;
      },
    },
    {
      name: "buff",
      usage: "<name> [seconds] | off <name>",
      examples: ["buff burning 10", "buff off burning"],
      help: "Put something on yourself that acts for a time (burning, stunned, tranquilized, injured, god), or take it off.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        const rec = c ? ctx.host.records.byPid.get(c.pid) : undefined;
        if (!c || !rec) return "this needs a survivor";
        const reg = ctx.host.world.reg;
        const off = args[0] === "off";
        const name = (off ? args[1] : args[0]) ?? "";
        const buff = named(reg, name, "buff");
        if (typeof buff === "string") return buff;
        if (off) return ctx.host.buffs.take(rec, buff) ? `${reg.ids[buff]} off` : `you are not under ${reg.ids[buff]}`;
        const seconds = args[1] === undefined ? undefined : parseNumber(args[1]);
        if (seconds !== undefined && !(seconds > 0 && seconds <= 86400)) return "seconds must be above 0 and at most 86400";
        ctx.host.buffs.give(rec, buff, 0, seconds);
        return `${reg.ids[buff]} on`;
      },
    },
    {
      name: "hurt",
      usage: "<points> [torpor]",
      help: "Take that much of your own health, and add that much torpor.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        const rec = c ? ctx.host.records.byPid.get(c.pid) : undefined;
        if (!c || !rec) return "this needs a survivor";
        const points = parseNumber(args[0]);
        const torpor = args[1] === undefined ? 0 : parseNumber(args[1]);
        if (!(points >= 0) || !(torpor >= 0)) return "usage: hurt <points> [torpor]";
        const taken = ctx.host.survival.hurt(rec, points, 0);
        if (torpor > 0 && !rec.dead) ctx.host.survival.add(rec, V_TORPOR, torpor);
        return `took ${Number(taken.toFixed(1))} health${torpor > 0 ? ` and ${torpor} torpor` : ""}`;
      },
    },
  ];
  con.add(...commands);
}
