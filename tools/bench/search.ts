// Rows for the uplink's creature search (server/search.ts): what a scan's slice of the entity store costs at the sizing
// target, 30,000 creatures in a store of 524,288 slots, and what the search costs a tick while none is held. One
// survivor in signal searches round the map's middle again and again. `bun tools/bench/search.ts` runs these alone; pin
// it with taskset to two cores, and run it again on two others.

import { CORE_CONTENT } from "../../content/core.ts";
import { contentFor, createHost, type Host } from "../../server/host.ts";
import type { Client } from "../../server/game.ts";
import { Rules } from "../../server/settings/rules.ts";
import { createWorld } from "../../server/world.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { hashBytes } from "../../shared/hash.ts";
import { readFound, type FindAsk, type FoundMessage } from "../../shared/net/found.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { LoopbackNet } from "../../shared/net/loopback.ts";
import { OWN_FOUND, RESULT_OK, S_OWN } from "../../shared/net/protocol.ts";
import { Rng } from "../../shared/rng.ts";
import { JET_HELMET } from "../../shared/sim/character.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { Bot } from "./bot.ts";

type Section = (title: string) => void;
type Row = (name: string, value: number, unit: string, budget?: number | null) => void;

export const CREATURES = 30000;
export const SLOTS = 524288;
/** Chunks a side: a map of 4 km. */
const SIDE = 64;

export interface SearchScene {
  host: Host;
  /** The searcher, a survivor in a Tek helmet the scene holds in signal. */
  c: Client;
  /** Puts the Tek helmet's bit on the searcher's body, which a refresh of its gear takes off. */
  helmet(): void;
  /** Runs one tick of the server and its bot. */
  tick(): void;
  /** Every OWN_FOUND the searcher was sent, oldest first, read. */
  readonly found: FoundMessage[];
  /** A search round the map's middle for anything. */
  readonly any: FindAsk;
}

/**
 * A server whose store has `slots` slots, `creatures` wild ones of four kinds across a 4 km map, and one survivor whose
 * tribe has signal everywhere: its coverage answers so, with no dish, as the search asks nothing else of it.
 */
export function searchScene(slots = SLOTS, creatures = CREATURES): SearchScene {
  const dims = { chunksX: SIDE, chunksZ: SIDE };
  const rules = new Rules();
  const reg = contentFor(compileContent(CORE_CONTENT).registry!, rules);
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 64);
  hf.heights.fill(Math.round((4 + 32) * 64));
  hf.tint.fill(12);
  const side = SIDE * CHUNK_SIZE, mid = side / 2;
  const world = createWorld(reg, dims, hf, "bench:search", hashBytes(new Uint8Array(hf.heights.buffer, 0, 4096)), { x: mid, z: mid, yaw: 0 }, slots, undefined, undefined, [], slots);
  const host = createHost(reg, { world, config: rules, game: { maxClients: 8 } });
  const rng = new Rng(11);
  const kinds = ["core:dodo", "core:raptor", "core:parasaur", "core:trike"];
  for (let made = 0, tries = 0; made < creatures && tries < creatures * 4; tries++) {
    if (host.spawnCreature(kinds[tries % kinds.length]!, rng.range(16, side - 16), rng.range(16, side - 16), 1 + rng.int(150)) >= 0) made++;
  }
  const net = new LoopbackNet(3);
  host.game.sessions.listen(net);
  host.game.sessions.savedPosition = () => ({ x: mid, y: 4, z: mid, yaw: 0 });
  const bot = new Bot(net, "searcher", reg.baseHash, 5);
  const found: FoundMessage[] = [];
  const heard = bot.end.onMessage!;
  bot.end.onMessage = (ch, data) => {
    if (data[0] === S_OWN && data[1] === OWN_FOUND) {
      const m = readFound(new BitReader(data.subarray(2)));
      if (m) found.push(m);
    }
    heard(ch, data);
  };
  let now = 0;
  const tick = (): void => {
    now += 1000 / TICK_RATE;
    net.advance(now);
    host.game.tick();
    bot.update(world.tick);
  };
  const searcher = (): Client | undefined => host.game.clients.find((k) => k?.active && k.name === "searcher") ?? undefined;
  // The hunters among the creatures would kill the searcher: nothing harms it from its first tick.
  for (let i = 0; i < 120; i++) {
    tick();
    const k = searcher();
    if (k) host.survival.gods.add(k.pid);
  }
  const c = searcher()!;
  c.admin = false;
  const rec = host.records.byPid.get(c.pid)!;
  if (rec.team === 0) rec.team = host.records.newTeam();
  host.coverage.linkOf = () => 1;
  const helmet = (): void => void (world.ents.jetGear[c.ent] = world.ents.jetGear[c.ent]! | JET_HELMET);
  helmet();
  return {
    host,
    c,
    helmet,
    found,
    tick: () => {
      helmet();
      tick();
    },
    any: { species: 0, least: 0, most: 0, sex: 0, whose: 0, x: mid, z: mid },
  };
}

