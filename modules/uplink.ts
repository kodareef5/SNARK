// The Tek Uplink: a small dish that gives its tribe signal while it is lit and sees the sky. Written against the contract
// alone (server/api). The engine burns its element (the station clock), looks at its sky (server/open-sky.ts) and keeps
// each tribe's signal (server/coverage.ts); this holds the rules: who may set one down and where, how far it reaches,
// whom it serves, its panel, its tribe's log, and what it answers when a later feature asks to use it.
//
// It never runs per tick: it acts on placing, lighting, a change of sky, a panel and a change of settings.

import type { DeviceView, Panel } from "../server/api/device.ts";
import type { ModuleContext, ModuleDef, ModuleEvent, SettingDecl } from "../server/api/module.ts";

const DARK = "core:uplink";
const LIT = "core:uplink_lit";
const KINDS = [DARK, LIT];
const ELEMENT = "core:element";
/** Tribe ranks (server/tribes.ts): a member and the owner. */
const MEMBER = 0, OWNER = 2;
const RANKS = [MEMBER, OWNER];
const RANK_WORDS = ["Any member", "The owner"];
const HEADINGS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];

const SETTINGS: readonly SettingDecl[] = [
  { name: "UplinkEnabled", kind: "bool", default: true, doc: "Uplinks may be set down and give signal.", public: true, live: true },
  { name: "UplinkRange", kind: "number", default: 300, min: 50, max: 5000, doc: "Metres along the ground a lit uplink gives its tribe signal within.", public: true, live: true },
  { name: "UplinkNeedsSky", kind: "bool", default: true, doc: "A lit uplink gives signal only while it sees open sky.", public: true, live: true },
  { name: "UplinkPlaceNeedsSky", kind: "bool", default: true, doc: "An uplink is set down only where it sees open sky.", public: true, live: true },
  { name: "UplinkMaxPerTribe", kind: "whole", default: 3, min: 0, max: 100, doc: "Uplinks a tribe may have. 0 is none.", public: true, live: true },
  { name: "UplinkShareWithAllies", kind: "bool", default: false, doc: "A tribe may give its allies its uplinks' signal, each dish by its panel.", public: true, live: true },
  { name: "UplinkHelmetLink", kind: "bool", default: true, doc: "A Tek helmet in signal opens the view from the sky; off, only a desk does.", public: true, live: true },
  { name: "UplinkEyesMost", kind: "whole", default: 16, min: 0, max: 256, doc: "Far eyes the server holds at once.", live: true },
  { name: "UplinkEyeWakes", kind: "bool", default: true, doc: "A close eye wakes the animals under it.", public: true, live: true },
  { name: "UplinkEyeShowsNames", kind: "bool", default: false, doc: "Strangers seen from the sky show their names and levels.", public: true, live: true },
  { name: "UplinkWatchedNotice", kind: "bool", default: true, doc: "A tribe is told in its log when a far eye sits over its base.", public: true, live: true },
  { name: "UplinkSearchEnabled", kind: "bool", default: true, doc: "An uplink searches for creatures.", public: true, live: true },
  { name: "UplinkSearchCooldown", kind: "number", default: 60, min: 0, max: 86400, doc: "Seconds a dish waits after a search.", public: true, live: true },
  { name: "UplinkSearchResults", kind: "whole", default: 16, min: 1, max: 32, doc: "Creatures a search returns at most.", public: true, live: true },
  { name: "UplinkSearchEnemyTames", kind: "bool", default: false, doc: "A search finds another tribe's tames.", public: true, live: true },
  { name: "UplinkIonCannonEnabled", kind: "bool", default: false, doc: "An uplink calls ion strikes.", public: true, live: true },
  { name: "UplinkIonCannonCooldown", kind: "number", default: 3600, min: 0, max: 604800, doc: "Seconds a dish waits after an ion strike.", public: true, live: true },
  { name: "UplinkIonCannonWarning", kind: "number", default: 12, min: 0, max: 600, doc: "Seconds of warning before an ion strike lands.", public: true, live: true },
  { name: "UplinkIonCannonRadius", kind: "number", default: 10, min: 1, max: 60, doc: "Metres an ion strike reaches from where it lands.", public: true, live: true },
  { name: "UplinkIonCannonDamage", kind: "number", default: 15000, min: 0, max: 100000, doc: "Damage an ion strike does where it lands, fading to none at its reach.", public: true, live: true },
  { name: "UplinkIonCannonWarnReach", kind: "number", default: 1000, min: 0, max: 100000, doc: "Bodies within this many metres along the ground receive the warning. Sky eyes over the target also receive it.", public: true, live: true },
  { name: "UplinkIonCannonRange", kind: "number", default: 0, min: 0, max: 100000, doc: "Maximum target distance in metres along the ground from the dish that fires. Zero reaches the whole map.", public: true, live: true },
  { name: "UplinkIonCannonChargesPerStrike", kind: "whole", default: 1, min: 1, max: 100, doc: "Ion charges the dish spends on one strike.", public: true, live: true },
  { name: "UplinkIonCannonStructureDamageMultiplier", kind: "number", default: 1, min: 0, max: 100, doc: "Scales an ion strike's damage to structures, including city pieces.", public: true, live: true },
  { name: "UplinkIonCannonShieldDamageMultiplier", kind: "number", default: 1, min: 0, max: 100, doc: "Scales an ion strike's damage to shield pools. A shield still stops the beam at zero.", public: true, live: true },
  { name: "UplinkIonCannonNamesCaller", kind: "bool", default: false, doc: "The warning and the victim's death note name the tribe that fired.", public: true, live: true },
];

