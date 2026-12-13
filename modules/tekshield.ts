// Tek shields: ARK's Tek Forcefield as a module written against the contract alone (server/api). A generator raises a
// dome its tribe walks and shoots through and strangers do not. The dome soaks fire, blasts and energy in its pool, and
// burns element by its size. The engine bars bodies, stops shots and keeps the pool (server/fields.ts); this holds the
// rules: who may place one, how many, how far apart, its panel, and what its tribe's log says. A vacuum shield's field is
// also dry: below the sea or a lake its inside is air. It burns more element, and its water comes back with the lead.

import type { DeviceView, Panel } from "../server/api/device.ts";
import type { FieldPatch, FieldSpec, FieldView } from "../server/api/fields.ts";
import { FIELD_BAR_IN, FIELD_BAR_OUT, FIELD_DRY, FIELD_STOP_IN } from "../server/api/fields.ts";
import type { ModuleContext, ModuleDef, SettingDecl } from "../server/api/module.ts";
import { TICK_RATE } from "../shared/coords.ts";

const KINDS = ["core:tek_shield", "core:tek_shield_on"];
const TAG = "tekshield";
const ELEMENT = "core:element";
/** Metres a foundation is across, for the spacing. */
const FOUNDATION = 3;
/** Metres between the radii a panel offers. */
const RADIUS_STEP = 1.5;
/** Seconds the panel's status line shows a time to the second up to. */
const CLOCK_MOST = 3600;
/** The panel's types, by the index its choice sends. */
const TYPES = ["Shield", "Vacuum"];

const SETTINGS: readonly SettingDecl[] = [
  { name: "TekShieldHealth", kind: "number", default: 500000, min: 1, max: 1e9, doc: "Points a shield's pool soaks before it breaks.", public: true, live: true },
  { name: "TekShieldUnbreakable", kind: "bool", default: false, doc: "A shield's pool never runs out: it stops what it takes until its generator is switched off, loses power or is destroyed.", public: true, live: true },
  { name: "TekShieldGeneratorHealth", kind: "number", default: 10000, min: 1, max: 1e9, doc: "Health of the emitter under the dome. A damaged emitter keeps its fraction of health when this changes.", public: true, live: true },
  { name: "TekShieldTakes", kind: "list", default: ["0", "0", "0", "1", "1", "1"], doc: "The share of each damage type its pool takes: melee, pierce, bullet, fire, explosive, energy. The others stop at the shell and take nothing.", public: true, live: true },
  { name: "ShieldRegenDelayInSeconds", kind: "number", default: 300, min: 0, max: 86400, doc: "Seconds after a blow before a shield's pool regrows.", live: true },
  { name: "TekShieldRegenPerSecond", kind: "number", default: 0, min: 0, max: 1e7, doc: "Points a shield's pool regrows a second. 0 is none, as ARK has it.", live: true },
  { name: "ShieldRespawnDelayInSeconds", kind: "number", default: 3600, min: 0, max: 604800, doc: "Seconds a powered generator waits after a break. Changes apply to the next break.", live: true },
  { name: "TekShieldBreaksGenerator", kind: "bool", default: false, doc: "A broken shield destroys its generator. With this off, the generator loses its element and keeps at most 10% of its maximum health.", live: true },
  { name: "ShieldPowerUpTimeInSeconds", kind: "number", default: 300, min: 0, max: 86400, doc: "Seconds a shield charges before it stands. Changes apply to the next charge.", public: true, live: true },
  { name: "TekShieldMinRadius", kind: "number", default: 6, min: 1.5, max: 100, doc: "Minimum radius in metres for new placements and panel choices. Raising it leaves smaller domes in place.", live: true },
  { name: "TekShieldMaxRadius", kind: "number", default: 42, min: 1.5, max: 200, doc: "Largest radius the tribe can choose, in metres. Set 75 for a dome 150 m across. Lowering it shrinks larger domes at the configured resize speed.", public: true, live: true },
  { name: "TekShieldResizeMetresPerSecond", kind: "number", default: 1, min: 0, max: 100, doc: "How fast a shield grows or shrinks to a new radius. 0 is at once.", live: true },
  { name: "TekShieldElementPerHourMin", kind: "number", default: 1, min: 0.01, max: 1000, doc: "Element an hour a shield of the smallest radius burns.", live: true },
  { name: "TekShieldElementPerHourMax", kind: "number", default: 10, min: 0.01, max: 1000, doc: "Element an hour a shield of the largest radius burns.", live: true },
  { name: "TekShieldRequiresPower", kind: "bool", default: true, doc: "A shield needs a lit Tek Generator in reach from its tribe or an ally.", public: true, live: true },
  { name: "MinShieldPlacementDistanceInFoundations", kind: "number", default: 10, min: 0, max: 1000, doc: "Minimum horizontal spacing between shield centres in foundations of 3 m. The domes must also clear each other.", live: true },
  { name: "TekShieldsPerTribe", kind: "whole", default: 6, min: 0, max: 1000, doc: "Shield emitters each tribe may place, including idle ones. Set 0 to prevent new placements.", public: true, live: true },
  { name: "MaxTekShields", kind: "whole", default: 64, min: 0, max: 128, doc: "Shield emitters allowed across all tribes on the map, including idle ones.", live: true },
  { name: "TekShieldTrapsEnemies", kind: "bool", default: false, doc: "A stranger inside a shield as it rises may not walk out either.", live: true },
  { name: "TekShieldEjectsOnLogin", kind: "bool", default: true, doc: "A stranger inside a closed shield moves outside on login or on leaving ghost mode. An open door admits guests.", live: true },
  { name: "TekShieldVacuum", kind: "bool", default: true, doc: "A shield may be set to Vacuum, which holds the water out: below the sea or a lake its inside is air. Off, every vacuum shield is a plain one.", public: true, live: true },
  { name: "TekShieldVacuumBurn", kind: "number", default: 2, min: 0.01, max: 100, doc: "How many times as much element a vacuum shield burns as a plain one of its size.", live: true },
];

