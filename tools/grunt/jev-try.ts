// Sends one sample of each Jev moment to the real API and prints the answers, latency and cost.
// For tuning the questions in grunt/jev.ts: bun tools/grunt/jev-try.ts [way|goal|stuck|chat]
// Uses OPENROUTER_API_KEY, else the key Pi is logged in with.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Decider, openRouterAsk } from "../../grunt/decide.ts";
import { chatMoment, goalMoment, situation, stuckMoment, wayMoment } from "../../grunt/jev.ts";

const key = process.env.OPENROUTER_API_KEY ?? (JSON.parse(readFileSync(join(homedir(), ".pi", "agent", "auth.json"), "utf8")) as { openrouter?: { key?: string } }).openrouter?.key;
if (!key) throw new Error("no OpenRouter key: set OPENROUTER_API_KEY or log in to OpenRouter in Pi");

const s = situation(0.62, 1, false);
const WHEN = {
  tools: "Make a pick and a hatchet. Right when has_tools is false.",
  starter: "Build a small thatch shelter with a box, a bed and a fire. Right when has_tools is true and base_standing is none.",
  wood: "Build the 4x4 base in wood. Right when next_base_step is the wood 4x4.",
  stock: "Fill the tribe's boxes with wood, stone, thatch, fiber and flint. Right when next_base_step is none and stores_low is not none.",
  clear: "Harvest every tree, rock and bush around home. Right when next_base_step is none and stores_low is none.",
};
const GOALS = [
  { key: "have:hatchet,pick", when: WHEN.tools },
  { key: "built:starter_base:thatch", when: WHEN.starter },
  { key: "built:base_4x4:wood", when: WHEN.wood },
  { key: "stock:fiber,flint,stone,thatch,wood", when: WHEN.stock },
  { key: "cleared:0,0", when: WHEN.clear },
];
const samples = {
  way: wayMoment("wood", 320, [
    { id: "store", describe: "Take it from the storage_box 10 m away, which holds about 3000.", metres: 10, enough: true, ready: true },
    { id: "here", describe: "Harvest the tree 20 m away.", metres: 20, ready: true },
    { id: "source", describe: "Walk to a place known to give wood, 200 m away, and harvest there.", metres: 200, ready: true },
  ], s),
  way_farbox: wayMoment("wood", 320, [
    { id: "store", describe: "Take it from the storage_box 600 m away, which holds about 3000.", metres: 600, enough: true, ready: true },
    { id: "here", describe: "Harvest the tree 5 m away.", metres: 5, ready: true },
  ], s),
  way_heavy: wayMoment("stone", 300, [
    { id: "store", describe: "Take it from the storage_box 20 m away, which holds about 1000.", metres: 20, enough: true, ready: true },
    { id: "here", describe: "Harvest the rock 5 m away.", metres: 5, ready: true },
  ], situation(0.9, 1, false)),
  way_hurt: wayMoment("hide", 20, [
    { id: "store", describe: "Take it from the storage_large 100 m away, which holds about 40.", metres: 100, enough: true, ready: true },
    { id: "hunt", describe: "Hunt the dodo 20 m away.", metres: 20, ready: true, risky: true },
  ], situation(0.3, 0.3, true)),
  way_craft: wayMoment("piece_wall_wood", 8, [
    { id: "craft", describe: "Craft it from 320 wood, 80 thatch, 56 fiber, which the bag holds for at least one.", metres: 0, enough: true, ready: true },
    { id: "peek", describe: "Open the storage_box 10 m away. It was never opened and may hold some.", metres: 10, ready: true },
  ], s),
  way_fetch: wayMoment("piece_wall_wood", 8, [
    { id: "craft", describe: "Craft it from 320 wood, 80 thatch, 56 fiber, which must be fetched or gathered first.", metres: 0, enough: false, ready: false },
    { id: "peek", describe: "Open the storage_box 10 m away. It was never opened and may hold some.", metres: 10, ready: true },
  ], s),
  goal: goalMoment(GOALS, { has_tools: true, base: ["starter_base in thatch"], stores_low: ["wood", "stone", "flint"], next_base_step: "the wood 4x4" }),
  goal_fresh: goalMoment(GOALS, { has_tools: false, base: [], stores_low: ["wood", "stone", "thatch", "fiber", "flint"], next_base_step: "tools" }),
  goal_nobase: goalMoment(GOALS, { has_tools: true, base: [], stores_low: ["wood", "stone", "thatch", "fiber", "flint"], next_base_step: "a thatch shelter" }),
  goal_full: goalMoment(GOALS.filter((g) => !g.key.startsWith("built")), { has_tools: true, base: ["base_4x4 in stone"], stores_low: [], next_base_step: "none" }),
  stuck_enemy: stuckMoment("build starter_base in thatch", "\"build the starter_base\" failed: the starter_base does not fit here or nearby: foundation at cell 0,0: enemy_near (s1471807488). Another tribe's structures are near: build farther from them, or join their tribe.", 3, s),
  stuck_heavy: stuckMoment("clear 30 m around 0, 0", "\"clear the tree\" failed: too heavy to carry more; gathered nothing from 0 trees", 3, s),
  stuck_level: stuckMoment("build base_4x4 in stone", "piece_foundation_stone unlocks at level 24", 3, s),
  stuck_search: stuckMoment("build the forge", "searched 400 m around home, found no hide", 3, s),
  stuck_refused: stuckMoment("stock 1000 wood", "every tribe store refused me", 3, s),
  stuck_failed: stuckMoment("build the wood 4x4", "\"take wood from the storage_box\" failed and is banned for now", 3, s),
  stuck_reach: stuckMoment("clear 30 m around 0, 0", "cannot reach the nodes that are left", 3, s),
  chat: chatMoment("anyone got a spare pick? raptors took mine", "Mia", "global"),
};

const only = process.argv[2] as keyof typeof samples | undefined;
const d = new Decider(openRouterAsk(key), { timeoutMs: 5_000, trace: (t) => console.log(JSON.stringify(t)) });
for (const [kind, m] of Object.entries(samples)) {
  if (only && !kind.startsWith(only)) continue;
  const a = await d.wait(m);
  console.log(kind, JSON.stringify(a));
}
console.log("stats", JSON.stringify(d.stats));
