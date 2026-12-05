import { readFileSync } from "node:fs";
import type { ClientSession } from "../../client/core/session.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { joinClips } from "../../shared/anim/clip.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BREACH_ROWS } from "../../shared/sim/breach-params.ts";
import { BTN_ROLL, BTN_SECONDARY, MF_DOWN, MODE_SWIM, MODE_WALK, STAMINA_UNITS, stepOut, type Body } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";

const DEG = Math.PI / 180;
const X = 120, Z = 96;
const SHARK = "core:great_white_shark", SHARDS = 20;
function loadRig() {
  const shark = parsePack(readFileSync(new URL("../../assets/source/core/creatures/great_white_shark/great_white_shark.snpk", import.meta.url)));
  const humans = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-clips/human-clips.snpk", import.meta.url)));
  const bodies = parsePack(readFileSync(new URL("../../assets/source/core/humans/human-bodies/human-bodies.snpk", import.meta.url)));
  return { clips: joinClips([shark.clips, humans.clips]), rigs: [...shark.header.rigs, ...bodies.header.rigs] };
}
let rig: ReturnType<typeof loadRig> | undefined;

export interface Course {
  depth: number;
  angle: number;
  runupTicks?: number;
  rows?: string;
  latency?: number;
  flop?: boolean;
  hull?: { kind: string; z: number };
  bridgeZ?: number;
  shoreZ?: number;
}

export interface Frame {
  readonly session: ClientSession;
  run(ms: number): void;
  input(yaw: number, pitch: number, buttons: number): void;
  capture?(name: string, mount: number): void;
}
export type CameraCrew = (h: Harness, latency: number) => Frame;

function sessionOnly(h: Harness, latency: number): Frame {
  const session = h.join("rider", { latencyMs: latency / 2, jitterMs: latency ? 5 : 0, tcp: true });
  const pilot = h.pilots[0]!;
  return { session, run: ms => h.run(ms), input: (yaw, pitch, buttons) => Object.assign(pilot, { yaw, pitch, buttons }) };
}

function water(c: Course) {
  const map = flatMap(4, { seaLevel: c.depth, spawns: [{ name: "Pool", x: X - 3, z: Z, yaw: 0 }],
    statics: c.bridgeZ !== undefined ? [-3, 0, 3].map(dx => ({ kind: "core:ceiling", x: X + dx, y: c.depth + 2.8, z: c.bridgeZ!, yaw: 0 })) : [] });
  if (c.shoreZ !== undefined) {
    const side = Math.sqrt(map.heights.length);
    for (let iz = 0; iz < side; iz++) {
      const y = Math.max(0, Math.min(c.depth + .45, (iz * 2 - c.shoreZ) * 1.8));
      map.heights.fill(Math.round((y - map.minY) / map.stepY), iz * side, (iz + 1) * side);
    }
  }
  return writeMap(map);
}

function settings(rows = "") {
  const pairs = rows.split(",").filter(Boolean).map(pair => pair.trim());
  for (const pair of pairs) {
    const [name, value, extra] = pair.split("=");
    if (!BREACH_ROWS.some(r => r.name === name) || !value?.trim() || !Number.isFinite(Number(value)) || extra !== undefined)
      throw new Error(`Invalid breach setting ${pair}`);
  }
  return loadConfig({ gus: "[SnarkSettings]\n" + pairs.join("\n") }).rules;
}