interface Bag {
  on: boolean;
  radius: number;
  open: boolean;
  /** It holds the water out (FIELD_DRY). */
  vacuum: boolean;
  field: number;
  /** The tick a broken shield may rise again from, 0 for none: kept through its switch, a restart, and no pickup. */
  downUntil: number;
}

function tekShield(m: ModuleContext): void {
  const num = (k: string): number => m.rules.num(k);
  const minR = (): number => num("TekShieldMinRadius");
  const wound = (): number => (m.rules.on("TekShieldBreaksGenerator") ? 0 : 0.1);
  const pool = (): number => (m.rules.on("TekShieldUnbreakable") ? Infinity : num("TekShieldHealth"));
  const maxR = (): number => Math.max(minR(), num("TekShieldMaxRadius"));
  const takes = (): number[] => {
    const words = m.rules.list("TekShieldTakes");
    return Array.from({ length: 6 }, (_, k) => Math.max(0, Number(words[k] ?? 0) || 0));
  };
  const vacuumOn = (): boolean => m.rules.on("TekShieldVacuum");
  const perHour = (bag: Bag): number => {
    const [lo, hi, a, b] = [minR(), maxR(), num("TekShieldElementPerHourMin"), num("TekShieldElementPerHourMax")];
    const plain = hi > lo ? a + ((b - a) * (Math.min(hi, Math.max(lo, bag.radius)) - lo)) / (hi - lo) : a;
    return bag.vacuum ? plain * num("TekShieldVacuumBurn") : plain;
  };
  const powered = (d: DeviceView): boolean => d.powered || !m.rules.on("TekShieldRequiresPower");
  const bagOf = (d: DeviceView): Bag => {
    const b = d.bag;
    return { on: b.on !== false, radius: Number(b.radius ?? minR()), open: b.open === true, vacuum: b.vacuum === true, field: typeof b.field === "number" ? b.field : -1, downUntil: Number(b.downUntil ?? 0) };
  };
  const keep = (d: DeviceView, bag: Bag): void => {
    Object.assign(d.bag, bag);
    d.touch();
  };
  const fieldOf = (d: DeviceView, bag: Bag): FieldView | null => {
    const f = bag.field >= 0 ? m.fields.view(bag.field) : null;
    return f && f.device === d.id ? f : null;
  };
  const log = (team: number, text: string): void => m.act.tribeLog(team, text);
  const where = (d: DeviceView): string => `${d.name || "A tek shield"} at ${Math.round(d.x)}, ${Math.round(d.z)}`;

  const flagsOf = (bag: Bag): number => (bag.open ? 0 : FIELD_BAR_IN) | (m.rules.on("TekShieldTrapsEnemies") && !bag.open ? FIELD_BAR_OUT : 0) | FIELD_STOP_IN | (bag.vacuum ? FIELD_DRY : 0);
  const specOf = (d: DeviceView, bag: Bag): FieldSpec => ({
    x: d.x, y: d.y, z: d.z, radius: bag.radius, owner: d.team, rule: "team", flags: flagsOf(bag),
    pool: pool(), takes: takes(), regen: num("TekShieldRegenPerSecond"), regenDelay: num("ShieldRegenDelayInSeconds"),
    charge: num("ShieldPowerUpTimeInSeconds"), burn: { item: ELEMENT, perHour: perHour(bag) }, tag: TAG, device: d.id,
    wound: wound(), eject: m.rules.on("TekShieldEjectsOnLogin"),
  });

  // Each broken shield keeps one wakeup across panel changes. Resume restores it after a restart.
  const wakeups = new Map<number, number>();
  const waitOut = (d: DeviceView, until: number): void => {
    const id = d.id;
    if (wakeups.has(id)) return;
    const timer = m.after(Math.max(1, until - m.world.tick), () => {
      wakeups.delete(id);
      const now = devices.get(id);
      if (now) sync(now);
    });
    wakeups.set(id, timer);
  };

  // A lower ceiling shrinks a dome. A higher minimum must never grow one over a neighbour.
  const limit = (f: FieldView | null, bag: Bag): void => {
    if (bag.vacuum && !vacuumOn()) bag.vacuum = false;
    const ceiling = maxR();
    if (bag.radius <= ceiling) return;
    bag.radius = ceiling;
    if (f) m.fields.resize(f.id, bag.radius, num("TekShieldResizeMetresPerSecond"));
  };

  const settle = (d: DeviceView, f: FieldView, bag: Bag): void => {
    const next = specOf(d, bag);
    const patch: FieldPatch = {
      ...(f.owner !== next.owner && { owner: next.owner }),
      ...(f.flags !== next.flags && { flags: next.flags }),
      ...(f.wound !== next.wound && { wound: next.wound }),
      ...(f.eject !== next.eject && { eject: next.eject }),
      ...(f.pool !== next.pool && { pool: next.pool }),
      ...(f.regen !== Math.fround(next.regen) && { regen: next.regen }),
      ...(f.regenDelay !== next.regenDelay && { regenDelay: next.regenDelay }),
      ...(f.charge !== next.charge && { charge: next.charge }),
      ...(f.burn?.perHour !== next.burn?.perHour && { burn: next.burn }),
      ...(f.takes.some((v, k) => v !== Math.fround(next.takes[k]!)) && { takes: next.takes }),
    };
    if (Object.keys(patch).length) m.fields.set(f.id, patch);
  };

  // Changes reach an existing field even if it is waiting to rise after a break.
  const sync = (d: DeviceView, bag = bagOf(d)): void => {
    const f = fieldOf(d, bag);
    limit(f, bag);
    const waiting = bag.downUntil > m.world.tick;
    // A broken dome stays down while it waits, and rises from sync once it is out.
    const broken = f !== null && f.state === "down" && bag.downUntil > 0;
    const enabled = bag.on && powered(d);
    const want = enabled && !(waiting && (!f || broken));
    if (enabled && f) settle(d, f, bag);
    if (enabled && waiting) waitOut(d, bag.downUntil);
    // Every rise, first or again, is held to what a placing or a resize is held to.
    const rising = want && (!f || broken);
    const clash = rising ? (overlaps(d.x, d.y, d.z, bag.radius, f?.id) ? "its field would overlap another" : coversPad(d.x, d.y, d.z, bag.radius, d.team) ? "its field would cover another tribe's teleporter pad" : "") : "";
    if (clash !== "") log(d.team, `${where(d)} does not rise: ${clash}.`);
    else if (want && f && broken) {
      m.fields.respawn(f.id, 0);
      bag.downUntil = 0;
    } else if (want && !f) {
      const id = m.fields.raise(specOf(d, bag));
      if (typeof id === "string") m.log(`${where(d)}: ${id}`);
      else {
        bag.field = id;
        bag.downUntil = 0;
        log(d.team, `${where(d)} is charging.`);
      }
    } else if (f && !enabled) {
      m.fields.remove(f.id);
      bag.field = -1;
      log(d.team, `${where(d)} went down: ${bag.on ? "it has no power" : "it was switched off"}.`);
    }
    keep(d, bag);
  };

  /** Whether a shell of `radius` about (x, y, z) would hold the whole kept-clear cylinder of another tribe's pad. */
  const coversPad = (x: number, y: number, z: number, radius: number, team: number): boolean =>
    m.world.clearings(x, z, radius + 64).some((c) => {
      if (m.world.mayBuildNear(team, c.team)) return false;
      const across = Math.hypot(c.x - x, c.z - z) + c.radius;
      const up = Math.max(Math.abs(c.y - y), Math.abs(c.y + c.height - y));
      return across * across + up * up < radius * radius;
    });
  const COVERS = "Its field would cover another tribe's teleporter pad.";

  const overlaps = (x: number, y: number, z: number, radius: number, self = -1): boolean =>
    m.fields.near(x, z, radius + 4096).some((f) => f.id !== self && Math.hypot(f.x - x, f.y - y, f.z - z) < radius + Math.max(f.radius, f.now));

  const status = (d: DeviceView, bag: Bag): string => {
    const f = fieldOf(d, bag);
    if (!bag.on) return "Switched off.";
    if (!powered(d)) return "This shield needs a lit Tek Generator in reach from its tribe or an ally.";
    if (bag.downUntil > m.world.tick) return `Broken: it may rise in ${clock((bag.downUntil - m.world.tick) / TICK_RATE)}.`;
    if (!f) return "Down.";
    const fuel = Number.isFinite(f.fuel) ? `; element for ${clock(f.fuel)}` : "";
    if (f.state === "charging") return `Charging${fuel}.`;
    if (f.state === "down") return f.fuel <= 0 ? "Out of element." : "Down; it rises again later.";
    return Number.isFinite(f.pool) ? `Standing at ${f.now.toFixed(1)} m, ${Math.round(f.left)} of ${Math.round(f.pool)}${fuel}.` : `Standing at ${f.now.toFixed(1)} m, unbreakable${fuel}.`;
  };

  const panel = (d: DeviceView): Panel => {
    const bag = bagOf(d);
    return {
      title: d.name || "Tek shield",
      rows: [
        { type: "text", text: status(d, bag) },
        { type: "switch", action: "toggle", label: "Shield", on: bag.on },
        { type: "number", action: "radius", label: "Radius, dm", value: Math.round(bag.radius * 10), min: Math.round(minR() * 10), max: Math.round(maxR() * 10), step: RADIUS_STEP * 10 },
        { type: "switch", action: "door", label: "Strangers may walk in", on: bag.open },
        ...(vacuumOn() ? [{ type: "choice", action: "type", label: "Type", options: TYPES, at: bag.vacuum ? 1 : 0 } as const] : []),
      ],
    };
  };

  const devices = m.device({
    kinds: KINDS,
    actions: ["open", "toggle", "radius", "door", "type"],
    on: {
      placed: (d) => {
        log(d.team, `${where(d)} was placed.`);
        sync(d, { on: true, radius: minR(), open: false, vacuum: false, field: -1, downUntil: 0 });
      },
      removed: (d, cause) => {
        const timer = wakeups.get(d.id);
        if (timer !== undefined) {
          m.cancel(timer);
          wakeups.delete(d.id);
        }
        const f = fieldOf(d, bagOf(d));
        if (f) m.fields.remove(f.id);
        log(d.team, `${where(d)} was ${cause}.`);
      },
      power: (d) => sync(d),
      resume: (d) => sync(d),
      panel: (d) => panel(d),
      used: (d, by, action, arg) => {
        if (!m.world.sameTribe(by.team, d.team)) return "That shield is not your tribe's.";
        const bag = bagOf(d);
        if (action === "open") {
          m.panel(by.pid, d.id, panel(d));
          return "";
        }
        if (action === "toggle") bag.on = !bag.on;
        else if (action === "door") bag.open = !bag.open;
        else if (action === "radius") {
          // The last panel step can be shorter when a server sets a custom limit.
          const lo = minR(), hi = maxR();
          const r = arg === Math.round(hi * 10) ? hi : lo + Math.round((arg / 10 - lo) / RADIUS_STEP) * RADIUS_STEP;
          if (!(r >= lo && r <= hi)) return "";
          const f = fieldOf(d, bag);
          if (overlaps(d.x, d.y, d.z, r, f?.id)) return "At that size it would overlap another field.";
          if (coversPad(d.x, d.y, d.z, r, d.team)) return COVERS;
          bag.radius = r;
          if (f && f.radius !== Math.fround(r)) m.fields.resize(f.id, r, num("TekShieldResizeMetresPerSecond"));
        } else if (action === "type") {
          if (arg !== 0 && arg !== 1) return "";
          if (arg === 1 && !vacuumOn()) return "Vacuum shields are off on this server.";
          bag.vacuum = arg === 1;
        }
        sync(d, bag);
        return "";
      },
    },
  });

  m.field({
    tag: TAG,
    on: {
      raised: (f) => {
        const d = devices.get(f.device ?? -1);
        d?.touch();
        if (d) log(d.team, `${where(d)} is standing.`);
      },
      lowered: (f) => {
        const d = devices.get(f.device ?? -1);
        d?.touch();
        if (d && f.fuel <= 0) log(d.team, `${where(d)} ran out of element.`);
      },
      broke: (f, by) => {
        const d = devices.get(f.device ?? -1);
        if (!d) return;
        const who = by !== 0 ? m.world.survivor(by)?.name ?? "someone" : "something";
        log(d.team, `${where(d)} was broken by ${who}.`);
        if (m.rules.on("TekShieldBreaksGenerator")) return;
        const delay = num("ShieldRespawnDelayInSeconds");
        const bag = bagOf(d), current = fieldOf(d, bag);
        // Device actions can replace the field, even in the same row, before its break handler runs.
        if (current && (current.id !== f.id || current.left > 0)) {
          m.fields.remove(current.id);
          bag.field = -1;
        }
        bag.downUntil = m.world.tick + Math.round(delay * TICK_RATE);
        sync(d, bag);
      },
      respawned: (f) => {
        const d = devices.get(f.device ?? -1);
        d?.touch();
        if (d) log(d.team, `${where(d)} is rising again.`);
      },
    },
  });

  let needsPower = m.rules.on("TekShieldRequiresPower");
  m.on("server.settings", () => {
    const previous = needsPower;
    needsPower = m.rules.on("TekShieldRequiresPower");
    for (const d of devices.near(0, 0, Infinity)) {
      if (previous !== needsPower && !d.powered) {
        sync(d);
        continue;
      }
      const bag = bagOf(d), f = fieldOf(d, bag);
      limit(f, bag);
      if (f) settle(d, f, bag);
      // Panel limits and the Vacuum choice can change while the bag stays the same.
      keep(d, bag);
    }
  });

  // A broken shield is not picked up to be set down again whole.
  m.on("structure.act", (e) => {
    if (e.data.action !== "pickup") return;
    const d = devices.atRef(Number(e.data.ref));
    if (d && bagOf(d).downUntil > m.world.tick) e.refuse("A broken tek shield cannot be picked up until it may rise again.");
  });

  m.on("build.place", (e) => {
    const kind = String(e.data.kind);
    if (!KINDS.includes(kind)) return;
    const [by, team, x, z] = [Number(e.data.byPid), Number(e.data.team), Number(e.data.x), Number(e.data.z)];
    if (!m.perms.has(by, "TekShield.place")) return e.refuse("You may not place a tek shield.");
    const most = num("TekShieldsPerTribe");
    if (team !== 0 && devices.count(team) >= most) return e.refuse(most === 0 ? "Tek shields are off on this server." : `A tribe may have ${most} tek shields.`);
    const shields = devices.near(0, 0, Infinity);
    if (shields.length >= num("MaxTekShields")) return e.refuse("The map holds as many tek shields as it may.");
    const apart = num("MinShieldPlacementDistanceInFoundations") * FOUNDATION;
    if (shields.some(d => (d.x - x) ** 2 + (d.z - z) ** 2 < apart ** 2)) return e.refuse(`A Tek shield must be at least ${apart} m from another.`);
    if (m.fields.at(x, Number(e.data.y) + 1, z).some((f) => !m.world.mayBuildNear(team, f.owner) && !(team === 0 && f.owner === 0))) return e.refuse("Not inside another's field.");
    if (coversPad(x, Number(e.data.y), z, minR(), team)) return e.refuse(COVERS);
    // Its dome at the smallest would overlap one standing near.
    if (overlaps(x, Number(e.data.y), z, minR())) return e.refuse("Its field would overlap another.");
  });
}

const def: ModuleDef = {
  name: "tekshield",
  api: 1,
  settings: { section: "TekShields", rows: SETTINGS },
  permissions: [{ name: "TekShield.place", default: true, about: "May place a tek shield generator." }],
  setup: tekShield,
};

/** A time as hours and minutes, or minutes and seconds under an hour. */
function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < CLOCK_MOST) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

export default def;
