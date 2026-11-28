// A dry run of Cast's situations: every edge of each one's beat graph walked in the test city (tests/fixtures), with no
// server. For each beat a signal can leave, the story is played afresh, brought to that beat by the first path there,
// and the signal fired (each branch of a roll forced in turn); then it runs on by itself. It reports beats no path
// reaches, an edge that went elsewhere, a story still playing past its scene's `most` or people left behind, and items
// it gives or takes that the game lacks.
//
//   bun tools/cast/dry.ts                 every situation in the library
//   bun tools/cast/dry.ts umbrella        those whose id has the word

import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { Cast } from "../../server/cast/engine.ts";
import { knownOf, readLibrary, SITUATIONS_DIR } from "../../server/cast/library.ts";
import { KeptSurvivors } from "../../server/cast/memory.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { END, leavesOf, OUTCOMES, scriptsOf, type Catalogue, type Known, type Next, type Outcome, type Scene, type Signal, type Way } from "../../shared/cast/catalogue.ts";
import { DEFAULT_SETTINGS } from "../../shared/cast/state.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { FakeBodies } from "../../tests/fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../../tests/fixtures/castworld.ts";

/** One way out of a beat: the signal, the branch a roll takes (or the one beat it names), and whether the beat named it
 * or it is the default (`done` and `timeout` end a beat that names nowhere for them). */
export interface Edge {
  from: string;
  signal: string;
  to: string;
  rolled: boolean;
}

export interface EdgeRun {
  edge: Edge;
  /** The edges taken to come to it, then it. */
  path: Edge[];
  /** Seconds from its waking to its last body gone; null if some were still about. */
  seconds: number | null;
  beats: string[];
}

export interface DryReport {
  scene: string;
  beats: string[];
  unreached: string[];
  runs: EdgeRun[];
  faults: string[];
}

const PLAYER = "Dry";
/** Signals a player raises: a dry run raises them as one. */
const BY_PLAYER = new Set(["talked", "waved", "watched", "near", "attacked", "harassed", "player_killed"]);
/** Seconds a run waits for a story to come to a beat before it is a fault, and past `most` that its people may take
 * to be gone once their player has gone. */
const COME_S = 30, GONE_S = 10;

/** Every edge out of a situation's beats, the defaults among them. */
export function edgesOf(sc: Scene): Edge[] {
  const out: Edge[] = [];
  for (const [from, b] of Object.entries(sc.beats ?? {})) {
    const on = (b.on ?? {}) as Record<string, Next | Way>;
    for (const [signal, next] of Object.entries(on)) {
      // A way with branches or a roll has an edge to each beat it may lead to, taken by force.
      const leaves = [...new Set(leavesOf(next))];
      const forced = leaves.length > 1 || typeof next !== "string";
      for (const to of leaves) out.push({ from, signal, to, rolled: forced });
    }
    // A talk's answer that rolls to a beat moves the story there.
    for (const [role, id] of Object.entries(b.talk ?? {})) {
      for (const [node, n] of Object.entries(sc.exchanges?.[id]?.nodes ?? {})) {
        for (const [i, o] of n.options.entries()) {
          for (const to of Object.keys(o.roll ?? {})) if (!Object.hasOwn(sc.exchanges![id]!.nodes, to)) out.push({ from, signal: `${ANSWER}${role}/${id}/${node}/${i + 1}`, to, rolled: true });
        }
      }
    }
    if (on.done === undefined) out.push({ from, signal: "done", to: END, rolled: false });
    if (b.most !== undefined && on.timeout === undefined) out.push({ from, signal: "timeout", to: END, rolled: false });
  }
  return out;
}

/** An edge's signal for a talk's answer that rolled a beat: the role, exchange, node and answer after it. */
const ANSWER = "answer ";

/** The first path from the start to each beat, by edges. */
function paths(sc: Scene, edges: readonly Edge[]): Map<string, Edge[]> {
  const out = new Map<string, Edge[]>([[sc.start!, []]]);
  const todo = [sc.start!];
  while (todo.length) {
    const at = todo.shift()!;
    for (const e of edges) {
      if (e.from !== at || e.to === END || out.has(e.to)) continue;
      out.set(e.to, [...out.get(at)!, e]);
      todo.push(e.to);
    }
  }
  return out;
}

