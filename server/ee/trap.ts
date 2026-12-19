// Trap and arrows. Chitin came from trilobites alone, some fifty on a whole city map, and paste, every metal piece and
// the turrets wait on it. Keratin does as well (shared/sim/alike.ts), and trikes and carbonemys, which give it, stand
// in every district: but they fight back, and he does not walk up to what fights back.
//
// A trike charges at ten metres a second, so he pens it first. A pen (shared/autopilot/projects.ts pen) is a square of
// fence foundations with a low stone wall on each, set out as a plan round one that stands by itself and filled from
// where he stands, as any plan of his is. Measured on Miami: a trike does not leave nine metres of railings, harms no
// piece, and does not reach him past them. From there he shoots it with a crossbow and stone arrows, which his thatch,
// fiber and flint make by the hundred; one of the first level is down in eight. Then he takes the pen up, which the
// game gives back whole within half a minute, takes the body apart, and goes on to the next for as long as he is short.
//
// A carbonemys walks two metres a second at its best, so he needs no pen for it: he shoots at its head from twelve
// metres, steps away when it has come near, and shoots on.
//
// The pen is one step and what is done with what stands in it is another. Shooting it for keratin is the first use.
// Knocking it out, taming it, saddling it and harvesting with it is to be the next, on the same pen.

import { pen, type PenWall } from "../../shared/autopilot/projects.ts";
import type { ItemDef, SpeciesDef } from "../../shared/content/defs.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { RESULT_DAMAGED, RESULT_FAR, RESULT_OK, RESULT_WAIT } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { F_ALIVE, F_PROP } from "../../shared/sim/entities.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { HIT_NONE, castWorld } from "../../shared/world/ray.ts";
import { Found } from "../../shared/world/structures.ts";
import { STRUCT_DEMOLISH, STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import type { Client } from "../game.ts";
import { placeFree } from "../place.ts";
import type { EntityRecord } from "../records.ts";
import { draw, type Drawn } from "./blueprints.ts";
import { EE, preyReach } from "./ee.ts";
import type { Production, ProductionContext, ProductionStep, ProductionTask } from "./production.ts";
import type { Works } from "./projects.ts";
import { wildSource } from "./wildlife.ts";

type Spot = { x: number; z: number };

/** What he hunts so, the quicker kill first, and how each is held and shot. */
export interface Game {
  species: string;
  /**
   * Its pen: three-metre lengths to a side, and the low wall they are raised in. One without is so slow that he needs
   * none: he shoots it in the open and steps away when it comes near (a carbonemys at its best walks two metres a
   * second). A pen was tried for it and was worse: it presses up to the side he stands on, with its head behind the rail.
   */
  pen?: { cells: number; wall: PenWall };
  /** The arrows go to its head: a carbonemys's shell turns all but a twentieth of one. Else to its body. */
  head: boolean;
  /** Metres he shoots from: from the pen's middle, past its side and the animal's reach; or from the animal itself. */
  stand: number;
  /** What an arrow takes off its health where he aims, one with another. 0 for one he hunts with the gun alone. */
  arrow: number;
  /** The same of a shotgun's shell from GUN_STAND metres, misses counted in, and the most health of one he takes on with it. */
  shell: number;
  most: number;
  /** The keratin its body gives to a hatchet at the server's harvest rate of 1, for what is worth the longer way. */
  gives: number;
  /** He goes with the shotgun: in the open, from near, and stands his ground. */
  gun?: boolean;
}
//
// Railings for the trike. A half wall holds it as well, but on its footing it stands a quarter metre higher than one
// set on the ground, and from where a trike cannot reach him his arrows then meet the wall and not the trike.
//
// With a shotgun he needs no pen for any of them. Measured on Miami, in the open and standing still: a trike of level 1 to
// 150 is down in 4 to 21 seconds and a stego in 17 to 51, and he kept 270 of his 350 health at the worst. The pen took
// more than two minutes of making and laying for each trike. With a long rifle or a pistol he died of it, and their Tek
// kinds stand too much for a shotgun as well: those are left to be tamed.
const GAME: readonly Game[] = [
  { species: "core:trike", pen: { cells: 3, wall: "railing" }, head: false, stand: 14, arrow: 85, shell: 190, most: 2600, gives: 4.9 },
  { species: "core:carbonemys", head: true, stand: 12, arrow: 50, shell: 200, most: 2600, gives: 6.2 },
  { species: "core:stego", head: false, stand: 12, arrow: 0, shell: 145, most: 4000, gives: 16 },
];
/** Metres he shoots the gun from: a shell does its whole harm to ten. And how far past that the animal may be before he follows it. */
const GUN_STAND = 9, GUN_FOLLOW = 3;
/** The same animals as he hunts them with the gun. */
const GUNNED = new Map(GAME.map((g): [string, Game] => [g.species, { ...g, pen: undefined, stand: GUN_STAND, arrow: g.shell, gun: true }]));
const weaponOf = (game: Game) => game.gun ? "shotgun" : "crossbow", shotOf = (game: Game) => game.gun ? "round_shotgun" : "arrow_stone";
/** The shells he sets out with, at the least and the most. */
export const SHELLS_LEAST = 20, SHELLS_MOST = 60;
/** Metres of way that the rest of a hunt with the gun comes to, for weighing a near animal against one that gives more. */
const GUN_PRICE = 250;
/** One he hunts in the open: how near it may come, and how far he draws it from where it stood (its leash is 30 m). */
const NEAR = 6.5, DRAWN = 22;
/** How far round from its face he may stand, in radians, and still hit the head of one he shoots there. */
const FRONT = 1;
/** Arrows that may take next to nothing off an animal before he lets it be. */
const WASTED = 14;

/**
 * Metres a pen may be set off to a side of the animal: a tree or a bench where one post goes need not refuse the place,
 * and with nine metres to a side it still stands well inside.
 */
const GIVE = 1.5;
/** The part of the arrows an animal is judged to take that will do, and the part of them a crossbow must last: arrowsFor allows for misses. */
const ENOUGH = 0.6;
/** The arrows he sets out with, and the health of his own below which he leaves it. */
const ARROWS_LEAST = 40, ARROWS_MOST = 100, HEALTH_LEAST = 0.55;
/** The arrows an animal of this health takes, with more than half as many again for those that miss: in twenties, as he makes them. */
const arrowsFor = (health: number, game: Game) => Math.max(ARROWS_LEAST, Math.ceil(1.6 * health / game.arrow / 20) * 20);
const shellsFor = (health: number, game: Game) => Math.max(SHELLS_LEAST, Math.min(SHELLS_MOST, Math.ceil(1.6 * health / game.shell)));
/** The arrows or shells he takes for one animal. */
const shotsFor = (health: number, game: Game) => game.gun ? shellsFor(health, game) : Math.min(ARROWS_MOST, arrowsFor(health, game));
/**
 * A struck animal calls others of its kind from its species' alarm range (a trike 22 m), and each of them comes for
 * him. He looks for one this much further than that from the next, and holds his fire while one is in that range.
 */
const ALONE = 12;
/** How long he waits by an animal for it to stand alone, on ground that takes a pen, before he tries another. */
const SUIT_TICKS = 20 * TICK_RATE;
/** The goods he takes along to mend a pen between two hunts: near what two pens lose. */
const SPARE: readonly (readonly [name: string, count: number])[] = [["stone", 420], ["wood", 240], ["thatch", 210]];
/** How long a step of his work at an animal may take, a walk round its pen among them. */
export const WORKING_TICKS = 15 * TICK_RATE;
/** How long after his last shot at one in the open it is still no threat to run from: a step aside takes two seconds. */
const FACING_TICKS = 6 * TICK_RATE;
/** Pieces of a pen he sets down in a turn, and the animals he goes on to with what he has in one trip. */
const BURST = 12, TRIES = 5;
/** How long a look for game holds, and how long one that got away or would not be penned is left alone. */
const KNOWN_TICKS = 20 * TICK_RATE, MISSED_TICKS = 600 * TICK_RATE;
/** Ticks from one pull of the trigger to the next: the crossbow fires when it has reloaded. */
const SHOT_TICKS = 10;
/** The most each part of it may take. */
const PEN_TICKS = 240 * TICK_RATE, SHOOT_TICKS = 420 * TICK_RATE, REAP_TICKS = 150 * TICK_RATE, STRIKE_TICKS = 300 * TICK_RATE;
/** A stone arrow's speed and fall (content/items/ammo.ts), for where he aims. */
const ARROW_SPEED = 70, FALL = 4.905;
/** How long blows at a body may give nothing before he goes round it, and the sides he tries. */
const MISS_TICKS = 4 * TICK_RATE, REAP_SIDES = 6;
/** His eye over his feet, the sides of a pen he tries for a clear shot, and the looks with none before he tries another. */
const EYE = 1.6, SIDES = 16, BLIND_LOOKS = 18;
/** The same with the gun, where the animal stands in the open and may be on its way to him; and the sides he goes to for one animal. */
const GUN_LOOKS = 4, MOVES_MOST = 6;

interface Hunt {
  game: Game;
  /** The drawing of its pen, for one he pens. */
  d?: Drawn;
  pid: number;
  phase: "kit" | "go" | "pen" | "shoot" | "strike" | "reap" | "home" | "stow";
  /** The animals he has gone on to since he set out. */
  tries?: number;
  since: number;
  /** Keratin in his pack when he set out. */
  before: number;
  w?: Works;
  stand?: Spot;
  /** Where the animal stood when he first shot at it in the open, and where it was when last seen alive. */
  from?: Spot;
  last?: Spot;
  /** The animal's genome while it lived: its body is known by it. */
  genome?: EntityRecord["genome"];
  /** Looks in a row with something between him and the animal, and the times he has gone to another side for it. */
  blind?: number;
  moves?: number;
  /** Its health and his arrows when they last took a good piece off it. */
  tally?: { health: number; arrows: number };
  /** What his pack weighed when a blow at the body last gave something, when that was, and the sides he has tried. */
  blows?: { weight: number; tick: number; side: number };
  /** Pieces of the pen he could not take up, left where they stand. */
  left: Set<number>;
  /** Why it ended short, said when he is home. */
  why?: string;
}

const wait = (words: string, wake?: number): ProductionStep => ({ kind: "wait", words, ...(wake !== undefined && { wake }) });
const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });

