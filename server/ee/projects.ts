// What a finished home builds next. A project (shared/autopilot/projects.ts) is a layout and the things on its floors.
// He finds ground for it by his home, sets it down as a plan of his tribe's with the template hammer, as a player does,
// fills the plan as he fills one a player set down (Production.fillPlan), and puts its fittings on the floors.
//
// A plan is the game's own account of what is to stand: its judge says what each piece rests on and what is in its way,
// his player sees it as holograms, and a tribe mate with pieces in hand may fill it too. So he keeps no second model of
// the building: only where it is, and how far he has come with it (HomeSite.works).

import { nextBuilding } from "./programme.ts";
import { seek } from "./plots.ts";
import { bookDelivery, localPlaces } from "./settlement.ts";
import { COLLECTION, FOUNDRY, PROJECTS, projectOf, type Fitting } from "../../shared/autopilot/projects.ts";
import { STRUCT_UNITS as U, TICK_RATE, CHUNK_SIZE, chunkAt } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { writeRest } from "../../shared/net/place.ts";
import { PLAN_BUSY, PLAN_COOLDOWN, PLAN_NOTHING, PLAN_OK, makePlanCommit, writePlanCommit, type PlanCommit } from "../../shared/net/plan.ts";
import { BOX_SELF, RESULT_BODY, RESULT_FAR, RESULT_OK, RESULT_RATE } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { yawOf } from "../../shared/world/lattice/basis.ts";
import { Frame, ownDir, poseOf, type LatticePose } from "../../shared/world/lattice/frames.ts";
import { PLACE_REACH, makeVerdict, validateFree } from "../../shared/world/lattice/place.ts";
import { GID_UNMADE, PLAN_PART_BYTES, PLAN_SET_REACH, filledAt, frameFor, pieceBook, planFooting, planGround } from "../../shared/world/plan.ts";
import { freePose, restPose, type Pose } from "../../shared/world/snap.ts";
import { Found } from "../../shared/world/structures.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import type { Client } from "../game.ts";
import { placeFree } from "../place.ts";
import type { EntityRecord } from "../records.ts";
import { cellAt, draw, fittingAt, type Drawn } from "./blueprints.ts";
import { EE, type EeState } from "./ee.ts";
import type { HomeSite, RoofMount } from "./homestead.ts";
import type { Production, ProductionContext, ProductionStep, ProductionTask } from "./production.ts";

/** A project of a home, as it is saved with the home: which, where, and how far it has come. */
export interface Works {
  key: string;
  /** Where its footing was set, in metres, and the plan's own pose in the lattice's units. */
  x: number;
  z: number;
  ox: number;
  oy: number;
  oz: number;
  yaw: number;
  /** Its frame, once a piece of it stands. */
  fr?: number;
  /** Its plan, while one stands. */
  plan?: number;
  /** Every piece of it stands. */
  shell?: boolean;
  /** Fittings seen to, in their order. */
  fit: number;
  /** Nothing of it is under way: it is finished, or he gave it up and `left` says when. */
  done?: boolean;
  /** The tick he left it unfinished, after the game had stopped him at it again and again. He goes back to it in some hours. */
  left?: number;
  /** Every piece of it that can be is of metal. */
  metal?: boolean;
  /** The number of its layout it was built to (Project.rev), where that is past the first. */
  rev?: number;
  /** Field store, its resource and the number of units relayed back to home storage. */
  depot?: number;
  resource?: string;
  delivered?: number;
}

const safe = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);

export function validWorks(value: unknown): value is Works[] {
  return Array.isArray(value) && value.length <= 32 && value.every((w: Works) => !!w && typeof w === "object" &&
    typeof w.key === "string" && w.key.length > 0 && w.key.length <= 24 && Number.isFinite(w.x) && Number.isFinite(w.z) &&
    [w.ox, w.oy, w.oz, w.yaw].every(safe) && safe(w.fit) && w.fit >= 0 &&
    (w.resource === undefined || typeof w.resource === "string" && /^core:[a-z_]{1,30}$/.test(w.resource)) &&
    (w.delivered === undefined || safe(w.delivered) && w.delivered >= 0) &&
    [w.fr, w.plan, w.rev, w.depot, w.left].every(n => n === undefined || safe(n) && n > 0) && [w.shell, w.done, w.metal].every(b => b === undefined || typeof b === "boolean"));
}

/** Metres from his home's middle that a project's ground lies, where its own `rings` do not say: from the first. */
const WORKSHOP_RINGS = [14, 18, 22, 26, 30, 34, 38, 42, 46];
const RINGS = [14, 18, 22, 26, 30];
/** Metres past a project's last ring he goes on looking (plots.ts). The keep that had none on its rings had ground at 62-80 m. */
const FARTHER = 100;
/** Where a drawing's middle is tried when it need not lie just so, in parts of what it may give: the middle first, then nearest first. */
const ASIDE: readonly (readonly number[])[] = [-1, -0.5, 0, 0.5, 1].flatMap(i => [-1, -0.5, 0, 0.5, 1].map(j => [i, j]))
  .sort((a, b) => Math.hypot(a[0]!, a[1]!) - Math.hypot(b[0]!, b[1]!));
/** How often the game may stop him at a building to spare. */
const STOPS = 4;
/** How long a building he gave up unfinished is left: what stood in its way, a wreck or an animal, may be gone by then. */
const LEFT_TICKS = 6 * 3600 * TICK_RATE;
/** Places he judges in one turn of looking: some 10-25 us each, so a few milliseconds at the most. */
const TRIES = 200;
/** Free ground a floor needs over it, as a body's width and height. */
const CLEAR_R = 1.3, CLEAR_H = 2.5;
/** Metres between the middle of a floor of his and that of one his house is to have: two floors side by side, turned any way. */
const HOUSE_GAP = 4.3;
/** The most the ground may fall across a building's floor, in metres. */
const SLOPE_MOST = 1.6;
/** The most a step before a door may rise or fall, in metres: what a survivor's body steps up (species stepUp). */
const STEP_UP = 0.5;
/** Ticks he waits for the answer to a plan he set down, and before he sets down another after a refusal. */
const ANSWER_TICKS = 3 * TICK_RATE, AGAIN_TICKS = 12 * TICK_RATE;
/** Turns he gives a fitting the game refuses before he goes on to the next. */
const FIT_TRIES = 4;
/** Metres from one storey's floor to the next. */
const STOREY = 3;
/** Metres from the home's middle within which a Tek store or forge makes it a Tek home. */
const TEK_NEAR = 40;
/** Ticks he leaves a mount alone after the game refused the thing for it. */
const MOUNT_REST = 600 * TICK_RATE;
/** The offer's key for arming the Tek hall's roof: no building of PROJECTS, the home itself (Homestead.roofMounts). */
export const ROOF_KEY = "tek-roof";

/**
 * What he plates in metal first: where the turrets stand, then his goods, then the rest. And the pieces he has ready
 * before he sets to it, the most he carries to it at a time, and how long one the game would not raise is left.
 */
const PLATED = ["keep", "tower", "warehouse"], PLATES_LEAST = 6, PLATES_MOST = 40, PLATE_REST = 1800 * TICK_RATE;
/** How long his look at a building's pieces stands. */
const SOFT_TICKS = 5 * TICK_RATE, METAL = 3;

/** A piece of a building of his that is not of metal, and the metal one it is raised to. */
interface Soft {
  ref: number;
  item: number;
  kind: number;
  x: number;
  y: number;
  z: number;
}

const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });
const wait = (words: string): ProductionStep => ({ kind: "wait", words });

interface Search {
  key: string;
  at: number;
}

interface Route {
  x: number;
  z: number;
  resource: string;
}

interface Asked {
  seq: number;
  tick: number;
}