const median = (a: number[]): number => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;

/** Each slice's time in one scan, in the order walked, and the finish's in the last. */
function timedScan(s: SearchScene, find: FindAsk): number[] {
  const search = s.host.search;
  const times: number[] = [];
  s.helmet();
  const code = search.ask(s.c, { ...find });
  if (code !== RESULT_OK) throw new Error(`the search was refused: ${code}`);
  while (search.held > 0) {
    const t = performance.now();
    search.step();
    times.push(performance.now() - t);
  }
  return times;
}

export function searchRows(section: Section, record: Row): void {
  let t0 = performance.now();
  const s = searchScene();
  const ents = s.host.world.ents;
  section(`Uplink search: ${CREATURES.toLocaleString("en")} creatures in a store of ${ents.cap.toLocaleString("en")} slots, a slice of 65,536 a tick`);
  record("the scene made", performance.now() - t0, "ms");
  const SCANS = 30;
  const worst: number[] = [], rest: number[] = [], ticks: number[] = [], female: number[] = [], dodos: number[] = [];
  const dodo = s.host.world.reg.index.get("core:dodo")!;
  for (let i = 0; i < SCANS; i++) {
    // The slots past the first slice hold no creature: they cost the walk alone. The finish rides on the last slice.
    const times = timedScan(s, s.any);
    ticks.push(times.length);
    worst.push(Math.max(...times));
    rest.push(...times.slice(1, -1));
    female.push(Math.max(...timedScan(s, { ...s.any, sex: 2 })));
    dodos.push(Math.max(...timedScan(s, { ...s.any, species: dodo, least: 20, most: 80 })));
    s.tick();
  }
  record("ticks a scan takes", median(ticks), "");
  record("the slice with every creature in it, any creature, median", median(worst), "ms", 0.2);
  record("  the same, the worst of 30", Math.max(...worst), "ms");
  record("  the same, females only", median(female), "ms", 0.2);
  record("  the same, one species and a span of levels", median(dodos), "ms", 0.2);
  record("a slice of empty slots, median", median(rest), "ms", 0.2);
  // Idle: nothing held, nothing spotted.
  const search = s.host.search;
  t0 = performance.now();
  for (let i = 0; i < 100000; i++) search.step();
  record("a tick of the search with nothing held", ((performance.now() - t0) / 100000) * 1e6, "ns", 100);
  s.host.shutdown();
}

if (import.meta.main) {
  let missed = false;
  searchRows(
    (title) => console.log(`\n${title}`),
    (name, value, unit, budget = null) => {
      const verdict = budget === null ? "" : value <= budget ? `  ok (budget ${budget})` : `  MISS (budget ${budget})`;
      if (verdict.includes("MISS")) missed = true;
      console.log(`  ${name.padEnd(64)} ${value.toFixed(value < 10 ? 4 : 1).padStart(12)} ${unit}${verdict}`);
    },
  );
  if (missed) process.exit(1);
}