export class Trap {
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  private readonly hunts = new WeakMap<ProductionTask, Hunt>();
  private readonly seen = new WeakMap<Client, { tick: number; x: number; z: number; any: boolean; destination?: Spot }>();
  /** The animal each survivor shoots at in the open, and the tick he last did: it is no threat to run from (spares). */
  private readonly facing = new Map<number, { pid: number; tick: number }>();
  /** Animals that got away or stood where no pen goes, and the tick each may be tried again. */
  private readonly missed = new WeakMap<Client, Map<number, number>>();
  /** The genome of the animal in each survivor's pen while it lived, by which its body is known. */
  private readonly genomes = new Map<number, EntityRecord["genome"]>();
  /** The survivor who is setting a pen's pieces down, while he does: they are no part of what he builds (penning). */
  private raising = 0;
  /** The tick each was last at an animal or its pen. */
  private readonly working = new Map<number, number>();
  private readonly found = new Found(128);

  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
  }

  health(rec: EntityRecord): number {
    return (rec.vitals?.at(V_HEALTH, this.ctx.world.tick) ?? 0) / 1e6;
  }

  private id(name: string): number {
    return this.ctx.world.reg.index.get("core:" + name) ?? 0;
  }

  /** Whether he is fit to set out: grown enough for a crossbow, whole, and with room for what the body gives. */
  private ready(c: Client, me: EntityRecord): boolean {
    const { progression, items } = this.ctx, v = me.vitals, keratin = this.id("keratin");
    if (c.ent < 0 || me.out || !v || !keratin || !this.id("crossbow") || !this.id("arrow_stone")) return false;
    if (v.at(V_HEALTH, this.ctx.world.tick) < 0.8 * v.max[V_HEALTH]!) return false;
    return progression.level(me) >= 25 && items.inv(me).room(keratin, 0, items.table) > 0;
  }

  /**
   * The pen he has out: one under way, or one he left with its animal alive in it (out of arrows, hurt, out of time).
   * It is kept with his home in the save (HomeSite.pen), so that after a restart of the server too his next trip is to
   * that one, and no pen is left standing in the street.
   */
  private out(c: Client): { game: Game; pid: number; w: Works } | undefined {
    const pen = this.ctx.records.byPid.get(c.pid)?.part(EE)?.site?.pen, game = pen && !pen.tame ? GAME.find(g => g.species === pen.species) : undefined;
    return pen && game && { game, pid: pen.pid, w: pen.w };
  }

  /** Whether he is at an animal or its pen now: a bag on the ground waits until he is done with it. */
  busy(c: Client): boolean {
    return this.ctx.world.tick - (this.working.get(c.pid) ?? -Infinity) < WORKING_TICKS;
  }

  /** Whether the piece `pid` is setting down now is a pen's. */
  penning(pid: number): boolean {
    return pid !== 0 && this.raising === pid;
  }

  /** An animal of its kind, wild and alive, inside a pen: the one it was set round, if a restart gave that another number. */
  private inside(game: Game, w: Works): EntityRecord | undefined {
    const { world, records } = this.ctx, { dims, ents } = world, r = this.half(game);
    const lo = (v: number) => Math.max(0, Math.floor((v - r) / CHUNK_SIZE));
    const hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + r) / CHUNK_SIZE));
    for (let cz = lo(w.z); cz <= hi(w.z, dims.chunksZ); cz++) for (let cx = lo(w.x); cx <= hi(w.x, dims.chunksX); cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        if (Math.abs(ents.x[e]! - w.x) > r || Math.abs(ents.z[e]! - w.z) > r) continue;
        const rec = wildSource(world, records, e, true, true);
        if (rec && !rec.corpse && !rec.dead && world.reg.ids[ents.kind[e]!] === game.species) return rec;
      }
    }
  }

  drawn(game: Game): Drawn | undefined {
    return game.pen && draw(this.ctx.world.reg, pen(game.pen.cells, game.pen.wall));
  }

  /** Half the side of a game's pen, in metres. 0 for one he hunts in the open. */
  half(game: Game): number {
    return (game.pen?.cells ?? 0) * 1.5;
  }

  /** Whether he can carry a game's kit at all: its pen in stone weighs as much as a load of ore. */
  private carries(me: EntityRecord, game: Game): boolean {
    const { table } = this.ctx.items, limit = me.carryWeight?.[1] ?? Infinity;
    const kit = (game.pen ? 4 * game.pen.cells * (table.weight[this.id("piece_fence_foundation_stone")]! + table.weight[this.id(`piece_${game.pen.wall}_stone`)]!)
      + table.weight[this.id("piece_foundation_stone")]! : 0) + table.weight[this.id(weaponOf(game))]! + ARROWS_MOST * table.weight[this.id(shotOf(game))]!;
    // And what the body gives is to come home with him.
    return kit <= 0.7 * limit;
  }

  /** Whether he goes with the shotgun: he has one that shoots, and shells for one hunt, on him or (not `carried`) at home. */
  private armed(c: Client, me: EntityRecord, home: Spot, carried = false): boolean {
    const { items, stores } = this.ctx, shotgun = this.id("shotgun"), shell = this.id("round_shotgun");
    if (!shotgun || !shell) return false;
    const holders = carried ? [me] : [me, ...stores.list(c, home)];
    const guns = holders.some(r => { const inv = items.inv(r); return inv.item.some((k, s) => k === shotgun && !(inv.flags[s]! & FLAG_BLUEPRINT) && inv.dur[s]! >= SHELLS_LEAST); });
    if (guns && holders.reduce((n, r) => n + items.inv(r).total(shell), 0) >= SHELLS_LEAST) return true;
    // At home what he can make does as well: the kit (bill) asks for the gun and its shells, and the shop makes them as
    // it makes the crossbow and its arrows. Only what he knows or may learn without asking. Waiting for shells to be
    // found, he never went with the gun: on Miami, 2026-12-19, he had no shells, the one lone trike in reach for a pen
    // stood by a rex, and stegos, which only the gun takes, were never looked at while the house waited on paste.
    if (carried) return false;
    const chain = ["shotgun", "round_shotgun", "round_pistol", "gunpowder", "sparkpowder"].map(name => this.id(name));
    if (chain.some(k => !k)) return false;
    const quote = this.shop.learning.quote(me, chain, me.part(EE)?.engram, undefined, true);
    return !quote.why && !quote.train && !quote.ask;
  }

  /**
   * The animal to hunt: the one that costs him least by its distance from where he starts and how long its kind takes, alive,
   * wild and nobody's, on dry ground his way to which is safe, with none of its like near enough to come when it is
   * struck, no more health than his arrows take, and ground under it that takes the pen. With the gun the one whose
   * keratin costs the least way.
   */
  private find(c: Client, me: EntityRecord, home: Spot, from = home, gun = this.armed(c, me, home)): { game: Game; rec: EntityRecord; e: number } | undefined {
    const { world, records, tune, ee } = this.ctx, { dims, ents, reg, hf, tick } = world;
    // As far as he goes for any prey he knows of: the few that stood nearer were soon gone, and in a city the ground
    // takes a pen round one in four.
    const r = preyReach(world, tune, c, me.part(EE)), skip = this.missed.get(c);
    const lo = (v: number) => Math.max(0, Math.floor((v - r) / CHUNK_SIZE));
    const hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + r) / CHUNK_SIZE));
    const herd: { e: number; x: number; z: number; d: number; game: Game; rec: EntityRecord }[] = [];
    for (let cz = lo(home.z); cz <= hi(home.z, dims.chunksZ); cz++) for (let cx = lo(home.x); cx <= hi(home.x, dims.chunksX); cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        const game = gun ? GUNNED.get(reg.ids[ents.kind[e]!]!) : GAME.find(g => g.species === reg.ids[ents.kind[e]!]);
        // One pen at a time: where one stands with an animal he is taming in it he sets out no other (collect.ts).
        if (!game?.arrow || !this.carries(me, game) || game.pen && me.part(EE)?.site?.pen) continue;
        const rec = wildSource(world, records, e, false, true);
        // One he would have alive is no prey.
        if (!rec || rec.corpse || this.shop.collector.wishes(me.part(EE)?.site, rec.pid)) continue;
        const x = ents.x[e]!, z = ents.z[e]!;
        herd.push({ e, x, z, d: Math.hypot(x - home.x, z - home.z), game, rec });
      }
    }
    // A carbonemys takes five times as long to shoot as a trike, and needs no pen: the two come to much the same.
    const price = (a: (typeof herd)[number]) => {
      const way = Math.hypot(a.x - from.x, a.z - from.z);
      return gun ? (way + GUN_PRICE) / a.game.gives : way + (a.game.pen ? 0 : 150);
    };
    herd.sort((a, b) => price(a) - price(b));
    let judged = 0;
    for (const a of herd) {
      if (a.d > r || a.d < 30 || (skip?.get(a.rec.pid) ?? 0) > tick) continue;
      if (hf.waterAt(a.x, a.z) > hf.heightAt(a.x, a.z) || !ee.safeTrip(c, a.x, a.z, false)) continue;
      if (gun ? this.health(a.rec) > a.game.most : arrowsFor(this.health(a.rec), a.game) > ARROWS_MOST) continue;
      if (this.company(a.e, ALONE)) continue;
      // The judge is asked of a few only: it reads every piece of the pen against the ground.
      if (judged++ >= 3) break;
      if (!a.game.pen || this.shop.projects.groundAt(me, this.drawn(a.game)!, a.x, a.z, GIVE)) return a;
      this.miss(c, a.rec.pid);
    }
  }

  /** Whether another of its kind, wild, stands within `more` metres past the range a struck one calls them from. */
  company(e: number, more: number): boolean {
    const { dims, ents, reg } = this.ctx.world, kind = ents.kind[e]!, x = ents.x[e]!, z = ents.z[e]!, r = reg.alarm[kind]! + more;
    const lo = (v: number) => Math.max(0, Math.floor((v - r) / CHUNK_SIZE));
    const hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + r) / CHUNK_SIZE));
    for (let cz = lo(z); cz <= hi(z, dims.chunksZ); cz++) for (let cx = lo(x); cx <= hi(x, dims.chunksX); cx++) {
      for (let o = ents.chunkHead[cz * dims.chunksX + cx]!; o >= 0; o = ents.next[o]!) {
        if (o === e || ents.kind[o] !== kind || ents.team[o] || (ents.flags[o]! & (F_ALIVE | F_PROP)) !== F_ALIVE) continue;
        if (Math.hypot(ents.x[o]! - x, ents.z[o]! - z) < r) return true;
      }
    }
    return false;
  }

  private miss(c: Client, pid: number): void {
    let map = this.missed.get(c);
    if (!map) this.missed.set(c, map = new Map());
    const { tick } = this.ctx.world;
    for (const [k, until] of map) if (until <= tick) map.delete(k);
    map.set(pid, tick + MISSED_TICKS);
  }

  /** Whether one to pen stands in reach of home and he is fit to go. Looked for again only now and then. */
  any(c: Client, home: Spot): boolean {
    const { records, world: { tick } } = this.ctx, me = records.byPid.get(c.pid), last = this.seen.get(c);
    if (!me || !this.ready(c, me)) return false;
    if (this.out(c)) return true;
    if (last && last.x === home.x && last.z === home.z && tick - last.tick < KNOWN_TICKS) return last.any;
    const found = this.find(c, me, home), ents = this.ctx.world.ents;
    const destination = found && { x: ents.x[found.e]!, z: ents.z[found.e]! };
    this.seen.set(c, { tick, x: home.x, z: home.z, any: !!found, destination });
    return !!found;
  }

  destination(c: Client): Spot | undefined {
    const pen = this.ctx.records.byPid.get(c.pid)?.part(EE)?.site?.pen;
    return pen && !pen.tame ? { x: pen.w.x, z: pen.w.z } : this.seen.get(c)?.destination;
  }

  /**
   * Whether an animal is the one that stands in a pen of his, or the slow one he shoots in the open: struck, it has
   * him for its prey, and it cannot come at him, or no faster than he steps away. His sense of danger leaves it out
   * (mind/danger.ts), or he would run from every arrow he lands.
   */
  spares(c: Client, e: number): boolean {
    const kept = this.out(c), { ents, tick } = this.ctx.world, facing = this.facing.get(c.pid);
    if (facing && facing.pid === ents.pid[e] && tick - facing.tick < FACING_TICKS) return true;
    if (!kept?.w.shell || ents.pid[e] !== kept.pid) return false;
    const half = this.half(kept.game);
    return Math.abs(ents.x[e]! - kept.w.x) <= half && Math.abs(ents.z[e]! - kept.w.z) <= half;
  }

  /** Where he carries the crossbow, or the gun, with the most uses left. -1 for none. */
  private bow(me: EntityRecord, game: Game): number {
    const inv = this.ctx.items.inv(me), weapon = this.id(weaponOf(game));
    let best = -1;
    for (let s = 0; s < inv.cap; s++) {
      if (inv.item[s] === weapon &&!(inv.flags[s]! & FLAG_BLUEPRINT) && (best < 0 || inv.dur[s]! > inv.dur[best]!)) best = s;
    }
    return best;
  }

  /** What of the kit his pack lacks: a crossbow that still shoots, arrows, the hammer, and the pen's pieces. */
  private bill(c: Client, me: EntityRecord, task: ProductionTask, game: Game, penned: boolean, arrows: number, spare: boolean): { item: number; count: number }[] {
    // A pen that stands already needs none of its pieces brought. A shot wears the crossbow by one use of its hundred.
    const { items } = this.ctx, inv = items.inv(me), n = penned || !game.pen ? 0 : 4 * game.pen.cells, one = n ? 1 : 0, crossbow = this.id(weaponOf(game)), shot = this.id(shotOf(game)), enough = ENOUGH * arrows;
    const bow = this.bow(me, game), sound = Number(bow >= 0 && inv.dur[bow]! >= enough);
    const want: [number, number][] = [
      [crossbow, 1 - sound], [shot, arrows - inv.total(shot)],
      [this.id("template_hammer"), one - inv.total(this.id("template_hammer"))],
      [this.id("piece_foundation_stone"), one - inv.total(this.id("piece_foundation_stone"))],
      [this.id("piece_fence_foundation_stone"), n - inv.total(this.id("piece_fence_foundation_stone"))],
    ];
    if (game.pen) want.push([this.id(`piece_${game.pen.wall}_stone`), n - inv.total(this.id(`piece_${game.pen.wall}_stone`))]);
    // Half of a pen that stood longer than the game lets him lift it whole goes with it. Out of what his boxes can
    // spare he takes the goods to make that up, and goes from one animal to the next without coming home between.
    const { table } = items, heavy = SPARE.reduce((kg, [name, count]) => kg + count * table.weight[this.id(name)]!, 0);
    if (spare && n && heavy < 0.2 * (me.carryWeight?.[1] ?? 0) && SPARE.every(([name, count]) => inv.total(this.id(name)) + this.shop.boxed(c, task, this.id(name)) >= 2 * count)) {
      for (const [name, count] of SPARE) if (inv.total(this.id(name)) < count / 3) want.push([this.id(name), count]);
    }
    // And what mends the crossbow once, where his boxes have it: a few ingots and some fiber save him the way home.
    const craft = (this.ctx.world.reg.defs[crossbow] as ItemDef).craft;
    const goods = spare && craft && !game.gun ? craft.needs.map(n => [this.ctx.world.reg.index.get(n.item)!, Math.ceil(n.count / 2)] as const) : [];
    if (goods.every(([item, count]) => inv.total(item) + this.shop.boxed(c, task, item) >= 2 * count)) {
      for (const [item, count] of goods) if (!want.some(([k]) => k === item)) want.push([item, count - inv.total(item)]);
    }
    // What is left of the last hunt's arrows does, while it is as many as should do (arrowsFor allows for misses).
    return want.filter(([item, count]) => item && count > (item === shot ? arrows - enough : 0)).map(([item, count]) => ({ item, count }));
  }

  /** A place on his own side of an animal, past where he stands to shoot it: where he comes to, and stands back to. */
  approach(c: Client, at: Spot, game: Game): Spot {
    const { ents } = this.ctx.world, dx = ents.x[c.ent]! - at.x, dz = ents.z[c.ent]! - at.z, far = Math.hypot(dx, dz) || 1;
    return { x: at.x + dx / far * (game.stand + 6), z: at.z + dz / far * (game.stand + 6) };
  }

  /**
   * The pieces of a pen that stand, each with where it is and its turn to come up: a wall (0) before the footing it
   * stands on (1), and the foundation the plan was begun by (2) last.
   */
  pieces(w: Works, game: Game): { ref: number; turn: number; x: number; y: number; z: number }[] {
    const { structs, reg } = this.ctx.world, out: { ref: number; turn: number; x: number; y: number; z: number }[] = [];
    if (!w.fr || !game.pen) return out;
    const r = this.half(game) + 6;
    const walls = new Set(reg.places[this.id(`piece_${game.pen.wall}_stone`)] ?? []), footings = new Set(reg.places[this.id("piece_fence_foundation_stone")] ?? []);
    const n = structs.query(w.x - r, w.z - r, w.x + r, w.z + r, this.found);
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 65535, kind = t.kind[s]!;
      if (structs.frameAt(ref) === w.fr) out.push({ ref, turn: walls.has(kind) ? 0 : footings.has(kind) ? 1 : 2, x: t.x[s]!, y: t.y[s]!, z: t.z[s]! });
    }
    return out;
  }

  /** Where his arrows go on an animal: its head for one whose shell turns them, else the upper middle of its body. */
  mark(e: number, game: Game): { x: number; y: number; z: number } {
    const { ents, reg } = this.ctx.world, def = reg.defs[ents.kind[e]!] as SpeciesDef, head = game.head ? def.footprint?.head : undefined;
    const yaw = ents.yaw[e]! * Math.PI * 2 / 65536;
    return {
      x: ents.x[e]! + (head ? Math.sin(yaw) * head.ahead : 0), z: ents.z[e]! + (head ? Math.cos(yaw) * head.ahead : 0),
      y: ents.y[e]! + (head ? head.up : reg.bodyHeight[ents.kind[e]!]! * 0.6),
    };
  }

  /** Whether nothing of the world or of what is built stands between his eye at `from` and the mark: a pen's low wall is under the line. */
  sees(from: Spot, aim: { x: number; y: number; z: number }): boolean {
    const { world } = this.ctx, y = world.hf.heightAt(from.x, from.z) + EYE;
    const dx = aim.x - from.x, dy = aim.y - y, dz = aim.z - from.z, len = Math.hypot(dx, dy, dz);
    // At arm's length there is nothing between them.
    if (len < 1.5) return true;
    // Right up to the mark: an animal is no part of the world the ray meets, and one that presses up to a wall has it
    // a hand's breadth before its head.
    return castWorld(world, from.x, y, from.z, dx / len, dy / len, dz / len, len - 0.2, true) === HIT_NONE;
  }

  /** How far round from an animal's front a place is, in radians: 0 before its face, pi behind its tail. */
  private round(e: number, p: Spot): number {
    const { ents } = this.ctx.world, d = Math.atan2(p.x - ents.x[e]!, p.z - ents.z[e]!) - ents.yaw[e]! * Math.PI * 2 / 65536;
    return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
  }

  /**
   * Where he steps to from a slow animal that has come near, or whose head is turned from him: `stand` metres from it,
   * the shortest walk that does not lead past it, on open dry ground he has a clear line from, and not so far from
   * where it stood that it gives him up and goes home to heal. With `face`, a place before its face, or a good way
   * nearer to it, for one he shoots in the head that has turned it from him: from behind, 4 of an arrow's 95 get
   * through the shell. One that comes for him faces him wherever he goes. Undefined where there is no such place:
   * then he stands and shoots on. `apart` metres away from here at the least, for one who sees nothing from where he is:
   * the nearest place was else the one he stood on, and he looked past a post at a stego for six minutes.
   */
  aside(c: Client, e: number, from: Spot, aim: { x: number; y: number; z: number }, game: Game, face: boolean, apart = 0): Spot | undefined {
    const { world, ee } = this.ctx, { ents, hf } = world, x = ents.x[c.ent]!, z = ents.z[c.ent]!, beast = { x: ents.x[e]!, z: ents.z[e]! };
    const gap = Math.hypot(x - beast.x, z - beast.z), turned = this.round(e, { x, z });
    let best: Spot | undefined, least = Infinity;
    for (let k = 0; k < SIDES; k++) {
      const a = k * 2 * Math.PI / SIDES, p = { x: beast.x + Math.sin(a) * game.stand, z: beast.z + Math.cos(a) * game.stand };
      const dx = p.x - x, dz = p.z - z, way = Math.hypot(dx, dz) || 1, off = face ? this.round(e, p) : 0;
      if (off > FRONT && off > turned - 0.7 || way < apart) continue;
      const along = Math.max(0, Math.min(1, ((beast.x - x) * dx + (beast.z - z) * dz) / (way * way))), walk = way + 15 * Math.max(0, off - FRONT);
      if (walk >= least || Math.hypot(x + dx * along - beast.x, z + dz * along - beast.z) < 0.9 * Math.min(gap, 4)) continue;
      if (Math.hypot(p.x - from.x, p.z - from.z) > DRAWN || hf.waterAt(p.x, p.z) > hf.heightAt(p.x, p.z)) continue;
      if (!ee.safeTrip(c, p.x, p.z, false) || !placeFree(world, p.x, hf.heightAt(p.x, p.z), p.z, 0.4, 1.8) || !this.sees(p, aim)) continue;
      best = p;
      least = walk;
    }
    return best;
  }

  /**
   * Where he goes to from one he shoots in the open with arrows, or undefined where he stands well: it has come near,
   * and he walks off to his distance again while it plods after him; or its tail is to him, and he walks round to its head.
   */
  keepOff(c: Client, e: number, from: Spot, aim: { x: number; y: number; z: number }, game: Game): Spot | undefined {
    const { ents } = this.ctx.world, x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const back = game.head && this.round(e, { x, z }) > FRONT + 0.2, near = !game.gun && Math.hypot(x - ents.x[e]!, z - ents.z[e]!) < NEAR;
    return near || back ? this.aside(c, e, from, aim, game, !near) : undefined;
  }

  /**
   * Where he stands to shoot: `stand` metres from the pen's middle, on his own side of it first and then round it
   * either way, on dry ground his way to which is safe, with a clear line to the mark. Undefined where no side has one.
   */
  post(c: Client, mid: Spot, aim: { x: number; y: number; z: number }, game: Game): Spot | undefined {
    const { world, ee } = this.ctx, { ents, hf } = world;
    const base = Math.atan2(ents.x[c.ent]! - mid.x, ents.z[c.ent]! - mid.z);
    for (let k = 0; k < SIDES; k++) {
      const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 2 * Math.PI / SIDES;
      const p = { x: mid.x + Math.sin(a) * game.stand, z: mid.z + Math.cos(a) * game.stand };
      if (hf.waterAt(p.x, p.z) > hf.heightAt(p.x, p.z) || !ee.safeTrip(c, p.x, p.z, false)) continue;
      if (this.sees(p, aim)) return p;
    }
  }

  /** The body of the animal he shot, where it lies in the pen or where it was last seen, with something left on it. */
  private body(t: Hunt): { rec: EntityRecord; e: number } | undefined {
    const { world, records } = this.ctx, { dims, ents } = world, w = t.w ?? t.last, r = this.half(t.game) + 3;
    if (!w) return;
    const lo = (v: number) => Math.max(0, Math.floor((v - r) / CHUNK_SIZE));
    const hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + r) / CHUNK_SIZE));
    for (let cz = lo(w.z); cz <= hi(w.z, dims.chunksZ); cz++) for (let cx = lo(w.x); cx <= hi(w.x, dims.chunksX); cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        if (Math.abs(ents.x[e]! - w.x) > r || Math.abs(ents.z[e]! - w.z) > r) continue;
        const rec = wildSource(world, records, e, true, true);
        if (rec?.corpse && rec.genome === t.genome) return { rec, e };
      }
    }
  }

  /** Takes one piece up, whole where the game lets him, else for what it gives back. A walk to it where it is out of reach. */
  take(c: Client, p: { ref: number; x: number; y: number; z: number }, words: string): ProductionStep | boolean {
    const { led } = this.ctx;
    led.face(c, p.x, p.y, p.z);
    let code = this.shop.act(c, p.ref, STRUCT_PICKUP);
    if (code === RESULT_WAIT || code === RESULT_DAMAGED) code = this.shop.act(c, p.ref, STRUCT_DEMOLISH);
    // No `fly: false` on the walks about a pen: where a short walk has no way the suit takes him over a railing.
    if (code === RESULT_FAR) return { kind: "go", x: p.x, y: NaN, z: p.z, reach: 2.5, pad: false, words };
    return code === RESULT_OK;
  }

  /** The tool that takes a body apart for keratin: a hatchet, the best he has that is whole. */
  private hatchet(me: EntityRecord): number {
    const { items, world: { reg } } = this.ctx, inv = items.inv(me);
    let best = 0, power = 0;
    for (let s = 0; s < inv.cap; s++) {
      const item = inv.item[s]!, def = reg.defs[item];
      if (!item || !inv.dur[s] || def?.type !== "item" || def.tool?.on !== "wood" || (def.tool.power ?? 0) <= power) continue;
      best = item;
      power = def.tool.power ?? 0;
    }
    return best;
  }

  /** The next step of a trip for keratin. `task.made` is what he has gained of it. */
  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const step = this.turn(c, me, task), phase = this.hunts.get(task)?.phase;
    // By an animal each part has its own end (SHOOT_TICKS and the like), and he may stand there for longer than his
    // work lets pass without a gain: holding his fire, or waiting for a trike to walk on to ground that takes a pen.
    const at = phase === "pen" || phase === "shoot" || phase === "strike" || phase === "reap";
    if (at) this.working.set(c.pid, this.ctx.world.tick);
    else this.working.delete(c.pid);
    if (step.kind === "wait" && at) {
      step.progress = Math.floor(this.ctx.world.tick / (5 * TICK_RATE));
    }
    return step;
  }

  private turn(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { world, items, records, led, ee, stores } = this.ctx, { ents, reg, tick } = world;
    const home = task.anchor!, bag = items.inv(me), keratin = this.id("keratin"), site = me.part(EE)?.site;
    if (!site) return blocked("I need a home to hunt from");
    const here = (at: Spot) => Math.hypot(ents.x[c.ent]! - at.x, ents.z[c.ent]! - at.z);
    let t = this.hunts.get(task);
    if (!t) {
      if (!this.ready(c, me)) return blocked("I am not fit to hunt yet");
      // A pen he left with its animal in it comes before a new one.
      const kept = this.out(c), game = kept ? undefined : this.find(c, me, home);
      if (!kept && !game) return blocked("Nothing to pen in reach of home");
      const of = kept?.game ?? game!.game;
      t = { game: of, d: this.drawn(of), pid: kept?.pid ?? game!.rec.pid, phase: "kit", since: tick, before: bag.total(keratin), left: new Set(), ...(kept && { w: kept.w, genome: this.genomes.get(c.pid) }) };
      this.hunts.set(task, t);
      this.seen.delete(c);
    }
    const { game } = t, name = game.species.slice(5), half = this.half(game);
    if (t.w?.shell && !records.byPid.has(t.pid)) t.pid = this.inside(game, t.w)?.pid ?? t.pid;
    const rec = records.byPid.get(t.pid), e = records.entOf.get(t.pid) ?? -1;
    const alive = !!rec && e >= 0 && !rec.corpse && !rec.dead;
    // Its body is a record of its own, known by the genome it had alive (as wildlife.ts follows one animal).
    if (alive) {
      t.genome = rec.genome;
      t.last = { x: ents.x[e]!, z: ents.z[e]! };
    }
    const lies = alive || !t.w && !t.from ? undefined : this.body(t);
    const to = (phase: Hunt["phase"]) => { t!.phase = phase; t!.since = tick; };
    /**
     * What comes after an animal, taken or not: the next, while he is short of keratin and has room for it, since he
     * stands among them with the kit in his pack. What the kit lacks by then he makes on the spot or fetches ("kit").
     */
    // A boosted harvest can fill several stacks at once even at low weight.
    // Leave room for meat, hide, keratin and a spoilage split.
    const room = (slots: number) => {
      for (let i = 0; i < bag.bag; i++) if (!bag.item[i] && --slots <= 0) return true;
      return false;
    };
    const onward = () => {
      const { before, tries = 0, why } = t!, [load, limit] = me.carryWeight ?? [0, Infinity];
      const now = { x: ents.x[c.ent]!, z: ents.z[c.ent]! }, gun = !!game.gun && this.armed(c, me, home, true);
      const next = tries < TRIES && room(9) && task.made! < task.amount && load < 0.7 * limit && (gun || !game.gun) ? this.find(c, me, home, now, gun) : undefined;
      // With something in his pack he does not go further for the next than home is: the stations wait for what he has.
      if (!next || task.made && Math.hypot(ents.x[next.e]! - now.x, ents.z[next.e]! - now.z) > Math.max(GUN_PRICE, here(home))) return to("home");
      this.hunts.set(task, { game: next.game, d: this.drawn(next.game), pid: next.rec.pid, phase: "kit", since: tick, before, tries: tries + 1, why, left: new Set() });
    };
    /** It ends short of a body: what stands of the pen comes up if nothing lives in it, and he goes on to another. */
    const leave = (why: string, release = false, done = false) => {
      t!.why = why;
      // A pen with its animal alive in it is left as it is (it stays in mind, `kept`): he does not take walls from
      // round a trike he has struck. Any other is taken up now, and so is one round an animal he never hit, which
      // has no quarrel with him: that one he lets go (`release`).
      const unhurt = alive && rec.vitals!.at(V_HEALTH, tick) >= 0.999 * rec.vitals!.max[V_HEALTH]!;
      const holds = !!t!.w?.shell && alive && !(release && unhurt);
      if (!holds) this.miss(c, t!.pid);
      // Hurt, or with no arrows left (`done`), he goes home whatever else there is to hunt.
      if (holds || done && !t!.w?.fr) to("home");
      else if (t!.w?.fr) to("strike");
      else onward();
    };
    task.made = Math.max(0, bag.total(keratin) - t.before);

    // A pen he comes back to whose animal is dead or gone: there is only the pen to take up, and the body by it.
    if ((t.phase === "kit" || t.phase === "go") && !alive && t.w) to("strike");
    if (t.phase === "kit") {
      if (!alive) return leave("It was gone before I set out"), wait("Looking again");
      const first = !t.w && !t.tries, shot = this.id(shotOf(game));
      // With the gun he takes shells for the whole trip, as many as there are, and waits for no more to be made.
      const shells = game.gun && first ? Math.min(SHELLS_MOST, bag.total(shot) + this.shop.boxed(c, task, shot)) : 0;
      const arrows = shells >= SHELLS_LEAST ? shells : shotsFor(this.health(rec!), game);
      // A crossbow wears by one use an arrow. He sets out with one that lasts the hunt, and between animals, or with one
      // penned and waiting, sees to it only when it will not do for the next.
      const bow = this.bow(me, game);
      if (!task.pending && bow >= 0 && bag.dur[bow]! < (first ? arrows : ENOUGH * arrows)) {
        const step = this.shop.refit(c, me, task, bow);
        if (step) return step;
      }
      const missing = this.bill(c, me, task, game, !!t.w?.shell, arrows, first);
      if (missing.length) {
        const step = this.shop.prepare(c, task, missing);
        return step.kind === "done" ? wait("Kit ready") : step;
      }
      // In hand before he leaves, and not found out over the animal.
      if (!this.shop.projects.hold(c, me, this.id(weaponOf(game)))) return blocked(`I have no hand free for my ${weaponOf(game)}`);
      to("go");
    }
    if (t.phase === "go") {
      if (!alive) return leave("It was gone before I came"), wait("Looking again");
      const at = { x: ents.x[e]!, z: ents.z[e]! };
      if (!ee.safeTrip(c, at.x, at.z, false)) return leave("The way to it is not safe"), wait("Turning back");
      // He comes to a place on his own side of it, past where he will stand to shoot: near enough to set a plan down
      // round it, and well outside the pen. A long way is flown, and a flight comes down by the place it is sent to,
      // not short of it by the trip's reach: sent to the animal itself he landed beside it and penned himself in.
      const near = this.approach(c, at, game);
      if (here(at) > game.stand + 12 || here(at) < half + 4) return { kind: "go", x: near.x, y: NaN, z: near.z, reach: 2.5, words: game.pen ? `Going to pen a ${name}` : `Going after a ${name}` };
      to(game.pen ? "pen" : "shoot");
    }
    if (t.phase === "pen") {
      if (!t.w) {
        if (!alive) return leave("It was gone before I penned it"), wait("Looking again");
        // It may have walked up to him since: he is never inside what he sets out.
        const now = { x: ents.x[e]!, z: ents.z[e]! };
        if (here(now) < half + 4) {
          const near = this.approach(c, now, game);
          return { kind: "go", x: near.x, y: NaN, z: near.z, reach: 2.5, words: `Standing back from the ${name}` };
        }
        // The pen goes where it stands now: it has walked since he chose it.
        // Where that will not do, or another stands by that would come for him, he waits a little: they walk on.
        const alone = !this.company(e, 2), w = alone ? this.shop.projects.groundAt(me, t.d!, now.x, now.z, GIVE) : undefined;
        if (!w) {
          if (tick - t.since < SUIT_TICKS) return wait(alone ? `Waiting for the ${name} to move on` : `Waiting for the ${name} to stand alone`, tick + SHOT_TICKS);
          return leave(alone ? "The ground under it takes no pen" : `The ${name} does not stand alone`), wait("Looking for another");
        }
        t.w = w;
      }
      if (tick - t.since > PEN_TICKS) return leave("The pen took too long"), wait("Leaving the pen");
      this.raising = me.pid;
      const step = this.shop.projects.raise(c, me, task, site, t.w, t.d!, BURST);
      this.raising = 0;
      // From its first piece on the pen is kept in mind until it is taken up, whatever ends this trip.
      if (t.w.fr) {
        site.pen = { species: game.species, pid: t.pid, w: t.w };
        this.genomes.set(c.pid, t.genome ?? null);
        ee.touch(c);
      }
      if (step !== true) return step.kind === "blocked" ? (leave(step.words), wait("Leaving the pen")) : step;
      // It stands. Is the animal in it?
      const mid = { x: t.w.x, z: t.w.z };
      if (!alive || Math.abs(ents.x[e]! - mid.x) > half || Math.abs(ents.z[e]! - mid.z) > half) {
        // Out of it, or never in: the pen holds nothing, and comes up.
        delete t.w.shell;
        return leave(`The ${name} was out before the pen closed`), wait("Taking the pen up");
      }
      // He shoots from the side he is on, past its reach, where nothing stands between: a city's street has a post, a
      // wreck or a tree in most squares of nine metres, and forty arrows went into one that stood by a trike.
      t.stand = this.post(c, mid, this.mark(e, game), game);
      if (!t.stand) return leave(`Nothing gives a clear shot at the ${name}`, true), wait("Taking the pen up");
      to("shoot");
    }
    if (t.phase === "shoot") {
      // Dead, the pen comes up before the body is seen to: most of it is still young enough to be lifted whole.
      if (!alive) to("strike");
      else {
        const v = me.vitals!, arrows = bag.total(this.id(shotOf(game))), crossbow = this.id(weaponOf(game));
        const penned = game.pen ? ", and left it penned" : "";
        if (v.at(V_HEALTH, tick) < HEALTH_LEAST * v.max[V_HEALTH]!) return leave("I was hurt" + penned, false, true), wait("Getting clear");
        if (!arrows) return leave("I ran out of arrows" + penned, false, true), wait("Going for arrows");
        // A broken one looses nothing, and no arrow spent and no harm done tells him so: he mends it, with what he
        // carries or at home, and comes back to the same animal.
        const bow = this.bow(me, game);
        if (bow < 0 || !bag.dur[bow]) return to("kit"), wait(game.gun ? "My shotgun is broken" : "My crossbow is broken");
        if (tick - t.since > SHOOT_TICKS) return leave("It would not go down" + penned), wait("Leaving it");
        // Arrow after arrow that does next to nothing: a place where this one cannot be had, and there are others.
        const health = this.health(rec!);
        if (!t.tally || t.tally.health - health > 1.5 * game.arrow) t.tally = { health, arrows };
        else if (t.tally.arrows - arrows >= WASTED) return leave(`My arrows do the ${name} no harm`, true), wait("Leaving it");
        const aim = this.mark(e, game), beast = { x: ents.x[e]!, z: ents.z[e]! };
        if (!game.pen) {
          t.from ??= beast;
          this.facing.set(c.pid, { pid: t.pid, tick });
          if (!t.stand || here(t.stand) < 2) t.stand = this.keepOff(c, e, t.from, aim, game) ?? t.stand;
          // With the gun he stands his ground when it comes, and goes after it when it does not: a shell is for ten metres.
          if (game.gun && here(beast) > game.stand + GUN_FOLLOW) {
            const dx = ents.x[c.ent]! - beast.x, dz = ents.z[c.ent]! - beast.z, far = Math.hypot(dx, dz);
            return { kind: "go", x: beast.x + dx / far * game.stand, y: NaN, z: beast.z + dz / far * game.stand, reach: 1.2, pad: false, words: `Going up to the ${name}` };
          }
          if (!game.gun) t.stand ??= { x: ents.x[c.ent]!, z: ents.z[c.ent]! };
          // He has a place to go to only where he saw nothing from the last one. From there he shoots on.
          else if (t.stand && here(t.stand) < 2) delete t.stand;
        }
        if (t.stand && here(t.stand) > (game.pen ? 2.5 : 1.8)) return { kind: "go", x: t.stand.x, y: NaN, z: t.stand.z, reach: 1.2, pad: false, words: game.pen ? `Taking my stand by the ${name}` : `Stepping away from the ${name}` };
        if (!this.shop.projects.hold(c, me, crossbow)) return leave("I could not take the crossbow in hand"), wait("Leaving it");
        // It walks about, and may go behind what stands there: he shoots when he sees it, waits a little when he
        // does not, and then looks for another side to shoot from.
        if (!this.sees({ x: ents.x[c.ent]!, z: ents.z[c.ent]! }, aim)) {
          t.blind = (t.blind ?? 0) + 1;
          if (t.blind < (game.gun ? GUN_LOOKS : BLIND_LOOKS)) return wait(`Waiting for a clear shot at the ${name}`, tick + SHOT_TICKS);
          t.blind = 0;
          t.moves = (t.moves ?? 0) + 1;
          t.stand = t.w ? this.post(c, { x: t.w.x, z: t.w.z }, aim, game) : this.aside(c, e, t.from!, aim, game, game.head, 3);
          if (!t.stand || t.moves > MOVES_MOST) return leave(`Nothing gives a clear shot at the ${name}`, true), wait("Leaving it");
          return wait(`Looking for a clear shot at the ${name}`);
        }
        t.blind = 0;
        // One of its kind that has walked up is in earshot of the blow, and free to come for him. One that he has struck
        // already, with no pen round it, is on its way to him, and he does not hold his fire then.
        const roused = !!game.gun && health < 0.999 * rec!.vitals!.max[V_HEALTH]! / 1e6;
        if (!roused && this.company(e, 2)) return wait(`Holding fire: another ${name} is near`, tick + SHOT_TICKS);
        const flight = game.gun ? 0 : Math.hypot(aim.x - ents.x[c.ent]!, aim.z - ents.z[c.ent]!) / ARROW_SPEED;
        led.face(c, aim.x, aim.y + FALL * flight * flight, aim.z);
        led.press(c, BTN_PRIMARY, 2);
        return wait(`Shooting the ${name} · ${Math.round(this.health(rec!))} left`, tick + SHOT_TICKS);
      }
    }
    if (t.phase === "strike") {
      // Walls before the footings they stand on, the nearest first.
      const all = t.w ? this.pieces(t.w, game).filter(p => !t!.left.has(p.ref)) : [];
      const next = all.sort((a, b) => a.turn - b.turn || here(a) - here(b))[0], late = tick - t.since > STRIKE_TICKS;
      // With no piece left that he can take it is off his mind. One he ran out of time on is come back to.
      if (!next && site.pen) {
        delete site.pen;
        this.genomes.delete(c.pid);
        ee.touch(c);
      }
      if (!next || late) {
        if (lies) to("reap");
        else return onward(), wait("Done with the pen");
      } else {
        const took = this.take(c, next, "Taking the pen up");
        if (typeof took !== "boolean") return took;
        if (!took) t.left.add(next.ref);
        return wait(`Taking the pen up · ${all.length - 1} left`);
      }
    }
    if (t.phase === "reap") {
      // Where the body lies, not where the animal stood: it falls on its side, and a blow at the old place meets nothing.
      const fallen = lies && this.ctx.corpses.at(lies.e), body = fallen && this.ctx.corpses.middle(fallen);
      const [load, limit] = me.carryWeight ?? [0, Infinity], hatchet = this.hatchet(me), weight = bag.weight(items.table);
      if (!t.blows || weight > t.blows.weight) t.blows = { weight, tick, side: t.blows?.side ?? 0 };
      // All of it, whatever the shortage was: the pen is the dear part, and keratin keeps.
      if (!body || !lies || !hatchet || !room(4) || load > 0.85 * limit || !bag.room(keratin, 0, items.table) || tick - t.since > REAP_TICKS || t.blows.side > REAP_SIDES
          || !this.shop.projects.hold(c, me, hatchet)) return onward(), wait(`Done with the ${name}`);
      else {
        if (tick - t.blows.tick > MISS_TICKS) {
          // Blow after blow that gives nothing: a post or a wreck is in the way, so he goes round to another side.
          t.blows.tick = tick;
          const base = Math.atan2(ents.x[c.ent]! - body.x, ents.z[c.ent]! - body.z);
          for (let turn = 1; ++t.blows.side <= REAP_SIDES; turn++) {
            const a = base + turn * 2 * Math.PI / REAP_SIDES, x = body.x + Math.sin(a) * 1.6, z = body.z + Math.cos(a) * 1.6;
            if (placeFree(world, x, world.hf.heightAt(x, z), z, 0.4, 1.8)) return { kind: "go", x, y: NaN, z, reach: 0.5, pad: false, words: `Going round the ${name}'s body` };
          }
        }
        // A big body is within a swing before its middle is.
        const near = reg.bodyRadius[ents.kind[lies.e]!]! + 1;
        if (here(body) > near) return { kind: "go", x: body.x, y: NaN, z: body.z, reach: near - 0.3, pad: false, words: `Going to the ${name}'s body` };
        led.face(c, body.x, body.y, body.z);
        led.press(c, BTN_PRIMARY, 6, -lies.rec.pid);
        return wait(`Taking keratin from the ${name} · ${task.made}`, tick + 8);
      }
    }
    if (t.phase === "home") {
      if (here(home) > 6) return { kind: "go", x: home.x, y: NaN, z: home.z, reach: 4, words: "Coming home from the hunt" };
      to("stow");
    }
    // The pen's pieces go into a box until the next hunt, and what he took along to mend it: they weigh as much as a load of ore.
    for (const name of ["piece_fence_foundation_stone", "piece_railing_stone", "piece_half_wall_stone", "piece_foundation_stone", ...SPARE.map(([name]) => name)]) {
      const item = this.id(name);
      const n = bag.total(item), box = n ? stores.list(c, home, item).find(b => items.inv(b).room(item, 0, items.table) > 0) : undefined;
      if (!box) continue;
      const step = this.shop.store(c, task, box.pid, item, Math.min(n, items.inv(box).room(item, 0, items.table)));
      if (step.kind !== "blocked") return step.kind === "done" ? wait("Putting the pen away") : step;
    }
    this.hunts.delete(task);
    if (t.why && !task.made) return blocked(t.why);
    return { kind: "done", words: task.made ? `Brought ${task.made} keratin home` : "The hunt gave nothing" };
  }
}