export class Projects {
  private readonly ctx: ProductionContext;
  private readonly shop: Production;
  private readonly found = new Found();
  private readonly verdict = makeVerdict();
  /** His look for ground, the plan he has asked for, and the turns a fitting has been refused. */
  private readonly searches = new WeakMap<HomeSite, Search>();
  private readonly asked = new WeakMap<Works, Asked>();
  private readonly refused = new WeakMap<Works, number>();
  /** Mounts the game refused, by their place in the project's list, and the tick each may be tried again. */
  private readonly passed = new WeakMap<Works, Map<number, number>>();
  /** The same for the corners of the Tek hall's roof, by home and corner. */
  private readonly perched = new WeakMap<HomeSite, Map<string, number>>();
  /** His last look at what of a building is not of metal, the pieces he passes over for now, and the loads he has taken up. */
  private readonly looks = new WeakMap<Works, { tick: number; list: Soft[] }>();
  private readonly spared = new Map<number, number>();
  private readonly loaded = new WeakSet<ProductionTask>();
  private seq = 1;
  private readonly routes = new WeakMap<HomeSite, Route>();
  private readonly loads = new WeakMap<Client, { route: Route; before: number; depot?: Works; staged?: boolean }>();

  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
  }

  /** Record a real harvest, excluding what was in the pack before departure. */
  depart(c: Client, route: Route, before: number): void {
    this.loads.set(c, { route, before });
  }

  /** Put the field stop ahead of other goods in a mixed load, before setting off for home. */
  fieldItem(c: Client): number {
    const load = this.loads.get(c);
    return load && !load.depot && !load.staged ? this.ctx.world.reg.index.get(load.route.resource) ?? 0 : 0;
  }

  harvested(c: Client, item: number, held: number): boolean {
    return item > 0 && this.fieldItem(c) === item && held > this.loads.get(c)!.before;
  }

  /** Leave a share at the loading pad for a consolidated trip, keeping most of this load bound for home. */
  stage(c: Client, site: HomeSite, task: ProductionTask, item: number, held: number): ProductionStep | undefined {
    const load = this.loads.get(c);
    if (!load || load.staged || load.depot || this.ctx.world.reg.ids[item] !== load.route.resource) return;
    const w = site.works?.find(w => w.done && w.depot && w.resource === load.route.resource && Math.hypot(w.x - load.route.x, w.z - load.route.z) < 64);
    const n = Math.floor((held - load.before) / 4);
    const { ents } = this.ctx.world;
    if (!w?.depot || n < 1 || c.ent < 0 || Math.hypot(ents.x[c.ent]! - w.x, ents.z[c.ent]! - w.z) > 80 ||
        !this.ctx.ee.safeTrip(c, w.x, w.z, false)) return;
    const box = this.ctx.stores.box(c, w.depot);
    if (!box || this.ctx.items.inv(box).room(item, 0, this.ctx.items.table) < n) return;
    const before = this.ctx.items.inv(box).total(item);
    const step = this.shop.store(c, task, box.pid, item, n);
    if (step.kind === "go") return step;
    load.staged = true;
    const moved = this.ctx.items.inv(box).total(item) - before;
    if (!moved) return;
    this.shop.interrupt(c, task);
    return wait("Load staged at the outpost");
  }

  /** Mark only goods actually taken from a field box. The trip counts once they reach a home box. */
  pickup(c: Client, w: Works, before: number): void {
    if (w.resource) this.loads.set(c, { route: { x: w.x, z: w.z, resource: w.resource }, depot: w, before });
  }

  returning(c: Client): boolean {
    const load = this.loads.get(c), me = this.ctx.records.byPid.get(c.pid);
    if (!load || !me || !load.depot) return false;
    const item = this.ctx.world.reg.index.get(load.route.resource);
    if (item && this.ctx.items.inv(me).total(item) > load.before) return true;
    this.loads.delete(c);
    return false;
  }

  delivered(c: Client, site: HomeSite, pid: number, item: number, held: number, moved: number): void {
    const load = this.loads.get(c), box = this.ctx.stores.box(c, pid);
    if (!load || this.ctx.world.reg.ids[item] !== load.route.resource || moved <= 0 || held <= load.before ||
        !box || Math.hypot(box.x - site.x, box.z - site.z) > 70 || site.works?.some(w => w.depot === pid)) return;
    this.loads.delete(c);
    if (load.depot) {
      const w = load.depot;
      if (site.works?.includes(w)) {
        const units = Math.min(moved, held - load.before);
        w.delivered = (w.delivered ?? 0) + units;
        if (w.depot) bookDelivery(this.ctx.world, this.ctx.records, c.pid, w.depot, units);
      }
      return;
    }
    const { x, z } = load.route;
    if (Math.hypot(site.x - x, site.z - z) >= 110 && !site.works?.some(w => w.depot && Math.hypot(w.x - x, w.z - z) < 110)) {
      this.routes.set(site, load.route);
    }
  }

  /** Order a pad only for a proven route, after a delivery through every previous outpost. */
  collecting(c: Client, site: HomeSite): boolean {
    const pending = site.works?.find(w => !w.done && projectOf(w.key));
    if (pending) return pending.key === COLLECTION.key && !pending.plan && !pending.shell;
    const route = this.routes.get(site);
    return !!route && this.nowhere.get(site.fr ?? 0)?.get(COLLECTION.key) !== this.terrain(route) && (site.works?.length ?? 0) < 32 &&
      !site.works?.some(w => w.key === COLLECTION.key && !w.delivered) &&
      this.ctx.ee.safeTrip(c, route.x, route.z, false);
  }

  private drawn(key: string): Drawn | undefined {
    const project = projectOf(key);
    return project && draw(this.ctx.world.reg, project);
  }

  /**
   * The project under way at a home, or the next it has not built. One that stands from an earlier number of its
   * layout is under way again: its plan is asked for in its own frame, and only what is new is left to build.
   */
  private current(c: Client, site: HomeSite): { works?: Works; key: string; route?: Route } | undefined {
    for (const w of site.works ?? []) {
      const rev = projectOf(w.key)?.rev ?? 1;
      if (!w.done || !projectOf(w.key) || (w.rev ?? 1) >= rev) continue;
      w.rev = rev;
      delete w.done;
      delete w.left;
      delete w.shell;
      delete w.plan;
    }
    // One he gave up comes round again, when nothing else of his is half built.
    const { tick } = this.ctx.world, again = site.works?.some(w => !w.done) ? undefined : site.works?.find(w => w.left && tick >= w.left + LEFT_TICKS);
    if (again) {
      delete again.done;
      delete again.left;
      this.stopped.delete(again);
    }
    const works = site.works?.find(w => !w.done && projectOf(w.key));
    if (works && (works.key !== COLLECTION.key || works.plan || works.shell)) return { works, key: works.key };
    if (!works && (site.works?.length ?? 0) >= 32) return;
    const st = this.ctx.records.byPid.get(c.pid)?.part(EE);
    const anchor = st && (st.home || st.anchored) ? { x: st.homeX, z: st.homeZ } : site;
    const industry = this.shop.industry.plan(c, anchor);
    if (works) return industry.pad === "ready" ? { works, key: works.key } : undefined;
    const none = this.nowhere.get(site.fr ?? 0);
    const home = none && this.terrain(site);
    if (!site.works?.some(w => w.key === FOUNDRY.key) && industry.workshop === "ready" &&
        (!none || none.get(FOUNDRY.key) !== this.terrain(anchor))) return { key: FOUNDRY.key };
    const route = this.routes.get(site);
    if (route && industry.pad === "ready" && (!none || none.get(COLLECTION.key) !== this.terrain(route))) return { key: COLLECTION.key, route };
    const tek = this.tekHome(c, site);
    const options = PROJECTS.filter(p => !site.works?.some(w => w.key === p.key) && (!none || none.get(p.key) !== home) && (!p.tek || tek));
    const me = this.ctx.records.byPid.get(c.pid);
    const deliveries = me ? localPlaces(me, this.ctx.world).reduce((n, s) => n + s.deliveries, 0) : 0;
    const next = nextBuilding(options, st?.policy?.suit !== false || !!st.policy.fly, deliveries,
      !!site.works?.some(w => w.key === "foundry" && w.done && !w.left));
    return next && { key: next.key };
  }

  // The whole site was searched. Reconsider it after nearby building or
  // harvesting, or when a different delivery route is proposed. Opening doors
  // and the passage of time alone do not free any ground.
  private readonly nowhere = new Map<number, Map<string, string>>();
  private terrain(at: { x: number; z: number }): string {
    const { structs, nodeField } = this.ctx.world;
    let stamp = Math.round(at.x) + "," + Math.round(at.z);
    for (const dx of [-CHUNK_SIZE, 0, CHUNK_SIZE]) for (const dz of [-CHUNK_SIZE, 0, CHUNK_SIZE]) {
      const k = chunkAt(structs.dims, at.x + dx, at.z + dz);
      stamp += "/" + (structs.chunks[k]?.placed ?? 0) + "." + (nodeField?.store.chunks[k]?.placed ?? 0);
    }
    return stamp;
  }
  /** How often the game stopped him at a building he could do without. */
  private readonly stopped = new WeakMap<Works, number>();

  /**
   * Whether the home has reached the Tek tier: a Tek workstation of his stands at it, where the Tek stores and forge are
   * made (the fabricator makes the Tek pieces), or one of those already does. Not a Tek store alone: he makes one only for
   * a bulk thing that fills chests, and his vault can take that in first (Miami, 2026-12-18).
   */
  tekHome(c: Client, site: HomeSite): boolean {
    const { world: { structs, reg, trust }, records } = this.ctx, me = records.byPid.get(c.pid);
    if (!me) return false;
    const kinds = ["core:workstation", "core:tek_vault", "core:tek_dedicated_storage", "core:forge_tek", "core:forge_tek_lit"].map(k => reg.index.get(k) ?? -1);
    const n = structs.query(site.x - TEK_NEAR, site.z - TEK_NEAR, site.x + TEK_NEAR, site.z + TEK_NEAR, this.found);
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 65535;
      if (kinds.includes(t.kind[s]!) && trust.sameTribe(me.team, t.owner[s]!) && Math.hypot(t.x[s]! - site.x, t.z[s]! - site.z) <= TEK_NEAR) return true;
    }
    return false;
  }

  /** How many places for `item` stand empty on what he has built: one turret wanted for each, at the Tek tier (industry.ts). */
  empty(site: HomeSite, item: string): number {
    const { reg, structs } = this.ctx.world, kind = reg.index.get("core:" + item) ?? 0;
    let n = item === "turret_auto" ? this.shop.homestead.roofMounts(site).filter(m => !m.armed).length : 0;
    for (const w of site.works ?? []) {
      const d = w.shell && w.fr ? this.drawn(w.key) : undefined, frame = d && structs.frames.get(w.fr!);
      if (!d || !frame || w.left) continue;
      for (const f of d.project.mounts ?? []) if (f.item === item && !this.stands(frame, d, f, kind)) n++;
    }
    return n;
  }

  /** Whether a thing of `kind` stands where a fitting goes, on the floor of its storey. */
  private stands(frame: Frame, d: Drawn, f: Fitting, kind: number): boolean {
    const { reg, structs } = this.ctx.world, at = fittingAt(reg, frame, d, f, kind), cell = cellAt(reg, frame, d, f.cell), floor = cell.y + STOREY * f.level;
    const n = structs.query(at.x - 2, at.z - 2, at.x + 2, at.z + 2, this.found);
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 65535, x = t.x[s]!, z = t.z[s]!;
      // On its place, or anywhere in the middle of its cell: where a layout moves a mount, what stands where it was is
      // not set down twice. The game gives a piece back only just after it is placed, so it is not moved.
      if ((reg.stationBase[t.kind[s]!] || t.kind[s]) === kind && (Math.hypot(x - at.x, z - at.z) < 0.5 || Math.hypot(x - cell.x, z - cell.z) < 1.5) &&
          Math.abs(t.y[s]! - reg.halfY[kind]! - floor) < 1.2) return true;
    }
    return false;
  }

  /**
   * The mounts he can fill now: of what he has built, each place that stands empty and whose thing his pack or the
   * home's boxes hold. A place the game refused is left alone for a while.
   */
  private mountable(c: Client, me: EntityRecord, site: HomeSite): { w: Works; d: Drawn; f: Fitting; frame: Frame; index: number }[] {
    const { world: { reg, structs, tick }, items, stores } = this.ctx, out: { w: Works; d: Drawn; f: Fitting; frame: Frame; index: number }[] = [];
    let holders: EntityRecord[] | undefined;
    // One turret in the box is for one place, whichever building has it free first.
    const left = new Map<number, number>();
    for (const w of site.works ?? []) {
      const d = w.shell && w.fr ? this.drawn(w.key) : undefined, frame = d && structs.frames.get(w.fr!), mounts = d?.project.mounts;
      if (!d || !frame || !mounts?.length) continue;
      for (const [index, f] of mounts.entries()) {
        const kind = reg.index.get("core:" + f.item) ?? 0, item = reg.pieceItem[kind] ?? 0;
        if (!kind || !item || (this.passed.get(w)?.get(index) ?? 0) > tick || this.stands(frame, d, f, kind)) continue;
        if (!left.has(item)) {
          holders ??= [me, ...stores.list(c, { x: site.x, z: site.z })];
          left.set(item, holders.reduce((n, r) => n + items.inv(r).total(item), 0));
        }
        if (left.get(item)! < 1) continue;
        left.set(item, left.get(item)! - 1);
        out.push({ w, d, f, frame, index });
      }
    }
    return out;
  }

  /**
   * The corners of the Tek hall's roof he can arm now (Homestead.roofMounts): each that stands empty, while turrets are
   * left in his pack or the home's boxes after the mounts of his buildings have theirs (mountable).
   */
  private perches(c: Client, me: EntityRecord, site: HomeSite): RoofMount[] {
    const { world: { reg, tick }, items, stores } = this.ctx, item = reg.pieceItem[reg.index.get("core:turret_auto") ?? 0] ?? 0;
    const free = this.shop.homestead.roofMounts(site).filter(m => !m.armed && (this.perched.get(site)?.get(m.key) ?? 0) <= tick);
    if (!item || !free.length) return [];
    const held = [me, ...stores.list(c, { x: site.x, z: site.z })].reduce((n, r) => n + items.inv(r).total(item), 0);
    return free.slice(0, Math.max(0, held - this.mountable(c, me, site).filter(m => m.f.item === "turret_auto").length));
  }

  /** Sets a turret on a corner of the hall's roof, from the top storey under it. True once it stands. */
  private perch(c: Client, me: EntityRecord, task: ProductionTask, site: HomeSite, m: RoofMount): ProductionStep | true {
    const { world: { reg }, items, build, progression } = this.ctx, kind = reg.index.get("core:turret_auto")!, item = reg.pieceItem[kind]!;
    const name = progression.made(item);
    if (!items.inv(me).total(item)) return this.shop.piece(c, me, task, item);
    const climb = this.shop.homestead.toRoof(c, site, m, name);
    if (climb) return climb;
    const w = new BitWriter(32);
    writeRest(w, reg.places[item]!.indexOf(kind), m.floor, Math.round(m.x * U), Math.round(m.z * U), m.yaw, item);
    const code = build.place(c, new BitReader(w.bytes()));
    if (code === RESULT_RATE) return wait("Waiting for the next building turn");
    if (code === RESULT_BODY) return wait(`Someone is in the way of ${name}`);
    if (code !== RESULT_OK) return blocked(`I cannot place ${name} on the Tek hall's roof`);
    return true;
  }

  /** What of a building that stands is not of metal yet, from the ground up. */
  private soft(w: Works): Soft[] {
    const { world: { reg, structs, tick } } = this.ctx, last = this.looks.get(w);
    if (last && tick - last.tick < SOFT_TICKS) return last.list;
    const book = pieceBook(reg), list: Soft[] = [], r = 14, n = structs.query(w.x - r, w.z - r, w.x + r, w.z + r, this.found);
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 65535, from = t.kind[s]!;
      if (structs.frameAt(ref) !== w.fr || !book.name[from] || book.tier[from]! >= METAL) continue;
      const kind = book.kindOf(book.name[from]!, METAL), item = kind > 0 ? reg.pieceItem[kind] ?? 0 : 0;
      if (item) list.push({ ref, item, kind, x: t.x[s]!, y: t.y[s]!, z: t.z[s]! });
    }
    list.sort((a, b) => a.y - b.y || a.ref - b.ref);
    this.looks.set(w, { tick, list });
    return list;
  }

  /** The building he is plating: of those that stand finished and have stone in them the first by PLATED. */
  private plated(site: HomeSite): Works | undefined {
    const rank = (w: Works) => (PLATED.findIndex(k => w.key.startsWith(k)) + PLATED.length + 1) % (PLATED.length + 1);
    const todo = (site.works ?? []).filter(w => w.done && w.shell && w.fr && !w.left && !w.metal && projectOf(w.key)?.tier === "stone");
    for (const w of todo.sort((a, b) => rank(a) - rank(b))) {
      if (this.soft(w).length) return w;
      w.metal = true;
    }
  }

  /** The metal pieces that the next of his buildings takes, in the order he sets them, for his stations to make (industry.ts). */
  plates(site: HomeSite): number[] {
    const w = this.plated(site);
    return w ? this.soft(w).filter(p => (this.spared.get(p.ref) ?? 0) <= this.ctx.world.tick).map(p => p.item) : [];
  }

  /** Those of them he has the metal piece for, in his pack or at home: none until there are enough for a walk. */
  private platable(c: Client, me: EntityRecord, site: HomeSite, task?: ProductionTask): Soft[] {
    const w = this.plated(site), { items, stores, world: { tick } } = this.ctx;
    if (!w) return [];
    const left = new Map<number, number>(), all = this.soft(w).filter(p => (this.spared.get(p.ref) ?? 0) <= tick);
    const holders = task && this.loaded.has(task) ? [me] : [me, ...stores.list(c, { x: site.x, z: site.z })];
    const out = all.filter(({ item }) => {
      if (!left.has(item)) left.set(item, holders.reduce((n, r) => n + items.inv(r).total(item), 0));
      if (left.get(item)! < 1) return false;
      left.set(item, left.get(item)! - 1);
      return true;
    });
    return task || out.length >= Math.min(PLATES_LEAST, all.length) ? out.slice(0, PLATES_MOST) : [];
  }

  /** Plates a building piece by piece: the metal ones are taken along in one load, and each goes over a stone one. */
  private plate(c: Client, me: EntityRecord, task: ProductionTask, site: HomeSite): ProductionStep | undefined {
    const { world, items, stores, build } = this.ctx, { ents, hf, tick } = world, bag = items.inv(me);
    if (!this.loaded.has(task)) {
      if (!this.platable(c, me, site).length) return;
      const want = new Map<number, number>();
      for (const p of this.platable(c, me, site, task)) want.set(p.item, (want.get(p.item) ?? 0) + 1);
      const room = (me.carryWeight?.[1] ?? Infinity) * .85 - bag.weight(items.table);
      for (const [item, n] of want) {
        const short = Math.min(n - bag.total(item), bag.room(item, 0, items.table), Math.floor(room / Math.max(1, items.table.weight[item]!)));
        const box = short > 0 ? stores.list(c, { x: site.x, z: site.z }).find(b => items.inv(b).total(item) > 0) : undefined;
        if (!box) continue;
        const step = this.shop.store(c, task, box.pid, item, Math.min(short, items.inv(box).total(item)), true);
        if (step.kind !== "blocked") return step.kind === "done" ? wait("Taking the metal pieces") : step;
      }
      this.shop.interrupt(c, task);
      this.loaded.add(task);
    }
    const w = this.plated(site), x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const next = w && this.platable(c, me, site, task).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z) || a.y - b.y)[0];
    if (!next) {
      this.loaded.delete(task);
      return;
    }
    const title = projectOf(w.key)!.title.toLowerCase(), ground = hf.heightAt(next.x, next.z), up = next.y - ground - 1.6;
    const reach = Math.sqrt(Math.max(0, (PLACE_REACH - 1) ** 2 - up * up));
    const pass = () => {
      this.spared.set(next.ref, tick + PLATE_REST);
      return wait(`Leaving one piece of the ${title} as it is`);
    };
    if (reach < 1.5) return pass();
    if (Math.hypot(next.x - x, next.z - z) > reach) return { kind: "go", x: next.x, y: ground, z: next.z, reach: reach - .5, words: `Going to plate the ${title}` };
    const code = build.upgradeAt(c, next.ref, next.kind);
    if (code === RESULT_RATE) return wait("Waiting for the next building turn");
    if (code !== RESULT_OK) return code === RESULT_FAR && (task.retry = (task.retry ?? 0) + 1) < 3 ? { kind: "go", x: next.x, y: ground, z: next.z, reach: 1.5, words: `Going up to the ${title}` } : pass();
    task.retry = 0;
    task.made = (task.made ?? 0) + 1;
    const list = this.looks.get(w)!.list;
    list.splice(list.indexOf(next), 1);
    if (!list.length) w.metal = true;
    return wait(list.length ? `Plating the ${title}, ${list.length} left` : `The ${title} is of metal`);
  }

  /** What is left of his project: mounts he can fill now, else its pieces and fittings still to stand. 0 with nothing to build. */
  left(c: Client, st: EeState | undefined): number {
    const site = st?.site, me = this.ctx.records.byPid.get(c.pid);
    if (!site || !me) return 0;
    const mounts = this.mountable(c, me, site).length + this.perches(c, me, site).length;
    if (mounts) return mounts;
    const plates = this.platable(c, me, site).length;
    if (plates) return plates;
    const now = this.current(c, site), d = now && this.drawn(now.key);
    if (!now || !d) return 0;
    const w = now.works, plan = w?.plan ? this.ctx.plans.byId.get(w.plan) : undefined;
    const pieces = w?.shell ? 0 : plan ? plan.left : d.placed.n;
    return pieces + d.project.fittings.length - (w?.fit ?? 0);
  }

  /** What sets down the next `most` pieces of the building he has begun, in its plan's order, or once it stands the things on its floors. */
  ahead(site: HomeSite, most: number): { item: number; count: number }[] {
    const w = site.works?.find(w => !w.done && projectOf(w.key)), plan = w?.plan ? this.ctx.plans.byId.get(w.plan) : undefined;
    const { pieceItem, index } = this.ctx.world.reg, out = new Map<number, number>();
    if (w?.shell) for (const f of projectOf(w.key)!.fittings.slice(w.fit)) {
      const item = pieceItem[index.get("core:" + f.item) ?? 0];
      if (item) out.set(item, (out.get(item) ?? 0) + 1);
    }
    for (let j = 0, n = 0; plan && j < plan.order.length && n < most; j++) {
      const i = plan.order[j]!, item = filledAt(plan.filled, i) ? 0 : pieceItem[plan.placed.kind[i]!]!;
      if (!item) continue;
      out.set(item, (out.get(item) ?? 0) + 1);
      n++;
    }
    return [...out].map(([item, count]) => ({ item, count }));
  }

  /** What he may build now, for the planner: its name and what is left of it. */
  offer(c: Client, st: EeState): { key: string; title: string; left: number; spare?: boolean; arm?: boolean } | undefined {
    const site = st.site, me = this.ctx.records.byPid.get(c.pid);
    if (!site?.fr || !site.finished || site.starter || !me) return;
    const mount = this.mountable(c, me, site)[0], left = this.left(c, st);
    if (mount) return { key: mount.w.key, title: `Arming the ${mount.d.project.title.toLowerCase()}`, left, arm: true };
    if (this.perches(c, me, site).length) return { key: ROOF_KEY, title: "Arming the Tek hall's roof", left, arm: true };
    // Pieces of metal that lie ready go up like a turret does, whatever else he has begun.
    const plated = this.platable(c, me, site).length ? this.plated(site) : undefined;
    if (plated) return { key: plated.key, title: `Plating the ${projectOf(plated.key)!.title.toLowerCase()}`, left, arm: true };
    const now = this.current(c, site), d = now && this.drawn(now.key);
    return now && d && left > 0 ? { key: now.key, title: d.project.title, left, spare: d.project.spare } : undefined;
  }

  /** One step of his building. One to spare that the game stops him at again and again he leaves as it is, and goes on. */
  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const spare = me.part(EE)?.site?.works?.find(w => !w.done && projectOf(w.key)?.spare);
    // Walks to it that found no way were counted as they failed (counted): at the next turn it is left, as for refusals.
    if (spare && (this.stopped.get(spare) ?? 0) >= STOPS) return this.leave(spare);
    const step = this.build(c, me, task), w = me.part(EE)?.site?.works?.find(w => !w.done && projectOf(w.key)?.spare);
    if (step.kind !== "blocked" || !w) return step;
    const times = (this.stopped.get(w) ?? 0) + 1;
    this.stopped.set(w, times);
    return times < STOPS ? step : this.leave(w);
  }

  private leave(w: Works): ProductionStep {
    // A tribe has four plans at the most: what is left of this one makes room for the next.
    const plan = w.plan ? this.ctx.plans.byId.get(w.plan) : undefined;
    if (plan) this.ctx.plans.remove(plan);
    delete w.plan;
    w.done = true;
    w.left = this.ctx.world.tick;
    return { kind: "done", words: `Leaving the ${projectOf(w.key)!.title.toLowerCase()} as it is` };
  }

  /**
   * A walk on a building to spare that finds no way there is the game stopping him at it, as a refusal is: a keep whose
   * door he could not get through failed 45 jobs in a replay's 29 minutes, there and home again (2026-12-18). The walk's
   * failure is handled as ever; it is only counted.
   */
  private counted(w: Works, step: ProductionStep): ProductionStep {
    if (step.kind !== "go" || step.missed || !projectOf(w.key)?.spare) return step;
    return { ...step, missed: why => {
      if (/found no way/.test(why)) this.stopped.set(w, (this.stopped.get(w) ?? 0) + 1);
      return false;
    } };
  }

  /** A mount he can fill, else his project: ground for it, its plan, its pieces, its fittings. */
  private build(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { world } = this.ctx, st = me.part(EE), site = st?.site;
    if (!st || !site?.fr || c.ent < 0) return blocked("I need a home to build by");
    const mount = this.mountable(c, me, site)[0];
    if (mount) {
      // The game will not have it there now, or he found no way to it: he leaves that place a while, and goes on.
      const rest = () => {
        let passed = this.passed.get(mount.w);
        if (!passed) this.passed.set(mount.w, passed = new Map());
        passed.set(mount.index, world.tick + MOUNT_REST);
      };
      const step = this.fit(c, me, task, site, mount.frame, mount.d, mount.f);
      if (step === true) return wait(`Armed the ${mount.d.project.title.toLowerCase()}`);
      if (step.kind === "go") return { ...step, missed: why => (rest(), step.missed?.(why) ?? false) };
      if (step.kind !== "blocked") return step;
      rest();
      return wait(step.words);
    }
    const perch = this.perches(c, me, site)[0];
    if (perch) {
      const rest = () => {
        let passed = this.perched.get(site);
        if (!passed) this.perched.set(site, passed = new Map());
        passed.set(perch.key, world.tick + MOUNT_REST);
      };
      const step = this.perch(c, me, task, site, perch);
      if (step === true) return wait("Armed a corner of the Tek hall's roof");
      if (step.kind === "go") return { ...step, missed: why => (rest(), step.missed?.(why) ?? false) };
      if (step.kind !== "blocked") return step;
      rest();
      return wait(step.words);
    }
    const plate = this.plate(c, me, task, site);
    if (plate) return plate;
    const now = this.current(c, site), d = now && this.drawn(now.key);
    if (!now || !d) return { kind: "done", words: "Nothing more to build" };
    let w = now.works;
    if (!w) {
      const ground = this.ground(c, me, site, d, now.route);
      if (ground === undefined) return wait(`Looking for ground for the ${d.project.title.toLowerCase()}`);
      if (!ground) {
        if (now.route) this.routes.delete(site);
        // The next on the list has its turn meanwhile: a city has no room for a keep by every house.
        let none = this.nowhere.get(site.fr ?? 0);
        if (!none) this.nowhere.set(site.fr ?? 0, none = new Map());
        const center = now.route ?? (d.project === FOUNDRY && (st.home || st.anchored) ? { x: st.homeX, z: st.homeZ } : site);
        none.set(d.project.key, this.terrain(center));
        return d.project.spare ? { kind: "done", words: `No clear ground for the ${d.project.title.toLowerCase()}` } : blocked(`No clear ground for the ${d.project.title.toLowerCase()}`);
      }
      const rev = d.project.rev ?? 1;
      (site.works ??= []).push(w = { key: d.project.key, ...(now.route && { resource: now.route.resource }), x: ground.x, z: ground.z, ox: ground.commit.ox, oy: ground.commit.oy, oz: ground.commit.oz, yaw: ground.commit.yaw, fit: 0, ...(rev > 1 && { rev }) });
    }
    const title = d.project.title;
    if (d.project === COLLECTION && !w.plan && !w.shell) {
      // Bring a complete kit before leaving for the field.
      const bill = [["piece_foundation_metal", 4], ["piece_storage_large", 1]] as const;
      const missing = bill.map(([name, n]) => {
        const item = world.reg.index.get("core:" + name)!;
        return { item, count: n - this.ctx.items.inv(me).total(item) };
      }).filter(n => n.count > 0);
      if (missing.length) return this.shop.prepare(c, task, missing);
    }
    if (!w.shell) {
      const plan = w.plan ? this.ctx.plans.byId.get(w.plan) : undefined;
      if (!plan) return this.counted(w, this.lay(c, me, task, site, w, d));
      if (plan.fr) w.fr = plan.fr;
      const step = this.shop.fillPlan(c, me, task, plan);
      if (plan.fr) w.fr = plan.fr;
      if (step.kind !== "done") return this.counted(w, step);
      w.shell = true;
      delete w.plan;
      // The fill's place in the plan is no part of what comes next.
      delete task.cursor;
      delete task.deferred;
      delete task.retried;
      task.retry = 0;
      return wait(`The ${title.toLowerCase()} stands`);
    }
    const frame = w.fr ? world.structs.frames.get(w.fr) : undefined, fittings = d.project.fittings;
    if (w.fit < fittings.length && !frame) return blocked(`The ${title.toLowerCase()} is gone`);
    if (w.fit < fittings.length) {
      const f = fittings[w.fit]!, step = this.fit(c, me, task, site, frame!, d, f);
      if (step === true) {
        w.fit++;
        this.refused.delete(w);
        return wait(`Fitting out the ${title.toLowerCase()} · ${w.fit}/${fittings.length}`);
      }
      if (step.kind !== "blocked") return this.counted(w, step);
      if (d.project === COLLECTION || d.project === FOUNDRY) return step;
      // The game will not have this one: he does not stop the rest for it.
      const tries = (this.refused.get(w) ?? 0) + 1;
      this.refused.set(w, tries);
      if (tries < FIT_TRIES) return wait(step.words);
      w.fit++;
      this.refused.delete(w);
      return wait(`Leaving one place in the ${title.toLowerCase()} empty`);
    }
    if (d.project === COLLECTION) this.routes.delete(site);
    w.done = true;
    return { kind: "done", words: `${title} finished` };
  }

  /**
   * Ground for a project by his home: the nearest place where every piece of it is judged fine, the floor is free of
   * trees, rocks and what is built, and the land is near level. Undefined while he looks, null where there is none.
   */
  private ground(c: Client, me: EntityRecord, site: HomeSite, d: Drawn, route?: Route): { x: number; z: number; commit: PlanCommit } | null | undefined {
    const { world, plans } = this.ctx, { hf, reg, claims } = world;
    let s = this.searches.get(site);
    if (!s || s.key !== d.project.key) this.searches.set(site, s = { key: d.project.key, at: 0 });
    const foundry = d.project === FOUNDRY, st = me.part(EE);
    const center = route ?? (foundry && st && (st.home || st.anchored) ? { x: st.homeX, z: st.homeZ } : site);
    const { apart = 0, rings = foundry || route ? WORKSHOP_RINGS : RINGS } = d.project;
    const spoken = this.shop.homestead.grounds(site);
    // A project's rings say where it belongs: no nearer than the first. Past the last he goes on looking, nearest first,
    // as a player would walk on down the street: downtown the keep's rings were all kerb and house.
    const band = { near: rings[0]!, far: rings[rings.length - 1]! + FARTHER };
    const found = seek(s, center, band, TRIES, (x, z) => {
      if (apart && site.works?.some(w => Math.hypot(w.x - x, w.z - z) < apart)) return;
      if (!(x > 16 && z > 16 && x < hf.sizeX - 16 && z < hf.sizeZ - 16) || claims.enemyNear(me.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR)) return;
      const commit = makePlanCommit();
      if (!planGround((gx, gz) => hf.heightAt(gx, gz), reg, reg.forms, d.placed, x, z, 0, 0, commit)) return;
      const frame = new Frame(GID_UNMADE, commit.ox, commit.oy, commit.oz, commit.yaw, me.team);
      let low = Infinity, high = -Infinity, mx = 0, mz = 0;
      for (const cell of d.ground) {
        const p = cellAt(reg, frame, d, cell), y = hf.heightAt(p.x, p.z);
        low = Math.min(low, y);
        high = Math.max(high, y);
        mx += p.x / d.ground.length;
        mz += p.z / d.ground.length;
        if (hf.waterTop(p.x, y, p.z) >= y || !placeFree(world, p.x, y, p.z, CLEAR_R, CLEAR_H)) return;
        // Where the house has yet to grow is no free ground.
        if (spoken.some(q => Math.hypot(q.x - p.x, q.z - p.z) < HOUSE_GAP) || this.shop.homestead.nearEntrance(p.x, p.z, HOUSE_GAP)) return;
      }
      if (high - low > SLOPE_MOST || plans.fits(me.team, d.placed, frame) !== d.placed.n || !this.doorstep(d, frame, mx, mz)) return;
      // Last, as the dearest test: one he cannot get to safely is no place for it.
      if ((route || d.project.rings) && !this.ctx.ee.safeTrip(c, x, z, false)) return;
      return { x, z, commit };
    });
    if (found === null) this.searches.delete(site);
    return found;
  }

  /**
   * Ground at one place for a drawing that is no project of the home's (a pen round an animal, trap.ts): where every
   * piece of it is judged fine. Undefined where the ground will not take it, or another tribe is too near. With `give`
   * its middle may lie up to so many metres off to a side: one post in a bush or on a kerb need not refuse the place.
   */
  groundAt(me: EntityRecord, d: Drawn, x: number, z: number, give = 0): Works | undefined {
    const { world, plans } = this.ctx, { hf, claims } = world;
    if (!(x > 16 && z > 16 && x < hf.sizeX - 16 && z < hf.sizeZ - 16) || claims.enemyNear(me.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR)) return;
    const commit = makePlanCommit();
    for (const [i, j] of give ? ASIDE : ASIDE.slice(0, 1)) {
      const px = x + i! * give, pz = z + j! * give;
      if (!this.middled(d, px, pz, commit)) continue;
      const frame = new Frame(GID_UNMADE, commit.ox, commit.oy, commit.oz, commit.yaw, me.team);
      if (!this.doorstep(d, frame, px, pz)) continue;
      if (plans.fits(me.team, d.placed, frame) !== d.placed.n) continue;
      return { key: d.project.key, x: px, z: pz, ox: commit.ox, oy: commit.oy, oz: commit.oz, yaw: commit.yaw, fit: 0 };
    }
  }

  /**
   * Whether he can walk into a building set out in `frame` whose middle is (cx, cz): true where it has no door, else
   * where a door on its ground floor has two metres before it that LedDoors can follow, each step no higher than a body
   * steps up. A floor is set on the highest ground under it: a camp on a hillside had a door into thin air, and a keep by
   * a falling street had its sill 0.52 m over the pavement, and he walked up to it for half an hour (2026-12-18).
   */
  private doorstep(d: Drawn, frame: Frame, cx: number, cz: number): boolean {
    const { world } = this.ctx, { hf, reg } = world, { placed } = d;
    const book = pieceBook(reg), floor = frame.oy / U;
    let doors = 0;
    for (let i = 0; i < placed.n; i++) {
      const kind = placed.kind[i]!;
      if (book.name[kind] !== "doorframe") continue;
      poseOf(frame, placed.k0[i]!, placed.k1[i]!, reg.forms, kind, this.pose);
      // A door upstairs, onto a landing or between rooms, is no way in from the street.
      if (this.pose.y / U - floor >= STOREY) continue;
      doors++;
      const x = this.pose.x / U, z = this.pose.z / U;
      // Each project is one room, unturned, its doors in its outer walls: out is away from its middle.
      const across = Math.abs(x - cx) > Math.abs(z - cz);
      const dx = across ? Math.sign(x - cx) : 0, dz = across ? 0 : Math.sign(z - cz);
      let y = floor, open = true;
      for (let step = .25; step <= 2 && open; step += .25) {
        const px = x + step * dx, pz = z + step * dz, ground = hf.heightAt(px, pz);
        if (Math.abs(ground - y) > STEP_UP || hf.waterTop(px, ground, pz) > ground || !placeFree(world, px, ground, pz, .45, 2)) open = false;
        y = ground;
      }
      if (open) return true;
    }
    return doors === 0;
  }

  /**
   * The frame in which a drawing's middle lies at (x, z) on open ground, to `out`. planGround sets a plan down by a
   * foundation, at the foundation's place. A pen has none: it stands by a fence foundation, which goes on the ground
   * as well, and it is wanted round a point, not from a corner.
   */
  private middled(d: Drawn, x: number, z: number, out: PlanCommit): boolean {
    const { hf, reg } = this.ctx.world, forms = reg.forms, placed = d.placed;
    // The piece it is set down by: a foundation where it has one (planFooting), else the first that stands on the ground.
    let foot = planFooting(forms, placed);
    for (let i = 0; i < placed.n && !forms.def[placed.kind[foot]!]!.root; i++) if (forms.def[placed.kind[i]!]!.root) foot = i;
    const kind = placed.kind[foot]!;
    if (!forms.def[kind]!.root) return false;
    const set = (fx: number, fz: number): boolean => {
      if (!freePose((gx, gz) => hf.heightAt(gx, gz), reg, kind, fx, fz, yawOf(0, ownDir(forms, kind, placed.k1[foot]!)), 0, this.footing)) return false;
      frameFor(forms, kind, placed.k0[foot]!, placed.k1[foot]!, this.footing.x, this.footing.y, this.footing.z, 0, out);
      return true;
    };
    if (!set(x, z)) return false;
    // With its footing at (x, z) the middle of the rest is off to a side: the footing goes as far the other way.
    const frame = new Frame(GID_UNMADE, out.ox, out.oy, out.oz, 0, 0);
    let sx = 0, sz = 0, n = 0;
    for (let i = 0; i < placed.n; i++) {
      if (i === foot && placed.n > 1) continue;
      poseOf(frame, placed.k0[i]!, placed.k1[i]!, forms, placed.kind[i]!, this.pose);
      sx += this.pose.x;
      sz += this.pose.z;
      n++;
    }
    return set(2 * x - sx / n / U, 2 * z - sz / n / U);
  }

  private readonly footing: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly pose: LatticePose = { x: 0, y: 0, z: 0, yaw: 0, tw: 0 };

  /**
   * Sets a drawing out as a plan on ground `w` and fills it, as a project's shell is raised. True once every piece of
   * it stands, and then `w.fr` is the frame it stands in. He sets up to `burst` pieces down in one turn, as a player
   * who holds the key over a plan does: the game allows either 64 a second (server/build.ts PLACE_RATE).
   */
  raise(c: Client, me: EntityRecord, task: ProductionTask, site: HomeSite, w: Works, d: Drawn, burst = 1): ProductionStep | true {
    if (w.shell) return true;
    const plan = w.plan ? this.ctx.plans.byId.get(w.plan) : undefined;
    if (!plan) return this.lay(c, me, task, site, w, d);
    if (plan.fr) w.fr = plan.fr;
    let step = this.shop.fillPlan(c, me, task, plan);
    for (let n = 1, left = plan.left; n < burst && step.kind === "wait" && plan.left > 0; n++, left = plan.left) {
      step = this.shop.fillPlan(c, me, task, plan);
      if (plan.left >= left) break;
    }
    if (plan.fr) w.fr = plan.fr;
    if (step.kind !== "done") return step;
    w.shell = true;
    delete w.plan;
    delete task.cursor;
    delete task.deferred;
    delete task.retried;
    task.retry = 0;
    return true;
  }

  /**
   * Takes an item in hand: from the hotbar, or out of the bag into a free place there. Never one that is broken: a
   * sound one from the bag takes that one's place.
   */
  hold(c: Client, me: EntityRecord, hammer: number): boolean {
    const { items, move, select } = this.ctx, inv = items.inv(me);
    if (inv.hotbar < 0) return false;
    const sound = (s: number) => inv.item[s] === hammer && !(inv.flags[s]! & FLAG_BLUEPRINT) && (inv.dur[s]! > 0 || !items.maxDur(hammer, inv.quality[s]!));
    const bar = Array.from({ length: HOTBAR_SLOTS }, (_, i) => inv.hotbar + i);
    let at = bar.find(sound) ?? -1;
    if (at < 0) {
      let from = -1;
      for (let s = 0; s < inv.bag && from < 0; s++) if (sound(s)) from = s;
      const to = bar.find(s => inv.item[s] === hammer) ?? bar.find(s => !inv.item[s]) ?? this.clearBar(c, me, bar);
      if (from < 0 || to < 0 || move(c, BOX_SELF, from, BOX_SELF, to, 0, hammer) !== RESULT_OK || !sound(to)) return false;
      at = to;
    }
    if (me.held !== at - inv.hotbar) select(c, at - inv.hotbar);
    return me.held === at - inv.hotbar;
  }

  /**
   * Frees a place on a full hotbar for what he needs in hand, and returns it, or -1: the second of two alike goes into
   * his pack, else a tool he has a better one of there, else a thing that is no tool or weapon. He once flew out to
   * sixty-eight trikes with two bows, a stone pick and a metal one on his hotbar, and his crossbow in his pack.
   */
  private clearBar(c: Client, me: EntityRecord, bar: readonly number[]): number {
    const { items, move, world: { reg } } = this.ctx, inv = items.inv(me);
    const into = inv.item.subarray(0, inv.bag).indexOf(0);
    if (into < 0) return -1;
    const on = (s: number) => {
      const def = reg.defs[inv.item[s]!];
      return def?.type === "item" ? def.tool?.on : undefined;
    };
    const twin = (s: number) => bar.some(o => o < s && inv.item[o] === inv.item[s] && inv.dur[o]! >= inv.dur[s]!);
    const beaten = (s: number) => !!on(s) && bar.some(o => o !== s && on(o) === on(s) && inv.dur[o]! > 0 && reg.damage[inv.item[o]!]! > reg.damage[inv.item[s]!]!);
    const idle = (s: number) => !on(s) && !reg.weapon[inv.item[s]!];
    const spare = bar.find(twin) ?? bar.find(beaten) ?? bar.find(idle) ?? -1;
    return spare >= 0 && move(c, BOX_SELF, spare, BOX_SELF, into, 0, inv.item[spare]!) === RESULT_OK && !inv.item[spare] ? spare : -1;
  }

  /** Sets the project down as a plan: the hammer in hand, in reach of its footing, the blueprint sent and the paste asked for. */
  private lay(c: Client, me: EntityRecord, task: ProductionTask, site: HomeSite, w: Works, d: Drawn): ProductionStep {
    const { world, items, plans } = this.ctx, { ents, reg, tick } = world, title = d.project.title.toLowerCase();
    const asked = this.asked.get(w), answer = plans.answered.get(c);
    if (asked && answer?.seq === asked.seq) {
      this.asked.delete(w);
      if (answer.code === PLAN_OK) {
        w.plan = answer.id;
        // A new plan has its own order: where he had come to in one before it means nothing in this one.
        delete task.cursor;
        delete task.deferred;
        delete task.retried;
        task.retry = 0;
        return wait(`Set out the ${title}`);
      }
      // Every piece of it stands already: it was built, and its plan went when the last piece did.
      if (answer.code === PLAN_NOTHING) {
        w.shell = true;
        return wait(`The ${title} stands`);
      }
      if (answer.code === PLAN_COOLDOWN || answer.code === PLAN_BUSY) {
        this.asked.set(w, { seq: 0, tick });
        return wait(`Waiting to set out the ${title}`);
      }
      // This ground will not take it. He looks for other ground, unless a piece of it stands here already.
      if (!w.fr) site.works = site.works?.filter(x => x !== w);
      return blocked(`The plan for the ${title} was refused here`);
    }
    if (asked) {
      if (tick - asked.tick < (asked.seq ? ANSWER_TICKS : AGAIN_TICKS)) return wait(`Setting out the ${title}`);
      this.asked.delete(w);
    }
    const hammer = reg.index.get("core:template_hammer") ?? 0, inv = items.inv(me);
    if (!hammer) return blocked("This world has no template hammer");
    if (!inv.total(hammer)) return this.shop.piece(c, me, task, hammer);
    const far = Math.hypot(ents.x[c.ent]! - w.x, ents.z[c.ent]! - w.z);
    if (far > PLAN_SET_REACH - 6) return { kind: "go", x: w.x, y: world.hf.heightAt(w.x, w.z), z: w.z, reach: PLAN_SET_REACH - 12, pad: false, words: `Going to set out the ${title}` };
    if (!this.hold(c, me, hammer)) return blocked("I need a free place on the hotbar for the template hammer");
    // As a player's hammer sends it: the blueprint in parts, then the paste. A frame that stands is joined, so that the
    // plan names the pieces still missing from it.
    const bytes = d.bytes;
    for (let at = 0; at < bytes.length; at += PLAN_PART_BYTES) {
      const part = new BitWriter(PLAN_PART_BYTES + 16);
      part.varint(bytes.length);
      part.varint(at);
      part.blob(bytes.subarray(at, Math.min(bytes.length, at + PLAN_PART_BYTES)));
      if (plans.part(c, new BitReader(part.bytes())) !== RESULT_OK) return blocked(`I could not send the plan for the ${title}`);
    }
    const commit = makePlanCommit(), frame = w.fr ? world.structs.frames.get(w.fr) : undefined;
    if (frame) commit.fr = w.fr!;
    else [commit.ox, commit.oy, commit.oz, commit.yaw] = [w.ox, w.oy, w.oz, w.yaw];
    const seq = this.seq = this.seq % 60000 + 1, out = new BitWriter(64);
    writePlanCommit(out, commit);
    if (plans.commit(c, new BitReader(out.bytes()), seq) !== RESULT_OK) return blocked(`I could not set out the ${title}`);
    this.asked.set(w, { seq, tick });
    return wait(`Setting out the ${title}`);
  }

  /**
   * Puts one fitting on its floor. True once it stands, or stood already: a box of the kind where it goes is the fitting.
   * A store of his is added to the home's boxes.
   */
  fit(c: Client, me: EntityRecord, task: ProductionTask, site: HomeSite, frame: Frame, d: Drawn, f: Fitting, placed?: (pid: number) => void): ProductionStep | true {
    const { world, items, build, fixtures, progression } = this.ctx, { reg, structs, ents, hf } = world;
    const kind = reg.index.get("core:" + f.item) ?? 0, item = reg.pieceItem[kind] ?? 0;
    if (!kind || !item) return blocked(`This world has no ${f.item}`);
    const name = progression.made(item), at = fittingAt(reg, frame, d, f, kind);
    // The floors of the building under its place, lowest first: the storey it is for is that many up. And what of its
    // own kind stands at that place on any of them.
    const n = structs.query(at.x - 1, at.z - 1, at.x + 1, at.z + 1, this.found);
    const floors: { ref: number; y: number; pose: { x: number; y: number; z: number; yaw: number } }[] = [], same: { ref: number; y: number }[] = [];
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 65535;
      if ((reg.stationBase[t.kind[s]!] || t.kind[s]) === kind && Math.hypot(t.x[s]! - at.x, t.z[s]! - at.z) < 0.5) same.push({ ref, y: t.y[s]! - reg.halfY[kind]! });
      if (structs.frameAt(ref) !== frame.gid) continue;
      const pose = { x: 0, y: 0, z: 0, yaw: 0 };
      if (restPose(structs, reg, ref, kind, at.x, at.z, at.yaw, pose)) floors.push({ ref, y: pose.y / U - reg.halfY[kind]!, pose });
    }
    floors.sort((a, b) => a.y - b.y);
    // By height, not by count: a stairwell leaves a storey out of the floors under a place.
    const up = (floors[0]?.y ?? 0) + STOREY * f.level, floor = floors.find(fl => Math.abs(fl.y - up) < 1);
    if (!floor) return blocked(`No floor yet for ${name}`);
    // The same thing stands there already: after a save that lost his count, or set down by his player. It is the fitting.
    const there = same.find(o => Math.abs(o.y - floor.y) < 0.4);
    if (there) {
      const rec = fixtures.ensure(there.ref);
      if (placed && !world.trust.sameTribe(me.team, rec.team)) return blocked("The fitting belongs to another tribe");
      placed?.(rec.pid);
      return this.keep(site, f, rec.pid);
    }
    const ask = { structs, tables: reg, heightAt: (x: number, z: number) => hf.heightAt(x, z) };
    if (validateFree(ask, kind, floor.pose, NaN, NaN, NaN, this.verdict, frame) !== RESULT_OK) return blocked(`Something stands where ${name} goes`);
    if (!items.inv(me).total(item)) return this.shop.piece(c, me, task, item);
    const x = ents.x[c.ent]!, y = ents.y[c.ent]!, z = ents.z[c.ent]!, flat = Math.hypot(x - at.x, z - at.z);
    // From the middle of its ground floor every place on its lower storeys is within his reach.
    if (Math.hypot(flat, floor.y - y) > PLACE_REACH - 1.5) {
      // A distant camp can already have a roof. Let the walker finish outside
      // its walls as soon as the actual fitting is comfortably within reach.
      if (d.project.key === "field-camp" && flat > PLACE_REACH - 4)
        return { kind: "go", x: at.x, y: floor.y, z: at.z, reach: PLACE_REACH - 4, pad: false, words: `Going in range to place ${name}` };
      const mid = cellAt(reg, frame, d, d.project === FOUNDRY ? [1, 2] : d.ground[Math.floor(d.ground.length / 2)] ?? f.cell);
      const below = floors.filter(fl => fl.y < floor.y - 1).at(-1);
      // A place on the roof of a tower is not: he goes in, and up its stairs to the floor under it. Sent back to the middle
      // again and again, he paced there.
      if (y < mid.y + 1.5 && Math.hypot(x - mid.x, z - mid.z) > 2.5) return { kind: "go", x: mid.x, y: mid.y, z: mid.z, reach: 2, pad: false, words: `Going in to place ${name}` };
      if (!below || below.y < y + 1 && Math.hypot(x - at.x, z - at.z) < 2) return blocked(`The place for ${name} is out of reach`);
      return { kind: "go", x: at.x, y: below.y, z: at.z, reach: 1.5, pad: false, words: `Going up to place ${name}` };
    }
    // He does not set a box down on himself.
    if (flat < (f.item === "forge_industrial" ? 2.3 : 1.2) && Math.abs(floor.y - y) < 1.5) {
      if (f.item === "forge_industrial") return { kind: "go", ...cellAt(reg, frame, d, [1, 2]), reach: .5, pad: false, words: "Clearing the forge floor" };
      const mid = cellAt(reg, frame, d, f.cell), dx = mid.x - at.x, dz = mid.z - at.z, far = Math.hypot(dx, dz) || 1;
      return { kind: "go", x: at.x + dx / far * 2.2, y: floor.y, z: at.z + dz / far * 2.2, reach: 1, pad: false, words: `Stepping clear of ${name}` };
    }
    const w = new BitWriter(32);
    writeRest(w, reg.places[item]!.indexOf(kind), floor.ref, Math.round(at.x * U), Math.round(at.z * U), at.yaw, item);
    const code = build.place(c, new BitReader(w.bytes()));
    if (code === RESULT_RATE) return wait("Waiting for the next building turn");
    if (code === RESULT_BODY) return wait(`Someone is in the way of ${name}`);
    if (code !== RESULT_OK) return blocked(`I cannot place ${name} in the ${d.project.title.toLowerCase()}`);
    const pid = fixtures.ensure(build.last).pid;
    placed?.(pid);
    return this.keep(site, f, pid);
  }

  private keep(site: HomeSite, f: Fitting, pid: number): true {
    if (COLLECTION.fittings.includes(f)) {
      const w = site.works?.find(w => !w.done && w.key === COLLECTION.key);
      if (w) w.depot = pid;
    }
    if (f.store && !site.boxes.includes(pid)) site.boxes.push(pid);
    return true;
  }
}
