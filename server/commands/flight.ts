// Cheats to watch the server fly a suited body (server/flight.ts): one put by the admin and sent round a slalom of points
// ahead of where they look, after them, away from them, or down where they look. The flyer carries a kite, which its
// pilot glides on between thrusts; `bare` puts one up without it. `spot` stages the flight lab's spot encounter: a flyer
// boosting on a leg ahead sees a dinosaur come and swaps its course a reaction later (server/flight-spot.ts). `city`
// stages the lab's city flight: a route through the streets whose objective changes past its middle (server/flight-city.ts).

import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { GATE_LAND, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { drawCity, type CityRoute } from "../flight-city.ts";
import { SuitCraft } from "../../shared/flight/suit.ts";
import { EVEN } from "../../shared/flight/traits.ts";
import { nativeSurface } from "../../shared/flight/suit-native.ts";
import { hashString } from "../../shared/hash.ts";
import { Rng } from "../../shared/rng.ts";
import { F_ALIVE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { groundStands, groundUnder, stepOnto } from "../../shared/world/collide.ts";
import { castWorld, lookDirection, rayHit } from "../../shared/world/ray.ts";
import type { Console, ConsoleCommand, CommandContext } from "../console.ts";
import type { Flown } from "../flight.ts";
import { drawSpot, spotComes, spotSwap, type SpotDinosaur } from "../flight-spot.ts";
import type { Host } from "../host.ts";
import { placeFree, shellBetween } from "../place.ts";
import { dress } from "./combat.ts";

const SPECIES = "core:civilian";
const PIECES = ["hat", "shirt", "gloves", "pants", "boots"];
/** The kite a flyer carries in its bag. */
const KITE = "core:frond_glider";
/** Metres round the admin within which `flyer` acts on the bodies it flies, and from the map's edge a spot's leg keeps. */
const NEAR = 2 * CHUNK_SIZE, EDGE = 30;

/** A civilian in the full suit at (x, y, z), facing `yaw` (65536ths of a turn), in the air, a kite in its bag or not; -1 where there was no room. */
export function suitedFlyer(host: Host, x: number, y: number, z: number, yaw: number, kite = true, species = SPECIES): number {
  const reg = host.world.reg, ents = host.world.ents;
  const kind = reg.index.get(species);
  if (kind === undefined) return -1;
  const e = host.creatures.spawn(kind, x, z, 1, "admin", y);
  if (e < 0) return -1;
  const rec = host.records.byPid.get(ents.pid[e]!)!;
  for (const piece of PIECES) dress(host, rec, reg.index.get(`core:meridian_${piece}`)!);
  const glider = reg.index.get(KITE);
  if (kite && glider !== undefined) host.items.mint(rec, glider, 1);
  host.refreshBody(rec);
  ents.yaw[e] = rec.yaw = yaw & 0xffff;
  ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
  return e;
}

/** Find room beside the caller before the single spawn request reaches creature modules. */
function cityPlayerBeside(ctx: CommandContext): number {
  const c = ctx.client!, host = ctx.host, world = host.world, b = c.body;
  const species = "core:survivor", kind = world.reg.index.get(species);
  const p = kind === undefined ? undefined : world.reg.move[kind];
  if (!p) return -1;
  const yaw = c.heldYaw * 2 * Math.PI / 65536;
  for (const distance of [2, 1]) for (const turn of [2, -2, 0, 4, 1, -1, 3, -3]) {
    const angle = yaw + turn * Math.PI / 4, dx = distance * Math.sin(angle), dz = distance * Math.cos(angle);
    const steps = Math.ceil(distance / (p.radius * .5));
    let y = b.y, open = true;
    for (let i = 1; i <= steps; i++) {
      const x = b.x + dx * i / steps, z = b.z + dz * i / steps;
      if (b.grounded) {
        const ground = groundUnder(world.hf, x, z, p.radius), top = y + p.stepUp, low = y - p.stepDown;
        if (ground >= low && ground <= top && groundStands(p.slopeCos) && placeFree(world, x, ground, z, p.radius, p.height)) y = ground;
        else if (placeFree(world, x, top, z, p.radius, p.height)) y = stepOnto(world, x, z, low, top, p.radius, p.height, p.slopeCos);
        else y = NaN;
      }
      if (!Number.isFinite(y) || !placeFree(world, x, y + .05, z, p.radius, p.height)) { open = false; break; }
    }
    const x = b.x + dx, z = b.z + dz;
    if (open && !shellBetween(world, b.x, b.y, b.z, x, y + .05, z, p.radius, p.height, 0)) {
      return suitedFlyer(host, x, y + .05, z, c.heldYaw, false, species);
    }
  }
  return -1;
}

/** The flyers near the caller, nearest first. */
function near(ctx: CommandContext): Flown[] {
  const c = ctx.client!, host = ctx.host, ents = host.world.ents, out: { f: Flown; d: number }[] = [];
  for (let e = 0; e < ents.cap; e++) {
    if ((ents.flags[e]! & F_ALIVE) === 0) continue;
    const f = host.flight.get(e);
    // A led player's flight is its trip's (server/led-suit.ts): no cheat steers it or takes its body away.
    if (!f || f.led) continue;
    const d = Math.hypot(ents.x[e]! - c.body.x, ents.z[e]! - c.body.z);
    if (d <= NEAR) out.push({ f, d });
  }
  return out.sort((a, b) => a.d - b.d).map((o) => o.f);
}

/** Where the caller looks: just short of the first thing hit along the look within `reach` (and the height it was hit at), or the point `reach` along it. */
function looked(ctx: CommandContext, reach: number, before = 0.5): { x: number; y: number; z: number; hit: boolean; top: number } {
  const c = ctx.client!, host = ctx.host, ents = host.world.ents, e = c.ent;
  const ox = c.body.x, oy = c.body.y + stanceEye(host.world.reg.move[ents.kind[e]!]!, ents.stance[e]!), oz = c.body.z;
  const d = [0, 0, 0];
  lookDirection(c.heldYaw, c.heldPitch, d);
  const hit = castWorld(host.world, ox, oy, oz, d[0]!, d[1]!, d[2]!, reach, true) !== 0;
  const t = hit ? Math.max(0, rayHit.t - before) : reach, top = hit ? oy + d[1]! * rayHit.t : NaN;
  return { x: ox + d[0]! * t, y: oy + d[1]! * t, z: oz + d[2]! * t, hit, top };
}

/** Lays a slalom of `n` gates round an oval ahead of the caller along their look, in and out of its line, as a loop. */
function slalom(ctx: CommandContext, f: Flown, n: number): void {
  const c = ctx.client!, a = (c.heldYaw / 65536) * 2 * Math.PI, fx = Math.sin(a), fz = Math.cos(a), lx = fz, lz = -fx;
  const ground = ctx.host.world.hf.heightAt(c.body.x, c.body.z);
  const along = 8 + 6 * n, across = 4 + 2.5 * n, cx = c.body.x + fx * (along + 6), cz = c.body.z + fz * (along + 6);
  f.course.clear();
  for (let i = 0; i < 2 * n; i++) {
    // From the near end of the oval round its far end and back, every other gate a little in from the line.
    const t = Math.PI + (i / (2 * n)) * 2 * Math.PI, out = i % 2 === 0 ? 1 : 0.7;
    const u = Math.cos(t) * along * out, v = Math.sin(t) * across * out;
    f.course.add(GATE_PASS, cx + fx * u + lx * v, ground + 3 + (i % 3) * 1.5, cz + fz * u + lz * v, 0, 1, 2.5, 2, 0);
  }
  f.course.faceAlong(ctx.host.world.ents.x[f.e]!, ctx.host.world.ents.z[f.e]!);
  f.loop = true;
}

/** A spot an admin staged: its flyer, the point its leg makes for, its dinosaur once it has come, and who staged it. */
interface Staged {
  n: number;
  f: Flown;
  spot: SpotDinosaur;
  gx: number;
  gz: number;
  other: number;
  otherGen: number;
  by: number;
}

/** A city flight an admin staged: its flyer and route, the course as laid, and the ticks it began, passed the route's middle and changed (-1 before). */
interface CityStaged {
  n: number;
  f: Flown;
  route: CityRoute;
  version: number;
  t0: number;
  passed: number;
  changed: number;
  by: number;
}

/** A host's staged spots and city flights by flyer, and the deadline kinds that bring a dinosaur, swap a course and watch a city flight. */
interface Stage {
  list: Map<number, Staged>;
  cities: Map<number, CityStaged>;
  comes: number;
  swap: number;
  city: number;
  made: number;
  /** Brings spot `n`'s dinosaur by flyer `e` now. */
  come(e: number, n: number): void;
}

const stages = new WeakMap<Host, Stage>();
const PILOTS = ["city-player", "hand"] as const;
const SPOT_WORDS = ["threat", "quarry", "air", "ground", ...PILOTS];

function stagePilot(f: Flown, host: Host, words: string[]): string {
  const pilot = PILOTS.find((name) => words.includes(name));
  f.policy = pilot === "hand" ? "off" : pilot ?? "";
  if (pilot === "city-player") return "the city player";
  if (pilot === "hand") return "the hand pilot";
  return `FlightSuitPolicy (${host.rules.text("FlightSuitPolicy")})`;
}

function alive(host: Host, e: number, gen: number): boolean {
  const ents = host.world.ents;
  return e >= 0 && ents.gen[e] === gen && (ents.flags[e]! & F_ALIVE) !== 0;
}

/** `host`'s staged spots, its deadline kinds asked for the first time. */
function stageOf(host: Host): Stage {
  const had = stages.get(host);
  if (had) return had;
  const list = new Map<number, Staged>();
  /** The spot staged as `n` on flyer `e`, while the cheat still flies it. */
  const live = (e: number, n: number): Staged | null => {
    const s = list.get(e);
    return s && s.n === n && host.flight.get(e) === s.f && alive(host, e, s.f.gen) ? s : null;
  };
  const come = (e: number, n: number): void => {
    const s = live(e, n);
    if (!s) return;
    const o = spotComes(host, e, s.spot, s.gx, s.gz);
    if (typeof o === "string") return;
    s.other = o;
    s.otherGen = host.world.ents.gen[o]!;
    // A reaction later, as the lab swaps one (tools/flight/spot.ts).
    host.deadlines.push(host.world.tick + Math.round(host.rules.num("FlightReactionTicks")), st.swap, e, n);
  };
  const st: Stage = { list, cities: new Map(), comes: 0, swap: 0, city: 0, made: 0, come };
  st.comes = host.deadlines.kind("flyer spot comes", come);
  st.swap = host.deadlines.kind("flyer spot swap", (e, n) => {
    const s = live(e, n);
    if (s && alive(host, s.other, s.otherGen)) spotSwap(host.flight, s.f, s.other, s.spot);
  });
  // Each tick of a staged city flight until its objective changes, as the lab's city family changes it (tools/flight/city.ts).
  st.city = host.deadlines.kind("flyer city", (e, n) => {
    const s = st.cities.get(e), tick = host.world.tick;
    if (!s || s.n !== n || s.changed >= 0 || host.flight.get(e) !== s.f || !alive(host, e, s.f.gen)) return;
    const r = s.route, f = s.f;
    if (s.passed < 0 && f.course.version === s.version && f.pilot.gate > r.half) s.passed = tick;
    if (!((s.passed >= 0 && tick >= s.passed + Math.round(r.delay * TICK_RATE)) || tick >= s.t0 + Math.round(r.latest * TICK_RATE))) {
      host.deadlines.push(tick + 1, st.city, e, n);
      return;
    }
    s.changed = tick;
    const ch = r.change;
    if (ch.kind === "move") {
      f.target = -1;
      f.loop = false;
      f.course.clear().add(GATE_LAND, ch.x, ch.y, ch.z, 0, 1, 2, 2, ch.roof ? 2 : 3);
      f.course.faceAlong(host.world.ents.x[e]!, host.world.ents.z[e]!);
      return;
    }
    const toward = r.gates[Math.min(r.half + 1, r.gates.length - 1)]!, m = ++st.made;
    st.list.set(e, { n: m, f, spot: ch, gx: toward.x, gz: toward.z, other: -1, otherGen: 0, by: s.by });
    st.come(e, m);
  });
  stages.set(host, st);
  return st;
}

/**
 * Stages the lab's city flight of a seed: a suited flyer in the air at its route's start, flown along the streets, over a
 * block and through a gap, its objective changed a seeded moment after it passes the middle. The words pick who flies it;
 * a number is the seed, which stages the same route as the lab's city scene of that seed on the same map.
 */
function stageCity(ctx: CommandContext, words: string[]): string {
  const c = ctx.client!, host = ctx.host, w = host.world, st = stageOf(host);
  for (const [e, s] of st.cities) if (!alive(host, e, s.f.gen)) st.cities.delete(e);
  const word = words.filter((x) => !PILOTS.some((pilot) => x === pilot)).join(" ");
  const seed = /^\d+$/.test(word) ? Number(word) : hashString(word !== "" ? word : `${Math.round(c.body.x)} ${Math.round(c.body.z)}`) % 100000;
  const r = drawCity(w, seed, c.body.x, c.body.z);
  if (typeof r === "string") return r;
  const e = suitedFlyer(host, r.start.x, r.start.y, r.start.z, Math.round((r.start.yaw / (2 * Math.PI)) * 65536), false);
  if (e < 0) return "no room for a flyer at the route's start";
  const f = host.flight.fly(e);
  if (!f) return "it would not fly";
  const who = stagePilot(f, host, words);
  f.pilot.traits = EVEN;
  for (const g of r.gates) f.course.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  f.course.faceAlong(r.start.x, r.start.z);
  const n = ++st.made;
  st.cities.set(e, { n, f, route: r, version: f.course.version, t0: w.tick, passed: -1, changed: -1, by: c.pid });
  host.deadlines.push(w.tick + 1, st.city, e, n);
  const last = r.gates[r.gates.length - 1]!, ch = r.change, mid = r.gates[r.half]!;
  const then = ch.kind === "move" ? `its landing moves ${Math.round(Math.hypot(ch.x - mid.x, ch.z - mid.z))} m off the middle${ch.roof ? " onto a roof" : ""}` : `a ${ch.species.replace("core:", "")} comes ${ch.air ? "in the air" : "on the ground"}, a ${ch.kind}`;
  return `a flyer on a ${r.way} m route through the streets, ${r.turns.length} turns, over a block and through a gap, landing ${r.parts.includes("land") && last.radius === 2 ? "on a roof" : "in a street"}, flown by ${who}; ${r.delay} s past its middle ${then} (seed ${seed})`;
}

/** The city flights staged on `host`: each flyer, the tick its objective changes (or will, once the middle is passed; else at the latest), whether it has, and the dinosaur that came. */
export function stagedCities(host: Host): { e: number; changeAt: number; changed: boolean; kind: string; other: number }[] {
  const st = stages.get(host);
  if (!st) return [];
  return [...st.cities].filter(([e, s]) => alive(host, e, s.f.gen)).map(([e, s]) => {
    const r = s.route, spot = st.list.get(e);
    const changeAt = s.changed >= 0 ? s.changed : s.passed >= 0 ? s.passed + Math.round(r.delay * TICK_RATE) : s.t0 + Math.round(r.latest * TICK_RATE);
    return { e, changeAt, changed: s.changed >= 0, kind: r.change.kind, other: spot && alive(host, spot.other, spot.otherGen) ? spot.other : -1 };
  });
}

/**
 * Stages the lab's spot encounter by the caller: a suited flyer starts beside and behind them boosting on a leg of about
 * 200 m along their look, 10 to 20 m up, and 2 to 3 s on a dinosaur comes where the lab would set it down. The words pick
 * a threat or a quarry, in the air or on the ground, and who flies this flyer; any other word is a seed, which draws the
 * rest alike wherever it is said. Without one the caller's place and look draw it.
 */
function stageSpot(ctx: CommandContext, words: string[]): string {
  const c = ctx.client!, host = ctx.host, w = host.world, ents = w.ents, st = stageOf(host);
  for (const [e, s] of st.list) if (!alive(host, e, s.f.gen) && !alive(host, s.other, s.otherGen)) st.list.delete(e);
  const word = words.filter((x) => !SPOT_WORDS.includes(x)).join(" ");
  // The place to the metre and the look to a 256th of a turn, so that a body settling under the caller draws the same.
  const ox = Math.round(c.body.x), oz = Math.round(c.body.z), yaw = (Math.round(c.heldYaw / 256) * 256) & 0xffff;
  const seed = hashString(word !== "" ? word : `${ox} ${oz} ${yaw}`), rng = new Rng(seed);
  const kindDrawn = rng.int(2), airDrawn = rng.int(2);
  const kind = words.includes("threat") ? "threat" : words.includes("quarry") ? "quarry" : kindDrawn === 0 ? "threat" : "quarry";
  const air = words.includes("air") ? true : words.includes("ground") ? false : airDrawn === 0;
  const leg = rng.range(180, 220), up = rng.range(10, 20), wait = rng.range(2, 3);
  const spot = drawSpot(rng, kind, air);
  const a = (yaw / 65536) * 2 * Math.PI, fx = Math.sin(a), fz = Math.cos(a), lx = fz, lz = -fx;
  const inX = (v: number) => Math.max(EDGE, Math.min(w.hf.sizeX - EDGE, v)), inZ = (v: number) => Math.max(EDGE, Math.min(w.hf.sizeZ - EDGE, v));
  const sx = inX(ox - fx * 8 + lx * 4), sz = inZ(oz - fz * 8 + lz * 4), gx = inX(sx + fx * leg), gz = inZ(sz + fz * leg);
  const e = suitedFlyer(host, sx, w.hf.heightAt(sx, sz) + up, sz, yaw, false);
  if (e < 0) return "no room for a flyer there";
  const f = host.flight.fly(e);
  if (!f) return "it would not fly";
  const who = stagePilot(f, host, words);
  // No character of its own, as the lab's flyers, so that two pilots fly the same body.
  f.pilot.traits = EVEN;
  f.course.add(GATE_PASS, gx, w.hf.heightAt(gx, gz) + up, gz, 0, 1, 3, 3, 0);
  f.course.faceAlong(sx, sz);
  const v = f.craft instanceof SuitCraft ? f.craft.env.boost : 0;
  ents.vx[e] = fx * v;
  ents.vz[e] = fz * v;
  const n = ++st.made, ticks = Math.round(wait * TICK_RATE);
  st.list.set(e, { n, f, spot, gx, gz, other: -1, otherGen: 0, by: c.pid });
  host.deadlines.push(w.tick + ticks, st.comes, e, n);
  const what = spot.species.replace("core:", ""), act = kind === "threat" ? "gets away from it" : "goes after it";
  const way = Math.round(Math.hypot(gx - sx, gz - sz));
  return `a flyer on a ${way} m leg along your look, ${up.toFixed(0)} m up at ${v.toFixed(0)} m/s, flown by ${who}; in ${(ticks / TICK_RATE).toFixed(1)} s a ${what} comes ${spot.dist.toFixed(0)} m from it ${air ? "in the air" : "on the ground"}, and a reaction later it ${act} (seed ${seed})`;
}

/** Takes away the spots and city flights `by` staged, flyer and dinosaur; the flyers and the dinosaurs taken. */
function clearSpots(host: Host, by: number): { flyers: Flown[]; dinosaurs: number } {
  const st = stages.get(host), flyers: Flown[] = [];
  let dinosaurs = 0;
  if (!st) return { flyers, dinosaurs };
  for (const [e, s] of st.list) {
    if (s.by !== by) continue;
    st.list.delete(e);
    if (alive(host, s.other, s.otherGen)) {
      host.creatures.remove(s.other);
      dinosaurs++;
    }
    flyers.push(s.f);
  }
  for (const [e, s] of st.cities) {
    if (s.by !== by) continue;
    st.cities.delete(e);
    if (!flyers.includes(s.f)) flyers.push(s.f);
  }
  return { flyers, dinosaurs };
}

export function addFlightCommands(con: Console): void {
  const commands: ConsoleCommand[] = [
    {
      name: "flyer",
      usage: "<city-player|slalom [gates] [bare]|spot [threat|quarry] [air|ground] [city-player|hand] [seed]|city [city-player|hand] [seed]|chase|flee|here|land [city-player|hand]|stop|clear>",
      examples: ["flyer city-player", "flyer land city-player", "flyer slalom", "flyer slalom 8", "flyer slalom 4 bare", "flyer spot threat air city-player", "flyer spot quarry hand", "flyer city hand 62", "flyer chase", "flyer flee", "flyer land", "flyer clear"],
      help: "city-player puts the trained city flyer beside you and sends it to the surface you look at, up to 96 m away. Looking at the side of a building picks its roof. land city-player gives the nearest flyer that policy and destination. land hand gives control back to the hand pilot. Put a person in a flying suit beside you, a kite in their bag to glide on between thrusts (bare: none), and send them round a slalom of twice as many gates round an oval ahead of where you look, again and again; or send the nearest one after you, away from you, to hover by you, or down where you look. spot stages the flight lab's encounter: a flyer boosting on a leg of about 200 m along your look sees a dinosaur come 2 to 3 s on, a threat it gets away from or a quarry it goes after, in the air or on the ground, flown by the city player or the hand pilot (hand), else as FlightSuitPolicy says; a seed word stages the same spot wherever it is said, and without one the same place and look do. city stages the lab's city flight of a seed on the ground about you: 400 to 700 m through the streets, over a block and through a gap to a landing, and a second or two past its middle the landing moves (odd seeds) or a dinosaur comes (even ones); flown as spot says. stop lets them go; clear takes every one near you away, and your spots and city flights with their dinosaurs.",
      admin: true,
      run(ctx, args) {
        const c = ctx.client;
        if (!c || c.ent < 0) return "this needs a body; you have none right now";
        const host = ctx.host, flight = host.flight, what = args[0] ?? "slalom";
        if (what === "slalom") {
          const bare = args.includes("bare"), count = args[1] === "bare" ? undefined : args[1];
          const n = Math.max(2, Math.min(8, Math.round(Number(count ?? 4)) || 4));
          const a = (c.heldYaw / 65536) * 2 * Math.PI;
          const e = suitedFlyer(host, c.body.x + Math.sin(a) * 3, host.world.hf.heightAt(c.body.x, c.body.z) + 2, c.body.z + Math.cos(a) * 3, c.heldYaw, !bare);
          if (e < 0) return "no room for a flyer there";
          const f = flight.fly(e);
          if (!f) return "it would not fly";
          slalom(ctx, f, n);
          return `a flyer${bare ? " with no kite" : " with a kite"} going round ${2 * n} gates ahead of you, over and over`;
        }
        if (what === "spot") return stageSpot(ctx, args.slice(1));
        if (what === "city") return stageCity(ctx, args.slice(1));
        const list = near(ctx);
        if (what === "clear") {
          const spots = clearSpots(host, c.pid), gone = new Set<number>();
          for (const f of [...spots.flyers, ...list]) {
            if (gone.has(f.e) || !alive(host, f.e, f.gen)) continue;
            gone.add(f.e);
            host.creatures.remove(f.e);
          }
          const dinos = spots.dinosaurs > 0 ? ` and ${spots.dinosaurs} dinosaur${spots.dinosaurs === 1 ? "" : "s"}` : "";
          return `took away ${gone.size} flyer${gone.size === 1 ? "" : "s"}${dinos}`;
        }
        const player = what === "land" ? args[1] : what;
        if (player === "city-player") {
          const weights = flight.cityModel(true);
          if (typeof weights === "string") return `city player weights unavailable: ${weights}`;
          const at = looked(ctx, 96, 0);
          const hf = host.world.hf;
          const side = at.hit && rayHit.ny < 0.65;
          const x = Math.max(0.5, Math.min(hf.sizeX - 0.5, at.x - (side ? 2 * rayHit.nx : 0)));
          const z = Math.max(0.5, Math.min(hf.sizeZ - 0.5, at.z - (side ? 2 * rayHit.nz : 0)));
          const y = side ? nativeSurface(host.world, x, z) : at.hit ? at.top : hf.heightAt(x, z);
          if (side && y < at.top) return "aim at a building with a roof or at the ground";
          let f: Flown | undefined = list[0];
          if (what !== "land") {
            const e = cityPlayerBeside(ctx);
            if (e < 0) return "no room for a flyer there";
            f = flight.fly(e) ?? undefined;
          }
          if (!f) return "flyer city-player puts the city player beside you";
          f.target = -1;
          f.loop = false;
          f.policy = player;
          f.course.clear().add(GATE_LAND, x, y, z, 0, 1, 2, 2, 2.5);
          return "the city player is heading for the landing";
        }
        const f = list[0];
        if (!f) return "no flyer near you; flyer slalom puts one by you";
        f.loop = false;
        if (what === "chase") {
          flight.follow(f, c.ent, false, 2);
          return "it is coming after you";
        }
        if (what === "flee") {
          flight.follow(f, c.ent, true, 40);
          return "it is getting away from you";
        }
        if (what === "here") {
          f.target = -1;
          f.course.clear().add(GATE_STOP, c.body.x + 2, c.body.y + 2.5, c.body.z + 2, 0, 1, 2, 2, 1.5);
          return "it is coming to hover by you";
        }
        if (what === "land") {
          if (args[1] === "hand") f.policy = "off";
          const at = looked(ctx, 120);
          f.target = -1;
          // On a roof where the look meets one, else on the ground under the point.
          const ground = host.world.hf.heightAt(at.x, at.z), y = at.hit && at.top > ground + 0.3 ? at.top : ground;
          f.course.clear().add(GATE_LAND, at.x, y, at.z, 0, 1, 2, 2, 2.5);
          return at.hit ? "it is coming down where you look" : "it is coming down where you look, as far as you can see";
        }
        if (what === "stop") {
          flight.stop(f.e);
          return "it is on its own again";
        }
        return `no "${what}"; one of city-player, slalom, spot, city, chase, flee, here, land, stop, clear`;
      },
    },
  ];
  con.add(...commands);
}