interface Bag {
  /** Allies share its signal, where the server lets them. */
  share: boolean;
  /** The lowest tribe ranks that may look through it and fire from it. */
  view: number;
  fire: number;
  /** What its tribe was last told of its sky: "open", "blocked" or "" before the first look. */
  sky: string;
}

function uplink(m: ModuleContext): void {
  const on = (k: string): boolean => m.rules.on(k);
  const num = (k: string): number => m.rules.num(k);
  const log = (team: number, text: string): void => m.act.tribeLog(team, text);
  const where = (d: DeviceView): string => `${d.name || "A tek uplink"} at ${Math.round(d.x)}, ${Math.round(d.z)}`;
  const bagOf = (d: DeviceView): Bag => {
    const b = d.bag;
    const rank = (v: unknown): number => (RANKS.includes(Number(v)) ? Number(v) : MEMBER);
    return { share: b.share === true, view: rank(b.view), fire: rank(b.fire), sky: typeof b.sky === "string" ? b.sky : "" };
  };
  const keep = (d: DeviceView, bag: Bag): void => {
    Object.assign(d.bag, bag);
    d.touch();
  };
  /** A survivor's rank in its tribe. A survivor alone is a team of one and owns what it has. */
  const rankOf = (who: { team: number; rank: number }): number => (m.world.tribe(who.team) === null ? OWNER : who.rank);
  const lit = (d: DeviceView): boolean => d.kind === LIT;
  const sees = (d: DeviceView): boolean => !on("UplinkNeedsSky") || d.sky?.open === true;
  const linked = (d: DeviceView): boolean => on("UplinkEnabled") && lit(d) && sees(d);
  const shared = (bag: Bag): boolean => bag.share && on("UplinkShareWithAllies");

  /** What blocks a sky, in words. */
  const blocked = (sky: DeviceView["sky"]): string => {
    if (!sky) return "it is still looking for the sky";
    if (sky.trees) return "trees stand over it";
    if (sky.sides === 0 || sky.sides === 255 || sky.clear === 0) return "something stands over it";
    return `it is blocked to the ${HEADINGS.filter((_, k) => (sky.sides & (1 << k)) !== 0).join(" and ")}`;
  };

  /** Links or unlinks it as it stands now, and tells its tribe of a change of sky while it is lit. */
  const sync = (d: DeviceView): void => {
    if (linked(d)) m.links.set(d.id, num("UplinkRange"), shared(bagOf(d)));
    else m.links.clear(d.id);
  };

  const skyLine = (d: DeviceView, bag: Bag, tell: boolean): void => {
    if (!d.sky) return;
    const now = d.sky.open ? "open" : "blocked";
    if (now === bag.sky) return;
    if (tell && bag.sky !== "") log(d.team, now === "open" ? `${where(d)} sees the sky again.` : `${where(d)} lost its sky: ${blocked(d.sky)}.`);
    bag.sky = now;
    keep(d, bag);
  };

  const status = (d: DeviceView): string => {
    if (!on("UplinkEnabled")) return "Uplinks are off on this server.";
    if (!lit(d)) return d.count(ELEMENT) === 0 ? "No element: put element in its slots and switch it on." : "Switched off.";
    if (!sees(d)) return `No sky: ${blocked(d.sky)}.`;
    return `Linked: signal within ${Math.round(num("UplinkRange"))} m.`;
  };

  const panel = (d: DeviceView): Panel => {
    const bag = bagOf(d);
    return {
      title: d.name || "Tek uplink",
      rows: [
        { type: "input", action: "name", label: "Name", value: d.name, most: 24 },
        { type: "text", text: status(d) },
        { type: "text", text: `Reach ${Math.round(num("UplinkRange"))} m${shared(bag) ? ", shared with allies" : ""}.` },
        ...(on("UplinkShareWithAllies") ? [{ type: "switch", action: "share", label: "Share with allies", on: bag.share } as const] : []),
        { type: "choice", action: "view", label: "Lowest rank to view", options: RANK_WORDS, at: RANKS.indexOf(bag.view) },
        { type: "choice", action: "fire", label: "Lowest rank to fire", options: RANK_WORDS, at: RANKS.indexOf(bag.fire) },
      ],
    };
  };

  const devices = m.device({
    kinds: KINDS,
    actions: ["open", "name", "share", "view", "fire"],
    sky: true,
    on: {
      placed: (d) => {
        keep(d, { share: false, view: MEMBER, fire: OWNER, sky: "" });
        log(d.team, `${where(d)} was set down.`);
      },
      removed: (d, cause) => {
        m.links.clear(d.id);
        log(d.team, `${where(d)} was ${cause}.`);
      },
      swapped: (d, _from, to) => {
        const bag = bagOf(d);
        if (to === LIT) {
          log(d.team, `${where(d)} is on.${d.sky && !d.sky.open ? ` It has no sky: ${blocked(d.sky)}.` : ""}`);
          if (d.sky) {
            bag.sky = d.sky.open ? "open" : "blocked";
            keep(d, bag);
          }
        } else log(d.team, d.count(ELEMENT) === 0 ? `${where(d)} ran out of element.` : `${where(d)} was switched off.`);
        sync(d);
      },
      sky: (d) => {
        skyLine(d, bagOf(d), lit(d));
        sync(d);
      },
      resume: (d) => sync(d),
      panel: (d) => panel(d),
      used: (d, by, action, arg, text) => {
        const admin = m.perms.has(by.pid, "Uplink.admin");
        if (!m.world.sameTribe(by.team, d.team) && !admin) return "That uplink is not your tribe's.";
        if (action === "open") {
          m.panel(by.pid, d.id, panel(d));
          return "";
        }
        if (action === "name") {
          d.rename(text);
          d.touch();
          return "";
        }
        // Who may look and fire, and the allies, are the owner's to say.
        const who = m.world.survivor(by.pid);
        if (!admin && (who ? rankOf(who) : MEMBER) < OWNER) return "Only the tribe's owner changes an uplink's settings.";
        const bag = bagOf(d);
        if (action === "share") bag.share = on("UplinkShareWithAllies") && !bag.share;
        else if (action === "view" || action === "fire") {
          const rank = RANKS[arg];
          if (rank === undefined) return "";
          bag[action] = rank;
        }
        keep(d, bag);
        sync(d);
        return "";
      },
    },
  });

  /** Why `pid` may not use the dish named in an ask through it, or "": its tribe or an ally it shares with, at the rank it asks. */
  const refusal = (e: ModuleEvent, rank: (bag: Bag) => number, permission: string): string => {
    if (!on("UplinkEnabled")) return "Uplinks are off on this server.";
    const pid = Number(e.data.pid);
    const d = devices.get(Number(e.data.device));
    if (!d) return "";
    if (m.perms.has(pid, "Uplink.admin")) return "";
    if (!m.perms.has(pid, permission)) return "You may not use an uplink for that.";
    const who = m.world.survivor(pid);
    if (!who) return "Only a survivor uses an uplink.";
    const bag = bagOf(d);
    const own = m.world.sameTribe(who.team, d.team);
    if (!own && !(shared(bag) && m.world.friendly(who.team, d.team))) return "That uplink is not your tribe's.";
    if (own && rankOf(who) < rank(bag)) return "Your rank in the tribe is too low for that uplink.";
    if (!linked(d)) return "That uplink gives no signal.";
    return "";
  };

  m.on("uplink.view", (e) => {
    const why = refusal(e, (b) => b.view, "Uplink.view") || (e.data.helmet === true && !on("UplinkHelmetLink") ? "A helmet does not open the view on this server: use a desk." : "");
    if (why !== "") return e.refuse(why);
    e.data.names = on("UplinkEyeShowsNames");
    e.data.wakes = on("UplinkEyeWakes");
    e.data.most = num("UplinkEyesMost");
    e.data.notice = on("UplinkWatchedNotice");
  });

  // A tame list (`what` "tames") is ARK's own, so it does not wait on UplinkSearchEnabled; a helmet waits on HelmetLink.
  m.on("uplink.search", (e) => {
    const why = refusal(e, (b) => b.view, "Uplink.search") ||
      (on("UplinkSearchEnabled") || e.data.what === "tames" ? "" : "Searches are off on this server.") ||
      (e.data.helmet === true && !on("UplinkHelmetLink") ? "A helmet does not reach the uplink on this server: use a desk." : "");
    if (why !== "") return e.refuse(why);
    e.data.results = num("UplinkSearchResults");
    e.data.cooldown = num("UplinkSearchCooldown");
    e.data.enemies = on("UplinkSearchEnemyTames");
    e.data.allies = on("UplinkShareWithAllies");
    e.data.admin = m.perms.has(Number(e.data.pid), "Uplink.admin");
  });

  m.on("uplink.ion", (e) => {
    const why = (on("UplinkIonCannonEnabled") ? "" : "The ion cannon is off on this server.") || refusal(e, (b) => b.fire, "Uplink.ion");
    if (why !== "") return e.refuse(why);
    e.data.cooldown = num("UplinkIonCannonCooldown");
    e.data.warning = num("UplinkIonCannonWarning");
    e.data.radius = num("UplinkIonCannonRadius");
    e.data.damage = num("UplinkIonCannonDamage");
    e.data.warnReach = num("UplinkIonCannonWarnReach");
    e.data.range = num("UplinkIonCannonRange");
    e.data.charges = num("UplinkIonCannonChargesPerStrike");
    e.data.structureDamage = num("UplinkIonCannonStructureDamageMultiplier");
    e.data.shieldDamage = num("UplinkIonCannonShieldDamageMultiplier");
    e.data.namesCaller = on("UplinkIonCannonNamesCaller");
    e.data.admin = m.perms.has(Number(e.data.pid), "Uplink.admin");
  });

  m.on("server.settings", () => {
    for (const d of devices.near(0, 0, Infinity)) sync(d);
  });

  m.on("build.place", (e) => {
    if (!KINDS.includes(String(e.data.kind))) return;
    const [by, team, x, y, z] = [Number(e.data.byPid), Number(e.data.team), Number(e.data.x), Number(e.data.y), Number(e.data.z)];
    if (!on("UplinkEnabled")) return e.refuse("Uplinks are off on this server.");
    const admin = m.perms.has(by, "Uplink.admin");
    if (!admin && !m.perms.has(by, "Uplink.place")) return e.refuse("You may not set down an uplink.");
    const most = num("UplinkMaxPerTribe");
    if (!admin && team !== 0 && devices.count(team) >= most) return e.refuse(most === 0 ? "Uplinks are off for tribes on this server." : `A tribe may have ${most} uplinks.`);
    if (!admin && on("UplinkPlaceNeedsSky")) {
      const sky = m.world.sky(x, y, z, String(e.data.kind));
      if (!sky.open) return e.refuse(`An uplink needs open sky: ${blocked(sky)}.`);
    }
  });
}

const def: ModuleDef = {
  name: "uplink",
  api: 1,
  settings: { section: "Uplink", rows: SETTINGS },
  permissions: [
    { name: "Uplink.place", default: true, about: "May set down a tek uplink." },
    { name: "Uplink.view", default: true, about: "May look from the sky through a linked uplink." },
    { name: "Uplink.search", default: true, about: "May search for creatures through a linked uplink." },
    { name: "Uplink.ion", default: false, about: "May call an ion strike from a linked uplink." },
    { name: "Uplink.admin", default: false, about: "May use any tribe's uplink, and set one down past the limits and under a roof." },
  ],
  setup: uplink,
};

export default def;
