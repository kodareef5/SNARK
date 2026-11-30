// Work a survivor can choose from its own senses between the Director's orders.
import type { Belief } from "./belief.ts";
import { KIT } from "./kit.ts";
import { holding, ROLES } from "./know.ts";
import type { Runtime } from "./runtime.ts";
import { wildlifeOpportunity } from "./wildlife.ts";

interface Job {
  skill: string;
  args: Record<string, unknown>;
  again: number;
}

const directions = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];

export class SurvivorWork {
  private due = new Map<string, number>();
  private next = 0;
  private nextVitals = 0;
  private freeSince: number | null = null;
  private trips = 0;

  step(rt: Runtime): void {
    const b = rt.belief;
    if (!b.self?.alive || !b.inventory || b.now < this.next) return;
    this.next = b.now + 2000;
    if (b.now >= this.nextVitals) {
      rt.trace.record("survivor", { pos: b.pos, vitals: b.self.vitals, level: b.self.level, doing: rt.current?.skill ?? null, alongside: rt.sideTasks.map((t) => t.skill) });
      this.nextVitals = b.now + 60_000;
    }
    const body = rt.current;
    const busy = body && body.by !== "idle";
    if (busy || rt.waiting.length) this.freeSince = null;
    else this.freeSince ??= b.now;

    if (this.freeSince !== null && b.now - this.freeSince >= 8000) {
      const job = this.bodyJob(rt);
      if (job) {
        this.start(rt, job);
        this.freeSince = null;
      }
    }
    if (rt.sideTasks.length) return;
    const side = this.sideJob(rt);
    if (side) this.start(rt, side);
  }

  private ready(b: Belief, skill: string): boolean {
    return b.now >= (this.due.get(skill) ?? 0);
  }

  private start(rt: Runtime, job: Job): void {
    this.due.set(job.skill, rt.belief.now + job.again);
    rt.start(job.skill, job.args, "self");
  }

  private bodyJob(rt: Runtime): Job | null {
    const b = rt.belief;
    const weight = b.weightFraction();
    const stores = b.find((t) => t.kind === "container" && t.type !== "bag" && t.type !== "corpse" && t.disposition === "own" && b.distance(t.pos) < 100);
    const immobile = b.self?.status.includes("overloaded");
    if (weight > 0.65 && stores[0] && (!immobile || b.distance(stores[0].pos) < 3) && this.ready(b, "stash")) {
      return { skill: "stash", args: { to: stores[0].id, kinds: ["resource", "structure"] }, again: 30_000 };
    }

    if (immobile && this.ready(b, "unload")) return { skill: "unload", args: {}, again: 30_000 };

    const door = b.find((t) => t.kind === "structure" && t.disposition === "own" && t.type.includes("door") && b.distance(t.pos) < 20)[0];
    if (door && !stores.length && this.ready(b, "build") && b.inventory!.craftable.some((r) => r.item === "piece_storage_box" && r.can > 0)) {
      const layout = { extra: [{ form: "thing", item: "storage_box", cell: [0, 0], level: 0, spot: "w" }] };
      return { skill: "build", args: { base: door.base ?? door.id, layout }, again: 180_000 };
    }

    const food = holding((i) => b.count(i), "berries");
    if (food < 10 && b.find((t) => t.type === "bush" && b.distance(t.pos) < 60).length && this.ready(b, "harvest")) {
      return { skill: "harvest", args: { kind: "bush", until: { fiber: b.count("fiber") + 1 } }, again: 60_000 };
    }

    const gear = KIT.some(({ role, count }) => holding((i) => b.count(i), role) < count &&
      b.inventory!.craftable.some((r) => ROLES[role].includes(r.item) && !r.level));
    if (gear && this.ready(b, "kit")) return { skill: "kit", args: {}, again: 120_000 };

    const wildlife = wildlifeOpportunity(b);
    if (wildlife && this.ready(b, wildlife.skill)) return { ...wildlife, again: 60_000 };

    const items = { wood: 24, thatch: 24, fiber: 18 };
    if (weight < 0.65 && Object.entries(items).some(([i, n]) => b.count(i) < n) && this.ready(b, "gather")) {
      return { skill: "gather", args: { items }, again: 60_000 };
    }
    if (this.ready(b, "explore")) {
      const bearing = (rt.name.length + this.trips++ * 3) % directions.length;
      return { skill: "explore", args: { toward: directions[bearing], distance: 65 }, again: 15_000 };
    }
    return null;
  }

  private sideJob(rt: Runtime): Job | null {
    const b = rt.belief, s = b.self!, inv = b.inventory!;
    if ((s.stat_points ?? 0) > 0 && b.levelStats.length && this.ready(b, "level_up")) {
      const stats = ["weight", "health", "stamina"].filter((stat) => b.levelStats.includes(stat));
      const spent = Math.max(0, (s.level ?? 1) - 1 - s.stat_points!);
      const stat = stats.length ? stats[spent % stats.length] : b.levelStats[0];
      return { skill: "level_up", args: { stat }, again: 8000 };
    }

    const job = rt.current?.skill;
    if (job && ["walk_to", "travel", "explore", "harvest", "follow", "escort"].includes(job) && !inv.crafting.length && this.ready(b, "craft")) {
      const vessel = ["waterskin", "water_jar", "canteen"].some((item) => b.count(item) > 0);
      if (!vessel && inv.craftable.some((r) => r.item === "waterskin" && r.can > 0 && !r.at)) {
        return { skill: "craft", args: { item: "waterskin", count: 1 }, again: 8000 };
      }
      for (const { role, count } of KIT) {
        const want = count - holding((i) => b.count(i), role);
        const recipe = inv.craftable.find((r) => ROLES[role].includes(r.item) && !r.level && !r.at && r.can > 0);
        if (want > 0 && recipe) return { skill: "craft", args: { item: recipe.item, count: Math.min(want, recipe.can) }, again: 8000 };
      }
      const game = b.find((t) => t.tags?.includes("prey") === true && !!t.tame_food?.some((i) => b.count(i) > 1) && b.age(t.seen) < 3000);
      if (game.length && !b.count("club") && !b.count("arrow_tranq") && inv.craftable.some((r) => r.item === "club" && r.can > 0 && !r.at)) {
        return { skill: "craft", args: { item: "club", count: 1 }, again: 8000 };
      }
    }

    if (s.team?.name && this.ready(b, "pin")) {
      const trees = b.find((t) => t.type === "tree" && b.age(t.seen) < 5000 && b.distance(t.pos) < 35);
      const tree = trees[0];
      if (trees.length >= 3 && tree && !b.marks.some((m) => m.kind === "resource" && Math.hypot(m.x - tree.pos[0], m.z - tree.pos[2]) < 100)) {
        return { skill: "pin", args: { kind: "resource", label: "Wood grove", x: tree.pos[0], z: tree.pos[2] }, again: 120_000 };
      }
    }
    return null;
  }
}
