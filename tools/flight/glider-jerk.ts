// Where a glider pilot's jerk comes from: plays scenes as the lab does (glider-lab.ts) and lays each tick's change of the
// view's turn rate and of the level acceleration at a cause: the glider opening, flying slow, a change of manoeuvre, a
// gate passed, a change of what the keys ask (dive, flare, let go, fold) inside one manoeuvre, or none (steady).
//
//   bun tools/flight/glider-jerk.ts [--families dive,roof] [--scenes 20] [--first 1] [--mode pilot] [--dump dive/3]

import { TICK_RATE } from "../../shared/coords.ts";
import { GLIDE_STEER } from "../../shared/sim/character.ts";
import { BTN_SPRINT } from "../../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { PRICES } from "../../shared/flight/pilot.ts";
import { buildGlider } from "./glider-lab.ts";
import { GLIDER_FAMILIES, gliderScene, type GliderFamily } from "./glider-scenes.ts";
import { LAB_TRAITS } from "./lab.ts";
import type { Mode } from "./played.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const CAUSES = ["open", "slow", "switch", "gate", "keys", "steady"] as const;
type Cause = (typeof CAUSES)[number];
/** Ticks after an event its jerk is laid at. */
const AFTER = 4;
const wrap = (u: number): number => ((u + 32768) & 0xffff) - 32768;

interface Sums {
  yaw: Record<Cause, number>;
  pace: Record<Cause, number>;
  ticks: Record<Cause, number>;
  /** By the manoeuvre switched to: yaw and pace jerk laid at the switch. */
  to: Map<string, { n: number; yaw: number; pace: number }>;
  flips: number;
  aloft: number;
  /** Pace jerk by the change of keys it came at (or "same"). */
  byKeys: Map<string, { n: number; pace: number }>;
  events: { switches: number; gates: number; keys: number };
}

function sums(): Sums {
  const z = () => Object.fromEntries(CAUSES.map((c) => [c, 0])) as Record<Cause, number>;
  return { yaw: z(), pace: z(), ticks: z(), to: new Map(), byKeys: new Map(), flips: 0, aloft: 0, events: { switches: 0, gates: 0, keys: 0 } };
}

/** What the keys ask of an open or folded glider this tick. */
function keyMode(glide: number, moveX: number, moveZ: number, buttons: number): string {
  if (glide === 0) return "folded";
  if ((buttons & BTN_SPRINT) !== 0) return "dive";
  if (moveZ < 0) return "flare";
  if (moveZ === 0 && moveX === 0) return "let go";
  return "glide";
}

function playOne(family: GliderFamily, seed: number, mode: Mode, into: Sums, dump: string[] | null): void {
  const b = buildGlider(gliderScene(family, seed), mode);
  try {
    const { lab: l, flyer, e, scene: s } = b, ents = l.world.ents;
    const pilot = flyer.pilot, list = pilot.craft.manoeuvres;
    let lastYaw = ents.yaw[e]!, lastRate = 0, lastLevel = 0, lastAccel = 0;
    let lastSwitches = 0, lastGate = 0, lastKeys = "", since = { sw: 99, gate: 99, keys: 99 }, to = "", opened = false;
    let down = 0;
    for (let t = 0; t < s.limit; t++) {
      l.tick();
      if ((ents.flags[e]! & F_ALIVE) === 0) break;
      const grounded = (ents.flags[e]! & F_GROUNDED) !== 0;
      const rate = (wrap(ents.yaw[e]! - lastYaw) / 65536) * 360 * TICK_RATE;
      lastYaw = ents.yaw[e]!;
      const level = Math.hypot(ents.vx[e]!, ents.vz[e]!), accel = (level - lastLevel) * TICK_RATE;
      const c = pilot.counts;
      since.sw++;
      since.gate++;
      since.keys++;
      if (c.switches !== lastSwitches) {
        lastSwitches = c.switches;
        since.sw = 0;
        to = pilot.hand >= 0 ? list[pilot.hand]!.name : "-";
        into.events.switches++;
      }
      if (pilot.gate !== lastGate) {
        lastGate = pilot.gate;
        since.gate = 0;
        into.events.gates++;
      }
      const km = keyMode(ents.glide[e]!, flyer.moveX, flyer.moveZ, flyer.buttons);
      const change = km === lastKeys ? "same" : `${lastKeys} > ${km}`;
      if (km !== lastKeys) {
        if (lastKeys !== "" && since.sw > 0) {
          since.keys = 0;
          into.events.keys++;
        }
        lastKeys = km;
      }
      if (level > GLIDE_STEER && ents.glide[e]) opened = true;
      if (t > 0 && !grounded) {
        const yj = Math.abs(rate - lastRate) * TICK_RATE, pj = Math.abs(accel - lastAccel) * TICK_RATE;
        const cause: Cause = !opened ? "open" : level < GLIDE_STEER ? "slow" : since.sw < AFTER ? "switch" : since.gate < AFTER ? "gate" : since.keys < AFTER ? "keys" : "steady";
        into.yaw[cause] += yj;
        into.pace[cause] += pj;
        into.ticks[cause]++;
        into.aloft++;
        const kr = into.byKeys.get(change) ?? { n: 0, pace: 0 };
        kr.n++;
        kr.pace += pj;
        into.byKeys.set(change, kr);
        if (cause === "steady" && Math.sign(rate) !== Math.sign(lastRate) && Math.abs(rate) > 1 && Math.abs(lastRate) > 1) into.flips++;
        if (cause === "switch") {
          const r = into.to.get(to) ?? { n: 0, yaw: 0, pace: 0 };
          if (since.sw === 0) r.n++;
          r.yaw += yj;
          r.pace += pj;
          into.to.set(to, r);
        }
        dump?.push(`${t} ${cause.padEnd(6)} hand ${(pilot.hand >= 0 ? list[pilot.hand]!.name : "-").padEnd(16)} keys ${km.padEnd(6)} gate ${pilot.gate} yaw ${(ents.yaw[e]! * 360 / 65536).toFixed(1)} rate ${rate.toFixed(0)} yj ${yj.toFixed(0)} level ${level.toFixed(2)} acc ${accel.toFixed(2)} pj ${pj.toFixed(1)} vy ${ents.vy[e]!.toFixed(2)} y ${ents.y[e]!.toFixed(2)} mx ${flyer.moveX} mz ${flyer.moveZ}`);
      }
      lastRate = rate;
      lastLevel = level;
      lastAccel = accel;
      if (pilot.done) break;
      down = grounded ? down + 1 : 0;
      if (down >= 90) break;
    }
  } finally {
    b.lab.host.shutdown();
  }
}

