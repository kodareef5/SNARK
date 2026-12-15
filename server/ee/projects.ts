// What a finished home builds next. A project (shared/autopilot/projects.ts) is a layout and the things on its floors.
// He finds ground for it by his home, sets it down as a plan of his tribe's with the template hammer, as a player does,
// fills the plan as he fills one a player set down (Production.fillPlan), and puts its fittings on the floors.
//
// A plan is the game's own account of what is to stand: its judge says what each piece rests on and what is in its way,
// his player sees it as holograms, and a tribe mate with pieces in hand may fill it too. So he keeps no second model of
// the building: only where it is, and how far he has come with it (HomeSite.works).

import { PROJECTS, projectOf, type Fitting } from "../../shared/autopilot/projects.ts";
import { STRUCT_UNITS as U, TICK_RATE } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { writeRest } from "../../shared/net/place.ts";
import { PLAN_BUSY, PLAN_COOLDOWN, PLAN_NOTHING, PLAN_OK, makePlanCommit, writePlanCommit, type PlanCommit } from "../../shared/net/plan.ts";
import { BOX_SELF, RESULT_BODY, RESULT_OK, RESULT_RATE } from "../../shared/net/protocol.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { Frame } from "../../shared/world/lattice/frames.ts";
import { PLACE_REACH, makeVerdict, validateFree } from "../../shared/world/lattice/place.ts";
import { GID_UNMADE, PLAN_PART_BYTES, PLAN_SET_REACH, planGround } from "../../shared/world/plan.ts";
import { restPose } from "../../shared/world/snap.ts";
import { Found } from "../../shared/world/structures.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import type { Client } from "../game.ts";
import { placeFree } from "../place.ts";
import type { EntityRecord } from "../records.ts";
import { cellAt, draw, fittingAt, type Drawn } from "./blueprints.ts";
import { EE, type EeState } from "./ee.ts";
import type { HomeSite } from "./homestead.ts";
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
  done?: boolean;
}

const safe = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);

export function validWorks(value: unknown): value is Works[] {
  return Array.isArray(value) && value.length <= 32 && value.every((w: Works) => !!w && typeof w === "object" &&
    typeof w.key === "string" && w.key.length > 0 && w.key.length <= 24 && Number.isFinite(w.x) && Number.isFinite(w.z) &&
    [w.ox, w.oy, w.oz, w.yaw].every(safe) && safe(w.fit) && w.fit >= 0 &&
    [w.fr, w.plan].every(n => n === undefined || safe(n) && n > 0) && [w.shell, w.done].every(b => b === undefined || typeof b === "boolean"));
}

/** Metres from his home's middle that he looks for ground, nearest first, and the headings at each. */
const RINGS = [14, 18, 22, 26, 30], HEADINGS = 12;
/** Places he judges in one turn of looking. */
const LOOKS = 3;
/** Free ground a floor needs over it, as a body's width and height. */
const CLEAR_R = 1.3, CLEAR_H = 2.5;
/** The most the ground may fall across a building's floor, in metres. */
const SLOPE_MOST = 1.6;
/** Ticks he waits for the answer to a plan he set down, and before he sets down another after a refusal. */
const ANSWER_TICKS = 3 * TICK_RATE, AGAIN_TICKS = 12 * TICK_RATE;
/** Turns he gives a fitting the game refuses before he goes on to the next. */
const FIT_TRIES = 4;

const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });
const wait = (words: string): ProductionStep => ({ kind: "wait", words });

interface Search {
  key: string;
  at: number;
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
  private seq = 1;

  constructor(ctx: ProductionContext, shop: Production) {
    this.ctx = ctx;
    this.shop = shop;
  }

  private drawn(key: string): Drawn | undefined {
    const project = projectOf(key);
    return project && draw(this.ctx.world.reg, project);
  }

  /** The project under way at a home, or the next it has not built. */
  private current(site: HomeSite): { works?: Works; key: string } | undefined {
    const works = site.works?.find(w => !w.done && projectOf(w.key));
    if (works) return { works, key: works.key };
    const next = PROJECTS.find(p => !site.works?.some(w => w.key === p.key));
    return next && { key: next.key };
  }

  /** What is left of his project: its pieces and fittings still to stand. 0 with nothing to build. */
  left(st: EeState | undefined): number {
    const site = st?.site, now = site && this.current(site), d = now && this.drawn(now.key);
    if (!site || !now || !d) return 0;
    const w = now.works, plan = w?.plan ? this.ctx.plans.byId.get(w.plan) : undefined;
    const pieces = w?.shell ? 0 : plan ? plan.left : d.placed.n;
    return pieces + d.project.fittings.length - (w?.fit ?? 0);
  }

