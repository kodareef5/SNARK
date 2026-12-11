// A ridden Rex's sword felling trees (server/creature-combat.ts, shared/world/fell.ts): flat ground with a wood of 160
// trees in one chunk and eight ridden Rexes in it, each with a sword. Rows: the server's tick and the lane's contacts
// row with none, one and all eight of them sweeping, every tree grown back before each sweep; and the bytes a felled
// tree costs a client near, who is told of the cut, and one too far for that, who gets the node feed alone.
// `bun tools/bench/fell.ts` runs it by hand. It is not one of `bun run bench`'s.

import type { ClientSession } from "../../client/core/session.ts";
import { LANE_ROW } from "../../server/lane.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { EVENT_FELL, S_EVENT, S_NODES } from "../../shared/net/protocol.ts";
import { Rng } from "../../shared/rng.ts";
import { BTN_SECONDARY, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { WOOD_CHUNK, WOOD_CORNER, wood, type WoodNode } from "../../tests/fixtures/gather.ts";
import { lifted } from "../../tests/fixtures/greatsword.ts";
import type { Harness } from "../../tests/fixtures/net.ts";
import { camp, pilot, survivor } from "../../tests/kit/kit.ts";

type Section = (title: string) => void;
type Row = (name: string, value: number, unit: string, budget?: number | null) => void;

const TREES = 160;
const KINDS = ["core:tree", "core:tree", "core:tree", "core:palm", "core:palm", "core:palm", "core:fig", "core:oak", "core:mangrove"];
/** Where each rider joins: its Rex stands 3 m north. They are 20 m apart and sweep in step, so no two blades meet. */
const SPOTS = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ x: WOOD_CORNER + 12 + (k % 3) * 20, z: WOOD_CORNER + 9 + Math.floor(k / 3) * 20 }));
/** Ticks from one sweep's start to the next: a tap's wind-up, the sweep and a rest. */
const CYCLE = 80;
const SECONDS = 20;

const at = (times: number[], q: number): number => [...times].sort((a, b) => a - b)[Math.min(times.length - 1, Math.floor(times.length * q))]!;

/** The wood: trees of five kinds at random in the chunk, clear of each Rex, its rider and its sword as it lies. */
function trees(): WoodNode[] {
  const rng = new Rng(160), out: WoodNode[] = [];
  while (out.length < TREES) {
    const x = WOOD_CORNER + rng.range(1, 63), z = WOOD_CORNER + rng.range(1, 63);
    const clear = SPOTS.every((s) => {
      const dx = x - s.x, dz = z - (s.z + 3);
      return Math.hypot(dx, dz) > 4.5 && Math.hypot(dx, dz + 3) > 2 && !(Math.abs(dz - 5.6) < 1.6 && dx > -1.5 && dx < 10);
    });
    if (clear) out.push({ kind: KINDS[out.length % KINDS.length]!, x, z });
  }
  return out;
}

/** The bytes the server sends a session, from here on, of felled trees' events and of the node feed. */
function fellBytes(h: Harness, s: ClientSession): { events: number; nodes: number } {
  const server = h.ends[h.sessions.indexOf(s)]!.peer, send = server.send.bind(server), out = { events: 0, nodes: 0 };
  server.send = (channel, data) => {
    const r = new BitReader(data), type = r.u8();
    if (type === S_NODES) out.nodes += data.length;
    else if (type === S_EVENT && r.u8() === EVENT_FELL) out.events += data.length;
    send(channel, data);
  };
  return out;
}

