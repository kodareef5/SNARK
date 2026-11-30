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
const samples = {
  way: wayMoment("wood", 320, [
    { id: "store", describe: "Take it from the storage_box 10 m away, which holds about 3000." },
    { id: "craft", describe: "Craft it from 320 nothing, which must be fetched or gathered first." },
    { id: "here", describe: "Harvest the tree 20 m away." },
    { id: "source", describe: "Walk to a place known to give wood, 200 m away, and harvest there." },
  ].filter((w) => w.id !== "craft"), s),
  goal: goalMoment([
    { key: "built:base_4x4:wood", why: "next base step: a 4x4 base in wood" },
    { key: "stock:fiber,flint,stone,thatch,wood", why: "tribe stores are below target" },
    { key: "cleared:0,0", why: "clear and collect 30 m around home" },
  ], { level: 14, built: ["starter_base in thatch"], stock: { wood: 400, stone: 100, thatch: 300, fiber: 200, flint: 20 } }, s),
  stuck: stuckMoment("build base_4x4 in stone", "piece_foundation_stone unlocks at level 24", 3, s),
  chat: chatMoment("anyone got a spare pick? raptors took mine", "Mia", "global"),
};

const only = process.argv[2] as keyof typeof samples | undefined;
const d = new Decider(openRouterAsk(key), { timeoutMs: 5_000, trace: (t) => console.log(JSON.stringify(t)) });
for (const [kind, m] of Object.entries(samples)) {
  if (only && kind !== only) continue;
  const a = await d.wait(m);
  console.log(kind, JSON.stringify(a));
}
console.log("stats", JSON.stringify(d.stats));
