// The rules judge. It works without a model.
//
// - `candidates` lists goals worth starting now, with scores.
// - `chance` returns a hunt or tame step when prey is in reach and the survivor is ready.
// - `sideWork` returns a side step: spend a stat point, craft the loadout, pin an ore source.
// - The worker picks a candidate through the decision point "goal.next" (grunt/policy.ts).
// - Goals the Director sets run before these.

import { nextStage } from "../shared/autopilot/worker.ts";
import { HOME_STAGES } from "./blueprints.ts";
import type { Belief } from "./belief.ts";
import { type Items, keyOf, met, type Step, type View, type Want } from "./goals.ts";
import { holding, KIT, LADDER, PAR, PIN_WORTHY, ROLES, STAT_PLAN } from "./know.ts";
import type { Craftable } from "./protocol.ts";
import { wildlifeOpportunity } from "./wildlife.ts";

export interface Candidate {
  key: string;
  want: Want;
  why: string;
  /** When this goal is the right one, for Jev: a policy in plain words. */
  when: string;
  /** 0 (lowest) to 1 (highest). */
  score: number;
}

/** When each base rung is the right goal, for Jev. Keyed by the ladder's key. */
const RUNG_WHEN: Record<string, string> = {
  tools: "Make a pick and a hatchet. Right when has_tools is false.",
  "first storage": "Build a box on the first foundation when tools are ready and there is no home.",
  "a bed": "Build a bed, the place to wake after dying. Right when next_base_step is a bed.",
  "the forge": "Build a refining forge. Right when next_base_step is the forge.",
  "the smithy": "Build a smithy. Right when next_base_step is the smithy.",
};

/** Radii in metres for clearing around home, smallest first. */
const RINGS = [30, 45, 60, 90];

/** Goals worth starting now, best first: tribe pins, the next base structure, low stores, clearing around home. */
export function candidates(v: View): Candidate[] {
  const b = v.b, out: Candidate[] = [];
  const add = (want: Want, why: string, score: number, when: string) => void (met(want, v) || out.push({ key: keyOf(want), want, why, score, when }));
  // Tribe pins: go or meet means go there, resource means gather there.
  for (const m of b.marks) {
    if (m.mine) continue;
    if (m.kind === "meet" || m.kind === "go") add({ kind: "at", x: m.x, z: m.z, reach: 6 }, `tribe ${m.kind} pin${m.label ? ` "${m.label}"` : ""}`, 0.9, `Go to the place a tribe mate pinned${m.label ? ` ("${m.label}")` : ""}. Right when a tribe mate pinned it recently and nothing urgent is going on.`);
    if (m.kind === "resource") add({ kind: "cleared", x: m.x, z: m.z, radius: 25 }, `tribe resource pin${m.label ? ` "${m.label}"` : ""}`, 0.6, `Gather at a place a tribe mate marked as a resource${m.label ? ` ("${m.label}")` : ""}. Right when the tribe needs what is there.`);
  }
  // Rungs whose pieces unlock above the survivor's level are left out until it gets there.
  const locked = (r: (typeof LADDER)[number]) => {
    const item = r.tier ? `piece_foundation_${r.tier}` : r.built ? `piece_${r.built}` : null;
    const recipe = item ? (b.inventory?.craftable.find((x) => x.item === item) ?? b.inventory?.craftable.find((x) => x.item === r.built)) : undefined;
    return !!recipe?.level;
  };
  const complete = (name: string) => {
    const site = v.sites[name];
    return !!site?.base && !!site.pieces && (site.built ?? 0) >= site.pieces;
  };
  const stageName = nextStage(complete("home_6x6") ? "metal" : complete("home_5x5") ? "stone" : complete("home_3x3") ? "wood" : undefined,
    { expand: true, upgrade: !!b.building?.upgrade, vault: complete("vault_room"), compound: complete("perimeter") });
  const afterStore = { wood: "home_3x3", stone: "home_5x5", metal: "home_6x6", vault: "vault_room", compound: "perimeter" };
  LADDER.forEach((r, i) => {
    const rung = r.built === "first_store" && b.building?.upgrade && b.building.tiers.thatch ? { ...r, tier: "thatch" } : r;
    const stage = HOME_STAGES.indexOf(rung.built ?? "");
    if (stage > 0 && (!complete("first_store") || !stageName || rung.built !== afterStore[stageName])) return;
    const want: Want = rung.have ? { kind: "have", items: rung.have } : { kind: "built", what: rung.built!, ...(rung.tier ? { tier: rung.tier } : {}) };
    if (locked(rung)) return;
    add(want, `next base step: ${rung.key}`, 0.8 - i * 0.03, RUNG_WHEN[rung.key] ?? `Work toward ${rung.key}. Right when it is the next thing the base lacks.`);
  });
  const [hx, hz] = v.home ?? [b.pos[0], b.pos[2]];
  if (v.mem.stores(hx, hz).length) {
    // Always the whole list, so the goal keeps one key while counts change.
    add({ kind: "stock", items: { ...PAR } }, "tribe stores are below target", 0.5, "Fill the tribe's boxes with wood, stone, thatch, fiber and flint. Right when next_base_step is none and stores_low is not none.");
  }
  // Clearing fills the bag fast: only with a store to put the load in.
  for (const radius of v.mem.stores(hx, hz).length ? RINGS : []) {
    const want: Want = { kind: "cleared", x: Math.round(hx), z: Math.round(hz), radius };
    if (v.mem.near("note", want.x, want.z, 1, `cleared ${radius}`)) continue;
    add(want, `clear and collect ${radius} m around ${v.home ? "home" : "here"}`, 0.3, "Harvest every tree, rock and bush around home. Right when next_base_step is none and stores_low is none.");
    break;
  }
  return out.sort((p, q) => q.score - p.score);
}

