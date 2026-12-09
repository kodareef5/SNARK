// What the sound producers read of the player each frame, taken from the session, and the session's changes to
// structures and nodes handed to build.ts. Kept apart so that the producers depend on a few plain fields, not the session.
// Rows of pieces that break are left to break-effects.ts, which asks for one sound a cell of them.

import { LOOK_SEX } from "../../../shared/anim/look.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { SESSION_ALIVE, SESSION_CREATING, SESSION_DEAD } from "../../../shared/net/protocol.ts";
import { MODE_FLYER } from "../../../shared/sim/character.ts";
import { hourOfDay } from "../../../shared/sim/clock.ts";
import { isAircraft, isSkateboard } from "../../../shared/sim/vehicle.ts";
import { handleIndex } from "../../../shared/ids.ts";
import { Found, type ChunkTable } from "../../../shared/world/structures.ts";
import type { NodeSpot } from "../../../shared/world/nodes.ts";
import type { ClientSession } from "../session.ts";
import { FIELDS_SEEN } from "../fields-seen.ts";
import type { SkyClock } from "../sky.ts";
import type { BuiltNear, Ride, SoundView, Sounds } from "./sounds.ts";
import { HeldBuildings, HeldPieces, type AmbienceMap } from "./ambience.ts";

const found = new Found();
const rows = new Found();
const spot: NodeSpot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
const held = new WeakMap<ClientSession, { buildings: HeldBuildings; pieces: HeldPieces }>();
const ride: Ride = { way: "car", speed: 0 };
/** A structure the music hears as Tek: a Tek tier's piece, a Tek device, a teleporter, the uplink or a terminal. */
const TEK_ID = /(^|[:_])tek(_|$)|teleporter|uplink|workstation|travel_terminal/;
const tekKinds = new WeakMap<Registry, Uint8Array>();

/** What the player drives or rides, as the music hears travel. */
function rideOf(session: ClientSession): Ride {
  const own = session.own, v = session.registry.vehicle[own.kind];
  ride.way = v ? (isSkateboard(v) ? "board" : isAircraft(v) ? "air" : "car") : own.mode === MODE_FLYER && !own.grounded ? "air" : "beast";
  ride.speed = Math.hypot(own.vx, own.vz);
  return ride;
}

/** Counts the structures within about `r` metres of (x, z) that the player's tribe owns, and the Tek ones. */
function builtNear(session: ClientSession, x: number, z: number, r: number, out: BuiltNear): void {
  out.own = out.tek = 0;
  const structs = session.world?.structs;
  if (!structs) return;
  const reg = session.registry, team = session.tribe.team;
  let tek = tekKinds.get(reg);
  if (!tek) tekKinds.set(reg, (tek = Uint8Array.from(reg.defs, (d) => (d?.type === "structure" && TEK_ID.test(d.id) ? 1 : 0))));
  const n = structs.query(x - r, z - r, x + r, z + r, rows);
  for (let i = 0; i < n; i++) {
    const ref = rows.refs[i]!;
    const t: ChunkTable | null | undefined = structs.chunks[Math.floor(ref / 65536)];
    if (!t) continue;
    const slot = ref & 0xffff;
    if (team !== 0 && t.owner[slot] === team) out.own++;
    if (tek[t.kind[slot]!] === 1) out.tek++;
  }
}

/** The session's buildings and the pieces of its chunks, as the ambience reads them near the ear. */
function mapOf(session: ClientSession): AmbienceMap {
  let m = held.get(session);
  if (!m) held.set(session, (m = { buildings: new HeldBuildings(), pieces: new HeldPieces() }));
  m.buildings.of = session.buildings;
  m.pieces.of = session.world?.structs ?? null;
  return m;
}

