// Rows for small details (client/core/details/): forty dodos landing at once 5 to 25 m off, and a hundred going down at
// once within 40 m, as a client sees them: its own work a frame (reading what they did, making the bursts, moving the
// particles and writing them into the packet), the particles alive and drawn, the draws, triangles and bytes sent, and
// the share of the screen the see-through dust covers; and a firefight's strikes landing 5 to 40 m off, drawn and not
// (client/core/shot-strikes-late.ts). `bun tools/bench/details.ts` runs these alone.

import { CORE_CONTENT } from "../../content/core.ts";
import { Assets } from "../../client/core/assets/assets.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Details } from "../../client/core/details/details.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { Characters } from "../../client/core/render/characters.ts";
import { DETAIL_FLOATS, FramePacket } from "../../client/core/render/packet.ts";
import { Splashes } from "../../client/core/render/splashes.ts";
import { WaterHitRing } from "../../client/core/water-hits.ts";
import { ShotStrikes } from "../../client/core/shot-strikes-late.ts";
import { SURFACE_BODY, SURFACE_BUILT, SURFACE_GROUND, SURFACE_VEHICLE } from "../../shared/net/rockets.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { AnimState, CUE_LAND, CUE_TORPOR } from "../../shared/anim/pose.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { GEAR_COUNT } from "../../shared/sim/entities.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { buildCorePack } from "../pack/build.ts";

type Section = (title: string) => void;
type Row = (name: string, value: number, unit: string, budget?: number | null) => void;

const at = (times: number[], q: number): number => {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]!;
};