/** The outcomes anywhere in a scene: its steps' and its beats' `then`. */
function outcomesOf(sc: Scene): Outcome[] {
  const steps = scriptsOf(sc).flatMap((s) => Object.values(s).flat());
  const then = Object.values(sc.beats ?? {}).flatMap((b) => [...(b.then ?? []), ...Object.values(b.on ?? {}).flatMap((w) => waysThen(w!))]);
  return [...steps, ...then].filter((st): st is Outcome => (OUTCOMES as readonly string[]).includes(st.do));
}

/** The outcomes a signal's way gives on its way, through its branches. */
function waysThen(w: Next | Way): Outcome[] {
  if (typeof w === "string" || "roll" in w) return [];
  if (Array.isArray(w)) return w.flatMap((b) => [...(b.then ?? []), ...waysThen(b.to)]);
  return [...(w.then ?? []), ...waysThen(w.to)];
}

/** Walks every edge of one situation. `cat` holds the scenes it may follow up into. */
export function dryRun(sc: Scene, cat: Catalogue, known: Known, seed = 1): DryReport {
  const faults: string[] = [];
  const beats = Object.keys(sc.beats ?? {});
  for (const o of outcomesOf(sc)) if ((o.do === "give" || o.do === "take") && !known.items.has(o.item)) faults.push(`${o.do}s ${o.item}, which is no item`);
  for (const sig of Object.keys(Object.assign({}, ...Object.values(sc.beats ?? {}).map((b) => b.on ?? {})))) {
    if (sig.startsWith("lacks:") && !known.items.has(sig.slice(6))) faults.push(`listens for ${sig}, which is no item`);
  }
  if (!sc.beats || !sc.start) return { scene: sc.id, beats, unreached: [], runs: [], faults: [...faults, "has no beats to walk"] };
  const edges = edgesOf(sc);
  const ways = paths(sc, edges);
  const reached = new Set<string>([sc.start]);
  const runs: EdgeRun[] = [];
  for (const [k, edge] of edges.entries()) {
    const path = ways.get(edge.from);
    if (!path) continue;
    const run = walk(sc, cat, [...path, edge], seed + k);
    for (const b of run.beats) reached.add(b);
    runs.push(run.result);
    for (const f of run.faults) faults.push(`${edge.from} on ${edge.signal} to ${edge.to}: ${f}`);
  }
  const unreached = beats.filter((b) => !reached.has(b));
  for (const b of unreached) faults.push(`beat ${b} is never reached`);
  return { scene: sc.id, beats, unreached, runs, faults };
}

/** Whether a story is over, read afresh (a signal may have ended it). */
const over = (s: { phase: string }): boolean => s.phase === "done";

