import { firsts, recordKind, wish } from "./catalogue.ts";
// The collector. On every trip he looks about him, and an animal worth having goes on his wish list and on the map his
// tribe sees, as a pin with its kind and level. When there is time he takes a crossbow, tranquilizer arrows with half as
// many again for those that miss, berries and a soul ball, pens the best of them (the pen of trap.ts), puts it to sleep,
// takes the pen up, feeds it, waits by it until it is his, and brings it home in the ball.
//
// What makes it go: at a taming speed of 50 a trike of level 150 takes seven berries, one in eighteen seconds, and its
// torpor is some seventeen arrows. An animal is tamed for the one who last looked into it, and wakes where it lies.
import { caughtBy, migrateCatches, rememberCatch } from "./ownership.ts";
import { draw } from "./blueprints.ts";
import { pen, type PenWall } from "../../shared/autopilot/projects.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, MAX_NAME_BYTES, MOVE_AUTO, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT, type Inventory } from "../../shared/sim/items.ts";
import { piecesNeeded } from "../../shared/sim/taming.ts";
import { V_FOOD, V_HEALTH, V_TORPOR, V_WATER } from "../../shared/sim/vitals.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import { EE, preyReach, type EeState } from "./ee.ts";
import type { HomeSite } from "./homestead.ts";
import type { Production, ProductionContext, ProductionStep, ProductionTask } from "./production.ts";
import type { Works } from "./projects.ts";
import { WORKING_TICKS, type Game } from "./trap.ts";
import { wildOne } from "./wildlife.ts";

type Spot = { x: number; z: number };

/** What a trip of this kind is an order for: an animal in its ball, which no recipe makes. */
export const TAME_ITEM = "core:soul_ball_full";

/** An animal on his wish list: what it is, where it was last seen and when, and the pin that shows it. */
export interface Find {
  pid: number;
  species: string;
  level: number;
  x: number;
  z: number;
  seen: number;
  pin?: number;
}

/** One he has tamed, for the list his player can ask for: its record, by which its ball is told from others, and the name he gave it. */
export interface Tamed {
  species: string;
  level: number;
  tick: number;
  pid?: number;
  name?: string;
}

const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const kindOf = (s: unknown): s is string => typeof s === "string" && /^core:[a-z_]{1,30}$/.test(s);
/** The most he keeps of each. */
const FINDS_MOST = 10, TAMES_MOST = 60;
export const SPURNED_MOST = 40;

export function validFinds(value: unknown): value is Find[] {
  return Array.isArray(value) && value.length <= FINDS_MOST && value.every((f: Find) => !!f && typeof f === "object" && kindOf(f.species) &&
    whole(f.pid) && f.pid > 0 && whole(f.level) && whole(f.seen) && Number.isFinite(f.x) && Number.isFinite(f.z) && (f.pin === undefined || whole(f.pin)));
}

export function validTames(value: unknown): value is Tamed[] {
  return Array.isArray(value) && value.length <= TAMES_MOST && value.every((t: Tamed) => !!t && typeof t === "object" && kindOf(t.species) && whole(t.level) && whole(t.tick) &&
    (t.pid === undefined || whole(t.pid)) && (t.name === undefined || typeof t.name === "string" && t.name.length <= MAX_NAME_BYTES));
}

const RAILED: { cells: number; wall: PenWall } = { cells: 3, wall: "railing" }, SMALL: typeof RAILED = { cells: 2, wall: "railing" };
/** How he holds and shoots one that he tames, with the torpor and the harm of one arrow. The numbers of a kill are not asked for here. */
interface Beast extends Game {
  dose: number;
  /** Metres its pen may lie aside of it: in a street one in three stood where a pen of nine metres fits round it to a metre and a half. */
  give: number;
}
const beast = (species: string, more: Partial<Beast> = {}): [string, Beast] =>
  ["core:" + species, { species: "core:" + species, pen: RAILED, head: false, stand: 14, dose: 150, give: 2.5, arrow: 34, shell: 0, most: 0, gives: 0, ...more }];
/** Doses and harms as measured with a plain crossbow at fourteen metres, misses counted in (2026-12-15). */
export const TAMEABLE: ReadonlyMap<string, Beast> = new Map([
  beast("trike"), beast("tek_trike"),
  beast("parasaur", { pen: SMALL, give: 1.5, stand: 12 }), beast("tek_parasaur", { pen: SMALL, give: 1.5, stand: 12 }),
  // Its plates halve all it takes, and an arrow at its small head misses too often to be worth more than one in its side.
  beast("stego", { dose: 52, arrow: 12 }), beast("tek_stego", { dose: 52, arrow: 12 }),
  // Its shell turns what does not meet the head, which in a pen is behind the rail. It is slow: he steps away from it.
  beast("carbonemys", { head: true, pen: undefined, stand: 12, dose: 115, arrow: 26 }),
]);

/** Metres about him that he looks over, and how often. */
const SIGHT = 110, LOOK_TICKS = 2 * TICK_RATE;
/** The level from which a plain one is worth having. A Tek one is at any level, and the first of its kind from FIRST_LEVEL. */
const GOOD_LEVEL = 100, FIRST_LEVEL = 60;
/** How long one he has not seen again stays on the list, and how long one that would not go is left alone. */
const LOST_TICKS = 6 * 3600 * TICK_RATE, MISSED_TICKS = 1800 * TICK_RATE;
/** How long after a trip that came to nothing he sets out for no other. */
const REST_TICKS = 900 * TICK_RATE;
/** How long after a tame the next one waits for a quiet hour. */
const DUE_TICKS = 3600 * TICK_RATE;
/** Pins of his on the tribe's map at the most, and the number of the tribe's own from which he adds none: the oldest of them would go. */
const PINS_MOST = 6, PINS_FULL = 24;
/** Metres from its pin at which one he sees again has the pin brought after it. */
const STRAY = 40;
/** The kind of pin: something to fetch (server/pins.ts PIN_KINDS). */
const PIN_RESOURCE = 3;

