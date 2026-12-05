// Rows for the ion cannon's strike (server/ion.ts): what one costs the tick where it lands and the ticks after, while what
// it broke falls, at radii of 6, 10, 14 and 20 m and three levels of damage. In three places: a 2,000-piece stone box base,
// the 20,000-piece fortress, and downtown Miami's 9 by 9 chunks of the map's own pieces. Each strike comes down on the
// roof at its place, as a landing does (Ion.landAt), on pieces nothing struck before.
//
//   bun tools/bench/ion.ts                 every place, every radius and damage
//   bun tools/bench/ion.ts --base          one place: --base, --fortress or --city
//   bun tools/bench/ion.ts --radius 10 --damage 2000   one row
//
// Pin it with taskset to two cores, and run it again on two others.

import uplink from "../../modules/uplink.ts";
import { layFortress } from "../../server/commands/fortress.ts";
import { ION_RADIUS, type Ion } from "../../server/ion.ts";
import type { EntityRecord } from "../../server/records.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { DMG_EXPLOSIVE } from "../../shared/sim/damage.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { miamiSlice } from "../../tests/fixtures/cityslice.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import type { Harness } from "../../tests/fixtures/net.ts";
import { camp } from "../../tests/kit/kit.ts";
import { boxBase, layBase } from "./base.ts";

type Section = (title: string) => void;
type Row = (name: string, value: number, unit: string, budget?: number | null) => void;

export const RADII = [6, 10, 14, 20] as const;
export const DAMAGES = [2000, 6000, 15000] as const;
/** Strikes a row takes, each on pieces nothing struck before, after one not timed, as a server's first. */
const STRIKES = 11;
const SPOTS = STRIKES + 1;
/** The longest a fall is waited for after a strike. */
const FALL_TICKS = 60 * 30;

export interface IonMeasure {
  /** The strike itself, each: the beam's cast, the blast told, and every blow it landed. */
  strike: number[];
  /** The whole tick each strike's fall took, each tick, and the ticks to the last piece down after each. */
  fall: number[];
  falls: number[];
  /** A quiet tick's middle before the strikes. */
  quiet: number;
  /** Pieces struck, and gone, by each strike. */
  struck: number[];
  gone: number[];
}

/** A place to strike: its harness, the caller, and where each strike of a row comes down. */
interface Place {
  h: Harness;
  by: EntityRecord;
  ion: Ion;
  spots: { x: number; z: number }[];
}