export function benchDetails(section: Section, record: Row): void {
  const reg = compileContent(CORE_CONTENT).registry!;
  const pack = parsePack(buildCorePack());
  const characters = new Characters(reg, pack, new Assets(reg, pack));
  const hf = buildProvingHeightfield();
  const dodo = reg.index.get("core:dodo")!;
  const [X, Z] = [256, 362];

  // A stone and a wooden half wall to strike, side by side 12 m ahead.
  const structs = new StructureStore({ chunksX: 32, chunksZ: 32 }, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const walls = ["core:half_wall_stone", "core:half_wall_wood"].map((id, k) => structs.add(reg.index.get(id)!, X - 2 + k * 4, hf.heightAt(X, Z + 12), Z + 12, 0, 0, 1));
  /** With `strikes`, that many a second are told, in turn on the ground, a wall, a vehicle and a body; drawn when `drawing`. */
  const run = (title: string, tier: string, birds: number, place: (k: number) => [number, number], set: (s: AnimState, t: number) => void, out: { section: Section; record: Row } = { section, record }, plunges = false, strikes = 0, drawing = true, harvest = false): void => {
    out.section(title);
    const details = new Details(reg, pack.header.details, pack.palette, (k) => characters.creature(k));
    // With plunges: a body falls into water every half second, a dodo to a rex in turn, 10 to 30 m off (render/splashes.ts).
    const splashes = plunges ? new Splashes(details) : null, ring = new WaterHitRing();
    if (splashes) splashes.hits = ring;
    const p = new FramePacket();
    p.tier = tierOf(tier);
    const cam = new Camera();
    [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [X, hf.heightAt(X, Z) + 1.7, Z, 0, -0.1];
    cam.aspect = 19.5 / 9;
    cam.update();
    const r = new RemoteSample();
    const st = new AnimState();
    const spots = Array.from({ length: birds }, (_, k) => place(k));
    const struck = strikes > 0 && drawing ? new ShotStrikes(reg, { details, cam, tier: p.tier, world: { hf, structs } }) : null;
    const tree = reg.index.get("core:tree")!, hatchet = reg.index.get("core:hatchet")!;
    const choppers = Array.from({ length: 4 }, (_, i) => [X - 3 + 2 * i, Z + 8] as const);
    let told = 0;
    const times: number[] = [];
    let [alive, drawn, fill, bytes] = [0, 0, 0, 0];
    // Ten seconds at sixty frames a second, the occasion a second in.
    for (let f = 0; f < 600; f++) {
      const tick = 1000 + f * 0.5;
      const t = (tick - 1030) / TICK_RATE;
      r.count = 0;
      r.tick = tick;
      for (let k = 0; k < birds; k++) {
        st.unpack(0, 0);
        set(st, t);
        const n = r.count++;
        const [x, z] = spots[k]!;
        [r.id[n], r.kind[n], r.x[n], r.y[n], r.z[n], r.yaw[n], r.flags[n]] = [100 + k, dodo, x, hf.heightAt(x, z), z, k, st.grounded ? 1 : 0];
        r.colors.fill(0, n * 6, n * 6 + 6);
        r.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
        [r.span[n], r.grown[n], r.seat[n], r.hasLook[n]] = [0, 0, 0, 0];
        r.anim[n] = st.pack();
        r.cue[n] = st.packCue();
      }
      p.beginFrame();
      const ms = tick * (1000 / TICK_RATE);
      if (splashes && f % 30 === 0) {
        // In view among the birds, as if on water: what it costs, not where it lands, is measured.
        const size = [0.22, 0.6, 1.26, 1.7][(f / 30) % 4]!, [x, z] = ahead((f / 30) % 20, 10, 30, 20);
        ring.push("plunge", x, z, hf.heightAt(x, z), ms, tick, size, 7 + (f % 7), 0, 0, 500 + f, dodo);
      }
      const t0 = performance.now();
      splashes?.frame(ms, p.tier);
      // The strikes due by this frame, each told where a shot ended: what a frame of shots tells, then drawn at its end.
      for (; strikes > 0 && told < f * (strikes / 60); told++) {
        const kind = told % 4, [x, z] = ahead(told % 23, 5, 40, 23), wall = kind === 1;
        const sx = wall ? X - 2 + (told % 2) * 4 : x, sz = wall ? Z + 11.9 : z, sy = hf.heightAt(sx, sz) + (kind === 0 ? 0 : 1);
        struck?.tell(sx, sy, sz, 0, kind === 0 ? 1 : 0, kind === 0 ? 0 : -1, [SURFACE_GROUND, SURFACE_BUILT, SURFACE_VEHICLE, SURFACE_BODY][kind]!, wall ? walls[told % 2]! : 3, 0, ms);
      }
      if (harvest && f % 30 === 0) {
        for (let i = 0; i < choppers.length; i++) {
          const [x, z] = choppers[i]!;
          struck!.blow(tree, hatchet, x, hf.heightAt(x, z) + 1.2, z, 0, .1, -.995, ms, i === 0);
        }
      }
      struck?.flush();
      details.frame(p, cam, r, [], [], null, hf, p.tier, ms);
      times.push(performance.now() - t0);
      alive = Math.max(alive, details.pool.count);
      drawn = Math.max(drawn, p.detailCount);
      fill = Math.max(fill, p.detailFill);
      bytes = Math.max(bytes, p.detailCount * DETAIL_FLOATS * 4);
    }
    const pool = p.tier.details.pool;
    out.record("details' own work a frame, median", at(times, 0.5), "ms", 0.25);
    out.record("details' own work a frame, worst of 600", at(times, 1), "ms", 2);
    out.record(`particles alive at most (the tier's pool ${pool})`, alive, "", pool);
    out.record("particles drawn at most: two triangles each, in two draws", drawn, "", pool);
    out.record("bytes of particles sent in a frame, at most", bytes / 1024, "KB", 160);
    out.record(`see-through dust's share of the screen at most (the tier's ${p.tier.details.fill})`, fill, "screens", p.tier.details.fill * 1.25);
    out.record("bursts thinned for the screen's fill", details.thinned, "particles");
    if (harvest) out.record("chopping impacts drawn", struck!.blows, "");
    if (strikes > 0 && !harvest) out.record("strikes' particles alive at most", alive, "", 100);
    if (struck) out.record(`strikes drawn of ${told} told`, struck.drawn, "");
  };

  // Forty in a ring 5 to 25 m ahead, all landing from a throw's height at once.
  const ahead = (k: number, near: number, far: number, n: number): [number, number] => {
    const a = (k / n) * 2.4 - 1.2;
    const d = near + ((k * 7) % n) * ((far - near) / n);
    return [X + Math.sin(a) * d, Z + Math.cos(a) * d];
  };
  const landing = (s: AnimState, t: number): void => {
    if (t < 0) s.grounded = false;
    else [s.cue, s.cueStart] = [CUE_LAND, 1030 & 255];
  };
  const down = (s: AnimState, t: number): void => {
    if (t >= 0) [s.out, s.cue, s.cueStart] = [true, CUE_TORPOR, 1030 & 255];
  };
  // Once unrecorded, so the rows are of code already compiled, as a client's is after its first minute.
  const quiet = { section: (_: string): void => {}, record: (): void => {} };
  run("", "medium", 40, (k) => ahead(k, 5, 25, 40), landing, quiet);
  for (const tier of ["medium", "lowpoly"]) {
    run(`Small details (${tier}): forty dodos landing at once, 5 to 25 m off`, tier, 40, (k) => ahead(k, 5, 25, 40), landing);
    run(`Small details (${tier}): a hundred dodos going down at once within 40 m`, tier, 100, (k) => ahead(k, 2, 40, 100), down);
    run(`Small details (${tier}): a hundred going down, and a plunge every half second`, tier, 100, (k) => ahead(k, 2, 40, 100), down, { section, record }, true);
  }
  // A firefight's strikes over ten seconds, with no bodies: told and none drawn, at the cap, and at eight times it.
  run("", "medium", 0, () => [X, Z], landing, quiet, false, 240, true);
  for (const [told, drawing] of [[30, false], [30, true], [240, true]] as const) {
    run(`Small details (medium): ${told} strikes a second 5 to 40 m off${drawing ? "" : ", none drawn"}`, "medium", 0, () => [X, Z], landing, { section, record }, false, told, drawing);
  }
  run("Harvest (medium): four choppers at two blows/s and 240 shot strikes/s", "medium", 0, () => [X, Z], landing, { section, record }, false, 240, true, true);
}

if (import.meta.main) {
  benchDetails(
    (title) => console.log(`\n${title}`),
    (name, value, unit, budget = null) => console.log(`  ${name.padEnd(76)} ${value.toFixed(value < 10 ? 3 : 1).padStart(10)} ${unit}${budget === null ? "" : value <= budget ? `  ok (budget ${budget})` : `  MISS (budget ${budget})`}`),
  );
}