/** The share over the arrows it takes that he brings, the most he makes for one animal, and the share of its health he may take before he lets it be. */
const MARGIN = 1.5, ARROWS_MOST = 110, HARM_MOST = 0.75;
/** Pieces of a pen he sets down in a turn, and the arrows' speed and fall. */
const BURST = 12, ARROW_SPEED = 70, FALL = 4.905;
const SHOT_TICKS = 10, LOOKS_BLIND = 18, SIDES_MOST = 5;
/** The most each part may take. */
const PEN_TICKS = 240 * TICK_RATE, DOSE_TICKS = 300 * TICK_RATE, CLEAR_TICKS = 150 * TICK_RATE, FEED_TICKS = 90 * TICK_RATE;
const GUARD_TICKS = 900 * TICK_RATE, BALL_TICKS = 60 * TICK_RATE;
/** How long after its last look the danger of the animal he is at is none, and the share of his own health under which he leaves. */
const FACING_TICKS = 6 * TICK_RATE, HEALTH_LEAST = 0.5;
/** Metres past the range of its call for help in which no other of its kind may stand (trap.ts). */
const ALONE = 12;
/** How soon he looks again at one that stands in company or where no pen goes, how many such he looks at in a turn, and the animals he tries in one trip. */
const STANDS_TICKS = 120 * TICK_RATE, JUDGED_MOST = 3, TRIES = 4;
/** The part of his own water and food from which he sets out, and the berries he takes for himself. */
const FRESH = 0.45, OWN_BERRIES = 40;
/** How long one with nothing to eat, and he with nothing to give it, is watched over. */
const STARVED_TICKS = 60 * TICK_RATE;
/** The level from which he can make a soul ball. */
const BALL_LEVEL = 51;
/** What he calls what he tames, each once. Past the last of them one goes by its kind alone. */
const NAMES = ["Biscuit", "Clover", "Rocket", "Pickle", "Maple", "Thunder", "Waffles", "Juniper", "Bandit", "Pebble", "Ziggy", "Olive", "Tank", "Mango", "Nova", "Pepper",
  "Moose", "Sunny", "Comet", "Hazel", "Gizmo", "Willow", "Truffle", "Ranger", "Cricket", "Dusty", "Echo", "Fern", "Goliath", "Indigo", "Jasper", "Kiwi", "Lucky", "Marble",
  "Nugget", "Otis", "Poppy", "Quill", "Rusty", "Saffron", "Toffee", "Uno", "Velvet", "Wasabi", "Yonder", "Zephyr", "Acorn", "Boomer", "Cosmo", "Daisy"] as const;
/** How many of each he names when he is asked for his list. */
const LISTED = 12;
/** Metres from which he watches over it. */
const WATCH = 9;

type Phase = "kit" | "go" | "pen" | "dose" | "clear" | "feed" | "guard" | "ball" | "home" | "stow";
interface Trip {
  find: Find;
  game: Beast;
  phase: Phase;
  since: number;
  arrows: number;
  berries: number;
  w?: Works;
  stand?: Spot;
  /** Where one he shoots in the open stood at first. */
  from?: Spot;
  blind?: number;
  moves?: number;
  /** Pen pieces he could not take up. */
  left: Set<number>;
  why?: string;
  /** The animals he has been to, and whether what ended the last leaves him whole and equipped for another. */
  tries: number;
  next?: boolean;
  won?: number;
  pressed?: number;
  /** The vault would not have the ball: it goes into a box. */
  boxed?: boolean;
}

const wait = (words: string, wake?: number): ProductionStep => ({ kind: "wait", words, ...(wake !== undefined && { wake }) });
const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });
/** A kind's name as his player reads it: "Tek trike". */
export const nameOf = (species: string): string => species.slice(5).replace(/^tek_/, "Tek ").replaceAll("_", " ");

