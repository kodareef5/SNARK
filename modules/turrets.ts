// Turrets: ARK's Auto, Heavy and Tek turrets and the ammo box, a module like any other, written against the contract alone
// (server/api). The engine (server/mounts.ts) wakes, aims and fires them; this module gives the rules: who may place one
// and where, its panel and settings, the ammo box's top-ups, the tribe log, the console and the [Turrets] settings.

import { TURRET_MODELS } from "../shared/content/turret-models.ts";
import type { DeviceView, Panel, PanelRow } from "../server/api/device.ts";
import type { ModuleContext, ModuleDef, SettingDecl } from "../server/api/module.ts";
import { TARGET_MODES, TARGET_RIDDEN, TARGET_SURVIVOR, TARGET_TAME, TARGET_WILD, type MountSettings, type TargetMode } from "../server/api/mounts.ts";

const KINDS = TURRET_MODELS.map(m => m.id);
const BOX = "core:ammo_box";
const TEK = new Set(TURRET_MODELS.filter(m => m.tier === "tek").map(m => m.id));
const LABEL = new Map(TURRET_MODELS.map(m => [m.id, m.collection === "dockyard" ? m.label.toLowerCase() : m.label]));
const MODES = Object.keys(TARGET_MODES) as TargetMode[];
const MODE_WORDS: Record<TargetMode, string> = {
  all: "Everything", survivors_tamed: "Survivors and tames", survivors_mounted: "Survivors and riders", survivors: "Survivors", tamed: "Tames", wild: "Wild creatures",
};
const RANGE_WORDS = ["Low (20 m)", "Medium (53 m)", "High (81 m)"];
const CLASS_WORDS: Record<string, number> = { survivors: TARGET_SURVIVOR, ridden: TARGET_RIDDEN, tamed: TARGET_TAME, wild: TARGET_WILD };
/** Metres within which copy-settings reaches, as ASA's. */
const COPY_REACH = 100;
/** Seconds between the ammo boxes' top-ups. */
const BOX_SECONDS = 10;
/** Items one box moves at one top-up. */
const BOX_MOST = 2000;
/** A turret's empty line in the tribe log comes at most once in this many seconds. */
const EMPTY_QUIET = 300;
/** ARK's limit range is in its units: a hundred to a metre. */
const ARK_UNITS = 100;
const TICKS = 30;

const ROWS: readonly SettingDecl[] = [
  { name: "TurretDamageMultiplier", kind: "number", default: 1, max: 100, doc: "Damage turrets do. Higher is more.", live: true },
  { name: "TurretFireRateMultiplier", kind: "number", default: 1, min: 0.05, max: 20, doc: "How often turrets fire. Higher is faster.", public: true, live: true },
  { name: "TurretRangeMultiplier", kind: "number", default: 1, min: 0.1, max: 4, doc: "How far turrets reach at each range setting. Higher is further.", public: true, live: true },
  { name: "TurretAmmoPerShotMultiplier", kind: "number", default: 1, min: 0, max: 100, doc: "Ammunition a shot spends. 0 spends one.", live: true },
  { name: "TurretTargetClasses", kind: "list", default: ["survivors", "ridden", "tamed", "wild"], doc: "What any turret may fire on: survivors, ridden, tamed and wild.", live: true },
  { name: "TurretWarningSeconds", kind: "list", default: ["0", "2", "4"], doc: "The warnings a turret's owners may pick, in seconds.", live: true },
  { name: "TurretsRequirePower", kind: "bool", default: true, doc: "Turrets need a lit Tek Generator in reach from their tribe or an ally.", public: true, live: true },
  { name: "TurretCastsPerTick", kind: "whole", default: 16, min: 1, max: 1024, doc: "Shots and sight checks all turrets may make in a tick. One over waits a tick.", live: true },
  { name: "TurretsPerTarget", kind: "whole", default: 0, max: 1000, doc: "The most turrets that pick the same target. 0 is any.", live: true },
  { name: "TurretInterceptsRockets", kind: "bool", default: true, doc: "Bullet turrets shoot down rockets and grenades their heads can follow.", live: true },
  { name: "TurretsHarmStructures", kind: "bool", default: false, doc: "Turret rounds harm what is built.", live: true },
  { name: "TurretAmmoBoxRange", kind: "number", default: 30, min: 1, max: 200, doc: "Metres within which an ammo box tops up its tribe's turrets.", live: true },
  ...kindRows("AutoTurret", "auto turret", { damage: 77, rate: TICKS / 10.5, rounds: 1, slots: 24, health: 3000, turn: 0 }),
  ...kindRows("HeavyTurret", "heavy auto turret", { damage: 300, rate: TICKS / 10.5, rounds: 4, slots: 58, health: 20000, turn: 0 }),
  ...kindRows("TekTurret", "tek turret", { damage: 500, rate: TICKS / 30, rounds: 2, slots: 5, health: 9000, turn: 0 }),
  { name: "TekTurretBoltSpeed", kind: "number", default: 120, min: 16, max: 1000, doc: "Metres a second a tek turret's bolt flies. The turret leads a moving target by it. The bolt ends 160 m out, and so flies at least 16 m/s to get there in its 10 s.", public: true, live: true },
  { name: "TekTurretBlastRadius", kind: "number", default: 3, min: 0.5, max: 60, doc: "Metres a tek turret's bolt bursts across where it lands.", public: true, live: true },
];