const median = (v: readonly number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;
const worst = (v: readonly number[]): number => v.reduce((a, b) => Math.max(a, b), 0);

/** A camp on a flat map 1 km a side, with the caller of the Reds at its corner and nothing near it. */
function flat(): { h: Harness; by: EntityRecord } {
  const c = camp({ place: { map: writeMap(flatMap(16)), at: () => ({ x: 40, z: 40 }) }, tribe: "Reds", god: true, host: { modules: [uplink] } });
  return { h: c.h, by: c.me };
}

/** STRIKES stone box bases of 2,000 pieces, of a tribe other than the caller's, a strike for each on its middle. */
function bases(): Place {
  const { h, by } = flat();
  const reg = h.reg, owner = h.host.records.newTeam();
  const spots: { x: number; z: number }[] = [];
  for (let k = 0; k < SPOTS; k++) {
    const [cx, cz] = [130 + (k % 4) * 250, 160 + Math.floor(k / 4) * 300];
    layBase(h.world.structs, boxBase(reg, "stone", cx - 21, h.world.hf.heightAt(cx, cz), cz - 21, 14, 3, 2000), owner, (kind) => (reg.defs[kind] as { hp?: number }).hp ?? 1000);
    // A little off the middle, on a room's roof rather than a wall's top.
    spots.push({ x: cx + 1.5, z: cz + 1.5 });
  }
  return { h, by, ion: h.host.ion, spots };
}

/** The 20,000-piece fortress, 80 m a side, struck at places 20 to 25 m apart inside its walls: the wider strikes overlap. */
function fortress(): Place {
  const { h, by } = flat();
  layFortress(h.host, 512, 512, 80, 8, 0);
  const spots = Array.from({ length: SPOTS }, (_, k) => ({ x: 482 + (k % 4) * 20 + 1.5, z: 487 + Math.floor(k / 4) * 25 + 1.5 }));
  return { h, by, ion: h.host.ion, spots };
}

/** Downtown Miami, struck at STRIKES of its tallest places 90 m apart or more. */
function city(): Place {
  const slice = miamiSlice();
  const c = camp({ place: { map: writeMap(slice.map), at: () => ({ x: 410, z: 118 }) }, tribe: "Reds", god: true, rules: { CityBreaksPerMinute: 100000 }, host: { modules: [uplink] } });
  const h = c.h, structs = h.world.structs, side = slice.map.dims.chunksX * 64;
  const tops: { x: number; z: number; top: number }[] = [];
  for (let z = 40; z < side - 40; z += 16) for (let x = 40; x < side - 40; x += 16) tops.push({ x, z, top: structs.topIn(x, z, x, z) });
  tops.sort((a, b) => b.top - a.top);
  const spots: { x: number; z: number }[] = [];
  for (const t of tops) if (spots.length < SPOTS && spots.every((s) => Math.hypot(s.x - t.x, s.z - t.z) >= 90)) spots.push(t);
  return { h, by: c.me, ion: h.host.ion, spots };
}

/** Pieces standing. */
function pieces(h: Harness): number {
  let n = 0;
  for (const t of h.world.structs.chunks) if (t) n += t.live;
  return n;
}

/**
 * Strikes `place` at each spot with `radius` and `damage`, and runs the fall after each to its end. `plain` sets off the
 * same blast as a plain explosive of nobody's at the same place instead, to tell the strike's cost from the fall's.
 */
export function measure(place: Place, radius: number, damage: number, plain = false): IonMeasure {
  const { h, by, ion, spots } = place;
  const out: IonMeasure = { strike: [], fall: [], falls: [], quiet: 0, struck: [], gone: [] };
  const ticks: number[] = [];
  const tick = h.server.tick.bind(h.server);
  h.server.tick = () => {
    const t = performance.now();
    tick();
    ticks.push(performance.now() - t);
  };
  h.run(2000);
  ticks.length = 0;
  h.run(2000);
  out.quiet = median(ticks);
  const host = h.host, combat = host.combat;
  const hit = (x: number, z: number): void => {
    if (!plain) return void ion.landAt(by, x, z, radius, damage);
    const y = ion.find(x, z, by).y;
    combat.blast({ ...ion.source(by, x, z, damage), by: null, type: DMG_EXPLOSIVE, built: undefined }, x, y + 0.05, z, radius);
  };
  for (const [k, s] of spots.entries()) {
    if (k === 0) {
      hit(s.x, s.z);
      h.run(3000);
      continue;
    }
    const hitsBefore = combat.structureHits, before = pieces(h);
    // A collection first, so a pause for what the ticks before left is not counted as the strike's.
    Bun.gc(true);
    const t = performance.now();
    hit(s.x, s.z);
    out.strike.push(performance.now() - t);
    out.struck.push(combat.structureHits - hitsBefore);
    ticks.length = 0;
    let n = 0;
    do {
      h.run(1000 / TICK_RATE);
      n++;
    } while ((host.build.collapse.busy || host.cityCollapse.waiting > 0) && n < FALL_TICKS);
    out.fall.push(...ticks);
    out.falls.push(n);
    out.gone.push(before - pieces(h));
  }
  h.server.tick = tick;
  return out;
}

export const PLACES = { base: { label: "a 2,000-piece stone base", make: bases }, fortress: { label: "the 20,000-piece fortress", make: fortress }, city: { label: "downtown Miami", make: city } } as const;

export function ionRows(section: Section, record: Row, only: readonly (keyof typeof PLACES)[] = ["base", "fortress", "city"], radii: readonly number[] = RADII, damages: readonly number[] = DAMAGES): void {
  for (const name of only) {
    const p = PLACES[name];
    section(`Ion strikes on ${p.label}, ${STRIKES} a row on fresh pieces: the strike itself, then the whole tick while what it broke falls`);
    for (const radius of radii) {
      for (const damage of damages) {
        const place = p.make();
        const m = measure(place, radius, damage);
        place.h.host.shutdown();
        const gate = name === "base";
        const tag = `${radius} m, ${damage}`;
        record(`${tag}: the strike, median`, median(m.strike), "ms", gate ? 1 : null);
        record(`${tag}: the strike, worst`, worst(m.strike), "ms", gate ? 4 : null);
        record(`${tag}: pieces struck, mean; gone, mean`, m.struck.reduce((a, b) => a + b, 0) / m.struck.length, "");
        record(`${tag}:   gone, mean`, m.gone.reduce((a, b) => a + b, 0) / m.gone.length, "");
        record(`${tag}: ticks to the last piece down, median; worst`, median(m.falls), "");
        record(`${tag}:   worst`, worst(m.falls), "");
        record(`${tag}: a tick while it falls, median (quiet ${m.quiet.toFixed(2)})`, median(m.fall), "ms");
        record(`${tag}:   worst`, worst(m.fall), "ms");
      }
    }
    // The fall is the building's work, whatever broke the pieces: the same blast as a plain explosive, at the default reach.
    for (const damage of damages) {
      const place = p.make();
      const m = measure(place, ION_RADIUS, damage, true);
      place.h.host.shutdown();
      const tag = `plain explosive, ${ION_RADIUS} m, ${damage}`;
      record(`${tag}: the blast, median`, median(m.strike), "ms");
      record(`${tag}:   gone, mean`, m.gone.reduce((a, b) => a + b, 0) / m.gone.length, "");
      record(`${tag}: a tick while it falls, median`, median(m.fall), "ms");
      record(`${tag}:   worst`, worst(m.fall), "ms");
    }
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const value = (name: string): number | null => (args.includes(`--${name}`) ? Number(args[args.indexOf(`--${name}`) + 1]) : null);
  const only = (Object.keys(PLACES) as (keyof typeof PLACES)[]).filter((k) => args.includes(`--${k}`));
  const r = value("radius"), d = value("damage");
  let missed = false;
  ionRows(
    (title) => console.log(`\n${title}`),
    (name, v, unit, budget = null) => {
      const verdict = budget === null ? "" : v <= budget ? `  ok (budget ${budget})` : `  MISS (budget ${budget})`;
      if (verdict.includes("MISS")) missed = true;
      console.log(`  ${name.padEnd(64)} ${v.toFixed(v < 10 ? 3 : 1).padStart(10)} ${unit}${verdict}`);
    },
    only.length > 0 ? only : undefined,
    r !== null ? [r] : undefined,
    d !== null ? [d] : undefined,
  );
  process.exit(missed ? 1 : 0);
}