/** The player as the producers hear them, at the hour the sky shows where the app keeps one. */
export function soundView(session: ClientSession, sky: SkyClock | null = null): SoundView {
  const alive = session.sessionState === SESSION_ALIVE && session.ownHandle !== 0;
  const own = session.own;
  const field = session.nodeField;
  return {
    ownId: handleIndex(session.ownHandle),
    body: alive && session.driving < 0 ? own : null,
    suit: alive && session.driving < 0 ? own : null,
    own: {
      alive,
      x: own.x,
      y: own.y,
      z: own.z,
      act: own.act,
      actTicks: own.actTicks,
      sportGrip: own.sportGrip,
      react: session.survivorReact,
      held: own.held,
      female: (session.ownLook?.[LOOK_SEX] ?? 0) === 1,
      vitals: session.hasVitals ? session.vitals : null,
      tick: session.serverTick,
      level: session.progress.level,
      engrams: session.progress.engrams.length,
    },
    vehicle: !alive ? -1 : session.driving >= 0 ? session.driving : own.seat > 0 ? own.seat - 1 : -1,
    // What the music reads of the player: a menu with no body, its tribe, its ride and what stands near.
    menu: session.sessionState === SESSION_CREATING || session.sessionState === SESSION_DEAD,
    team: session.tribe.team,
    ride: alive && session.driving >= 0 ? rideOf(session) : null,
    built: (x, z, r, out) => builtNear(session, x, z, r, out),
    airSupport: session.airSupport,
    // The supply drops are heard at the tick they are drawn at.
    supply: { list: session.supply, tick: session.tickClock },
    orbs: session.world?.orbs,
    fields: FIELDS_SEEN.of?.(session) ?? null,
    // People are heard by the lines they say, the talk open and the bodies gone out cold (people.ts).
    speech: session.speech,
    talk: session.talk,
    outs: session.outs,
    map: mapOf(session),
    hour: sky ? sky.hour : hourOfDay(session.serverTick, session.dayOffset, session.clock),
    radio: { tick: session.tickClock, dayOffset: session.dayOffset, scales: session.clock, city: session.world?.mapId ?? "" },
    ownRadio: alive ? session.ownRadio : 0,
    turned: sky?.turned ?? false,
    trees: (x, z, r) => (field ? field.store.query(x - r, z - r, x + r, z + r, found) : 0),
    lit: (x, z, r, out) => {
      const structs = session.world?.structs;
      if (!structs) return;
      const campfire = session.registry.index.get("core:campfire_lit") ?? -1;
      const n = structs.query(x - r, z - r, x + r, z + r, rows);
      for (let i = 0; i < n; i++) {
        const ref = rows.refs[i]!;
        const t: ChunkTable | null | undefined = structs.chunks[Math.floor(ref / 65536)];
        const slot = ref & 0xffff;
        const kind = t?.kind[slot] ?? 0;
        if (t && session.registry.burning[kind] === 1) out.push(t.x[slot]!, t.y[slot]!, t.z[slot]!, kind);
        // A wreck ablaze crackles as a campfire does, in its voice.
        else if (t && session.registry.ablaze[kind] === 1 && campfire >= 0) out.push(t.x[slot]!, t.y[slot]! + 1, t.z[slot]!, campfire);
      }
    },
  };
}

/** Hands the session's changes to structures and nodes to `sounds`, from now on. */
export function hearSession(session: ClientSession, sounds: Sounds): void {
  const beforeStructure = session.onStructure;
  session.onStructure = (was, kind, x, y, z, hpWas, hp, cause) => {
    beforeStructure?.(was, kind, x, y, z, hpWas, hp, cause);
    if (!sounds.build.merged(was, kind, cause)) sounds.build.structure(was, kind, x, y, z, hpWas, hp, cause);
  };
  const beforeNode = session.onNode;
  session.onNode = (chunk, index, used, crushed, form) => {
    beforeNode?.(chunk, index, used, crushed, form);
    const field = session.nodeField;
    if (!field || crushed && session.predictedTrees?.hidden(chunk * 65536 + index)) return;
    field.source.at(chunk, index, spot);
    if (spot.kind !== 0) {
      if (crushed) sounds.build.treeImpact(spot.kind, spot.x, spot.y, spot.z);
      else sounds.build.node(spot.kind, spot.x, spot.y, spot.z, !used);
    }
  };
}