/**
 * One turret's own numbers, each the content's where left alone (content/items/turrets.ts). Its rounds still strike
 * at once along the sight; a turn of 0 turns the head at once.
 */
/** `turn` is in radians a second, 0 for a head that snaps. */
function kindRows(prefix: string, label: string, own: { damage: number; rate: number; rounds: number; slots: number; health: number; turn: number }): SettingDecl[] {
  return [
    { name: `${prefix}Damage`, kind: "number", default: own.damage, min: 0, max: 100000, doc: `Damage one ${label} round does to a body. TurretDamageMultiplier multiplies it.`, public: true, live: true },
    { name: `${prefix}ShotsPerSecond`, kind: "number", default: own.rate, min: 30 / 3600, max: 30, doc: `Shots a ${label} fires a second, at most one a tick. TurretFireRateMultiplier multiplies it.`, public: true, live: true },
    { name: `${prefix}AmmoPerShot`, kind: "whole", default: own.rounds, min: 1, max: 100, doc: `Ammunition one ${label} shot spends. TurretAmmoPerShotMultiplier multiplies it.`, live: true },
    { name: `${prefix}AmmoSlots`, kind: "whole", default: own.slots, min: 1, max: 300, doc: `Slots a ${label} holds ammunition in. One standing takes the new number too, but never fewer than reach what it holds.`, public: true, live: true },
    { name: `${prefix}Health`, kind: "number", default: own.health, min: 1, max: 1e9, doc: `A ${label}'s health. One standing keeps its share of it: at half health, it is at half the new value.`, public: true, live: true },
    { name: `${prefix}TurnDegreesPerSecond`, kind: "number", default: (own.turn * 180) / Math.PI, min: 0, max: 5729, doc: `Degrees a second a ${label}'s head turns, and so which rockets it can follow down. 0 snaps it to its target at once. It fires the moment it sees its target either way.`, public: true, live: true },
  ];
}

/** The module's state, for a test to read. */
export interface TurretsHeard {
  readonly ids: Set<number>;
  readonly boxes: Set<number>;
}

export function turretsModule(): { def: ModuleDef; heard: TurretsHeard } {
  const heard: TurretsHeard = { ids: new Set(), boxes: new Set() };
  const def: ModuleDef = {
    name: "turrets",
    api: 1,
    settings: { section: "Turrets", rows: ROWS },
    permissions: [{ name: "Turret.place", default: true, about: "May set down a turret." }],
    setup: (m) => setup(m, heard),
  };
  return { def, heard };
}

