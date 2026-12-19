// A current lead owns the outing. Only the player can start a patrol or a pack-up.
import { TICK_RATE } from "../../shared/coords.ts";
import { fitBytes } from "../../shared/net/codec.ts";
import { EE_WHY_BYTES, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { ACT_REACH } from "../../shared/world/upkeep.ts";
import type { Client } from "../game.ts";
import type { Pin } from "../pins.ts";
import type { EeState } from "./ee.ts";
import type { ProductionStep } from "./production.ts";
import type { AfterDeath } from "./recovery.ts";
import type { Salvage, SalvagePlan } from "./salvage.ts";

export interface Outing {
  street?: boolean;
  collection?: "requested" | "new";
  destination?: { x: number; z: number };
  /** For a drop trip of a home that waits on chitin: the chitin the drop it goes to is known to hold, one with another. */
  chitin?: number;
  label: string;
  step(): ProductionStep;
  arrived?(): void;
  failed?(why: string): boolean;
  check?(): boolean;
  cancel?(): void;
  walk?: boolean;
  flyer?: boolean;
}

type Context = Pick<AfterDeath, "world" | "records" | "ee">;
const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });

export class Outings {
  private token = 0;
  private readonly plans = new WeakMap<Client, { token: number; until: number; plan: SalvagePlan; owner: number }>();

  private readonly ctx: Context;
  private readonly salvage: Salvage;

  constructor(ctx: Context, salvage: Salvage) {
    this.ctx = ctx;
    this.salvage = salvage;
  }

  preview(c: Client, st: EeState, interior = false): void {
    const token = ++this.token, { world, ee } = this.ctx;
    this.plans.delete(c);
    const plan = !interior ? this.salvage.preview(c) : st.site?.progressive
      ? this.salvage.interior(c, st.site, ee.work!.production.homestead.surplus(c, st.site))
      : "Stand in a house built by autopilot";
    if (typeof plan === "string") st.packup = { token, interior, count: 0, x: 0, z: 0, error: fitBytes(plan, EE_WHY_BYTES) };
    else {
      const { x, z, count } = plan;
      st.packup = { token, interior, x, z, count };
      this.plans.set(c, { token, until: world.tick + 30 * TICK_RATE, plan, owner: c.pid });
    }
    ee.touch(c);
  }

  pack(c: Client, st: EeState, token: number, interior = false): Outing | string {
    const p = this.plans.get(c), { world, ee, records } = this.ctx;
    const stale = "Review the nearby base again";
    if (!p || p.owner !== c.pid || p.token !== token || st.packup?.token !== token) return stale;
    if (!!p.plan.interior !== interior || !!st.packup.interior !== interior) return stale;
    this.plans.delete(c);
    delete st.packup;
    ee.touch(c);
    const { plan } = p, { ents } = world;
    if (p.until < world.tick || c.state !== SESSION_ALIVE || c.ent < 0 ||
      Math.hypot(ents.x[c.ent]! - plan.x, ents.z[c.ent]! - plan.z) > ACT_REACH) return stale;
    const home = st.site?.fr === plan.fr;
    const stores = new Set(plan.rows.filter(row => row.pid).map(row => row.pid));
    return {
      label: interior ? "Clearing old partitions" : "Packing the base", walk: true,
      step: () => {
        const step = this.salvage.step(c, plan);
        if (interior) {
          if (step.kind === "done" || step.progress) ee.touch(c);
          return step;
        }
        if (step.kind === "done" || step.progress) {
          st.boxes = st.boxes.filter(pid => !stores.has(pid) || records.byPid.has(pid));
          if (stores.has(st.home) && !records.byPid.has(st.home)) st.home = 0;
          if (home) {
            delete st.paused;
            if (step.kind === "done") {
              delete st.site;
              delete st.anchored;
              delete st.stage;
            }
          }
          ee.touch(c);
        }
        return step;
      },
    };
  }

  patrol(c: Client, ids: number[], pin: (id: number) => Pin | null): Outing | string {
    if (ids.some(id => !pin(id))) return "Choose pins you can still use";
    let at = 0, skipped = 0, loops = 0;
    const advance = () => {
      if (++at >= ids.length) { at = 0; loops++; }
    };
    const skip = () => { advance(); return ++skipped < ids.length; };
    return {
      label: "Patrolling",
      step: () => {
        const p = pin(ids[at]!);
        if (!p) return blocked("A patrol pin is gone or private");
        if (!this.ctx.ee.safeTrip(c, p.x, p.z, false)) {
          return skip() ? { kind: "wait", words: "Skipping unsafe pin" } : blocked("No safe patrol leg");
        }
        return { kind: "go", x: p.x, y: NaN, z: p.z, reach: 1.5,
          words: `Patrol ${at + 1}/${ids.length} · lap ${loops + 1} · ${p.label || p.id}` };
      },
      arrived: () => { skipped = 0; advance(); },
      failed: skip,
      check: () => !!pin(ids[at]!),
    };
  }
}