/** Each trial starts a joined rider at the bed, turns a short level run upward, and aims at a descending entry. */
export function breachCourse(c: Course, cameraCrew: CameraCrew = sessionOnly) {
  rig ??= loadRig();
  const h = new Harness({}, 17, 60, { dev: true, wild: false, map: water(c), ...rig, config: settings(c.rows) });
  try {
    const f = cameraCrew(h, c.latency ?? 0), { session } = f;
    f.run(1200);
    const client = h.client(session)!, { ents, reg } = h.world, rider = h.host.records.byPid.get(client.pid)!;
    h.host.survival.gods.add(rider.pid);
    const mount = h.host.spawnCreature(SHARK, X, Z, 1, "admin", .25);
    if (mount < 0) throw new Error(`Cannot spawn a shark at the bed of the ${c.depth} m pool`);
    const rec = h.host.records.byPid.get(ents.pid[mount]!)!;
    rec.team = rider.team; rec.saddle = reg.index.get("core:saddle_great_white_shark_tek")!;
    rider.engrams.push(reg.index.get("core:engram-saddle_great_white_shark_tek")!);
    const shard = reg.index.get("core:element_shard")!;
    h.host.items.mint(rec, shard, SHARDS);
    h.host.refreshBody(rec); h.host.creatures.claimed(mount); h.host.creatures.mind.stay(mount, 0xffffffff);
    ents.stamina[mount] = ents.staminaMax[mount]! * STAMINA_UNITS;
    ents.yaw[mount] = 0;
    ents.setPosition(client.ent, X - 1.5, .5, Z); h.world.history.discontinuity(client.ent);
    if (h.host.riding.mount(client, mount) !== RESULT_OK) throw new Error("The rider could not mount the saddled shark");
    let beam = Infinity, hullPlaced = false;
    if (c.hull) {
      const def = reg.vehicle[reg.index.get(c.hull.kind) ?? 0];
      if (def?.movement !== "boat") throw new Error(`Unknown boat ${c.hull.kind}`);
      hullPlaced = h.host.spawnVehicle(c.hull.kind, X, c.hull.z, 0, Math.PI / 2) >= 0;
      beam = Math.max(...def.spec.hullBoxes.map(box => Math.abs(box.at[0]) + box.half[0]));
    }
    f.run(1600);
    if (session.driving !== mount || session.own.mode !== MODE_SWIM) throw new Error("The owner has not received the swimming mount");
    const startCorrections = session.stats.corrections, started = h.world.tick, stamina = ents.stamina[mount]!;
    const met = h.server.players.feet.met;
    const shots: number[] = [], inventory = h.host.items.inv(rec);
    const fired = h.host.projectiles.fired;
    let previous = MODE_SWIM, launch = -1, entry = -1, hit = false, landed = false, beached = false, waiting = false, down = false;
    let exitSpeed = 0, exitAngle = 0, exitZ = 0, apex = -Infinity, apexZ = 0, endZ = 0, firstAirInput = -1;
    let lastStamina = stamina, largestTickCost = 0;
    let minimumStamina = stamina, entryWait = 0, aimed = 0, last = started, previousShards = SHARDS, impactSpeed = 0;
    const shotReady = reg.saddlePulse[rec.saddle]!.interval;
    const pic = (name: string) => f.capture?.(name, mount);
    h.server.players.onMountBreachHit.on(e => {
      if (e === mount) { hit = true; impactSpeed = Math.max(impactSpeed, stepOut.breachHit); }
    });
    for (let frame = 0; frame < 8 * 60; frame++) {
      const tick = h.world.tick, t = tick - started, own: Body = session.own;
      let buttons = BTN_ROLL, pitch = t < (c.runupTicks ?? 12) ? 0 : c.angle * DEG, yaw = 0;
      if (own.mode === MODE_WALK && session.driving === mount && !own.grounded && firstAirInput < 0) firstAirInput = tick;
      if (firstAirInput >= 0) {
        const since = tick - firstAirInput;
        buttons = own.mode === MODE_WALK && since % (shotReady + 2) === 0 ? BTN_SECONDARY : 0;
        yaw = since < 10 ? .45 : 0;
        pitch = c.flop ? 65 * DEG : Math.atan2(own.vy, Math.hypot(own.vx, own.vz));
      }
      f.input(yaw, pitch, buttons); f.run(1000 / 60);
      if (last === h.world.tick) continue;
      last = h.world.tick;
      // A lethal hull strike transfers the mount's cargo to its corpse.
      if (!h.host.records.byPid.has(rec.pid)) break;
      const y = ents.y[mount]!, z = ents.z[mount]!, vy = ents.vy[mount]!, along = Math.hypot(ents.vx[mount]!, ents.vz[mount]!);
      const mode = ents.mode[mount]!, ground = !!(ents.flags[mount]! & F_GROUNDED);
      largestTickCost = Math.max(largestTickCost, lastStamina - ents.stamina[mount]!);
      lastStamina = ents.stamina[mount]!;
      minimumStamina = Math.min(minimumStamina, lastStamina);
      if (t === 10) pic("surge");
      if (previous === MODE_SWIM && mode === MODE_WALK && !ground && launch < 0) {
        launch = last; exitSpeed = Math.hypot(along, vy); exitAngle = Math.atan2(vy, along) / DEG; exitZ = z; pic("exit");
      }
      if (launch >= 0 && entry < 0 && mode === MODE_WALK) {
        if (y > apex) { apex = y; apexZ = z; }
        else if (!waiting) { waiting = true; pic("apex"); }
        aimed = Math.max(aimed, Math.abs(ents.yaw[mount]! < 32768 ? ents.yaw[mount]! : ents.yaw[mount]! - 65536) * 360 / 65536);
      }
      const remaining = inventory.total(shard);
      if (remaining < previousShards) {
        if (h.host.projectiles.fired - fired !== SHARDS - remaining)
          throw new Error(`Shark ${JSON.stringify(c)} spent ${SHARDS - remaining} shards for ${h.host.projectiles.fired - fired} shots at tick ${last}`);
        if (mode === MODE_WALK && !ground && launch >= 0 && entry < 0) { shots.push(last - launch); if (shots.length === 2) pic("aimed-pulse"); }
      }
      previousShards = remaining;
      if (hit && !down) { down = !!(ents.mflags[mount]! & MF_DOWN); if (down) pic("bridge-knock"); }
      if (mode === MODE_WALK && ground && !landed && launch >= 0) {
        landed = true; beached = c.shoreZ !== undefined;
        if (beached) pic("beached");
      }
      if (launch >= 0 && entry < 0 && (previous === MODE_WALK && mode === MODE_SWIM || landed)) {
        entry = last; endZ = z; entryWait = ents.rollWait[mount]!;
        if (!landed && !hit) pic(c.flop ? "flop" : "clean-entry");
      }
      previous = mode;
      if ((entry >= 0 && last - entry > 20) || (down && last > launch + 50)) break;
    }
    const round = (x: number) => Math.round(x * 100) / 100;
    return { depth: c.depth, angle: c.angle, launched: launch >= 0, exitSpeed: round(exitSpeed), exitAngle: round(exitAngle),
      apexAboveWater: launch >= 0 ? round(apex - c.depth) : null, seconds: entry >= 0 ? round((entry - launch) / TICK_RATE) : null,
      distance: entry >= 0 ? round(endZ - exitZ) : null, exitZ, apexZ, endZ, pulseTicks: shots, turn: round(aimed),
      largestTickCost: largestTickCost / STAMINA_UNITS,
      staminaSpent: (stamina - minimumStamina) / STAMINA_UNITS, staminaBar: stamina / STAMINA_UNITS, hit, impactSpeed: round(impactSpeed), down, beached, died: !h.host.records.byPid.has(rec.pid),
      reentered: entry >= 0 && previous === MODE_SWIM, landed, entryWait, seated: client.drive === mount,
      hullPlaced, hullContacts: h.server.players.feet.met - met,
      hullCleared: c.hull && hullPlaced ? entry >= 0 && exitZ < c.hull.z - beam && endZ > c.hull.z + beam && h.server.players.feet.met === met && !hit : null,
      corrections: session.stats.corrections - startCorrections };
  } finally { h.host.shutdown(); }
}