function setup(m: ModuleContext, heard: TurretsHeard): void {
  const { rules } = m;
  const emptyAt = new Map<number, number>();
  const warnings = (): number[] => rules.list("TurretWarningSeconds").map(Number).filter((n) => n === 0 || n === 2 || n === 4);
  const defaults = (): MountSettings => ({ range: 1, mode: "all", warning: (warnings()[0] ?? 0) as 0 | 2 | 4 });
  // Pushed only when a value the engine reads changed: any other setting's change costs the turrets nothing.
  let told = "";
  const tune = (): void => {
    let classes = 0;
    for (const w of rules.list("TurretTargetClasses")) classes |= CLASS_WORDS[w.toLowerCase()] ?? 0;
    const values = {
      damage: rules.num("TurretDamageMultiplier"), rate: rules.num("TurretFireRateMultiplier"), range: rules.num("TurretRangeMultiplier"),
      ammoPerShot: rules.num("TurretAmmoPerShotMultiplier"), castsPerTick: rules.num("TurretCastsPerTick"), perTarget: rules.num("TurretsPerTarget"),
      intercepts: rules.on("TurretInterceptsRockets"), harmsStructures: rules.on("TurretsHarmStructures"), requirePower: rules.on("TurretsRequirePower"),
      classes, limit: rules.on("bLimitTurretsInRange") ? rules.num("LimitTurretsNum") : 0, limitRange: rules.num("LimitTurretsRange") / ARK_UNITS,
      hardLimit: rules.on("bHardLimitTurretsInRange"), pve: rules.on("serverPVE"),
    };
    const now = JSON.stringify(values);
    if (now === told) return;
    told = now;
    m.mounts.tune(values);
  };
  m.on("server.settings", () => tune());
  m.on("server.start", () => tune());
  tune();

  const label = (kind: string): string => LABEL.get(kind) ?? "turret";
  const ours = (d: DeviceView, team: number): boolean => m.world.sameTribe(d.team, team);

  const panel = (d: DeviceView): Panel => {
    const v = m.mounts.get(d.id);
    const s = v?.settings ?? defaults();
    const w = warnings();
    const rows: PanelRow[] = [
      { type: "switch", action: "enable", label: "Turret enabled", on: v?.enabled ?? false },
      { type: "choice", action: "range", label: "Range", options: RANGE_WORDS, at: s.range },
      { type: "choice", action: "mode", label: "Fires on", options: MODES.map((k) => MODE_WORDS[k]), at: Math.max(0, MODES.indexOf(s.mode)) },
      { type: "choice", action: "warning", label: "Warning", options: w.map((n) => (n === 0 ? "None" : `${n} s`)), at: Math.max(0, w.indexOf(s.warning)) },
    ];
    if (TEK.has(d.kind)) {
      rows.push({ type: "input", action: "include", label: "Only these species", value: (s.include ?? []).join(","), most: 72 });
      rows.push({ type: "input", action: "exclude", label: "Never these species", value: (s.exclude ?? []).join(","), most: 72 });
      rows.push({ type: "input", action: "levels", label: "Levels, as 1-150", value: s.levels ? `${s.levels[0]}-${s.levels[1]}` : "", most: 16 });
    }
    rows.push({ type: "button", action: "copy", label: `Copy to matching turrets within ${COPY_REACH} m` });
    return { title: d.name || capital(label(d.kind)), rows };
  };

  const species = (text: string): string[] =>
    text.split(/[\s,]+/).filter((w) => w !== "").map((w) => (w.includes(":") ? w : `core:${w}`)).slice(0, 32);

  const turrets = m.device({
    kinds: KINDS,
    actions: ["open", "range", "mode", "warning", "include", "exclude", "levels", "copy", "enable"],
    on: {
      placed: (d) => {
        heard.ids.add(d.id);
        m.mounts.arm(d.id, defaults());
      },
      resume: (d) => {
        heard.ids.add(d.id);
        m.mounts.arm(d.id, defaults());
      },
      removed: (d, cause) => {
        heard.ids.delete(d.id);
        emptyAt.delete(d.id);
        m.mounts.disarm(d.id);
        if (cause === "destroyed") m.act.tribeLog(d.team, `Your ${label(d.kind)} was destroyed.`);
      },
      power: (d, on) => m.mounts.power(d.id, on),
      panel: (d) => panel(d),
      used: (d, by, action, arg, text) => {
        if (!ours(d, by.team)) return "This is not your tribe's turret.";
        const v = m.mounts.get(d.id);
        if (!v) return "This turret is not armed.";
        if (action === "open") {
          m.panel(by.pid, d.id, panel(d));
          return "";
        }
        const w = warnings();
        if (action === "enable" && (arg === 0 || arg === 1)) m.mounts.enable(d.id, arg === 1);
        else if (action === "range" && arg >= 0 && arg <= 2) m.mounts.set(d.id, { range: arg as 0 | 1 | 2 });
        else if (action === "mode" && MODES[arg]) m.mounts.set(d.id, { mode: MODES[arg]! });
        else if (action === "warning" && w[arg] !== undefined) m.mounts.set(d.id, { warning: w[arg] as 0 | 2 | 4 });
        else if (action === "include" && TEK.has(d.kind)) m.mounts.set(d.id, { include: species(text) });
        else if (action === "exclude" && TEK.has(d.kind)) m.mounts.set(d.id, { exclude: species(text) });
        else if (action === "levels" && TEK.has(d.kind)) {
          const [lo, hi] = text.split("-").map((n) => Math.round(Number(n)));
          m.mounts.set(d.id, { levels: Number.isFinite(lo) && Number.isFinite(hi) && hi! >= lo! ? [lo!, hi!] : [0, 0] });
        } else if (action === "copy") {
          let n = 0;
          for (const o of m.mounts.near(d.x, d.z, COPY_REACH)) {
            if (o.id === d.id || o.kind !== d.kind || !m.world.sameTribe(o.team, d.team)) continue;
            m.mounts.set(o.id, v.settings);
            n++;
          }
          return n === 1 ? "Copied to one turret." : `Copied to ${n} turrets.`;
        } else return "";
        d.touch();
        return "";
      },
    },
  });

  m.device({
    kinds: [BOX],
    actions: ["feed"],
    on: {
      placed: (d) => void heard.boxes.add(d.id),
      resume: (d) => void heard.boxes.add(d.id),
      removed: (d) => void heard.boxes.delete(d.id),
      used: (d, by) => {
        if (!ours(d, by.team)) return "This is not your tribe's ammo box.";
        const n = m.mounts.refill(d.id, rules.num("TurretAmmoBoxRange"), BOX_MOST);
        return n === 0 ? "No turret near needs what it holds." : `Moved ${n} to the turrets near.`;
      },
    },
  });
  m.every(BOX_SECONDS * TICKS, () => {
    const r = rules.num("TurretAmmoBoxRange");
    for (const id of heard.boxes) m.mounts.refill(id, r, BOX_MOST);
  });

  m.on("build.place", (e) => {
    const kind = String(e.data.kind);
    if (!(KINDS as readonly string[]).includes(kind)) return;
    const by = Number(e.data.byPid), x = Number(e.data.x), y = Number(e.data.y), z = Number(e.data.z);
    if (!m.perms.has(by, "Turret.place")) return e.refuse("You may not set down turrets here.");
    if (rules.on("bLimitTurretsInRange")) {
      const most = rules.num("LimitTurretsNum"), reach = rules.num("LimitTurretsRange") / ARK_UNITS;
      // Every turret standing counts, one set down this tick and not armed yet among them.
      if (turrets.near(x, z, reach).length >= most) return e.refuse(`Too many turrets near: ${most} within ${Math.round(reach)} m.`);
    }
    if (!m.mounts.sees(kind, x, y, z)) return e.refuse("A turret here would have no field of fire.");
  });

  // As in ARK, only a turret's tribe reaches its ammunition.
  m.on("container.open", (e) => {
    const d = turrets.get(Number(e.data.pid));
    if (!d) return;
    const who = m.world.survivor(Number(e.data.byPid));
    if (!who || !ours(d, who.team)) e.refuse("Only its tribe may open a turret.");
  });

  m.on("mount.kill", (e) => {
    const team = Number(e.data.team), victim = Number(e.data.victim);
    const name = m.world.survivor(victim)?.name ?? speciesName(String(e.data.victimKind));
    m.act.tribeLog(team, `Your ${label(String(e.data.kind))} killed ${name}.`);
  });
  m.on("mount.empty", (e) => {
    const id = Number(e.data.mount), now = m.world.tick;
    if (now - (emptyAt.get(id) ?? -Infinity) < EMPTY_QUIET * TICKS) return;
    emptyAt.set(id, now);
    m.act.tribeLog(Number(e.data.team), `Your ${label(String(e.data.kind))} is out of ammunition.`);
  });

  m.command({
    name: "turrets",
    usage: "list | info <id> | clear <id>",
    help: "Lists the turrets, shows one, or puts one's settings back as they were when it was set down.",
    admin: true,
    run: (_by, args) => {
      const [what, arg] = args;
      if (what === "list") {
        const lines = [...heard.ids].slice(0, 40).flatMap((id) => {
          const v = m.mounts.get(id);
          return v ? [`${id} ${v.kind} team ${v.team} ${v.state} ${v.ammo} at ${Math.round(v.x)} ${Math.round(v.z)}`] : [];
        });
        return `${heard.ids.size} turrets, ${heard.boxes.size} ammo boxes.${lines.length > 0 ? `\n${lines.join("\n")}` : ""}`;
      }
      const v = m.mounts.get(Number(arg));
      if (!v) return "No turret has that id.";
      if (what === "info") {
        const s = v.settings;
        const status = !v.enabled ? "switched off" : v.powered || !rules.on("TurretsRequirePower") ? "online" : "no power";
        return `${v.id} ${v.kind} team ${v.team}: ${v.state}, ${v.ammo} in its magazine, ${status}, range ${RANGE_WORDS[s.range]}, fires on ${MODE_WORDS[s.mode]}, warning ${s.warning} s, target ${v.target}.`;
      }
      if (what === "clear") {
        m.mounts.set(v.id, { ...defaults(), include: [], exclude: [], levels: [0, 0] });
        return `Turret ${v.id}'s settings are as they were.`;
      }
      return "turrets list | info <id> | clear <id>";
    },
  });
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function speciesName(id: string): string {
  const name = id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
  return `a ${name.replace(/_/g, " ")}`;
}

export default turretsModule().def;
