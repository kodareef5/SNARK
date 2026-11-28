// The `skate show` circuit ridden in a lab world, with no browser: a board and a civilian put down on flat ground and sent
// round the circuit the cheat rides (Skating.circuit), for each seed a line of what it did: laps, tricks begun and
// landings by grade, seconds still, seconds rolling on with no trick (stretches of two seconds or more), bails. The rider's
// character is drawn from the seed unless `--traits` says otherwise. `--path` writes each ride ten times a second as JSON.
//
//   bun tools/flight/skate-loop.ts [--seeds 1,2,3] [--seconds 60] [--traits even|bold|timid|seeded] [--path <file.json>]

import { writeFileSync } from "node:fs";
import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BOLD, EVEN, TIMID, traitsOf } from "../../shared/flight/traits.ts";
import { Body } from "../../shared/sim/character.ts";
import { BAIL, FLIP, GRAB, GRIND, MANUAL, SLIDE, SPECIAL } from "../../shared/sim/skate-state.ts";
import { GRADE_CLEAN, GRADE_PERFECT, GRADE_SLOPPY } from "../../shared/sim/skate-tricks.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { lab } from "../decide/world.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Seconds without a trick begun from which a stretch counts as rolling on with no trick. */
const PLAIN = 2;

export interface ShowRide {
  seed: number;
  lap: number;
  laps: number;
  tricks: number;
  flips: number;
  grabs: number;
  spins: number;
  manuals: number;
  grinds: number;
  perfect: number;
  clean: number;
  sloppy: number;
  still: number;
  plain: number;
  bails: number;
  path: number[][];
}

export function rideShow(seed: number, seconds: number, traits: string): ShowRide {
  const l = lab(flatMap(4), seed), host = l.host, ents = l.world.ents, reg = l.world.reg;
  try {
    const board = host.spawnVehicle(BOARD_ID, 128, 112, 0, 0);
    const door = [0, 0, 0];
    host.urban.door(board, reg.vehicle[ents.kind[board]!]!.seats[0]!, reg.move[reg.index.get("core:civilian")!]!.radius, door);
    const rider = host.spawnCreature("core:civilian", door[0]!, door[2]!, 1, "admin");
    const s = host.skating.ride(board, rider, true);
    if (!s) throw new Error("the rider could not get on");
    s.pilot.traits = traits === "bold" ? BOLD : traits === "timid" ? TIMID : traits === "even" ? EVEN : traitsOf(seed);
    for (let k = 0; k < 60 && !host.urban.seatedNpc(rider); k++) l.tick();
    // As the cheat does: about a point ahead of the admin, the long way along the look.
    const lap = host.skating.circuit(s, 128, 142, 0);
    const out: ShowRide = { seed, lap, laps: 0, tricks: 0, flips: 0, grabs: 0, spins: 0, manuals: 0, grinds: 0, perfect: 0, clean: 0, sloppy: 0, still: 0, plain: 0, bails: 0, path: [] };
    const b = new Body();
    let gate = 0, last = -1, spinning = false, since = 0, still = 0, plain = 0;
    for (let t = 0; t < seconds * TICK_RATE; t++) {
      l.tick();
      ents.loadBody(board, b);
      const sk = b.skate, speed = Math.hypot(b.vx, b.vz);
      if (s.pilot.gate < gate) out.laps++;
      gate = s.pilot.gate;
      if (speed < 0.5) still++;
      const move = sk?.move ?? 0;
      let begun = false;
      if (move !== last) {
        if (move === FLIP || move === SPECIAL) out.flips++;
        else if (move === GRAB) out.grabs++;
        else if (move === MANUAL) out.manuals++;
        else if (move === GRIND || move === SLIDE) out.grinds++;
        begun = move === FLIP || move === SPECIAL || move === GRAB || move === MANUAL || move === GRIND || move === SLIDE;
      }
      const spin = !!sk && sk.spinRate !== 0;
      if (spin && !spinning) {
        out.spins++;
        begun = true;
      }
      spinning = spin;
      last = move;
      if (begun) out.tricks++;
      // A stretch with no trick begun counts once it reaches PLAIN seconds, and on for as long as it lasts.
      since = begun ? 0 : since + 1;
      if (since === PLAIN * TICK_RATE) plain += since;
      else if (since > PLAIN * TICK_RATE) plain++;
      if (sk && sk.landed === 0 && sk.grade !== 0) {
        if (sk.grade === GRADE_PERFECT) out.perfect++;
        else if (sk.grade === GRADE_CLEAN) out.clean++;
        else if (sk.grade === GRADE_SLOPPY) out.sloppy++;
      }
      if (t % 3 === 0) out.path.push([Math.round((t / TICK_RATE) * 10) / 10, round(b.x), round(b.y), round(b.z), round(speed), move === BAIL ? 1 : 0]);
    }
    out.still = Math.round((still / TICK_RATE) * 10) / 10;
    out.plain = Math.round((plain / TICK_RATE) * 10) / 10;
    out.bails = s.bails;
    return out;
  } finally {
    host.shutdown();
  }
}

const round = (v: number): number => Math.round(v * 100) / 100;

if (import.meta.main) {
  const seeds = (arg("--seeds") ?? "1,2,3").split(",").map(Number), seconds = Number(arg("--seconds") ?? 60), traits = arg("--traits") ?? "seeded";
  const rides: ShowRide[] = [];
  for (const seed of seeds) {
    const r = rideShow(seed, seconds, traits);
    rides.push(r);
    console.log(`seed ${seed}: lap ${r.lap} m, laps ${r.laps}, tricks ${r.tricks} (flips ${r.flips}, grabs ${r.grabs}, spins ${r.spins}, manuals ${r.manuals}, grinds ${r.grinds}), perfect/clean/sloppy ${r.perfect}/${r.clean}/${r.sloppy}, still ${r.still} s, plain ${r.plain} s, bails ${r.bails}`);
  }
  const path = arg("--path");
  if (path) writeFileSync(path, JSON.stringify(rides.map((r) => ({ seed: r.seed, columns: ["t", "x", "y", "z", "speed", "bail"], path: r.path }))));
}