export function benchFell(section: Section, record: Row): void {
  section(`Felling: ${SPOTS.length} ridden Rexes with swords in a wood of ${TREES} trees in one chunk, every tree grown back before each sweep`);
  const { h, ada } = camp({ place: { map: wood(trees()), at: () => SPOTS[0]! }, rules: { ResourceNoReplenishRadiusPlayers: 0 }, god: true });
  const riders = [ada, ...SPOTS.slice(1).map((spot, k) => survivor(h, `rider${k + 1}`, { at: spot, god: true }))];
  const rexes = riders.map((s) => lifted(h, s).rex.e);
  // Too far to be told of a cut, and near enough for the wood's rows.
  const far = survivor(h, "far", { at: { x: 20, z: 20 }, god: true });
  h.run(1000);
  const ents = h.world.ents, harvest = h.host.harvest!, server = h.server, lane = server.lane, tick = server.tick.bind(server);
  let felled = 0;
  const fell = harvest.fell.bind(harvest);
  harvest.fell = (chunk, slot, word) => {
    const kept = fell(chunk, slot, word);
    if (kept !== 0) felled++;
    return kept;
  };
  const regrow = (): void => {
    for (let slot = 0; slot < TREES; slot++) if (harvest.regrowsAt(WOOD_CHUNK, slot) > 0) harvest.due(WOOD_CHUNK * 256 + slot, harvest.regrowsAt(WOOD_CHUNK, slot));
  };
  // Timed as the real server times it.
  lane.setClock(() => performance.now());
  const ticks: number[] = [], contacts: number[] = [];
  server.tick = () => {
    const t = performance.now();
    tick();
    ticks.push(performance.now() - t);
    contacts.push(lane.rowMs[LANE_ROW.contacts]!);
  };
  /** Runs `seconds` with the first `sweeping` Rexes tapping a sweep every CYCLE ticks, all in step. */
  const run = (sweeping: number, seconds: number): void => {
    for (let k = 0; k < seconds * TICK_RATE; k++) {
      const phase = k % CYCLE;
      if (phase === 0) {
        regrow();
        for (const e of rexes.slice(0, sweeping)) {
          ents.creatureCooldown[e] = 0;
          ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
        }
      }
      for (let r = 0; r < sweeping; r++) pilot(h, riders[r]!).buttons = phase < 3 ? BTN_SECONDARY : 0;
      h.run(1000 / TICK_RATE);
    }
    for (const s of riders) pilot(h, s).buttons = 0;
    h.run(3000);
  };
  run(SPOTS.length, 6);
  for (const sweeping of [0, 1, SPOTS.length]) {
    ticks.length = contacts.length = felled = 0;
    run(sweeping, SECONDS);
    const name = sweeping === 0 ? "none sweeping" : sweeping === 1 ? "one Rex sweeping" : `${sweeping} Rexes sweeping`;
    record(`${name}: whole tick, median`, at(ticks, 0.5), "ms", sweeping === 0 ? null : 8);
    record(`${name}: whole tick, 99th percentile`, at(ticks, 0.99), "ms", sweeping === 0 ? null : 16);
    record(`${name}: contacts, median`, at(contacts, 0.5), "ms");
    record(`${name}: contacts, 99th percentile`, at(contacts, 0.99), "ms");
    record(`${name}: contacts in the worst tick`, Math.max(...contacts), "ms");
    record(`${name}: trees felled a sweep`, felled / Math.max(1, sweeping) / Math.ceil((SECONDS * TICK_RATE) / CYCLE), "");
  }
  // One Rex's sweeps with nothing grown back in between: what its cuts cost a client near and a client far.
  regrow();
  h.run(1000);
  const near = fellBytes(h, riders[SPOTS.length - 1]!), away = fellBytes(h, far);
  felled = 0;
  for (let k = 0; k < CYCLE; k++) {
    if (k === 0) [ents.creatureCooldown[rexes[0]!], ents.stamina[rexes[0]!]] = [0, ents.staminaMax[rexes[0]!]! * STAMINA_UNITS];
    pilot(h, ada).buttons = k < 3 ? BTN_SECONDARY : 0;
    h.run(1000 / TICK_RATE);
  }
  h.run(1000);
  server.tick = tick;
  record("one sweep: trees felled", felled, "");
  record("a felled tree to a client near: the event", near.events / Math.max(1, felled), "B");
  record("a felled tree to a client near: the node feed", near.nodes / Math.max(1, felled), "B");
  record("a felled tree to a client 190 m off: the node feed alone", (away.events + away.nodes) / Math.max(1, felled), "B");
  h.host.shutdown();
}

if (import.meta.main) {
  benchFell(
    (title) => console.log(`\n${title}`),
    (name, value, unit, budget = null) => console.log(`  ${name.padEnd(60)} ${value.toFixed(value < 10 ? 3 : 1).padStart(10)} ${unit}${budget === null ? "" : value <= budget ? `  ok (target ${budget})` : `  MISS (target ${budget})`}`),
  );
}