  /** The project he may work on now, for the planner: its name and what is left of it. */
  offer(st: EeState): { key: string; title: string; left: number } | undefined {
    const site = st.site, now = site?.fr && site.finished && !site.starter ? this.current(site) : undefined, d = now && this.drawn(now.key);
    if (!site || !now || !d) return;
    const left = this.left(st);
    return left > 0 ? { key: now.key, title: d.project.title, left } : undefined;
  }

  /** One step of his project: ground for it, its plan, its pieces, its fittings. */
  step(c: Client, me: EntityRecord, task: ProductionTask): ProductionStep {
    const { world } = this.ctx, st = me.part(EE), site = st?.site;
    if (!st || !site?.fr || c.ent < 0) return blocked("I need a home to build by");
    const now = this.current(site), d = now && this.drawn(now.key);
    if (!now || !d) return { kind: "done", words: "Nothing more to build" };
    let w = now.works;
    if (!w) {
      const ground = this.ground(c, me, site, d);
      if (ground === undefined) return wait(`Looking for ground for the ${d.project.title.toLowerCase()}`);
      if (!ground) return blocked(`No clear ground by home for the ${d.project.title.toLowerCase()}`);
      (site.works ??= []).push(w = { key: d.project.key, x: ground.x, z: ground.z, ox: ground.commit.ox, oy: ground.commit.oy, oz: ground.commit.oz, yaw: ground.commit.yaw, fit: 0 });
    }
    const title = d.project.title;
    if (!w.shell) {
      const plan = w.plan ? this.ctx.plans.byId.get(w.plan) : undefined;
      if (!plan) return this.lay(c, me, task, site, w, d);
      if (plan.fr) w.fr = plan.fr;
      const step = this.shop.fillPlan(c, me, task, plan);
      if (plan.fr) w.fr = plan.fr;
      if (step.kind !== "done") return step;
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
      if (step.kind !== "blocked") return step;
      // The game will not have this one: he does not stop the rest for it.
      const tries = (this.refused.get(w) ?? 0) + 1;
      this.refused.set(w, tries);
      if (tries < FIT_TRIES) return wait(step.words);
      w.fit++;
      this.refused.delete(w);
      return wait(`Leaving one place in the ${title.toLowerCase()} empty`);
    }
    w.done = true;
    return { kind: "done", words: `${title} finished` };
  }

  /**
   * Ground for a project by his home: the nearest place where every piece of it is judged fine, the floor is free of
   * trees, rocks and what is built, and the land is near level. Undefined while he looks, null where there is none.
   */
  private ground(c: Client, me: EntityRecord, site: HomeSite, d: Drawn): { x: number; z: number; commit: PlanCommit } | null | undefined {
    const { world, plans } = this.ctx, { hf, reg, claims } = world;
    let s = this.searches.get(site);
    if (!s || s.key !== d.project.key) this.searches.set(site, s = { key: d.project.key, at: 0 });
    for (let looks = 0; looks < LOOKS; s.at++) {
      const ring = RINGS[Math.floor(s.at / HEADINGS)];
      if (ring === undefined) return null;
      const a = (s.at % HEADINGS) * 2 * Math.PI / HEADINGS, x = site.x + Math.sin(a) * ring, z = site.z + Math.cos(a) * ring;
      if (!(x > 16 && z > 16 && x < hf.sizeX - 16 && z < hf.sizeZ - 16) || claims.enemyNear(me.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR)) continue;
      const commit = makePlanCommit();
      if (!planGround((gx, gz) => hf.heightAt(gx, gz), reg, reg.forms, d.placed, x, z, 0, 0, commit)) continue;
      looks++;
      const frame = new Frame(GID_UNMADE, commit.ox, commit.oy, commit.oz, commit.yaw, me.team);
      let low = Infinity, high = -Infinity, clear = true;
      for (const cell of d.ground) {
        const p = cellAt(reg, frame, d, cell), y = hf.heightAt(p.x, p.z);
        low = Math.min(low, y);
        high = Math.max(high, y);
        if (hf.waterTop(p.x, y, p.z) >= y || !placeFree(world, p.x, y, p.z, CLEAR_R, CLEAR_H)) clear = false;
      }
      if (!clear || high - low > SLOPE_MOST || plans.fits(me.team, d.placed, frame) !== d.placed.n) continue;
      s.at++;
      return { x, z, commit };
    }
  }