if (import.meta.main) {
  for (const name of Object.keys(PRICES) as (keyof typeof PRICES)[]) if (arg(`--${name}`) !== undefined) PRICES[name] = Number(arg(`--${name}`));
  if (arg("--traits")) LAB_TRAITS.name = arg("--traits") as typeof LAB_TRAITS.name;
  const mode = (arg("--mode") ?? "pilot") as Mode;
  const d = arg("--dump");
  if (d) {
    const [f, seed] = d.split("/");
    const lines: string[] = [];
    playOne(f as GliderFamily, Number(seed), mode, sums(), lines);
    console.log(lines.join("\n"));
  } else {
    const families = (arg("--families")?.split(",") ?? [...GLIDER_FAMILIES]) as GliderFamily[];
    const n = Number(arg("--scenes") ?? 20), first = Number(arg("--first") ?? 1);
    const all = sums();
    for (const f of families) {
      const s = sums();
      for (let k = 0; k < n; k++) playOne(f, first + k, mode, s, null);
      for (const c of CAUSES) {
        all.yaw[c] += s.yaw[c];
        all.pace[c] += s.pace[c];
        all.ticks[c] += s.ticks[c];
      }
      for (const [k, v] of s.to) {
        const r = all.to.get(k) ?? { n: 0, yaw: 0, pace: 0 };
        r.n += v.n;
        r.yaw += v.yaw;
        r.pace += v.pace;
        all.to.set(k, r);
      }
      for (const [k, v] of s.byKeys) {
        const r = all.byKeys.get(k) ?? { n: 0, pace: 0 };
        r.n += v.n;
        r.pace += v.pace;
        all.byKeys.set(k, r);
      }
      all.flips += s.flips;
      all.aloft += s.aloft;
      all.events.switches += s.events.switches;
      all.events.gates += s.events.gates;
      all.events.keys += s.events.keys;
      report(f, s);
    }
    report("all", all);
  }
}

function report(name: string, s: Sums): void {
  const parts = CAUSES.map((c) => `${c} ${Math.round(s.yaw[c] / Math.max(1, s.aloft))}/${(s.pace[c] / Math.max(1, s.aloft)).toFixed(1)} (${s.ticks[c]}t)`);
  console.log(`${name.padEnd(8)} jerk ${Math.round(CAUSES.reduce((a, c) => a + s.yaw[c], 0) / Math.max(1, s.aloft))} pace ${(CAUSES.reduce((a, c) => a + s.pace[c], 0) / Math.max(1, s.aloft)).toFixed(1)} | ${parts.join(", ")} | switches ${s.events.switches} gates ${s.events.gates} key changes ${s.events.keys} steady flips ${s.flips}`);
  console.log(`  pace by keys: ${[...s.byKeys].sort((a, b) => b[1].pace - a[1].pace).slice(0, 8).map(([k, v]) => `${k} ${v.n}x ${(v.pace / Math.max(1, s.aloft)).toFixed(2)}`).join(", ")}`);
  if (name === "all") for (const [k, v] of [...s.to].sort((a, b) => b[1].yaw - a[1].yaw)) console.log(`  to ${k.padEnd(16)} ${v.n} switches, jerk ${Math.round(v.yaw / Math.max(1, s.aloft))}, pace ${(v.pace / Math.max(1, s.aloft)).toFixed(1)}`);
}
