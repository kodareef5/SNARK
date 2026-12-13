import { RECOVER } from "../shared/autopilot/worker.ts";
import type { Belief } from "./belief.ts";
import type { Run } from "./body.ts";
import { DEEP, SHALLOW } from "./nav.ts";
import type { Action, Slot, Vec3 } from "./protocol.ts";
import { dangerCosts, harvest, lighten, type SkillContext, type SkillResult } from "./skills.ts";

const { food: FED, water: HYDRATED } = RECOVER;
const FOOD = ["meat_cooked", "cooked_meat", "jerky", "berry", "berries"];
const VESSELS = ["waterskin", "water_jar", "canteen"];
const BULK = ["stone", "wood", "thatch", "fiber", "flint"];

export function foodSlot(b: Belief): Slot | undefined {
  for (const item of FOOD) {
    const slot = b.inventory?.slots.find((s) => s.item === item);
    if (slot) return slot;
  }
  return undefined;
}

function* consume(ctx: SkillContext, action: Action, stat: "food" | "water", why: string): Run<boolean> {
  const b = ctx.belief, was = b.self?.vitals[stat]?.[0];
  if (was === undefined) return false;
  const [outcome] = yield* ctx.body.settle(ctx.body.act([action], why), 12_000);
  if (outcome?.status !== "completed") return false;
  const increased = () => (b.self?.vitals[stat]?.[0] ?? 0) > was + 0.05;
  yield { until: increased, ms: 1500 };
  return increased();
}

export function* eat(ctx: SkillContext): Run<SkillResult> {
  const b = ctx.belief;
  let eaten = 0;
  while (b.vital("food") < FED) {
    const slot = foodSlot(b);
    if (!slot || !(yield* consume(ctx, { control: "items", op: "consume", slot: slot.slot }, "food", `eat ${slot.item}`))) break;
    eaten++;
  }
  const food = Math.round(100 * b.vital("food"));
  if (food < FED * 100) return { status: "blocked", summary: `food is ${food}% after eating ${eaten}; gather edible berries`, data: { reason: "food", eaten } };
  return { status: "done", summary: `food is ${food}% after eating ${eaten}`, data: { eaten } };
}

export function* forage(ctx: SkillContext): Run<SkillResult> {
  const b = ctx.belief;
  const food = b.self?.vitals.food;
  if (!food) return { status: "blocked", summary: "I cannot see my food gauge" };
  const loaded = () => b.weightFraction() > 0.95 || !!b.self?.status.includes("overloaded");
  if (loaded()) yield* lighten(ctx, (item) => BULK.includes(item) ? b.count(item) : 0, loaded);
  const count = Math.max(1, Math.ceil((FED * food[1] - food[0]) / 1.5));
  const goal = Number(ctx.progress.foodNeeded ??= count);
  // The meal can consume picked berries before they appear in the next inventory observation.
  const enough = () => {
    const gained = ctx.progress.gained as Record<string, number> | undefined;
    return b.vital("food") >= FED || (gained?.berry ?? 0) + (gained?.berries ?? 0) >= goal;
  };
  // Two minutes at most: a survivor that cannot reach a bush must not hold the body for longer.
  const start = b.now;
  const r = yield* harvest(ctx, { kind: "bush", radius: 80, until: { berry: goal } }, () => enough() || b.now - start > 120_000);
  return b.now - start > 120_000 && !enough() ? { status: "blocked", summary: "I could not reach berries in two minutes", data: { reason: "reach" } } : r;
}

function nearestWater(b: Belief, tried: Vec3[]): Vec3 | null {
  const nav = b.nav;
  let nearest: Vec3 | null = null, shortest = Infinity;
  for (let i = 0; i < nav.kind.length; i++) {
    if (nav.kind[i] !== SHALLOW && nav.kind[i] !== DEEP) continue;
    const point = nav.centre(i);
    const distance = b.distance(point);
    if (distance >= shortest || nav.bumped.has(i) || tried.some((p) => Math.hypot(p[0] - point[0], p[2] - point[2]) < 12)) continue;
    nearest = point;
    shortest = distance;
  }
  return nearest;
}

export function waterNearby(b: Belief): boolean {
  if (b.self?.on === "water" || b.inventory?.slots.some(s => VESSELS.includes(s.item) && (s.uses?.[0] ?? 0) > 0)) return true;
  const water = nearestWater(b, []);
  return !!water && b.distance(water) <= 64;
}

export function* drink(ctx: SkillContext, args: Record<string, unknown> = {}): Run<SkillResult> {
  const b = ctx.belief, wet = () => b.self?.on === "water";
  const vessels = () => (b.inventory?.slots ?? []).filter((s) => VESSELS.includes(s.item));
  if (!wet() && b.vital("water") < HYDRATED) {
    for (const vessel of vessels()) {
      if ((vessel.uses?.[0] ?? 0) > 0) yield* consume(ctx, { control: "items", op: "consume", slot: vessel.slot }, "water", `drink from ${vessel.item}`);
      if (b.vital("water") >= HYDRATED) break;
    }
  }
  if (b.vital("water") >= HYDRATED) return { status: "done", summary: "I have enough water" };
  if (b.self?.mount) return { status: "blocked", summary: "I need to land and get off my ride to drink", data: { reason: "mounted" } };
  if (!wet() && b.self?.status.includes("overloaded")) {
    yield* lighten(ctx, (item) => BULK.includes(item) ? b.count(item) : 0, () => !!b.self?.status.includes("overloaded"));
    if (b.self?.status.includes("overloaded")) return { status: "blocked", summary: "I need to unload before I can reach water", data: { reason: "weight" } };
  }
  const tried: Vec3[] = [];
  let bank: Vec3 | null = null;
  for (let i = 0; !wet() && i < 4; i++) {
    let water = nearestWater(b, tried);
    if (!water && i === 0) {
      yield* ctx.body.readWiderMap();
      water = nearestWater(b, tried);
    }
    if (!water || (args.nearby && b.distance(water) > 64)) break;
    tried.push(water);
    const target = water;
    ctx.note(`going to water on the map at ${Math.round(target[0])}, ${Math.round(target[2])} (${Math.round(b.distance(target))} m)`);
    yield* ctx.body.goTo(() => target, 0.8, { dangers: () => dangerCosts(b), until: () => {
      if (wet()) return true;
      bank = b.pos;
      return false;
    } });
  }
  if (!wet()) return { status: "blocked", summary: "I could not reach water on the map; explore new ground or bring a filled vessel", data: { reason: "water" } };
  const self = b.self!;
  const drankAt = [b.pos[0], b.pos[2]];
  let sips = 0;
  while (b.vital("water") < HYDRATED && wet()) {
    if (!(yield* consume(ctx, { control: "interact", target: self.id, verb: "drink" }, "water", "drink from the water"))) break;
    sips++;
  }
  if (b.vital("water") < HYDRATED) return { status: "blocked", summary: `water at ${Math.round(b.vital("water") * 100)}% after ${sips} drinks`, data: { reason: "water", sips } };
  for (const vessel of vessels()) {
    if (vessel.uses && vessel.uses[0] < vessel.uses[1]) yield* ctx.body.perform({ control: "items", op: "consume", slot: vessel.slot }, `fill ${vessel.item}`, 2000);
  }
  if (bank) yield* ctx.body.goTo(() => bank, 0.4, { until: () => !wet() });
  return { status: "done", summary: `water is ${Math.round(b.vital("water") * 100)}% after ${sips} drinks`, data: { sips, at: drankAt } };
}