  /** Takes the template hammer in hand: from the hotbar, or out of the bag into a free place there. */
  private hold(c: Client, me: EntityRecord, hammer: number): boolean {
    const { items, move, select } = this.ctx, inv = items.inv(me);
    if (inv.hotbar < 0) return false;
    let at = -1;
    for (let s = inv.hotbar; s < inv.hotbar + HOTBAR_SLOTS && at < 0; s++) if (inv.item[s] === hammer) at = s;
    if (at < 0) {
      const from = inv.item.subarray(0, inv.bag).indexOf(hammer);
      let to = -1;
      for (let s = inv.hotbar; s < inv.hotbar + HOTBAR_SLOTS && to < 0; s++) if (!inv.item[s]) to = s;
      if (from < 0 || to < 0 || move(c, BOX_SELF, from, BOX_SELF, to, 0, hammer) !== RESULT_OK) return false;
      at = to;
    }
    if (me.held !== at - inv.hotbar) select(c, at - inv.hotbar);
    return me.held === at - inv.hotbar;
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
  private fit(c: Client, me: EntityRecord, task: ProductionTask, site: HomeSite, frame: Frame, d: Drawn, f: Fitting): ProductionStep | true {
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
      if (t.kind[s] === kind && Math.hypot(t.x[s]! - at.x, t.z[s]! - at.z) < 0.5) same.push({ ref, y: t.y[s]! - reg.halfY[kind]! });
      if (structs.frameAt(ref) !== frame.gid) continue;
      const pose = { x: 0, y: 0, z: 0, yaw: 0 };
      if (restPose(structs, reg, ref, kind, at.x, at.z, at.yaw, pose)) floors.push({ ref, y: pose.y / U - reg.halfY[kind]!, pose });
    }
    floors.sort((a, b) => a.y - b.y);
    const storeys = floors.filter((fl, i) => !i || fl.y - floors[i - 1]!.y > 1);
    const floor = storeys[f.level];
    if (!floor) return blocked(`No floor yet for ${name}`);
    // The same thing stands there already: after a save that lost his count, or set down by his player. It is the fitting.
    const there = same.find(o => Math.abs(o.y - floor.y) < 0.4);
    if (there) return this.keep(site, f, fixtures.ensure(there.ref).pid);
    const ask = { structs, tables: reg, heightAt: (x: number, z: number) => hf.heightAt(x, z) };
    if (validateFree(ask, kind, floor.pose, NaN, NaN, NaN, this.verdict, frame) !== RESULT_OK) return blocked(`Something stands where ${name} goes`);
    if (!items.inv(me).total(item)) return this.shop.piece(c, me, task, item);
    const x = ents.x[c.ent]!, y = ents.y[c.ent]!, z = ents.z[c.ent]!, flat = Math.hypot(x - at.x, z - at.z);
    // From the middle of its ground floor every place in it is within his reach.
    if (Math.hypot(flat, floor.y - y) > PLACE_REACH - 1.5) {
      const mid = cellAt(reg, frame, d, d.ground[Math.floor(d.ground.length / 2)] ?? f.cell);
      return { kind: "go", x: mid.x, y: mid.y, z: mid.z, reach: 2, pad: false, words: `Going in to place ${name}` };
    }
    // He does not set a box down on himself.
    if (flat < 1.2 && Math.abs(floor.y - y) < 1.5) {
      const mid = cellAt(reg, frame, d, f.cell), dx = mid.x - at.x, dz = mid.z - at.z, far = Math.hypot(dx, dz) || 1;
      return { kind: "go", x: at.x + dx / far * 2.2, y: floor.y, z: at.z + dz / far * 2.2, reach: 1, pad: false, words: `Stepping clear of ${name}` };
    }
    const w = new BitWriter(32);
    writeRest(w, reg.places[item]!.indexOf(kind), floor.ref, Math.round(at.x * U), Math.round(at.z * U), at.yaw, item);
    const code = build.place(c, new BitReader(w.bytes()));
    if (code === RESULT_RATE) return wait("Waiting for the next building turn");
    if (code === RESULT_BODY) return wait(`Someone is in the way of ${name}`);
    if (code !== RESULT_OK) return blocked(`I cannot place ${name} in the ${d.project.title.toLowerCase()}`);
    return this.keep(site, f, fixtures.ensure(build.last).pid);
  }

  private keep(site: HomeSite, f: Fitting, pid: number): true {
    if (f.store && !site.boxes.includes(pid)) site.boxes.push(pid);
    return true;
  }
}
