// The teleporter (planning/workstreams/teleporters.md): the rules of the large Tek pad, written against the contract alone
// (server/api). The engine proves the far pad clear, moves the bodies and tells the show (server/teleport.ts); this module
// says who may use a pad and to where: its lock and PIN, the rank in its bag, the tribe's caps, cooldowns, power, the
// combat clock and the permissions an admin may ask for. Its settings are [Teleporters] in GameUserSettings.ini.

import { FIELD_BAR_IN } from "../server/api/fields.ts";
import { PANEL_BYTES, PANEL_ITEMS, panelBytes, type DeviceIndex, type DeviceUser, type DeviceView, type Panel, type PanelRow } from "../server/api/device.ts";
import type { ModuleContext, ModuleDef, SettingDecl } from "../server/api/module.ts";
import type { TeleportRules } from "../server/api/teleport.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { utf8Length } from "../shared/net/codec.ts";

export const PAD = "core:teleporter_large";
export const PAD_ON = "core:teleporter_large_on";
const KINDS = [PAD, PAD_ON];
/** Actions by their place: the first is what the use key does. */
const ACTIONS = ["open", "go", "name", "public", "rank", "page"] as const;
/** The list's label at its longest, for measuring a page before its numbers are known. */
const LABEL_MOST = "Destinations, 9999 of 9999";
/** Ranks a pad may ask of its own tribe: anyone in it, or its owner. */
const RANK_ANY = 0;
const RANK_OWNER = 2;

export const SETTINGS: readonly SettingDecl[] = [
  { name: "TeleportersRequirePower", kind: "bool", default: true, doc: "A pad needs a lit Tek Generator in reach from its tribe or an ally.", public: true, live: true },
  { name: "TeleportersRequirePermission", kind: "bool", default: false, doc: "Using, placing and making public a pad each need their permission (Teleporter.use, .place, .public).", public: true, live: true },
  { name: "MaxTeleportersPerTribe", kind: "whole", default: 12, min: 0, max: 1000, doc: "Pads a tribe may have; 0 for no limit.", public: true, live: true },
  { name: "MaxTeleportersPerPlayer", kind: "whole", default: 0, min: 0, max: 1000, doc: "Pads one survivor may set down; 0 for no limit.", public: true, live: true },
  { name: "TeleportCooldown", kind: "number", default: 15, min: 0, max: 3600, doc: "Seconds both pads rest after a teleport.", public: true, live: true },
  { name: "TeleportCombatCooldown", kind: "number", default: 30, min: 0, max: 3600, doc: "Seconds after a fight with another tribe before a survivor or tame may go.", public: true, live: true },
  { name: "BubbleDuration", kind: "number", default: 4, min: 0, max: 60, doc: "Seconds a teleport charges before it moves anyone: the far pad shows it to everyone.", public: true, live: true },
  { name: "EnemyFoundationPreventionRange", kind: "number", default: 60, min: 0, max: 2000, doc: "Metres from another tribe's foundation within which no pad may be set down.", public: true, live: true },
  { name: "AllowTeleportingWildDinos", kind: "bool", default: false, doc: "Wild creatures on a pad go too.", live: true },
  { name: "AllowTeleportingVehicles", kind: "bool", default: false, doc: "Vehicles on a pad go too. Not built yet: vehicles stay either way.", live: true },
  { name: "DisableTeleportingDinoClasses", kind: "list", default: [], doc: "Species that never go, by content id (core:rex) or name (rex).", live: true },
  { name: "AllowPublicTeleporters", kind: "bool", default: true, doc: "A tribe may make an unlocked pad public, for anyone to use and send to.", public: true, live: true },
  { name: "TeleportOthersOnPublicPads", kind: "bool", default: false, doc: "On a public pad, other tribes' survivors and tames go too.", live: true },
  { name: "AdminsSeeAllTeleporters", kind: "bool", default: true, doc: "Staff with Teleporter.admin.seeall see every pad in a panel's list.", live: true },
  { name: "TeleportMaxBodies", kind: "whole", default: 64, min: 1, max: 255, doc: "The most bodies one teleport moves; the rest stay and are named.", public: true, live: true },
];