/** A hunt or tame step for prey in reach, when wildlife.ts says the survivor is ready. */
export function chance(v: View): Step | null {
  const found = wildlifeOpportunity(v.b);
  if (!found) return null;
  const target = found.args.target, type = v.b.things.get(target)?.type ?? "animal";
  // Banned by animal type, so a failed hunt is not retried on the next animal of the same kind.
  const sig = `${found.skill}:${type}`;
  if (v.barred(sig)) return null;
  return { skill: found.skill, args: found.args, lane: "body", sig, why: `${found.skill} the ${type} nearby`, left: (u) => (u.b.things.get(target) && u.b.things.get(target)!.disposition !== "own" ? 1 : 0), risky: true };
}

/** True if the bag can make the recipe n times without using reserved items. */
const spare = (b: Belief, r: Craftable, n: number, reserved: Items) => r.can >= n && !r.at && !r.level && Object.entries(r.needs).every(([i, k]) => b.count(i) - k * n >= (reserved[i] ?? 0));

/** A side step that does not need the body: spend a stat point, craft the loadout, pin an ore source. */
export function sideWork(v: View): Step | null {
  const b = v.b, s = b.self, inv = b.inventory;
  if (!s || !inv) return null;
  const open = (step: Step) => (v.barred(step.sig) ? null : step);
  if ((s.stat_points ?? 0) > 0 && b.levelStats.length) {
    // Early, carrying is the limit: weight alone. Then mostly weight, with health and stamina.
    const cycle = STAT_PLAN.then.filter((stat) => b.levelStats.includes(stat));
    const spent = Math.max(0, (s.level ?? 1) - 1 - s.stat_points!);
    const early = (s.vitals.weight?.[1] ?? Infinity) < STAT_PLAN.weightFirst && b.levelStats.includes("weight");
    const stat = early ? "weight" : cycle.length ? cycle[spent % cycle.length]! : b.levelStats[0]!;
    const had = s.stat_points!;
    const step = open({ skill: "level_up", args: { stat }, lane: "side", sig: "side:level_up", why: `spend a stat point on ${stat}`, left: (u) => ((u.b.self?.stat_points ?? 0) < had ? 0 : 1) });
    if (step) return step;
  }
  if (!inv.crafting.length) {
    const make = (item: string, n: number): Step | null => {
      const had = b.count(item);
      return open({ skill: "craft", args: { item, count: n }, lane: "side", sig: `side:craft:${item}`, why: `make ${n} ${item}`, left: (u) => (u.b.count(item) > had || u.b.inventory?.crafting.some((c) => c.item === item) ? 0 : 1) });
    };
    const skin = inv.craftable.find((r) => r.item === "waterskin");
    if (skin && !["waterskin", "water_jar", "canteen"].some((i) => b.count(i) > 0) && spare(b, skin, 1, v.reserved)) {
      const step = make("waterskin", 1);
      if (step) return step;
    }
    for (const { role, count } of KIT) {
      const want = count - holding((i) => b.count(i), role);
      const recipe = want > 0 ? inv.craftable.find((r) => ROLES[role].includes(r.item) && spare(b, r, 1, v.reserved)) : undefined;
      if (!recipe) continue;
      const n = Math.max(1, Math.min(want, recipe.can));
      const step = spare(b, recipe, n, v.reserved) ? make(recipe.item, n) : make(recipe.item, 1);
      if (step) return step;
    }
  }
  if (s.team?.name) {
    for (const f of v.mem.facts) {
      if (f.kind !== "source" || !f.sure || !PIN_WORTHY.includes(f.what) || b.marks.some((m) => m.kind === "resource" && Math.hypot(m.x - f.x, m.z - f.z) < 100)) continue;
      const step = open({ skill: "pin", args: { kind: "resource", label: f.what, x: f.x, z: f.z }, lane: "side", sig: `side:pin:${Math.round(f.x)},${Math.round(f.z)}`, why: `pin the ${f.what} source for the tribe`, left: (u) => (u.b.marks.some((m) => m.kind === "resource" && Math.hypot(m.x - f.x, m.z - f.z) < 100) ? 0 : 1) });
      if (step) return step;
    }
  }
  return null;
}