export class Collector {
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  private readonly trips = new WeakMap<ProductionTask, Trip>();
  private readonly looked = new WeakMap<Client, number>();
  /** Pins that a survivor took off his tribe's map, by their ids, until whoever set them has looked. */
  private readonly taken = new Set<number>();
  private readonly seen = new WeakMap<Client, { tick: number; any: boolean }>();
  private readonly wanted = new WeakMap<Client, { tick: number; arrows: number }>();
  /** Till when each survivor leaves an animal alone: what one could not have may be another's for the asking. */
  private readonly missed = new Map<string, number>();
  /** The tick from which each survivor tries again after a trip that came to nothing: his list may hold ten such. */
  private readonly rests = new Map<number, number>();
  /** The animal each is on his way to. Where a trip is cut short before the pen stands it is left alone for a while: what drove him off is still there. */
  private readonly bound = new Map<number, number>();
  /** The animal each survivor is at, and the tick he last was: struck and penned, or asleep, it is nothing to run from. */
  private readonly facing = new Map<number, { pid: number; tick: number }>();
  /** The survivor who sets a pen's pieces down now: they are no part of what he builds. */
  private raising = 0;
  private readonly working = new Map<number, number>();

  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
    ctx.pins?.onTaken.on((_team, pin) => {
      if (pin.kind === PIN_RESOURCE) this.taken.add(pin.id);
    });
  }

  private miss(c: Client, pid: number, until: number): void {
    const { tick } = this.ctx.world;
    if (this.missed.size > 400) for (const [key, t] of this.missed) if (t <= tick) this.missed.delete(key);
    this.missed.set(c.pid + "/" + pid, until);
  }

  /**
   * The slots of an inventory in which an animal he tamed himself lies in its ball. Others are his player's, who put them
   * where they are: he once carried a pteranodon of theirs off to his vault.
   */
  balls(me: EntityRecord, inv: Inventory): number[] {
    const { records, world: { reg } } = this.ctx, recent = me.part(EE)?.site?.tames, out: number[] = [];
    for (let s = 0; s < inv.cap; s++) {
      if (!inv.item[s] || !reg.ballEmpty[inv.item[s]!]) continue;
      const pid = inv.refOf(s);
      if (!pid) continue;
      const animal = records.byPid.get(pid), owner = animal?.part(caughtBy)?.pid;
      if (animal && animal.team !== me.team) continue;
      if (owner ? owner === me.pid : recent?.some(t => t.pid === pid)) out.push(s);
    }
    return out;
  }

  /** A catch of his in his pack: a trip that was broken off on the way home left it there. It is brought to the vault or a box. */
  bringing(me: EntityRecord): boolean {
    return this.balls(me, this.ctx.items.inv(me)).length > 0;
  }

  /** A ball can outlive the recent list. Match it only by the durable record, never by species and level. */
  private caught(site: HomeSite, pid: number): Tamed | undefined {
    const recent = site.tames?.find(t => t.pid === pid);
    if (recent) return recent;
    const animal = this.ctx.records.byPid.get(pid);
    if (!animal) return;
    return { pid, species: this.ctx.world.reg.ids[animal.kind]!, name: animal.name, level: animal.genome?.level ?? 1, tick: 0 };
  }

  private id(name: string): number {
    return this.ctx.world.reg.index.get("core:" + name) ?? 0;
  }

  /** What one is to him: Tek ones first, then by level, and a kind he has none of before one he has. */
  private worth(site: HomeSite, species: string, level: number, owner?: EntityRecord): number {
    const best = Math.max(owner && firsts.list(owner).find(r => r.kind === species)?.best || 0, ...(site.tames ?? []).filter(t => t.species === species).map(t => t.level));
    const has = best > 0, requested = owner && wish(owner) === species;
    const tek = species.startsWith("core:tek_");
    if (!tek && level < (has ? GOOD_LEVEL : FIRST_LEVEL) || has && level * 1.4 <= best) return 0;
    return level + (tek ? 200 : 0) + (has ? 0 : 400) + (requested ? 1000 : 0);
  }

  /** He looks about him, and puts what is worth having on his list and on the map. */
  look(c: Client, st: EeState): void {
    const { world, records } = this.ctx, { tick, ents, dims, reg } = world, site = st.site;
    if (!site?.finished || c.ent < 0 || tick < (this.looked.get(c) ?? 0)) return;
    this.looked.set(c, tick + LOOK_TICKS);
    const x = ents.x[c.ent]!, z = ents.z[c.ent]!, me = records.byPid.get(c.pid);
    if (!me) return;
    const finds = site.finds ?? [];
    let changed = false;
    const lo = (v: number) => Math.max(0, Math.floor((v - SIGHT) / CHUNK_SIZE)), hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + SIGHT) / CHUNK_SIZE));
    for (let cz = lo(z); cz <= hi(z, dims.chunksZ); cz++) for (let cx = lo(x); cx <= hi(x, dims.chunksX); cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        const species = reg.ids[ents.kind[e]!]!;
        if (!TAMEABLE.has(species) || Math.hypot(ents.x[e]! - x, ents.z[e]! - z) > SIGHT) continue;
        const rec = wildOne(world, records, e), level = rec?.genome?.level ?? 0;
        if (!rec || rec.corpse || site.spurned?.includes(rec.pid) || !this.worth(site, species, level, me)) continue;
        const known = finds.find(f => f.pid === rec.pid);
        if (known) {
          known.x = Math.round(ents.x[e]!);
          known.z = Math.round(ents.z[e]!);
          known.seen = tick;
          continue;
        }
        finds.push({ pid: rec.pid, species, level, x: Math.round(ents.x[e]!), z: Math.round(ents.z[e]!), seen: tick });
        changed = true;
      }
    }
    const { pins } = this.ctx, marks = pins?.of(me.team) ?? [];
    for (const f of finds) {
      const mark = f.pin !== undefined && marks.find(p => p.id === f.pin);
      // His tribe took the pin off: this one is not wanted. A pin that went in some other way is set anew.
      if (f.pin !== undefined && !mark) {
        if (this.taken.delete(f.pin)) site.spurned = [...site.spurned ?? [], f.pid].slice(-SPURNED_MOST);
        else delete f.pin;
        changed = true;
      }
      // The pin goes after the animal.
      else if (mark && Math.hypot(mark.x - f.x, mark.z - f.z) > STRAY) pins!.edit(me.team, mark.id, f.x, f.z, mark.kind, mark.shared, mark.label);
    }
    // What is dead, another's, unwanted or long not seen goes, and past the most the least worth of them.
    const keep = finds.filter(f => {
      const rec = records.byPid.get(f.pid);
      return !!rec && !rec.team && !rec.dead && !rec.corpse && !site.spurned?.includes(f.pid) && tick - f.seen < LOST_TICKS && this.worth(site, f.species, f.level, me) > 0;
    }).sort((a, b) => this.worth(site, b.species, b.level, me) - this.worth(site, a.species, a.level, me)).slice(0, FINDS_MOST);
    if (!changed && keep.length === finds.length) return;
    for (const f of finds) if (!keep.includes(f)) this.unpin(me, f);
    site.finds = keep;
    this.pin(me, keep);
    this.ctx.ee.touch(c);
  }

  /** The best of his list are pinned, as long as the tribe's own pins leave the room. */
  private pin(me: EntityRecord, finds: Find[]): void {
    const { pins } = this.ctx;
    if (!pins) return;
    for (const [k, f] of finds.entries()) {
      const label = `${nameOf(f.species)} ${f.level}`;
      const there = f.pin !== undefined && pins.of(me.team).some(p => p.id === f.pin);
      if (k >= PINS_MOST) {
        if (there) this.unpin(me, f);
      } else if (!there && pins.of(me.team).length < PINS_FULL && !pins.of(me.team).some(p => p.label === label && Math.hypot(p.x - f.x, p.z - f.z) < 2 * STRAY)) {
        // A tribe mate's Sir. EE may have marked the same animal.
        f.pin = pins.place(me.team, me.pid, f.x, f.z, PIN_RESOURCE, true, label, 0).id;
      }
    }
  }

  private unpin(me: EntityRecord, f: Find): void {
    if (f.pin !== undefined) this.ctx.pins?.remove(me.team, f.pin);
    delete f.pin;
  }

  /** Whether an animal is on his wish list: he does not shoot that one for its keratin (trap.ts). */
  wishes(site: HomeSite | undefined, pid: number): boolean {
    return !!site?.finds?.some(f => f.pid === pid);
  }

  /** Whether he is at an animal or its pen now. */
  busy(c: Client): boolean {
    return this.ctx.world.tick - (this.working.get(c.pid) ?? -Infinity) < WORKING_TICKS;
  }

  /** Whether the piece `pid` is setting down now is a pen's. */
  penning(pid: number): boolean {
    return pid !== 0 && this.raising === pid;
  }

  /** The animal he is at is no threat to run from, while it stands in his pen or lies asleep. */
  spares(c: Client, e: number): boolean {
    const at = this.facing.get(c.pid), { ents, tick } = this.ctx.world;
    return !!at && at.pid === ents.pid[e] && tick - at.tick < FACING_TICKS;
  }

  /** The arrows and the berries one takes, with what he brings over. */
  private kit(rec: EntityRecord, game: Beast): { arrows: number; berries: number } {
    const { world: { reg }, rules } = this.ctx, eats = reg.eats[rec.kind], level = rec.genome?.level ?? 1;
    const torpor = (rec.vitals?.max[V_TORPOR] ?? 0) / 1e6, speed = rules.num("TamingSpeedMultiplier");
    const pieces = eats ? piecesNeeded(reg.taming[reg.index.get(game.species)!]!, level, eats[2]!, speed) : 0;
    return { arrows: Math.ceil(MARGIN * torpor / game.dose) + 4, berries: 2 * pieces + 4 };
  }

  private health(rec: EntityRecord): number {
    return (rec.vitals?.at(V_HEALTH, this.ctx.world.tick) ?? 0) / 1e6;
  }

  /**
   * The best of his list that he could have now: alive, in reach, safe to go to, where the ground takes a pen, and not
   * too much for his arrows: `most` of them at the most, where he has them with him already.
   */
  private choose(c: Client, me: EntityRecord, site: HomeSite, home: Spot, most = ARROWS_MOST): { find: Find; game: Beast } | undefined {
    const { records, world: { reg, ents, hf, tick }, tune, ee } = this.ctx, reach = preyReach(this.ctx.world, tune, c, me.part(EE));
    let judged = 0;
    for (const find of [...site.finds ?? []].sort((a, b) => this.worth(site, b.species, b.level, me) - this.worth(site, a.species, a.level, me))) {
      const game = TAMEABLE.get(find.species), rec = records.byPid.get(find.pid), e = records.entOf.get(find.pid) ?? -1;
      if (!game || !rec || e < 0 || (this.missed.get(c.pid + "/" + find.pid) ?? 0) > tick || !wildOne(this.ctx.world, records, e)) continue;
      const x = ents.x[e]!, z = ents.z[e]!, { arrows } = this.kit(rec, game);
      if (Math.hypot(x - home.x, z - home.z) > reach || hf.waterAt(x, z) > hf.heightAt(x, z) || !ee.safeTrip(c, x, z, false)) continue;
      // The arrows that put it to sleep must not be what kills it.
      if (arrows / MARGIN * game.arrow > HARM_MOST * this.health(rec) || arrows / MARGIN > most || arrows > ARROWS_MOST) continue;
      // Another of its kind near by comes to its help when it is struck, and stands in no pen.
      if (this.shop.trap.company(e, ALONE)) {
        this.miss(c, find.pid, tick + STANDS_TICKS);
        continue;
      }
      // The judge reads every piece of the pen against the ground, so it is asked of a few. They walk about: one that
      // stands badly now is looked at again soon.
      if (game.pen && !this.shop.projects.groundAt(me, draw(reg, pen(game.pen.cells, game.pen.wall)), x, z, game.give)) {
        this.miss(c, find.pid, tick + STANDS_TICKS);
        if (++judged >= JUDGED_MOST) return;
        continue;
      }
      return { find, game };
    }
  }

  /** How much of each the pack and the boxes at home hold. */
  private stock(c: Client, me: EntityRecord, home: Spot): (name: string) => number {
    const { items, stores } = this.ctx, holders = [me, ...stores.list(c, home)];
    return name => holders.reduce((n, r) => n + items.inv(r).total(this.id(name)), 0);
  }

  /**
   * What his stations are to make for the next trip (industry.ts): a ball, and narcotics for the arrows, as many as
   * there is spoiled meat for. Nothing while there is no animal to go for, or too little for the one there is.
   */
  wants(c: Client, home: Spot): { item: number; count: number }[] {
    const { records, progression, world: { tick } } = this.ctx, me = records.byPid.get(c.pid), site = me?.part(EE)?.site;
    if (!me || !site?.finds?.length || site.pen || !this.id("soul_ball") || progression.level(me) < BALL_LEVEL) return [];
    const has = this.stock(c, me, home), made = has("arrow_tranq") + has("narcotic");
    const most = made + Math.min(Math.floor(has("narcoberry") / 5), has("spoiled_meat"));
    let last = this.wanted.get(c);
    if (!last || tick - last.tick >= 15 * TICK_RATE) {
      // Of those there are narcotics for, or the goods of them: a stego that takes seventy once kept him from a parasaur for ten.
      const pick = this.choose(c, me, site, home, most), rec = pick && records.byPid.get(pick.find.pid);
      this.wanted.set(c, last = { tick, arrows: rec ? this.kit(rec, pick.game).arrows : 0 });
    }
    if (!last.arrows) return [];
    const count = Math.min(last.arrows, most);
    if (count < Math.ceil(last.arrows / MARGIN)) return [];
    const more = count - has("arrow_tranq");
    return [...has("soul_ball") ? [] : [{ item: this.id("soul_ball"), count: 1 }], ...more > 0 && made < count ? [{ item: this.id("narcotic"), count: more }] : []];
  }

  /**
   * Whether there is one to go for, and he is whole and has what it takes: he sets out when his stations have made the
   * ball and the narcotics, as at the mortar he once made them by the one, for eleven minutes. Asked anew only now and then.
   */
  any(c: Client, home: Spot): boolean {
    const { records, progression, world: { tick } } = this.ctx, me = records.byPid.get(c.pid), site = me?.part(EE)?.site, v = me?.vitals;
    if (!me || !site || !v || c.ent < 0 || !this.id("soul_ball") || progression.level(me) < BALL_LEVEL) return false;
    if (v.at(V_HEALTH, tick) < 0.8 * v.max[V_HEALTH]!) return false;
    if (site.pen?.tame) return true;
    // Thirst on the way takes him off to the nearest shore with the pen half set out.
    if ([V_WATER, V_FOOD].some(k => v.at(k, tick) < FRESH * v.max[k]!)) return false;
    if ((this.rests.get(c.pid) ?? 0) > tick || site.pen || !site.finds?.length) return false;
    // This is asked between two jobs: a trip that has not ended by itself was broken off.
    const cut = this.bound.get(c.pid);
    if (cut !== undefined) {
      this.bound.delete(c.pid);
      this.miss(c, cut, tick + MISSED_TICKS);
      this.seen.delete(c);
    }
    const last = this.seen.get(c);
    if (last && tick - last.tick < 15 * TICK_RATE) return last.any;
    const has = this.stock(c, me, home), any = has("soul_ball") > 0 && has("berry") >= 10 && !!this.choose(c, me, site, home, has("arrow_tranq") + has("narcotic"));
    this.seen.set(c, { tick, any });
    return any;
  }

  /** Whether it is long enough since the last one that the next comes before his other trips. */
  due(site: HomeSite | undefined): boolean {
    const last = Math.max(-Infinity, ...(site?.tames ?? []).map(t => t.tick));
    return this.ctx.world.tick - last > DUE_TICKS;
  }

  /** What of the kit his pack lacks. */
  private bill(c: Client, me: EntityRecord, t: Trip, home: Spot): { item: number; count: number }[] {
    const { items } = this.ctx, inv = items.inv(me), n = t.game.pen && !t.w ? 4 * t.game.pen.cells : 0, crossbow = this.id("crossbow");
    let sound = 0;
    for (let s = 0; s < inv.cap; s++) if (inv.item[s] === crossbow && !(inv.flags[s]! & FLAG_BLUEPRINT) && inv.dur[s]! >= 0.7 * t.arrows) sound = 1;
    // What there is of the arrows comes first, and the rest are dipped all at once, from as many narcotics and plain ones.
    const ready = Math.min(t.arrows, this.stock(c, me, home)("arrow_tranq")), bare = t.arrows - ready;
    const want: [string, number][] = [["soul_ball", 1], ["arrow_tranq", ready], ["narcotic", bare], ["arrow_stone", bare], ["arrow_tranq", t.arrows], ["berry", t.berries + OWN_BERRIES], ["template_hammer", n ? 1 : 0],
      ["piece_foundation_stone", n ? 1 : 0], ["piece_fence_foundation_stone", n], [`piece_${t.game.pen?.wall ?? "railing"}_stone`, n]];
    const out = want.map(([name, count]) => ({ item: this.id(name), count: count - inv.total(this.id(name)) }));
    if (!sound) out.unshift({ item: crossbow, count: 1 });
    // A few arrows short of the margin is no reason to make more.
    return out.filter(({ item, count }) => item && count > (item === this.id("arrow_tranq") ? t.arrows - Math.ceil(t.arrows / MARGIN) - 2 : 0));
  }

  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const step = this.turn(c, me, task), phase = this.trips.get(task)?.phase;
    if (phase && phase !== "kit" && phase !== "go" && phase !== "home" && phase !== "stow") this.working.set(c.pid, this.ctx.world.tick);
    else this.working.delete(c.pid);
    // Each part has its own end, and he may stand by a sleeping animal for minutes with nothing to show for it.
    if (step.kind === "wait" && phase && phase !== "kit" && phase !== "stow") step.progress = Math.floor(this.ctx.world.tick / (5 * TICK_RATE));
    return step;
  }

  private turn(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { world, items, records, led, ee, stores, containers } = this.ctx, { ents, reg, tick } = world, { trap, projects } = this.shop;
    const home = task.anchor!, bag = items.inv(me), site = me.part(EE)?.site;
    if (!site) return blocked("I need a home to hunt from");
    const here = (at: Spot) => Math.hypot(ents.x[c.ent]! - at.x, ents.z[c.ent]! - at.z);
    let t = this.trips.get(task);
    if (!t) {
      // A catch still in his pack is brought home before anything else.
      const slot = this.balls(me, bag)[0], caught = slot === undefined ? undefined : this.caught(site, bag.refOf(slot));
      if (caught) {
        const game = TAMEABLE.get(caught.species) ?? [...TAMEABLE.values()][0]!;
        t = { find: { pid: 0, species: caught.species, level: caught.level, x: home.x, z: home.z, seen: tick }, game, phase: "home", since: tick, arrows: 0, berries: 0, left: new Set(), tries: TRIES, won: caught.level };
        this.trips.set(task, t);
        return wait(`Bringing ${caught.name ?? "my " + nameOf(caught.species)} home`);
      }
      // A pen he left with one in it, by a restart: it comes up, and the animal is his to find again.
      const has = this.stock(c, me, home), kept = site.pen?.tame ? site.pen : undefined;
      const pick = kept ? undefined : this.choose(c, me, site, home, has("arrow_tranq") + has("narcotic"));
      if (!kept && !pick) return blocked("Nothing on my list is in reach");
      const game = pick?.game ?? TAMEABLE.get(kept!.species)!;
      const find = pick?.find ?? site.finds?.find(f => f.pid === kept!.pid) ?? { pid: kept!.pid, species: kept!.species, level: 1, x: kept!.w.x, z: kept!.w.z, seen: tick };
      const rec = records.byPid.get(find.pid), there = records.entOf.get(find.pid) ?? -1, r = trap.half(game);
      // It may still be awake in the pen he was driven from: he goes back and puts it to sleep after all.
      const penned = !!kept?.w.shell && !!rec && there >= 0 && !rec.corpse && !rec.dead && !rec.out && !rec.team &&
        Math.abs(ents.x[there]! - kept.w.x) <= r && Math.abs(ents.z[there]! - kept.w.z) <= r;
      t = { find, game, phase: kept && !penned ? "clear" : "kit", since: tick, ...(rec ? this.kit(rec, game) : { arrows: 20, berries: 20 }), left: new Set(), tries: 1, ...(kept && { w: kept.w }) };
      // Fewer arrows than he would like will do, and he does not stay for more.
      if (!kept || penned) t.arrows = Math.max(Math.ceil(t.arrows / MARGIN), Math.min(t.arrows, has("arrow_tranq") + has("narcotic")));
      this.trips.set(task, t);
      this.seen.delete(c);
    }
    const { find, game } = t, name = nameOf(find.species), half = trap.half(game);
    const rec = records.byPid.get(find.pid), e = records.entOf.get(find.pid) ?? -1;
    const alive = !!rec && e >= 0 && !rec.corpse && !rec.dead, mine = alive && rec.team === me.team && rec.team !== 0;
    const at = alive ? { x: ents.x[e]!, z: ents.z[e]! } : { x: find.x, z: find.z };
    if (t.phase === "go") this.bound.set(c.pid, find.pid);
    else this.bound.delete(c.pid);
    if (alive) (find.x = Math.round(at.x)), (find.z = Math.round(at.z)), (find.seen = tick);
    const to = (phase: Phase) => { t!.phase = phase; t!.since = tick; };
    const over = (most: number) => tick - t!.since > most;
    /** It ends short of a tame: what stands of the pen comes up, and the animal is left alone a while. */
    const leave = (why: string, next = false) => {
      t!.why ??= why;
      t!.next = next;
      this.miss(c, find.pid, tick + (next ? STANDS_TICKS : MISSED_TICKS));
      if (t!.w?.fr) to("clear");
      else onward();
    };
    /** Home, or with all he has still on him to the next of his list. */
    const onward = () => {
      const loaded = bag.ammo[bag.hotbar + me.held] === this.id("arrow_tranq") ? bag.loaded[bag.hotbar + me.held]! : 0;
      const pick = t!.next && !t!.won && t!.tries < TRIES ? this.choose(c, me, site, home, bag.total(this.id("arrow_tranq")) + loaded) : undefined;
      if (pick) {
        Object.assign(t!, { find: pick.find, game: pick.game, tries: t!.tries + 1 });
        for (const k of ["w", "stand", "from", "blind", "moves", "why", "next"] as const) delete t![k];
        t!.left.clear();
        const k = this.kit(records.byPid.get(pick.find.pid)!, pick.game), have = bag.total(this.id("arrow_tranq")) + loaded;
        t!.arrows = Math.max(Math.ceil(k.arrows / MARGIN), Math.min(k.arrows, have));
        t!.berries = k.berries;
        // What the last pen gave back is made whole on the way.
        to("kit");
        return;
      }
      if (!t!.won) this.rests.set(c.pid, tick + REST_TICKS);
      to("home");
    };
    if (c.open && c.open !== find.pid && t.phase !== "kit" && t.phase !== "stow") containers.close(c);

    if (t.phase === "kit") {
      if (!alive || rec.team) return leave("It was gone before I set out", true), wait("Looking again");
      const missing = this.bill(c, me, t, home);
      if (missing.length) {
        const step = this.shop.prepare(c, task, missing);
        if (step.kind === "supply") return leave(step.words), wait(step.words);
        return step.kind === "done" ? wait("Kit ready") : step;
      }
      if (!projects.hold(c, me, this.id("crossbow"))) return leave("I have no hand free for my crossbow"), wait("Staying home");
      to("go");
    }
    if (t.phase === "go") {
      if (!alive || rec.team) return leave("It was gone before I came", true), wait("Looking again");
      if (!ee.safeTrip(c, at.x, at.z, false)) return leave("The way to it is not safe"), wait("Turning back");
      const near = trap.approach(c, at, game);
      if (here(at) > game.stand + 12 || here(at) < half + 4) return { kind: "go", x: near.x, y: NaN, z: near.z, reach: 2.5, words: `Going to tame a ${name}, level ${find.level}` };
      to(game.pen && !t.w ? "pen" : "dose");
    }
    if (t.phase === "pen") {
      if (!alive || rec.team) return leave("It was gone before I penned it", true), wait("Looking again");
      if (over(PEN_TICKS)) return leave("The pen took too long"), wait("Leaving the pen");
      const d = draw(reg, pen(game.pen!.cells, game.pen!.wall));
      if (!t.w) {
        if (here(at) < half + 4) {
          const near = trap.approach(c, at, game);
          return { kind: "go", x: near.x, y: NaN, z: near.z, reach: 2.5, words: `Standing back from the ${name}` };
        }
        const w = trap.company(e, 2) ? undefined : projects.groundAt(me, d, at.x, at.z, game.give);
        if (!w) return over(60 * TICK_RATE) ? (leave("The ground under it takes no pen", true), wait("Leaving it")) : wait(`Waiting for the ${name} to move on`, tick + SHOT_TICKS);
        t.w = w;
      }
      this.raising = me.pid;
      const step = projects.raise(c, me, task, site, t.w, d, BURST);
      this.raising = 0;
      if (t.w.fr) {
        site.pen = { species: game.species, pid: find.pid, w: t.w, tame: true };
        ee.touch(c);
      }
      if (step !== true) return step.kind === "blocked" ? (leave(step.words), wait("Leaving the pen")) : step;
      if (Math.abs(at.x - t.w.x) > half || Math.abs(at.z - t.w.z) > half) return leave(`The ${name} was out before the pen closed`, true), wait("Taking the pen up");
      t.stand = trap.post(c, { x: t.w.x, z: t.w.z }, trap.mark(e, game), game);
      if (!t.stand) return leave(`Nothing gives a clear shot at the ${name}`), wait("Taking the pen up");
      to("dose");
    }
    if (t.phase === "dose") {
      if (!alive) return leave("It did not live"), wait("Leaving it");
      this.facing.set(c.pid, { pid: find.pid, tick });
      if (rec.out) to(t.w ? "clear" : "feed");
      else {
        const v = me.vitals!, tranq = this.id("arrow_tranq"), crossbow = this.id("crossbow"), arrows = bag.total(tranq);
        if (v.at(V_HEALTH, tick) < HEALTH_LEAST * v.max[V_HEALTH]!) return leave("I was hurt"), wait("Getting clear");
        if (this.health(rec) < (1 - HARM_MOST) * (rec.vitals!.max[V_HEALTH]! / 1e6)) return leave("It would not live through more"), wait("Letting it be");
        if (over(DOSE_TICKS)) return leave("It would not go to sleep"), wait("Leaving it");
        const aim = trap.mark(e, game);
        if (t.w && !t.stand) {
          t.stand = trap.post(c, { x: t.w.x, z: t.w.z }, aim, game);
          if (!t.stand) return leave(`Nothing gives a clear shot at the ${name}`), wait("Taking the pen up");
        }
        if (!game.pen) {
          t.from ??= at;
          const stand = trap.keepOff(c, e, t.from, aim, game);
          if (stand && (!t.stand || here(t.stand) < 2)) t.stand = stand;
        }
        if (t.stand && here(t.stand) > (game.pen ? 2.5 : 1.8)) return { kind: "go", x: t.stand.x, y: NaN, z: t.stand.z, reach: 1.2, pad: false, words: game.pen ? `Taking my stand by the ${name}` : `Stepping away from the ${name}` };
        if (!projects.hold(c, me, crossbow)) return leave("I could not take the crossbow in hand"), wait("Leaving it");
        // The tranquilizer arrow and no other: with stone arrows in his pack as well, the crossbow takes those.
        const slot = bag.hotbar + me.held;
        if (bag.ammo[slot] !== tranq) items.load(me, slot, tranq, 1);
        if (!arrows && !bag.loaded[slot]) return leave("I ran out of arrows"), wait("Going for arrows");
        if (!trap.sees({ x: ents.x[c.ent]!, z: ents.z[c.ent]! }, aim)) {
          t.blind = (t.blind ?? 0) + 1;
          if (t.blind < LOOKS_BLIND) return wait(`Waiting for a clear shot at the ${name}`, tick + SHOT_TICKS);
          t.blind = 0;
          t.moves = (t.moves ?? 0) + 1;
          t.stand = t.moves > SIDES_MOST ? undefined : t.w ? trap.post(c, { x: t.w.x, z: t.w.z }, aim, game) : trap.aside(c, e, t.from ?? at, aim, game, game.head, 3);
          if (!t.stand) return leave(`Nothing gives a clear shot at the ${name}`), wait("Leaving it");
          return wait(`Looking for a clear shot at the ${name}`);
        }
        t.blind = 0;
        if (trap.company(e, 2)) return wait(`Holding fire: another ${name} is near`, tick + SHOT_TICKS);
        const flight = Math.hypot(aim.x - ents.x[c.ent]!, aim.z - ents.z[c.ent]!) / ARROW_SPEED;
        led.face(c, aim.x, aim.y + FALL * flight * flight, aim.z);
        led.press(c, BTN_PRIMARY, 2);
        const asleep = Math.min(99, Math.round(100 * (rec.vitals!.at(V_TORPOR, tick) ?? 0) / Math.max(1, rec.vitals!.max[V_TORPOR]!)));
        return wait(`Putting the ${name} to sleep · ${asleep}%`, tick + SHOT_TICKS);
      }
    }
    if (t.phase === "clear") {
      if (alive) this.facing.set(c.pid, { pid: find.pid, tick });
      const all = t.w ? trap.pieces(t.w, game).filter(p => !t!.left.has(p.ref)) : [];
      const next = all.sort((a, b) => a.turn - b.turn || here(a) - here(b))[0];
      if (next && !over(CLEAR_TICKS)) {
        const took = trap.take(c, next, "Taking the pen up");
        if (typeof took !== "boolean") return took;
        if (!took) t.left.add(next.ref);
        return wait(`Taking the pen up · ${all.length - 1} left`);
      }
      delete site.pen;
      delete t.w;
      ee.touch(c);
      if (!t.why && alive && rec.out) to("feed");
      else if (mine) to("ball");
      else return onward(), wait("Done with the pen");
    }
    if (t.phase === "feed") {
      if (!alive || !rec.out && !mine) return leave("It woke before it was mine"), wait("Getting clear");
      if (mine) to("ball");
      else {
        this.facing.set(c.pid, { pid: find.pid, tick });
        if (over(FEED_TICKS)) return leave("I could not get at it to feed it"), wait("Leaving it");
        const berry = this.id("berry"), reach = reg.bodyRadius[ents.kind[e]!]! + 1.8;
        if (here(at) > reach + .8) return { kind: "go", x: at.x, y: NaN, z: at.z, reach, pad: false, words: `Going to feed the ${name}` };
        const given = items.inv(rec).total(berry);
        if (!given && !bag.total(berry)) return leave("I have no berries left for it"), wait("Leaving it");
        if (given >= Math.ceil(t.berries / 2) || !bag.total(berry)) {
          containers.close(c);
          to("guard");
        } else if (c.open !== find.pid) {
          led.face(c, at.x, ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! * 0.3, at.z);
          containers.openProne(c, rec);
          return wait(`Feeding the ${name}`, tick + 12);
        } else {
          const slot = bag.item.indexOf(berry);
          if (this.ctx.move(c, BOX_SELF, slot, BOX_OPEN, MOVE_AUTO, Math.min(bag.count[slot]!, t.berries), berry) !== RESULT_OK) return leave("It takes no food from me"), wait("Leaving it");
          return wait(`Feeding the ${name}`, tick + TICK_RATE);
        }
      }
    }
    if (t.phase === "guard") {
      if (mine) to("ball");
      else if (!alive || !rec.out) return leave("It woke before it was mine"), wait("Getting clear");
      else if (over(GUARD_TICKS)) return leave("It would not be tamed"), wait("Leaving it");
      else {
        this.facing.set(c.pid, { pid: find.pid, tick });
        // Its food is low or gone: he gives it more.
        const fed = items.inv(rec).total(this.id("berry")) > 0;
        if (!fed && bag.total(this.id("berry"))) to("feed");
        else if (!fed && over(STARVED_TICKS)) return leave("It has nothing left to eat"), wait("Leaving it");
        if (here(at) < WATCH - 3 || here(at) > WATCH + 8) {
          const dx = ents.x[c.ent]! - at.x, dz = ents.z[c.ent]! - at.z, far = Math.hypot(dx, dz) || 1;
          return { kind: "go", x: at.x + dx / far * WATCH, y: NaN, z: at.z + dz / far * WATCH, reach: 2, pad: false, words: `Watching over the ${name}` };
        }
        const won = this.progress(rec, game);
        return wait(`Watching over the ${name} · ${won}%`, tick + TICK_RATE);
      }
    }
    if (t.phase === "ball") {
      const ball = this.id("soul_ball"), kept = this.balls(me, bag).some(s => bag.refOf(s) === find.pid);
      if (!t.won) {
        // Its levels grew as it was tamed. It is his now, whatever comes of the ball.
        t.won = rec?.genome?.level ?? find.level;
        const used = new Set(site.tames?.map(t => t.name)), given = Array.from(NAMES, (_, k) => NAMES[(find.pid + k) % NAMES.length]!).find(n => !used.has(n));
        if (given && rec && !rec.name) this.ctx.name?.(c, rec, given);
        if (rec) {
          rememberCatch(records, me, rec);
          if (site.tames?.length === TAMES_MOST) {
            const prior = site.tames[0]!;
            if (prior.pid) recordKind(me, prior.species, prior.level);
          }
          recordKind(me, find.species, t.won);
        }
        (site.tames ??= []).push({ species: find.species, level: t.won, tick, pid: find.pid, ...(rec?.name && { name: rec.name.slice(0, MAX_NAME_BYTES) }) });
        if (site.tames.length > TAMES_MOST) {
          migrateCatches(records, me, site, reg.ids);
          site.tames.shift();
        }
        this.unpin(me, find);
        site.finds = site.finds?.filter(f => f.pid !== find.pid);
        task.made = (task.made ?? 0) + 1;
        ee.touch(c);
      }
      if (kept) to("home");
      else if (!alive || over(BALL_TICKS)) (t.why ??= "It would not go into the ball"), to("home");
      else {
        this.facing.set(c.pid, { pid: find.pid, tick });
        const reach = reg.bodyRadius[ents.kind[e]!]! + 2.5;
        if (here(at) > reach + 1) return { kind: "go", x: at.x, y: NaN, z: at.z, reach, pad: false, words: `Going to my ${name}` };
        if (!bag.total(ball) || !projects.hold(c, me, ball)) (t.why ??= "I have no soul ball for it"), to("home");
        else {
          led.face(c, at.x, ents.y[e]! + reg.bodyHeight[ents.kind[e]!]! * 0.5, at.z);
          if (tick - (t.pressed ?? 0) > 60) {
            t.pressed = tick;
            led.press(c, BTN_PRIMARY, 2);
          }
          return wait(`Taking my ${name} into a soul ball`, tick + 10);
        }
      }
    }
    if (t.phase === "home") {
      if (here(home) > 6) return { kind: "go", x: home.x, y: NaN, z: home.z, reach: 4, words: t.won ? `Bringing my ${name} home` : "Coming home" };
      to("stow");
    }
    // The ball goes into his vault, where it keeps, and into a box while there is none.
    const full = this.id("soul_ball_full"), fits = (r: EntityRecord) => items.inv(r).room(full, 0, items.table) > 0;
    if (this.bringing(me)) {
      const vault = t.boxed ? undefined : this.shop.industry.plan(c, home).stations.get(this.id("soul_vault"))?.find(fits), box = vault ? undefined : stores.list(c, home, full).find(fits);
      const step = vault ? this.shop.transfer(c, me, task, vault, full, 1, false) : box && this.shop.store(c, task, box.pid, full, 1);
      if (step && step.kind !== "blocked") return step.kind === "done" ? wait("Putting it away") : step;
      if (vault) {
        this.shop.interrupt(c, task);
        t.boxed = true;
        return wait("Looking for a box for it");
      }
    }
    // So do the pen's pieces until the next time: they weigh as much as a load of ore.
    for (const part of ["piece_fence_foundation_stone", "piece_railing_stone", "piece_foundation_stone"]) {
      const item = this.id(part), n = bag.total(item);
      const box = n ? stores.list(c, home, item).find(b => items.inv(b).room(item, 0, items.table) > 0) : undefined;
      if (!box) continue;
      const step = this.shop.store(c, task, box.pid, item, Math.min(n, items.inv(box).room(item, 0, items.table)));
      if (step.kind !== "blocked") return step.kind === "done" ? wait("Putting things away") : step;
    }
    this.trips.delete(task);
    if (!t.won) return blocked(t.why ?? "It came to nothing");
    task.made ||= 1;
    return { kind: "done", words: find.pid ? `Tamed a ${name}, level ${t.won}` : `Brought the ${name} home` };
  }

  /** How far its taming has come, in hundredths. */
  private progress(rec: EntityRecord, game: Game): number {
    const p = this.ctx.world.reg.taming[this.ctx.world.reg.index.get(game.species)!]!, need = p.a0 + p.a1 * (rec.genome?.level ?? 1);
    return Math.min(99, Math.round(100 * (rec.tame?.affinity ?? 0) / need));
  }

  /** His list and his collection, in words for his player. */
  list(site: HomeSite | undefined): string {
    // A line of chat holds some three hundred letters.
    const some = (list: string[]) => list.slice(0, LISTED).join(", ") + (list.length > LISTED ? ` and ${list.length - LISTED} more` : "");
    const finds = (site?.finds ?? []).map(f => `${nameOf(f.species)} ${f.level}`);
    const tames = [...site?.tames ?? []].sort((a, b) => b.level - a.level).map(t => (t.name ? `${t.name} (${nameOf(t.species)} ${t.level})` : `${nameOf(t.species)} ${t.level}`));
    return `Tamed (${tames.length}): ${some(tames) || "none yet"}\nWanted, on the map: ${some(finds) || "nothing seen yet"}`;
  }
}