/** What a teleport under way holds of its pads, by its id. */
interface Going {
  from: number;
  to: number;
  by: number;
  team: number;
  solo: boolean;
}

export function teleporter(): ModuleDef {
  return {
    name: "teleporter",
    api: 1,
    settings: { section: "Teleporters", rows: SETTINGS },
    permissions: [
      { name: "Teleporter.use", default: false, about: "Use a pad, where TeleportersRequirePermission is on." },
      { name: "Teleporter.place", default: false, about: "Set a pad down, where TeleportersRequirePermission is on." },
      { name: "Teleporter.public", default: false, about: "Make a pad public, where TeleportersRequirePermission is on." },
      { name: "Teleporter.admin.seeall", default: false, about: "Staff: every pad is in a panel's list (with AdminsSeeAllTeleporters)." },
      { name: "Teleporter.admin.useany", default: false, about: "Staff: use and send to any pad, whatever its lock, rank or tribe." },
      { name: "Teleporter.admin.nocooldown", default: false, about: "Staff: no cooldown, after a teleport or a fight." },
      { name: "Teleporter.admin.nopower", default: false, about: "Staff: pads need no power." },
    ],
    setup: (m) => setup(m),
  };
}

function setup(m: ModuleContext): void {
  const going = new Map<number, Going>();
  /** By survivor, the tick it may start again: a trip, made or called off, rests its starter as it rests the pads. */
  const rested = new Map<number, number>();
  /** By survivor, the pads its panel last listed: a list row sends a place in it, as ids do not fit an argument. */
  const listed = new Map<number, number[]>();
  /** By survivor, the pad whose list it pages and the page it is on. */
  const paged = new Map<number, { pad: number; page: number }>();
  const num = (k: string): number => m.rules.num(k);
  const on = (k: string): boolean => m.rules.on(k);
  const staff = (pid: number, what: string): boolean => m.perms.has(pid, `Teleporter.admin.${what}`);
  const needs = (pid: number, what: string): boolean => !on("TeleportersRequirePermission") || m.perms.has(pid, `Teleporter.${what}`);
  const owner = (team: number): number => m.world.tribe(team)?.owner ?? 0;
  const label = (d: DeviceView): string => d.name || "Large teleporter";
  const isPublic = (d: DeviceView): boolean => on("AllowPublicTeleporters") && d.bag.public === true && d.lock === "open";
  const mine = (d: DeviceView, team: number): boolean => m.world.sameTribe(d.team, team);
  /** Whether the survivor's rank in the pad's tribe reaches what the pad asks. */
  const ranked = (d: DeviceView, by: DeviceUser): boolean => Number(d.bag.rank ?? RANK_ANY) < RANK_OWNER || owner(d.team) === by.pid;
  const log = (team: number, text: string): void => {
    if (team !== 0) m.act.tribeLog(team, text);
  };
  let pads: DeviceIndex | null = null;
  const all = (): readonly DeviceView[] => pads!.near(0, 0, Infinity);

  /** Why `by` may not start a teleport from `d`, or "". */
  const mayUse = (d: DeviceView, by: DeviceUser): string => {
    const any = staff(by.pid, "useany");
    if (!needs(by.pid, "use") && !any) return "You may not use teleporters here.";
    if (mine(d, by.team)) return ranked(d, by) || any ? "" : "Only its tribe's owner may use this pad.";
    if (any || d.lock === "pin" || isPublic(d)) return "";
    return "This pad is not public.";
  };
  /** Why `by` may not send to `t`, or "". */
  const maySend = (t: DeviceView, by: DeviceUser): string => {
    if (staff(by.pid, "useany")) return "";
    if (mine(t, by.team)) return ranked(t, by) ? "" : "Only its tribe's owner may send to that pad.";
    return isPublic(t) ? "" : "That pad is not public.";
  };
  /** Whether pad `t` stands under a field that bars `by`: nobody arrives there, so it is not offered. */
  const fenced = (t: DeviceView, by: DeviceUser): boolean =>
    m.fields.at(t.x, t.y + 1, t.z).some((f) => {
      if (f.state !== "up" || (f.flags & FIELD_BAR_IN) === 0 || f.rule === "all") return false;
      if (f.rule === "team") return !(f.owner > 0 && m.world.friendly(f.owner, by.team));
      if (f.rule === "permission") return !m.perms.has(by.pid, f.perm ?? "");
      return true;
    });
  /** The pads `by` sees from `d`, nearest first. */
  const destinations = (d: DeviceView, by: DeviceUser): DeviceView[] => {
    const seeAll = on("AdminsSeeAllTeleporters") && staff(by.pid, "seeall");
    const out = all().filter((t) => t.id !== d.id && !fenced(t, by) && (seeAll || (mine(t, by.team) ? ranked(t, by) : isPublic(t))));
    const far = (t: DeviceView): number => Math.hypot(t.x - d.x, t.z - d.z);
    return out.sort((a, b) => far(a) - far(b));
  };
  const power = (d: DeviceView): boolean => !on("TeleportersRequirePower") || d.powered;
  const seconds = (ticks: number): number => Math.ceil(ticks / TICK_RATE);
  const distance = (a: DeviceView, b: DeviceView): string => {
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    return d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`;
  };

  /**
   * A pad's panel: its state, a page of the places to go, and its own settings for its tribe. The list is paged so each
   * panel fits the wire: a page takes as many pads as fit, and the survivor's page is kept while it pages that pad.
   */
  const panel = (d: DeviceView, by: DeviceUser): Panel => {
    const tick = m.world.tick;
    const status = !power(d) && !staff(by.pid, "nopower") ? "This pad needs a lit Tek Generator in reach from its tribe or an ally." : d.readyAt > tick ? `Resting ${seconds(d.readyAt - tick)} s.` : "Ready. Stand on the pad and pick where to go.";
    const list = destinations(d, by);
    listed.set(by.pid, list.map((t) => t.id));
    const items = list.map((t, i) => ({ arg: i, text: label(t), note: `${distance(d, t)}${mine(t, by.team) ? "" : " · public"}${power(t) ? "" : " · no power"}` }));
    const own: PanelRow[] = [];
    if (mine(d, by.team) && (ranked(d, by) || owner(d.team) === by.pid)) {
      own.push({ type: "input", action: "name", label: "Name", value: d.name, most: 32 });
      if (on("AllowPublicTeleporters")) own.push({ type: "switch", action: "public", label: d.lock === "open" ? "Public" : "Public (unlock it first)", on: d.bag.public === true });
      if (owner(d.team) === by.pid) own.push({ type: "choice", action: "rank", label: "Used by", options: ["Its tribe", "Its owner only"], at: Number(d.bag.rank ?? RANK_ANY) === RANK_OWNER ? 1 : 0 });
    }
    const make = (heading: string, page: readonly { arg: number; text: string; note: string }[], at: number, pages: number): Panel => ({
      title: label(d),
      rows: [
        { type: "text", text: status },
        { type: "list", action: "go", label: heading, items: page },
        ...(pages > 1 ? [{ type: "button", action: "page", label: "Previous", arg: -1, off: at === 0 }, { type: "button", action: "page", label: "Next", arg: 1, off: at === pages - 1 }] as const : []),
        ...(list.length === 0 ? [{ type: "text", text: "No other pad to go to." } as const] : []),
        ...own,
      ],
    });
    // Each item is whole bytes on the wire, so a page's size is the panel's without items and theirs added.
    const room = PANEL_BYTES - panelBytes(make(LABEL_MOST, [], 0, 2));
    const starts = [0];
    for (let i = 0, used = 0; i < items.length; i++) {
      const cost = itemBytes(items[i]!.arg, items[i]!.text, items[i]!.note);
      if (used + cost > room || i - starts.at(-1)! === PANEL_ITEMS) {
        starts.push(i);
        used = 0;
      }
      used += cost;
    }
    const pages = starts.length, was = paged.get(by.pid);
    const at = Math.min(pages - 1, was?.pad === d.id ? was.page : 0);
    paged.set(by.pid, { pad: d.id, page: at });
    const page = items.slice(starts[at], starts[at + 1] ?? items.length);
    return make(pages > 1 ? `Destinations, ${at + 1} of ${pages}` : "Destinations", page, at, pages);
  };

  const rules = (d: DeviceView): TeleportRules => {
    const deny = m.rules.list("DisableTeleportingDinoClasses").map((s) => (s.includes(":") ? s : `core:${s.toLowerCase()}`));
    return {
      friendlyOnly: !(isPublic(d) && on("TeleportOthersOnPublicPads")),
      wild: on("AllowTeleportingWildDinos"),
      vehicles: on("AllowTeleportingVehicles"),
      combatTicks: Math.round(num("TeleportCombatCooldown") * TICK_RATE),
      deny,
      most: num("TeleportMaxBodies"),
    };
  };

  const pad = (d: DeviceView, by: DeviceUser) => {
    if (!needs(by.pid, "use") || !(mine(d, by.team) ? ranked(d, by) : isPublic(d)) || fenced(d, by)) return null;
    const tick = m.world.tick;
    const ready = power(d) && d.readyAt <= tick && (rested.get(by.pid) ?? 0) <= tick &&
      m.world.foughtAgo(by.pid) >= num("TeleportCombatCooldown") * TICK_RATE;
    return { ready, chargeTicks: Math.round(num("BubbleDuration") * TICK_RATE) };
  };

  /** Starts a teleport from `d` to the pad `to`: "" once it charges, or why not. */
  const go = (d: DeviceView, by: DeviceUser, to: number, valid?: () => boolean): string => {
    const why = mayUse(d, by);
    if (why !== "") return why;
    const t = pads!.get(to);
    if (!t) return "That pad is gone.";
    if (valid && (!pad(d, by)?.ready || !pad(t, by)?.ready || !valid())) return "The pad route is no longer available.";
    const not = maySend(t, by);
    if (not !== "") return not;
    if (!staff(by.pid, "nopower") && (!power(d) || !power(t))) return !power(d) ? "This pad has no power." : "That pad has no power.";
    const tick = m.world.tick;
    if (!staff(by.pid, "nocooldown")) {
      const rest = Math.max(d.readyAt, t.readyAt) - tick;
      if (rest > 0) return `The pads rest ${seconds(rest)} s more.`;
      const mine = (rested.get(by.pid) ?? 0) - tick;
      if (mine > 0) return `You rest ${seconds(mine)} s more.`;
      const fought = m.world.foughtAgo(by.pid), most = num("TeleportCombatCooldown") * TICK_RATE;
      if (fought < most) return `You fought ${seconds(fought)} s ago: wait ${seconds(most - fought)} s more.`;
    }
    const r = rules(d);
    // At the move, asked again: what was allowed at the begin may not be now.
    const check = (pid: number, team: number, as: "starter" | "survivor" | "tame"): string => {
      const [a, b] = [pads!.get(d.id), pads!.get(t.id)];
      if (!a || !b) return "That pad is gone.";
      if (as === "starter") {
        if (valid && (!valid() || !pad(a, { ...by, team })?.ready || !pad(b, { ...by, team })?.ready)) return "The pad route changed.";
        const s = m.world.survivor(pid);
        return s ? mayUse(a, { pid, id: s.id, name: s.name, team: s.team }) || maySend(b, { pid, id: s.id, name: s.name, team: s.team }) : "That survivor is gone.";
      }
      // One taken along: to its own tribe's pad by its rank (a tame by its tribe's), a stranger's only while that is public,
      // or from a pad still public that takes others.
      if (mine(b, team)) return as === "tame" || ranked(b, { pid, id: "", name: "", team }) ? "" : "Only its tribe's owner may go to that pad.";
      return isPublic(b) || (isPublic(a) && on("TeleportOthersOnPublicPads")) ? "" : "That pad is not public.";
    };
    const id = m.teleports.begin({ from: d.id, to: t.id, by: by.pid, chargeTicks: Math.round(num("BubbleDuration") * TICK_RATE), rules: valid ? { ...r, solo: true } : staff(by.pid, "nocooldown") ? { ...r, combatTicks: 0 } : r, look: "pad", check });
    if (typeof id === "string") {
      if (/walled|built|grows|room/.test(id)) log(by.team, `${by.name} could not teleport from ${label(d)} to ${label(t)}: ${id}.`);
      return `${id[0]!.toUpperCase()}${id.slice(1)}.`;
    }
    going.set(id, { from: d.id, to: t.id, by: by.pid, team: by.team, solo: !!valid });
    if (!mine(d, by.team)) log(d.team, `${by.name}, of another tribe, used the public pad ${label(d)}.`);
    m.panel(by.pid, d.id, null);
    return "";
  };

  pads = m.device({
    kinds: KINDS,
    actions: ACTIONS,
    on: {
      pad, depart: go,
      placed: (d, byPid) => {
        d.bag.by = byPid;
        d.bag.rank = RANK_ANY;
        d.bag.public = false;
        d.touch();
      },
      removed: (d, cause) => {
        if (cause === "destroyed") log(d.team, `The pad ${label(d)} was destroyed.`);
        for (const [id, g] of going) if (g.from === d.id || g.to === d.id) going.delete(id);
      },
      power: (d, powered) => {
        if (powered || !on("TeleportersRequirePower")) return;
        for (const [id, g] of going) if ((g.from === d.id || g.to === d.id) && (g.solo || !staff(g.by, "nopower"))) m.teleports.cancel(id, "a pad lost its power");
      },
      used: (d, by, action, arg, text) => {
        if (action === "open") {
          m.panel(by.pid, d.id, panel(d, by));
          return "";
        }
        if (action === "go") return go(d, by, listed.get(by.pid)?.[arg] ?? 0);
        if (action === "page") {
          const was = paged.get(by.pid);
          paged.set(by.pid, { pad: d.id, page: Math.max(0, (was?.pad === d.id ? was.page : 0) + Math.sign(arg)) });
          m.panel(by.pid, d.id, panel(d, by));
          return "";
        }
        // The rest change the pad: its tribe only, and its owner where the pad asks for the owner.
        if (!mine(d, by.team) || !ranked(d, by)) return "Only its tribe may change this pad.";
        if (action === "name") d.rename(text.trim().slice(0, 32));
        else if (action === "public") {
          if (arg !== 0 && !needs(by.pid, "public")) return "You may not make pads public here.";
          if (arg !== 0 && !on("AllowPublicTeleporters")) return "This server has no public pads.";
          d.bag.public = arg !== 0;
        } else if (action === "rank") {
          if (owner(d.team) !== by.pid) return "Only the tribe's owner sets who uses a pad.";
          d.bag.rank = arg === 1 ? RANK_OWNER : RANK_ANY;
        }
        d.touch();
        return "";
      },
      panel: (d, by) => panel(d, by),
    },
  });

  m.on("build.place", (e) => {
    const kind = String(e.data.kind);
    if (!KINDS.includes(kind)) return;
    const pid = Number(e.data.byPid), team = Number(e.data.team);
    if (!needs(pid, "place")) return e.refuse("You may not set down teleporters here.");
    const range = num("EnemyFoundationPreventionRange");
    if (range > 0 && m.world.enemyNear(team, Number(e.data.x), Number(e.data.z), range)) return e.refuse(`Another tribe's foundation is within ${Math.round(range)} m.`);
    const tribe = num("MaxTeleportersPerTribe"), own = num("MaxTeleportersPerPlayer");
    if (tribe > 0 && team !== 0 && pads!.count(team) >= tribe) return e.refuse(`Your tribe has ${tribe} teleporters, the most it may have.`);
    if (own > 0 && all().filter((d) => d.bag.by === pid).length >= own) return e.refuse(`You have set down ${own} teleporters, the most you may.`);
  });

  const rest = ({ by, solo }: Going): void => {
    if (!solo && staff(by, "nocooldown")) return;
    rested.set(by, m.world.tick + Math.round(num("TeleportCooldown") * TICK_RATE));
    for (const [pid, until] of rested) if (until <= m.world.tick) rested.delete(pid);
  };

  m.on("teleport.go", (e) => {
    const g = going.get(Number(e.data.id));
    if (!g) return;
    going.delete(Number(e.data.id));
    rest(g);
    const until = m.world.tick + Math.round(num("TeleportCooldown") * TICK_RATE);
    const [a, b] = [pads!.get(g.from), pads!.get(g.to)];
    if (g.solo || !staff(g.by, "nocooldown")) for (const d of [a, b]) d?.setReady(until);
    const who = m.world.survivor(g.by)?.name ?? "Someone";
    const stayed = Number(e.data.stayed);
    log(g.team, `${who} teleported from ${a ? label(a) : "a pad"} to ${b ? label(b) : "a pad"}: ${String(e.data.went)} went${stayed > 0 ? `; ${stayed} stayed: ${String(e.data.names)}` : ""}.`);
  });

  m.on("teleport.cancel", (e) => {
    const g = going.get(Number(e.data.id));
    if (!g) return;
    going.delete(Number(e.data.id));
    // A charge called off rests its starter too, so a begin cannot be looped to hold pads busy.
    rest(g);
    const who = m.world.survivor(g.by)?.name ?? "Someone";
    log(g.team, `${who}'s teleport was called off: ${String(e.data.text) || String(e.data.why)}.`);
  });

  const describe = (d: DeviceView): string =>
    `${d.id} ${label(d)}: tribe ${d.team}, at ${Math.round(d.x)} ${Math.round(d.y)} ${Math.round(d.z)}, ${d.powered ? "powered" : "no power"}, ${d.lock}${d.bag.public === true ? ", public" : ""}${Number(d.bag.rank ?? 0) === RANK_OWNER ? ", owner only" : ""}`;
  m.command({
    name: "teleporters",
    usage: "list | info <id> | go <id> | remove <id>",
    help: "The map's teleporters: list them, one's details, set yourself on one, or take one away.",
    admin: true,
    run: (by, args) => {
      const [what = "list", which = ""] = args;
      if (what === "list") {
        const list = all();
        return list.length === 0 ? "no teleporters" : list.map(describe).join("\n");
      }
      const d = pads!.get(Number(which));
      if (!d) return `no teleporter ${which}; teleporters list names them`;
      if (what === "info") return `${describe(d)}; ${going.size} under way; resting until tick ${d.readyAt}; set down by ${String(d.bag.by ?? 0)}`;
      if (what === "go") {
        if (by.pid === 0) return "go needs a survivor";
        return m.teleports.send(by.pid, d.id) || `on ${label(d)}`;
      }
      if (what === "remove") return d.remove() ? `removed ${label(d)}` : "it is not standing";
      return "usage: teleporters list | info <id> | go <id> | remove <id>";
    },
  });
}

export default teleporter();

/** The bytes one list item takes on the wire: its place as a signed varint, its text and note each a length and bytes. */
function itemBytes(arg: number, text: string, note: string): number {
  const t = utf8Length(text), n = utf8Length(note);
  return varintBytes(((arg << 1) ^ (arg >> 31)) >>> 0) + varintBytes(t) + t + varintBytes(n) + n;
}

function varintBytes(v: number): number {
  let n = 1;
  for (; v >= 0x80; v >>>= 7) n++;
  return n;
}
