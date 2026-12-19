// Brings the goods of many chests into the vaults and takes the chests down. What a chest holds he carries over as any
// load of his: it is not of his kit, so it goes where such things go (Production.putAway), and that is a vault first.
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { RESULT_FULL, RESULT_OK } from "../../shared/net/protocol.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT, type Inventory } from "../../shared/sim/items.ts";
import type { ItemDef } from "../../shared/content/defs.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { Found } from "../../shared/world/structures.ts";
import { ACT_REACH, STRUCT_DEMOLISH, STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import { EE } from "./ee.ts";
import type { HomeSite } from "./homestead.ts";
import type { Production, ProductionContext, ProductionStep, ProductionTask, Stored } from "./production.ts";
import { STORAGE_NEAR } from "./storage.ts";

/** What marks an order to sort as one that gathers the chests' goods into the vault, and one that takes the small forges down. */
export const VAULT = "vault", FORGES = "forges";
/** Metres round the home that a small forge is his to take down, as the workshop's stations are counted (industry.ts). */
const FORGE_NEAR = 32;
/** Free slots the home keeps when a chest comes down: well over what makes him put up another one (Autopilot.homeNeeds). */
export const SLOTS_LEFT = 100;
/** Free slots he leaves in the vaults for what he brings home meanwhile. */
const VAULT_LEFT = 24;
/** The chests that have to be in it before he starts of his own accord, and that have to be left over before he saves up for another vault. */
export const CHESTS_WORTH = 3, CHESTS_OVER = 2;
/** The part of what he can carry that he loads, and the pack slots he leaves free for what a chest gives back. */
const LOAD = 0.8, SLOTS_SPARE = 4;
/** Where he stands to take a chest down: these distances from it, on this many sides, on its own floor or the one below. */
const STAND_OUT = [1.5, 2, 2.6, 3.2], STAND_SIDES = 12, STOREY = 3, BODY = 0.12;
/** Looking over a home's storage again is not worth it more often than this. */
const LOOK_TICKS = 90;

export interface Storage {
  /** Chests he may empty and take down now, the one he is nearest to done with first. */
  chests: EntityRecord[];
  /** Chests whose goods no vault has room for, and those that hold something of its own kind and stay. */
  over: number;
  kept: number;
}

interface Trip { unloading: boolean; stuck: boolean; refused: Set<number>; tries: number; cleared: number }

const wait = (words: string): ProductionStep => ({ kind: "wait", words });

export class Consolidator {
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  private readonly trips = new WeakMap<ProductionTask, Trip>();
  private readonly looks = new WeakMap<HomeSite, { tick: number; storage: Storage }>();
  private readonly found = new Found();

  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
  }

  /** A thing with a story: a weapon, armor, a blueprint, a glider, or anything of a quality or a colour. It stays where it was put. */
  private special(inv: Inventory, s: number): boolean {
    const def = this.ctx.world.reg.defs[inv.item[s]!] as ItemDef | undefined;
    return !!(inv.flags[s]! & FLAG_BLUEPRINT) || inv.quality[s]! > 0 || !!inv.editionOf(s) || !!inv.dyeOf(s) || !!inv.refOf(s) ||
      !def || def.type !== "item" || !!def.weapon && !def.tool && def.stack === 1 || !!def.wear || !!def.glide || !!def.deploys;
  }

  /** Whether a chest is one of his own plain ones: unlocked, unnamed, at home, and neither the workshop's nor a camp's. */
  private his(c: Client, site: HomeSite, home: number, box: EntityRecord): boolean {
    const { world: { reg, structs }, build, stores } = this.ctx, kind = reg.ids[box.kind];
    if (kind !== "core:storage_box" && kind !== "core:storage_large" || box.pid === home || box.pid === site.vault || !site.boxes.includes(box.pid)) return false;
    const label = (reg.defs[reg.pieceItem[box.kind]!] as ItemDef | undefined)?.label ?? "";
    const frame = structs.deck.at(box.at)?.fr, foundry = site.works?.find(w => w.key === "foundry")?.fr;
    return (!box.name || box.name === label) && box.pin < 0 && box.lock !== 1 && !(foundry && frame === foundry) &&
      !site.works?.some(w => w.depot === box.pid) && build.keeps(c, box.at) && stores.box(c, box.pid) === box;
  }

  /** The free slots the vaults would have left if a chest's goods went into them, or -1 where they do not fit. */
  private fitted(from: Inventory, free: number, part: Map<number, number>): number {
    const { table } = this.ctx.items, room = new Map(part);
    for (let s = 0; s < from.bag; s++) {
      const item = from.item[s]!, n = from.count[s]!;
      if (!item) continue;
      const left = room.get(item) ?? 0;
      if (left >= n) room.set(item, left - n);
      else {
        if (--free < 0) return -1;
        room.set(item, left + table.stack[item]! - n);
      }
    }
    part.clear();
    for (const [item, n] of room) part.set(item, n);
    return free;
  }

  /** `load` is the pack slots of goods on their way to a vault. Their room is taken. */
  look(c: Client, site: HomeSite, home: number, anchor: { x: number; z: number }, fresh = false, load = 0): Storage {
    const { items, stores, world: { tick } } = this.ctx, last = this.looks.get(site);
    if (!fresh && last && tick - last.tick < LOOK_TICKS) return last.storage;
    const boxes = stores.forHome(c, stores.list(c, anchor)).filter(b => Math.hypot(b.x - anchor.x, b.z - anchor.z) <= STORAGE_NEAR);
    const vaults = boxes.filter(b => stores.isVault(b.kind)), storage: Storage = { chests: [], over: 0, kept: 0 };
    this.looks.set(site, { tick, storage });
    if (!vaults.length) return storage;
    let spare = boxes.reduce((n, b) => n + items.inv(b).bag - items.inv(b).used(), 0);
    let free = vaults.reduce((n, b) => n + items.inv(b).bag - items.inv(b).used(), 0) - VAULT_LEFT - load;
    const part = new Map<number, number>(), { table } = items;
    for (const v of vaults) {
      const inv = items.inv(v);
      for (let s = 0; s < inv.bag; s++) if (inv.item[s] && !this.special(inv, s)) part.set(inv.item[s]!, (part.get(inv.item[s]!) ?? 0) + Math.max(0, table.stack[inv.item[s]!]! - inv.count[s]!));
    }
    const rows = boxes.filter(b => this.his(c, site, home, b)).map(box => ({ box, inv: items.inv(box) })).sort((a, b) => a.inv.used() - b.inv.used() || a.box.pid - b.box.pid);
    for (const { box, inv } of rows) {
      let odd = false;
      for (let s = 0; s < inv.bag && !odd; s++) odd = inv.item[s] !== 0 && this.special(inv, s);
      if (odd) {
        storage.kept++;
        continue;
      }
      const used = inv.used(), left = used ? this.fitted(inv, free, part) : free;
      if (used && left < 0) {
        storage.over++;
        continue;
      }
      // The home is to have room to spare without it, once the vault has taken what is in it.
      const after = spare - (inv.bag - used) - (free - left);
      if (after < SLOTS_LEFT) continue;
      storage.chests.push(box);
      spare = after;
      free = left;
    }
    return storage;
  }

  /**
   * The small forges at home he may take down: with a Tek forge alight by the house (it smelts for all of them, on the
   * generator's power and with no wood), every small forge of his with no ore in it. The walk feeds them no more
   * (industry.ts), so they come to that as their last load is done.
   */
  forges(c: Client, me: EntityRecord, anchor: { x: number; z: number }): EntityRecord[] {
    const { world: { structs, reg }, fixtures } = this.ctx, { x, z } = anchor;
    const small = reg.index.get("core:forge") ?? -1, lit = reg.index.get("core:forge_tek_lit") ?? -1, ore = reg.index.get("core:ore") ?? -1;
    const n = structs.query(x - FORGE_NEAR, z - FORGE_NEAR, x + FORGE_NEAR, z + FORGE_NEAR, this.found);
    const out: EntityRecord[] = [];
    let tek = false;
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 0xffff, kind = t.kind[s]!;
      if (kind !== lit && reg.stationBase[kind] !== small || Math.hypot(t.x[s]! - x, t.z[s]! - z) > FORGE_NEAR) continue;
      const station = fixtures.ensure(ref);
      if (!this.shop.owns(c, me, station)) continue;
      if (kind === lit) tek ||= !!station.fire;
      else if (!this.ctx.items.inv(station).total(ore)) out.push(station);
    }
    return tek ? out.sort((a, b) => a.pid - b.pid) : [];
  }

  /** One step of taking the small forges down: the load on him first, then what is in the forge he is at, then the forge. */
  retire(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep & { cleared?: boolean } {
    const { items } = this.ctx, bag = items.inv(me);
    if (!task.anchor) return { kind: "blocked", words: "I need a home with a Tek forge" };
    let trip = this.trips.get(task);
    if (!trip) this.trips.set(task, trip = { unloading: true, stuck: false, refused: new Set(), tries: 0, cleared: 0 });
    if (trip.unloading) {
      const step = this.shop.putAway(c, task);
      if (step) return step;
      trip.unloading = false;
      trip.stuck = this.shop.extra(me) > 0;
    }
    const forge = trip.stuck ? undefined : this.forges(c, me, task.anchor).find(f => !trip.refused.has(f.pid));
    if (!forge) {
      if (!trip.stuck && this.shop.extra(me)) {
        trip.unloading = true;
        return wait("Putting the load away");
      }
      this.trips.delete(task);
      this.shop.interrupt(c, task);
      if (!trip.cleared && (trip.refused.size || trip.stuck)) return { kind: "blocked", words: "I can't take the small forges down" };
      return { kind: "done", words: trip.cleared ? `Took ${trip.cleared} small forge${trip.cleared > 1 ? "s" : ""} down` : "No small forge to take down" };
    }
    const give = (why: string): ProductionStep => {
      trip.refused.add(forge.pid);
      trip.tries = 0;
      return wait(why);
    };
    const inv = items.inv(forge), free = bag.item.subarray(0, bag.bag).reduce((n, item) => n + Number(!item), 0);
    if (!inv.used()) {
      const step = this.raze(c, me, task, forge, trip, "small forge");
      if (step.kind === "blocked") return give(step.words);
      if (step.cleared) {
        trip.cleared++;
        trip.tries = 0;
      }
      return step;
    }
    // What it made and the wood under it come out first, into his pack, and from there to the boxes like any load.
    if (free <= SLOTS_SPARE) {
      trip.unloading = true;
      return wait("Putting the load away");
    }
    let slot = 0;
    while (slot < inv.bag && !inv.item[slot]) slot++;
    const item = inv.item[slot]!, kg = items.table.weight[item]!, room = (me.carryWeight?.[1] ?? Infinity) * LOAD - bag.weight(items.table);
    const n = Math.min(inv.count[slot]!, kg ? Math.floor(room / kg) : Infinity);
    if (n < 1) {
      if (this.shop.extra(me)) {
        trip.unloading = true;
        return wait("Putting the load away");
      }
      return give("What is in that forge is too heavy for me");
    }
    const step = this.shop.transfer(c, me, task, forge, item, n, true);
    if (step.kind === "blocked") return give(step.words);
    return step;
  }

  /** One step of it: the load on him first, then the chest he is at, then the next one. */
  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep & { stored?: Stored; cleared?: boolean } {
    const { items, stores } = this.ctx, st = me.part(EE), site = st?.site, bag = items.inv(me);
    if (!st || !site || !task.anchor) return { kind: "blocked", words: "I need a home of ours with a vault" };
    let trip = this.trips.get(task);
    // Whatever he has on him goes first: a load he was left with by a restart is put away like any other.
    if (!trip) this.trips.set(task, trip = { unloading: true, stuck: false, refused: new Set(), tries: 0, cleared: 0 });
    const { chests } = this.look(c, site, st.home, task.anchor, true, this.shop.extra(me)), mine = new Set(chests.map(b => b.pid));
    const unload = (why: string): ProductionStep => {
      trip.unloading = true;
      return wait(why);
    };
    if (trip.unloading) {
      const step = this.shop.putAway(c, task, { into: box => !mine.has(box) });
      if (step) return step;
      trip.unloading = false;
      // What no box has room for stays with him, and he brings no more to it.
      trip.stuck = this.shop.extra(me) > 0;
    }
    const box = trip.stuck ? undefined : chests.find(b => !trip.refused.has(b.pid));
    if (!box) {
      if (!trip.stuck && this.shop.extra(me)) return unload("Putting the load away");
      this.trips.delete(task);
      this.shop.interrupt(c, task);
      // Chests he could not get to or take down are a failure, or the same job would be offered again at once.
      if (!trip.cleared && (trip.refused.size || trip.stuck)) return { kind: "blocked", words: "I can't clear the chests that are left" };
      return { kind: "done", words: trip.cleared ? `Cleared ${trip.cleared} chest${trip.cleared > 1 ? "s" : ""}` : "No chest to clear into the vault" };
    }
    const give = (why: string): ProductionStep => {
      trip.refused.add(box.pid);
      trip.tries = 0;
      return wait(why);
    };
    const inv = items.inv(box), free = bag.item.subarray(0, bag.bag).reduce((n, item) => n + Number(!item), 0);
    if (!inv.used()) {
      if (free < SLOTS_SPARE && this.shop.extra(me)) return unload("Putting the load away");
      const step = this.raze(c, me, task, box, trip);
      if (step.kind === "blocked") return give(step.words);
      if (step.cleared) {
        trip.cleared++;
        trip.tries = 0;
        site.boxes = site.boxes.filter(pid => pid !== box.pid);
        st.boxes = st.boxes === site.boxes ? site.boxes : st.boxes.filter(pid => pid !== box.pid);
        this.looks.delete(site);
      }
      return step;
    }
    const { table } = items, limit = (me.carryWeight?.[1] ?? Infinity) * LOAD - bag.weight(table);
    let slot = -1, n = 0;
    if (free > SLOTS_SPARE) for (let s = 0; s < inv.bag && n < 1; s++) {
      const item = inv.item[s]!, kg = table.weight[item]!;
      if (!item) continue;
      slot = s;
      n = Math.min(inv.count[s]!, kg ? Math.floor(limit / kg) : Infinity);
    }
    if (n < 1) {
      return this.shop.extra(me) ? unload("Carrying the load to the vault") : give("That chest is too heavy for me");
    }
    const step = this.shop.open(c, me, task, box);
    if (step?.kind === "blocked") return give(step.words);
    if (step) return step;
    const item = inv.item[slot]!, code = stores.move(c, box, slot, item, n, true);
    if (code === RESULT_FULL && this.shop.extra(me)) return unload("Carrying the load to the vault");
    if (code !== RESULT_OK) return give("I can't take what is in that chest");
    return { kind: "wait", words: `Moving ${this.ctx.progression.made(item)} to the vault`, progress: inv.used(), stored: undefined };
  }

  /** Walks to where he reaches an empty chest and takes it down. One upstairs comes down from the floor below. */
  private raze(c: Client, me: EntityRecord, task: ProductionTask, box: EntityRecord, trip: Trip, what = "chest"): ProductionStep & { cleared?: boolean } {
    const { world, build, led } = this.ctx, { ents, reg } = world;
    if (c.open === box.pid) this.shop.interrupt(c, task);
    if (build.inUse(box.at)) return { kind: "blocked", words: `Someone is at that ${what}` };
    const eye = stanceEye(reg.move[ents.kind[c.ent]!]!, ents.stance[c.ent]!);
    const reach = ACT_REACH + Math.hypot(reg.halfX[box.kind]!, reg.halfY[box.kind]!, reg.halfZ[box.kind]!) - .3;
    if (Math.hypot(ents.x[c.ent]! - box.x, ents.y[c.ent]! + eye - box.y, ents.z[c.ent]! - box.z) > reach) {
      const at = trip.tries++ < 4 ? this.stand(c, box, eye, reach) : undefined;
      return at ? { kind: "go", ...at, reach: .6, pad: false, fly: false, words: `Going to take an empty ${what} down` } : { kind: "blocked", words: `I can't get to that ${what}` };
    }
    led.face(c, box.x, box.y, box.z);
    const act = (action: number) => {
      const w = new BitWriter(8);
      w.u32(box.at);
      w.u8(action);
      return build.act(c, new BitReader(w.bytes()));
    };
    const code = act(STRUCT_PICKUP);
    // The game gives a chest back whole for a while after it was put down, and half of what it took from then on.
    if (code !== RESULT_OK && (code === RESULT_FULL || act(STRUCT_DEMOLISH) !== RESULT_OK)) return { kind: "blocked", words: `I can't take that ${what} down` };
    return { kind: "wait", words: `Taking an empty ${what} down`, cleared: true };
  }

  private stand(c: Client, box: EntityRecord, eye: number, reach: number): { x: number; y: number; z: number } | undefined {
    const { world } = this.ctx, { ents, reg } = world, p = reg.tamedMove[ents.kind[c.ent]!]!, floor = box.y - reg.halfY[box.kind]!;
    let best: { x: number; y: number; z: number } | undefined, least = Infinity;
    for (const y of [floor, floor - STOREY]) for (const r of STAND_OUT) for (let k = 0; k < STAND_SIDES; k++) {
      const a = k * 2 * Math.PI / STAND_SIDES, x = box.x + Math.sin(a) * r, z = box.z + Math.cos(a) * r;
      const d = Math.hypot(x - ents.x[c.ent]!, z - ents.z[c.ent]!, 3 * (y - ents.y[c.ent]!));
      if (d >= least || Math.hypot(r, y + eye - box.y) > reach - .6) continue;
      if (!capsuleFree(world, x, y + .1, z, p.radius + BODY, p.height) || capsuleFree(world, x, y - .6, z, p.radius, p.height)) continue;
      best = { x, y, z };
      least = d;
    }
    return best;
  }
}
