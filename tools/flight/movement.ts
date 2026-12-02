// Short flights for learning a clean line. Every pilot gets the same geometry, reserve and entry velocity.
import { GATE_LAND, GATE_PASS } from "../../shared/flight/course.ts";
import { mapHeightfield } from "../../shared/world/mapfile.ts";
import { sliceCity } from "../learn/cityroutes.ts";
import { mapOf } from "./lab.ts";
import { Rng } from "../../shared/rng.ts";
import { base, facings, finish, frame, side, wall, type Scene } from "./scenes.ts";

export const MOVEMENTS = ["corner", "rejoin", "gaps", "rooftop"] as const;
export type Movement = typeof MOVEMENTS[number];
export const PROOF_SEED = 11;
export const CHECK_SEEDS = [12, 13, 14];
export const BLIND_SEEDS = [9002, 9011, 9023];
export const CONFIRM_SEEDS = Array.from({ length: 25 }, (_, i) => 9001 + i);

const DISTRICT = "las-vegas-86-102";
let district: ReturnType<typeof sliceCity> | undefined;
let districtGround: ReturnType<typeof mapHeightfield> | undefined;

/** The held-out district comes from the fourth nonoverlapping nine-chunk window of Las Vegas. */
function districtFlight(kind: Movement, seed: number, rng: Rng): Scene {
  district ??= sliceCity(DISTRICT);
  for (let attempt = 0; attempt < 64; attempt++) {
    const city = district(seed + attempt * 97), route = city.city!, gates = city.gates;
    if (route.none) continue;
    let start: number, goals;
    if (kind === "corner") {
      const corners = route.turns.filter((i) => i > 0 && route.parts[i] === "street" && gates[i + 1]!.kind === GATE_PASS);
      if (!corners.length) continue;
      const turn = corners[rng.int(corners.length)]!;
      start = turn - 1;
      goals = gates.slice(turn, turn + 2);
    } else if (kind === "rejoin") {
      start = route.parts.indexOf("climb") - 1;
      const over = route.parts.indexOf("drop");
      if (start < 0 || !gates[over + 1] || gates[over + 1]!.kind !== GATE_PASS) continue;
      goals = gates.slice(over, over + 2);
    } else if (kind === "gaps") {
      start = route.parts.indexOf("into");
      const gap = route.parts.indexOf("gap"), out = route.parts.indexOf("out");
      if (start < 0 || gap !== start + 1 || out !== gap + 1) continue;
      goals = gates.slice(gap, out + 1);
    } else {
      if (gates.at(-1)!.radius !== 2) continue;
      start = gates.length - 3;
      goals = gates.slice(start + 1);
    }
    const a = gates[start]!, g = goals[0]!, yaw = Math.atan2(g.x - a.x, g.z - a.z);
    districtGround ??= mapHeightfield(mapOf(city));
    const pieces: Scene["pieces"] = [];
    if (kind === "gaps") {
      const dx = Math.cos(yaw), dz = -Math.sin(yaw), sign = rng.int(2) ? 1 : -1;
      goals = goals.map((goal, i) => ({ ...goal, x: goal.x + (i ? -1 : 1) * sign * dx * 0.75, z: goal.z + (i ? -1 : 1) * sign * dz * 0.75, hw: Math.min(2.5, goal.hw), hh: Math.min(2.5, goal.hh) }));
      const facing = facings(a.x, a.z, goals);
      for (const [i, goal] of goals.entries()) frame(pieces, goal.x, goal.y, goal.z, facing[i]!.nx, facing[i]!.nz, goal.hw, goal.hh);
    }
    const out = finish({ family: kind, seed, pieces, map: city.map, gates: goals, gear: city.gear,
      start: { x: a.x, y: a.y - 0.9, z: a.z, aloft: true, yaw, speed: rng.range(7, 16) },
      left: rng.range(6.5, 10) }, 16);
    out.start.y -= districtGround.heightAt(a.x, a.z);
    return out;
  }
  throw new Error(`no ${kind} course in ${DISTRICT} for seed ${seed}`);
}

export function movement(kind: Movement, seed: number): Scene {
  const rng = new Rng(73000000 + 100000 * MOVEMENTS.indexOf(kind) + seed);
  if (seed >= 9021 && seed <= 9025) return districtFlight(kind, seed, rng);
  const { fr, s } = base(kind, seed, rng);
  const sign = rng.int(2) ? 1 : -1, h = rng.range(3.2, 6.5);
  s.start.aloft = true;
  s.start.y = h - 0.9;
  s.start.speed = rng.range(7, 16);
  s.left = rng.range(6.5, 10);
  const at = rng.range(22, 32);
  const gate = (f: number, l: number, y: number, hw = 4, hh = 3) => {
    s.gates.push({ kind: GATE_PASS, x: fr.x(f, l), y, z: fr.z(f, l), hw, hh, radius: 0 });
  };
  if (kind === "corner") {
    const half = rng.range(4.5, 7), exit = rng.range(17, 26);
    side(s.pieces, fr, sign * half, 3, at - half, 4, 0);
    const a = sign * half, b = sign * exit;
    wall(s.pieces, fr, at - half, Math.min(a, b), Math.max(a, b), 4, 0);
    wall(s.pieces, fr, at + half + 1, -half, half, 4, 0);
    gate(at, 0, h, half - 1);
    gate(at, sign * exit, h, half - 1);
  } else if (kind === "rejoin") {
    // One seed in six leaves the street open so an unnecessary swerve costs time.
    if (seed % 6 !== 0) {
      const reach = rng.range(4.5, 8);
      wall(s.pieces, fr, at, -reach - sign, reach - sign, 3 + rng.int(2), 0);
    }
    gate(at + 11, 0, h, 4);
    gate(at + 29, 0, h, 3);
  } else if (kind === "gaps") {
    const across = rng.range(3.5, 6), leg = rng.range(17, 25);
    gate(at, sign * across, h + rng.range(-0.5, 1), 2.6, 2.2);
    gate(at + leg, -sign * across, h + rng.range(-0.5, 1), 2.6, 2.2);
    gate(at + leg + 15, -sign * across, h, 4);
    const facing = facings(s.start.x, s.start.z, s.gates);
    for (let i = 0; i < 2; i++) {
      const g = s.gates[i]!, n = facing[i]!;
      frame(s.pieces, g.x, g.y, g.z, n.nx, n.nz, g.hw, g.hh);
    }
  } else {
    const f = at + rng.range(10, 20), l = sign * rng.range(2, 6), top = 2 + rng.int(3) * 2;
    gate(at - 6, l * 0.4, top + rng.range(2.5, 4.5));
    for (let f0 = -3; f0 <= 3; f0 += 3) for (let l0 = -3; l0 <= 3; l0 += 3) {
      s.pieces.push({ id: "core:ceiling", x: fr.x(f + f0, l + l0), y: top - 0.1, z: fr.z(f + f0, l + l0), yaw: fr.yaw });
    }
    for (let y = 1; y < top; y += 2) s.pieces.push({ id: "core:block", x: fr.x(f, l), y, z: fr.z(f, l), yaw: 0 });
    s.gates.push({ kind: GATE_LAND, x: fr.x(f, l), y: top, z: fr.z(f, l), hw: 2, hh: 2, radius: 1.8 });
  }
  return finish(s, 12);
}
