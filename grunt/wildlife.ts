import type { Belief, Remembered } from "./belief.ts";
import type { Run } from "./body.ts";
import { ROLES } from "./know.ts";
import type { Outcome } from "./protocol.ts";
import type { SkillContext, SkillResult } from "./skills.ts";

const out = (animal: Remembered) => animal.tags?.includes("knocked out");
const carcass = (animal: Remembered) => animal.kind === "item" && animal.tags?.includes("carcass");
const prey = (animal: Remembered) => animal.kind === "creature" && animal.disposition === "neutral" && !!animal.tags?.includes("prey") && !animal.tags.includes("flyer");
const blade = (b: Belief) => [...ROLES.hatchet, ...ROLES.pick].find((item) => b.count(item));
const bow = (b: Belief) => ROLES.bow.find((item) => b.count(item));
const foodFor = (b: Belief, animal: Remembered) => animal.tame_food?.find((food) => b.count(food) > 1);

function knockoutKit(b: Belief): { weapon: string; ammo?: string } | null {
  const ranged = bow(b);
  if (ranged && b.count("arrow_tranq")) return { weapon: ranged, ammo: "arrow_tranq" };
  return b.count("club") ? { weapon: "club" } : null;
}

function readyToFeed(b: Belief, animal: Remembered): boolean {
  if (!animal.tame_food?.length || animal.disposition === "own" || !foodFor(b, animal)) return false;
  if (!out(animal)) return !!knockoutKit(b);
  const stock = b.stores.get(animal.id);
  return !stock?.slots.some((s) => animal.tame_food!.includes(s.item) && s.count > 0);
}

function nearby(b: Belief): Remembered[] {
  return b.find((t) => b.age(t.seen) < 3000 && b.distance(t.pos) <= 40 && !t.tags?.includes("carried") && !!(carcass(t) || t.tame_food || prey(t)));
}

export function wildlifeOpportunity(b: Belief): { skill: "hunt" | "tame"; args: { target: string } } | null {
  if (!b.self?.alive || b.self.mount || b.weightFraction() >= 0.85 || b.vital("health") < 0.65 || b.vital("food") < 0.35 || b.vital("water") < 0.4 || !b.assists?.kinds.includes("attack")) return null;
  const animals = nearby(b);
  const reachable = (t: Remembered) => !!b.nav.route(b.pos, t.pos);
  const body = blade(b) && animals.find((t) => carcass(t) && reachable(t));
  if (body) return { skill: "hunt", args: { target: body.id } };
  const tame = animals.find((t) => (out(t) || prey(t)) && readyToFeed(b, t) && reachable(t));
  if (tame) return { skill: "tame", args: { target: tame.id } };
  const game = blade(b) && animals.find((t) => prey(t) && !out(t) && reachable(t));
  return game ? { skill: "hunt", args: { target: game.id } } : null;
}

const blocked = (summary: string): SkillResult => ({ status: "blocked", summary });
const reason = (o?: Outcome) => String(o?.detail?.reason ?? o?.by ?? o?.code ?? "no answer from the game");

export function* tame(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const animal = typeof args.target === "string" ? b.things.get(args.target) : nearby(b).find((t) => (out(t) || prey(t)) && readyToFeed(b, t));
  if (!animal || !animal.tame_food?.length || b.age(animal.seen) >= 3000 || animal.tags?.includes("carried")) return blocked("Look for a wild creature whose taming diet is known.");
  const food = foodFor(b, animal);
  if (!food) return blocked(`Gather some ${animal.tame_food.join(" or ")} for the ${animal.type}, with one left for yourself.`);
  if (!out(animal)) {
    const kit = knockoutKit(b);
    if (!kit || b.self?.mount) return blocked("Bring a club or tranquilizer arrows and a bow, and tame on foot.");
    const [hit] = yield* ctx.body.settle(ctx.body.act([{ control: "assist", kind: "attack", target: animal.id, ...kit, until: { knocked_out: true } }], `knock out ${animal.type}`), 65000);
    if (hit?.detail?.result !== "knocked_out") return blocked(`The game did not confirm a knockout of ${animal.type}: ${hit?.detail?.result ?? reason(hit)}.`);
  }
  const slot = b.slotOf(food);
  if (slot === null || b.count(food) < 2) return blocked(`I need more ${food} to feed the ${animal.type}.`);
  const [fed] = yield* ctx.body.settle(ctx.body.act([{ control: "items", op: "feed", target: animal.id, slot, count: Math.min(50, b.count(food) - 1) }], `feed ${animal.type}`), 65000);
  const gave = Number(fed?.detail?.gave ?? 0);
  if (fed?.status !== "completed" || gave <= 0) return blocked(`I could not give ${animal.type} its food: ${reason(fed)}.`);
  const tamed = b.things.get(animal.id)?.disposition === "own" || (fed.detail?.creature as { yours?: boolean } | undefined)?.yours === true;
  return { status: "done", summary: tamed ? `The ${animal.type} belongs to the tribe.` : `I put ${gave} ${food} in ${animal.type} ${animal.id}. It eats while I work nearby; check ownership later.`, data: { target: animal.id, gave, food, tamed } };
}

export function* hunt(ctx: SkillContext, args: Record<string, unknown>): Run<SkillResult> {
  const b = ctx.belief;
  const animal = typeof args.target === "string" ? b.things.get(args.target) : nearby(b).find((t) => carcass(t) || (prey(t) && !out(t)));
  if (!animal || b.age(animal.seen) >= 3000 || !(carcass(animal) || (prey(animal) && !out(animal) && !animal.tags?.includes("carried")))) return blocked("Look for wild prey or a fresh animal carcass.");
  const tool = blade(b);
  if (!tool || b.self?.mount) return blocked("Bring a hatchet or pick and hunt on foot.");
  let body = animal;
  if (!carcass(animal)) {
    const ranged = bow(b), ammo = ROLES.arrow.find((item) => b.count(item));
    const [hit] = yield* ctx.body.settle(ctx.body.act([{ control: "assist", kind: "attack", target: animal.id, ...(ranged && ammo ? { weapon: ranged, ammo } : { weapon: tool }) }], `hunt ${animal.type}`), 65000);
    const find = () => nearby(b).find((t) => carcass(t) && t.type === `dead ${animal.type}`);
    yield { until: () => !!find(), ms: 1500 };
    const found = find();
    if (!found) return blocked(`No ${animal.type} carcass in sight after the hunt (${hit?.detail?.result ?? reason(hit)}).`);
    body = found;
  }
  const [take] = yield* ctx.body.settle(ctx.body.act([{ control: "assist", kind: "attack", target: body.id, weapon: tool, until: { item: "hide", count: 10 } }], `harvest ${body.type}`), 65000);
  const gained = take?.detail?.gained as Record<string, number> | undefined;
  const haul = Object.entries(gained ?? {}).filter(([, n]) => n > 0);
  return haul.length ? { status: "done", summary: `Harvested ${haul.map(([item, n]) => `${n} ${item}`).join(", ")} from ${body.type}.`, data: { target: body.id, gained } } : blocked(`I got nothing from ${body.type}: ${reason(take)}.`);
}