/** Plays the scene once, taking each edge of the path in turn as soon as the story is in its beat, then lets it run. */
function walk(sc: Scene, cat: Catalogue, path: Edge[], seed: number): { result: EdgeRun; beats: string[]; faults: string[] } {
  const faults: string[] = [], visited: string[] = [sc.start!];
  const city = new CastCity();
  const scenes = [...cat.scenes.filter((s) => s.id !== sc.id), sc];
  const cast = new Cast(city, { ...cat, scenes }, seed, ["walk", "emote", "speech", "queue", ...sc.needs], { ...DEFAULT_SETTINGS, size: 0 });
  const survivors = new KeptSurvivors();
  cast.survivors = survivors;
  // Whatever it takes, the player has plenty of: a `lacks:` edge is fired, not earned.
  for (const o of outcomesOf(sc)) if (o.do === "take") survivors.give(PLAYER, o.item, 1000);
  const bodies = new FakeBodies(city);
  const stage = new CastStage(cast, bodies, seed ^ 0x51ed);
  cast.stage = stage;
  // The player stands by the scene while it plays, and goes far off once it is over, so its people may leave at once.
  const at = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };
  const players: StagePlayer[] = [{ name: PLAYER, x: at.x + 15, z: at.z }];
  city.people = players;
  const tick = () => {
    cast.step();
    stage.step(players);
    bodies.move();
    // Follow-ups are another story: a dry run only counts them.
    survivors.memory(PLAYER).due.length = 0;
  };
  const story = cast.play(sc.id, at, { now: true });
  const last = path.at(-1)!;
  const result: EdgeRun = { edge: last, path, seconds: null, beats: visited };
  if (!story) return { result, beats: visited, faults: ["could not be played"] };
  const began = city.t;
  for (const e of path) {
    let waited = 0;
    while ((story.beat !== e.from || story.phase === "planned") && story.phase !== "done" && waited++ < COME_S * city.rate) city.run(1 / city.rate, tick);
    if (story.beat !== e.from || story.phase === "done") {
      faults.push(`never came to ${e.from} (it is ${story.phase === "done" ? "over" : `in ${story.beat}`})`);
      return { result, beats: visited, faults };
    }
    if (e.signal.startsWith(ANSWER)) stage.move(story, e.to, PLAYER);
    else {
      if (e.rolled) stage.forceRoll = e.to;
      stage.signal(story, e.signal as Signal, BY_PLAYER.has(e.signal) || /^(killed|picked|attacked|harassed|fed):/.test(e.signal) ? PLAYER : null);
      stage.forceRoll = null;
    }
    const now = over(story) ? END : story.beat!;
    if (now !== e.to) {
      faults.push(`went to ${now}, not ${e.to}`);
      return { result, beats: visited, faults };
    }
    if (now !== END) visited.push(now);
  }
  // On by itself: beats it moves through, until its people are all gone or its time is well past.
  const until = began + (sc.most + GONE_S) * city.rate;
  let ended = over(story) ? city.t : -1;
  while (city.t < until) {
    city.run(1, tick);
    if (story.beat && !visited.includes(story.beat)) visited.push(story.beat);
    if (ended < 0 && over(story)) ended = city.t;
    if (story.phase === "done" && players[0]!.x < 1500) players[0] = { name: PLAYER, x: 1900, z: 1900 };
    if (story.phase === "done" && stage.count === 0) {
      result.seconds = (city.t - began) / city.rate;
      break;
    }
  }
  if (story.phase !== "done") faults.push(`still playing in ${story.beat} past its most of ${sc.most} s`);
  // The engine ends a story at its scene's most: one that got there was held by something its beats never ended.
  else if (ended >= 0 && (ended - began) / city.rate >= sc.most) faults.push(`ran to its most of ${sc.most} s in ${story.beat}; nothing in its beats ended it`);
  else if (stage.count > 0) faults.push(`${stage.count} of its people still about ${GONE_S} s past its most`);
  return { result, beats: visited, faults };
}

/** The game's content as the dry run checks against it, and the library with the catalogue. */
export function dryWorld(dir = SITUATIONS_DIR): { cat: Catalogue; known: Known; library: Scene[]; faults: string[] } {
  const known = knownOf(compileContent(CORE_CONTENT).registry!);
  const lib = readLibrary(dir, CAST_CATALOGUE, known);
  return { cat: { ...CAST_CATALOGUE, scenes: [...CAST_CATALOGUE.scenes, ...lib.scenes] }, known, library: lib.scenes, faults: lib.faults };
}

if (import.meta.main) {
  const words = process.argv.slice(2);
  const w = dryWorld();
  for (const f of w.faults) console.log(f);
  let bad = w.faults.length;
  for (const sc of w.library.filter((s) => !words.length || words.some((x) => s.id.includes(x)))) {
    const r = dryRun(sc, w.cat, w.known);
    const longest = Math.max(0, ...r.runs.map((x) => x.seconds ?? 0));
    console.log(`${r.scene}: ${r.beats.length} beats, ${r.runs.length} edges walked, the longest over in ${longest.toFixed(0)} s of ${sc.most}`);
    for (const f of r.faults) console.log(`  ${f}`);
    bad += r.faults.length;
  }
  process.exit(bad ? 1 : 0);
}
