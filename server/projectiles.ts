// A shot is judged as its shooter saw it. A rifle round is one piece, tested against the bodies of Combat.viewTick, and
// told with the tick's rounds that fly (EVENT_BOLTS) as one with no speed that ended where it hit.
// An arrow flies one piece a tick. On the tick it is fired it first flies from the view tick up to now. A round with a blast
// goes off where it ends, and one that carries a light (the flare) flies as a prop every client draws (weapons-plan.md, W6).
// A round that flies and has a blast has a number: it is told by it (EVENT_ROCKET), and its blast says it.

import { TAU } from "../shared/math/scalar.ts";
import { BOLTS_MOST, BOLT_MINE, BOLT_SECOND_BARREL, BOLT_SILENCED, BOLT_WET, packBolt, writeBolt } from "../shared/net/bolts.ts";
import type { BitWriter } from "../shared/net/codec.ts";
import { EVENT_BLAST, EVENT_BOLTS, EVENT_ROCKET, EVENT_SHOT, SHOT_HEARD, S_EVENT } from "../shared/net/protocol.ts";
import { MADE_METAL, MADE_UNKNOWN, ROCKET_AGE_MOST, ROCKET_IDS, SURFACE_AIR, SURFACE_BODY, SURFACE_BUILT, SURFACE_GROUND, SURFACE_VEHICLE, SURFACE_WATER, writeBlast, writeRocket } from "../shared/net/rockets.ts";
import { madeBy } from "../shared/net/made.ts";
import { Rng } from "../shared/rng.ts";
import { aimSeed, aimShot, scopeFitted, shotAim, shotDir, zeroUnits } from "../shared/sim/aim.ts";
import { BTN_SECONDARY, Body } from "../shared/sim/character.ts";
import { shotRays } from "../shared/content/registry.ts";
import { falloff } from "../shared/sim/damage.ts";
import { FISTS } from "../shared/sim/weapon.ts";
import { F_ALIVE, F_PROP } from "../shared/sim/entities.ts";
import { QUALITY_MUL } from "../shared/sim/items.ts";
import { FLIGHT_TICKS, HITSCAN_RANGE, WATER_SPEED, flyEnd, flyStep, launchSpeed, piece, type Flight } from "../shared/sim/projectiles.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { HIT_NONE, HIT_STRUCTURE, HIT_TERRAIN, castWorld, lookDirection, rayHit } from "../shared/world/ray.ts";
import { bodyAlong, seaHere } from "../shared/world/water.ts";
import type { Combat, Source } from "./combat.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";
import { event, type Bus } from "./events/bus.ts";
import type { SkyTarget } from "./sky.ts";

/** Who fired a round, as its messages name it: a client, or a body no client runs (one of Cast's people or a mount, id -1, no name). */
export interface Shooter {
  readonly ent: number;
  readonly id: number;
  readonly name: string | null;
}

/** One more than this in flight and the oldest is dropped. */
export const MAX_FLYING = 4096;
/** Arrows left standing where they landed. */
export const MAX_STUCK = 2048;
export const STUCK_TICKS = 60 * TICK_RATE;
/** Horizontal metres, and the ticks between pickup checks. */
const PICKUP_REACH = 1.2;
const PICKUP_EVERY = 5;
/** Clients within this many metres of a shot are sent it. */
const HEARD = SHOT_HEARD;
/** Rounds kept to be told together. One more and those kept are told at once. */
const TOLD_MOST = 1024;
/** Clients within this many metres of the way a round flies are told of it too, however far its muzzle: it may be coming at them. */
const SEEN = 100;
/** The longest way taken for a round with no reach, in metres: past it a round is not looked for. */
const WAY_MOST = 600;
/** A stuck arrow stands this many metres back from what it hit. */
const STAND_OUT = 0.06;
const MAX_THROWN = 256;
/** A throw adds LOFT of upward speed. A bounce keeps BOUNCE of the speed into the surface and SLIDE of the speed along it. */
const GRAVITY = 9.81;
const LOFT = 2.5;
const BOUNCE = 0.4;
const SLIDE = 0.7;
const REST_SPEED = 1.2;
/**
 * A flare (a round that carries a light) rises as it was fired and, once it falls, sinks no faster than FLARE_FALL metres a
 * second and keeps FLARE_DRIFT of its speed across the ground each second, as a flare under its little canopy; it is out
 * where it lands, or after FLARE_TICKS. Ours: ARK says only that it lights "until it hits the ground" (Flare Gun, DEV157).
 */
export const FLARE_FALL = 2.5;
export const FLARE_DRIFT = 0.25;
export const FLARE_TICKS = 90 * TICK_RATE;
const FLARE_KEEP = Math.pow(FLARE_DRIFT, 1 / TICK_RATE);
/** A round that goes off on something stops this many metres short of it, so the blast is on the near side. */
export const BLAST_OUT = 0.05;
/** `at.target` for a round that met a craft in the sky (server/sky.ts), as -1 is the world and -2 water. */
const SKY_TARGET = -3;
/** `lastEnd.on` for a round a field's shell stopped (server/fields.ts). */
export const FIELD_TARGET = -4;
/** Ticks between the times a numbered round looks for clients that have come within hearing of it. A power of two. */
const LATE_EVERY = 8;
/** A grenade this near over the ground goes off on it. */
const GROUND_NEAR = 0.5;

export interface ProjectilesContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly items: Items;
  readonly combat: Combat;
  readonly bus: Bus;
}

const PROJECTILE_HIT = event("projectile.hit");

interface Flying extends Flight {
  gravity: number;
  ammo: number;
  weapon: number;
  quality: number;
  draw: number;
  /** The shooter's record id and entity index, so the shot skips its own shooter. */
  by: number;
  self: number;
  /** Where it left from. */
  ox: number;
  oy: number;
  oz: number;
  /** The last tick it may fly, and the tick it has been flown through. */
  until: number;
  flown: number;
  /** The metres it has gone, and the metres at which it is gone (0 for one with no reach). */
  gone: number;
  reach: number;
  /** `wet` means its weapon works under water. `under` means it is under water now. */
  wet: boolean;
  under: boolean;
  /** Its weapon had a silencer: a survivor it hits is not shown its side. */
  silenced: boolean;
  /** Its number if it goes off where it ends and is told by number, else 0. */
  id: number;
  /** The tick it left at, as its shooter saw it. */
  born: number;
  /** Its shooter's team, and the pass it carries through fields (Combat.passOf). */
  team: number;
  pass: number;
  /** A mount's bolt: it passes the bodies of its team. */
  mount: boolean;
}

interface Thrown extends Flight {
  item: number;
  quality: number;
  by: number;
  team: number;
  pass: number;
  until: number;
  /** The prop entity that shows it. */
  ent: number;
  gen: number;
  resting: boolean;
}

interface Flare extends Flight {
  gravity: number;
  pass: number;
  until: number;
  /** The prop entity that shows it. */
  ent: number;
  gen: number;
}

interface Stuck {
  ent: number;
  gen: number;
  ammo: number;
  until: number;
}

/** What a missile met as it went off (Projectiles.detonate). */
export interface MissileEnd {
  /** The body it struck, or -1. */
  body: number;
  /** The world as castWorld met it (HIT_NONE for nothing), what it met there and the way out of it. */
  what: number;
  ref: number;
  nx: number; ny: number; nz: number;
  water: boolean;
  sky: boolean;
}

export class Projectiles {
  /** Counters for tests and measurement. */
  fired = 0;
  struck = 0;
  recovered = 0;
  /** Where the last shot ended. `on` is an entity index, -1 for the world, or -2 for water. */
  readonly lastEnd = { x: 0, y: 0, z: 0, on: -1 };

  private readonly ctx: ProjectilesContext;
  private readonly flying: Flying[] = [];
  private readonly stuck: Stuck[] = [];
  private readonly thrown: Thrown[] = [];
  private readonly flares: Flare[] = [];
  /** Grenades that went off, and rounds that went off where they ended. */
  bursts = 0;
  blasts = 0;
  /** W5: a grenade with a cloud went off (server/clouds.ts): `item`, where, and its thrower's pid. */
  onCloud: ((item: number, x: number, y: number, z: number, by: number) => void) | null = null;
  /** While `fling` sends a throw or a vehicle's gun fires: the round kept is told to its shooter too. */
  private toShooter = false;
  /** While a vehicle's gun fires: the vehicle's entity, which the round names as its shooter. -1 otherwise. */
  private firing = -1;
  private secondBarrel = false;
  /**
   * The rounds of one ray fired since they were last told, told together (EVENT_BOLTS): where each left on the ground and
   * where its way ends there; its start and way as the message says them; then its ammunition, the whole ticks since it
   * left, what it is besides (BOLT_ bits), the metres it had gone if it has ended, the share of full speed it left at,
   * the entity that fired it, whose it is (a client's id), and whether its shooter is told of it too.
   */
  private readonly told = new Float64Array(TOLD_MOST * 4);
  private readonly toldEnded = new Float32Array(TOLD_MOST);
  /** The height each left at, for an eye away to ask of the sky there. */
  private readonly toldY = new Float32Array(TOLD_MOST);
  private readonly toldSpeed = new Float32Array(TOLD_MOST);
  /** Whether the flight `fly` last ended met something: the ground, a wall, water or a body. One out of reach did not. */
  private stopped = false;
  private readonly toldPacked = new Uint32Array(TOLD_MOST * 5);
  private readonly toldAmmo = new Uint16Array(TOLD_MOST);
  private readonly toldBack = new Uint8Array(TOLD_MOST);
  private readonly toldFlags = new Uint8Array(TOLD_MOST);
  private readonly toldEcho = new Uint8Array(TOLD_MOST);
  private readonly toldShooter = new Int32Array(TOLD_MOST);
  private readonly toldBy = new Int32Array(TOLD_MOST);
  private toldCount = 0;
  /** Numbered rounds, by number: whether one flies, its start and way as the message says them, and a byte a client slot told of it. */
  private readonly numberFlies = new Uint8Array(ROCKET_IDS);
  private readonly numberPacked = new Uint32Array(ROCKET_IDS * 5);
  private numberTold: Uint8Array;
  private toldWide: number;
  private lastNumber = 0;
  /** Numbered rounds that fly. */
  private numbered = 0;
  /** Per content kind: the MADE_ a structure or a node of it is. */
  private readonly madeOf: Uint8Array;
  /** What the round being ended met: the unit way out of it, and its SURFACE_ and MADE_. */
  private readonly met = { nx: 0, ny: 1, nz: 0, surface: SURFACE_AIR, made: MADE_UNKNOWN };
  private readonly stuckKind: number;
  private readonly liveKind: number;
  private readonly liveByItem = new Map<number, number>();
  private readonly flareKind: number;
  private readonly rng: Rng;
  private readonly eyeAt = new Float64Array(3);
  private readonly dir = [0, 0, 0];
  private readonly body = new Body();
  private readonly src: Source = { by: null, x: 0, z: 0, item: 0, base: 0, type: 0, quality: 1, draw: 1, attack: 1, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0 };
  /** A round's own, filled by `bring`, so the share its distance leaves it never reaches a blast. */
  private readonly round: Source = { by: null, x: 0, z: 0, item: 0, base: 0, type: 0, quality: 1, draw: 1, attack: 1, torporInstant: 0, torporOver: 0, torporSeconds: 0, buff: 0, far: 1 };
  /**
   * Where the last ray `cast` ended: the point, metres from its origin, the body it hit (-1 for none), its zone, the
   * structure it met (-1 for none), `on` as lastEnd's, what castWorld said of the world it met, the field whose shell
   * stopped it (-1 for none) and the reach it was cast to.
   */
  private readonly at = { x: 0, y: 0, z: 0, t: 0, target: -1, zone: 0, panel: -1, built: -1, on: -1, what: HIT_NONE, ref: 0, nx: 0, ny: 1, nz: 0, sky: null as SkyTarget | null, field: -1, reach: HITSCAN_RANGE };
  /** While a mount's round is landed: its Source says so. */
  private mounting = false;
  /** The team of the mount whose bolt `flight` sends. */
  private mountTeam = 0;
  /** Rays the last shot sent, and how many of them hit a body: for tests and measurement. */
  readonly lastShot = { rays: 0, hits: 0 };

  /** Told of every shot (where it left, who fired it, whether silenced) and every blast (where, and the survivor whose
   * it was), whatever it hits or misses: what the people about hear (server/cast/host.ts). */
  readonly heard: ((kind: "shot" | "blast", x: number, z: number, by: string | null, silenced: boolean, from?: number) => void)[] = [];

  constructor(ctx: ProjectilesContext, seed: number) {
    this.ctx = ctx;
    this.stuckKind = ctx.world.reg.index.get("core:arrow_stuck") ?? 0;
    const kinds = ctx.world.reg.index;
    this.liveKind = kinds.get("core:grenade_live") ?? 0;
    for (const name of ["grenade_smoke", "grenade_poison"]) {
      const item = kinds.get(`core:${name}`), live = kinds.get(`core:${name}_live`);
      if (item !== undefined && live !== undefined) this.liveByItem.set(item, live);
    }
    this.flareKind = ctx.world.reg.index.get("core:flare_live") ?? 0;
    this.rng = new Rng(seed);
    this.madeOf = Uint8Array.from(ctx.world.reg.defs, (d) => (d?.type === "structure" || d?.type === "node" ? madeBy(d.material) : MADE_UNKNOWN));
    this.toldWide = ctx.game.clients.length;
    this.numberTold = new Uint8Array(ROCKET_IDS * this.toldWide);
    // A new connection has seen none of the rockets its slot was told about.
    const forget = (c: Client): void => {
      if (c.closed || this.numbered === 0 || c.id >= this.toldWide) return;
      for (let at = c.id; at < this.numberTold.length; at += this.toldWide) this.numberTold[at] = 0;
    };
    ctx.game.sessions.onEnter.on(forget);
    ctx.game.sessions.onPresence.on(forget);
  }

  get flyingCount(): number {
    return this.flying.length;
  }

  get stuckCount(): number {
    return this.stuck.length;
  }

  get thrownCount(): number {
    return this.thrown.length;
  }

  get flareCount(): number {
    return this.flares.length;
  }

  /** For tests: the number of flying round `i`, 0 for one that has none. */
  numberAt(i: number): number {
    return this.flying[i]!.id;
  }

  /** For tests. */
  flareAt(i: number): { x: number; y: number; z: number; vy: number; ent: number } {
    return this.flares[i]!;
  }

  /** For tests: where flying round `i` is, and how fast it goes. */
  flyingAt(i: number): { x: number; y: number; z: number; vx: number; vy: number; vz: number } {
    return this.flying[i]!;
  }

  /** For tests. */
  thrownAt(i: number): { x: number; y: number; z: number; resting: boolean } {
    return this.thrown[i]!;
  }

  /**
   * Fires one round of `ammo` from `weapon` from the eye of `c`'s body, judged at its view tick. The seams later work adds
   * to (planning/reference/weapons-plan.md, "Files more than one project touches"): `aim` gives each ray's direction, `ray`
   * judges a round with no speed and `flight` sends one that flies.
   */
  launch(c: Client, rec: EntityRecord, weapon: number, quality: number, ammo: number, draw: number): void {
    const { world, combat } = this.ctx;
    const reg = world.reg;
    const e = c.ent;
    if (e < 0 || ammo === 0) return;
    const d = this.dir;
    const rays = shotRays(reg, weapon, ammo);
    this.aim(c, rec, weapon, 0, d, rays, ammo);
    const view = combat.viewTick(c);
    combat.eye(e, this.eyeAt, combat.originTick(c), true, c);
    const ox = this.eyeAt[0]!, oy = this.eyeAt[1]!, oz = this.eyeAt[2]!;
    this.fired++;
    if (reg.ammoLight[ammo]! > 0) {
      this.flare(ammo, draw, ox, oy, oz, d, this.ctx.combat.passOf(rec));
      return;
    }
    this.lastShot.rays = rays;
    this.lastShot.hits = 0;
    this.silencedShot = this.silenced(rec);
    if (rays > 1) this.pellets(c, rec, weapon, quality, ammo, rays, ox, oy, oz, view);
    else if (reg.ammoSpeed[ammo]! <= 0) this.ray(c, rec, weapon, quality, ammo, ox, oy, oz, d, view);
    else this.flight(c, rec, weapon, quality, ammo, draw, ox, oy, oz, d, view);
  }

  /** The body of the shot `fireFrom` makes: no client, so every client near is told of it. */
  private readonly npc = { ent: -1, id: -1, name: null as string | null };

  /**
   * Fires one round of `ammo` from `weapon` held by body `e`, which no client runs (one of Cast's people), from its eye
   * along the look (yaw, pitch in wire units, fractions allowed), through the weapon's cone as an aimed shot. It is judged
   * now: there is no view to rewind to. The rounds, hits and messages are a survivor's shot's.
   */
  fireFrom(e: number, rec: EntityRecord, weapon: number, quality: number, ammo: number, yaw: number, pitch: number): void {
    const { world, combat } = this.ctx;
    const reg = world.reg;
    if (e < 0 || ammo === 0) return;
    const d = this.dir;
    const rays = shotRays(reg, weapon, ammo);
    const b = this.body;
    world.ents.loadBody(e, b);
    const handle = world.ents.handleOf(e);
    aimShot(b, BTN_SECONDARY, reg.weapon[weapon] ?? FISTS, reg.tamedMove[b.kind]!, yaw, pitch, false, handle, world.tick);
    if (rays > 1) {
      shotAim.yaw = Math.fround(shotAim.yaw);
      shotAim.pitch = Math.fround(shotAim.pitch);
      shotAim.cone = Math.fround(shotAim.cone);
    }
    this.shotSeed = aimSeed(handle, world.tick);
    shotDir(this.shotSeed, 0, shotAim.yaw, shotAim.pitch, shotAim.cone, d);
    combat.eye(e, this.eyeAt);
    const ox = this.eyeAt[0]!, oy = this.eyeAt[1]!, oz = this.eyeAt[2]!;
    const npc = this.npc;
    npc.ent = e;
    this.fired++;
    if (reg.ammoLight[ammo]! > 0) {
      this.flare(ammo, 1, ox, oy, oz, d, this.ctx.combat.passOf(rec));
      return;
    }
    this.lastShot.rays = rays;
    this.lastShot.hits = 0;
    this.silencedShot = this.silenced(rec);
    const now = world.tick;
    if (rays > 1) this.pellets(npc, rec, weapon, quality, ammo, rays, ox, oy, oz, now);
    else if (reg.ammoSpeed[ammo]! <= 0) this.ray(npc, rec, weapon, quality, ammo, ox, oy, oz, d, now);
    else this.flight(npc, rec, weapon, quality, ammo, 1, ox, oy, oz, d, now);
  }

  /**
   * Whether the weapon in `rec`'s hand has a silencer, which needs no switching on: others are told the shot is silenced and
   * draw no flash, and a survivor it hits is not shown its side. Creatures still hear it (Silencer Attachment), and it is
   * told to as many clients as any shot (HEARD): how far the quiet shot carries is on no page (DEV146).
   */
  private silenced(rec: EntityRecord): boolean {
    const items = this.ctx.items;
    const inv = items.inv(rec);
    return inv.hotbar >= 0 && rec.held >= 0 && items.attachmentOf(inv, inv.hotbar + rec.held) === "silencer";
  }

  /**
   * The direction ray `k` of a shot from `weapon` leaves `c`'s body in, into `out`: the look as the input gave it, with the
   * body's kick and, through a scope, its sway, within the weapon's cone, at the place the seed of the body's handle and
   * this tick gives (shared/sim/aim.ts). The body is as this tick's step left it, as the shooter's client predicted it, so
   * its own tracer is this ray. The rays of a shot of many (W3) are more `k`: for one of `rays` above 1, the aim and cone
   * are kept as the 32-bit floats EVENT_SHOT carries them in, so every client lays the same rays (`shotSeed` keeps the seed).
   */
  /** The zero a session has dialled for its sight, metres (server/gaze.ts, D1083), 0 for none. */
  zero: (c: Client) => number = () => 0;

  private aim(c: Client, rec: EntityRecord, weapon: number, k: number, out: number[], rays = 1, ammo = 0): void {
    const { world, items } = this.ctx;
    const ents = world.ents;
    const reg = world.reg;
    const e = c.ent;
    const b = this.body;
    ents.loadBody(e, b);
    const inv = items.inv(rec);
    const slot = inv.hotbar >= 0 && rec.held >= 0 ? inv.hotbar + rec.held : -1;
    const handle = ents.handleOf(e);
    // The aimed look's 256ths of a unit, and a zero that lifts a flying round to cross the look where it was dialled (D1083).
    const zero = ammo !== 0 ? zeroUnits(this.zero(c), reg.ammoSpeed[ammo]!, reg.ammoGravity[ammo]!) : 0;
    aimShot(b, c.heldButtons, reg.weapon[weapon] ?? FISTS, reg.tamedMove[b.kind]!, ents.yaw[e]! + c.heldFineYaw / 256, ents.pitch[e]! + c.heldFinePitch / 256, scopeFitted(reg, inv, slot), handle, world.tick, zero);
    if (rays > 1) {
      shotAim.yaw = Math.fround(shotAim.yaw);
      shotAim.pitch = Math.fround(shotAim.pitch);
      shotAim.cone = Math.fround(shotAim.cone);
    }
    this.shotSeed = aimSeed(handle, world.tick);
    shotDir(this.shotSeed, k, shotAim.yaw, shotAim.pitch, shotAim.cone, out);
  }

  /** The seed of the shot `aim` last aimed. */
  private shotSeed = 0;
  /** Whether the shot being made has a silencer on its weapon (`silenced`). */
  private silencedShot = false;

  /**
   * A round of `rays` pellets (M3): each is its own ray of the cone from the seed, tested against the bodies of the view
   * tick and landed alone, as one round of one ray is. The shot is told once, by its aim, cone and seed in place of where it
   * ended, and each client lays the same rays (client/core/shots.ts). One shell and one use were spent for all of them.
   */
  private pellets(c: Shooter, rec: EntityRecord, weapon: number, quality: number, ammo: number, rays: number, ox: number, oy: number, oz: number, view: number): void {
    const d = this.dir;
    const { yaw, pitch, cone } = shotAim;
    const seed = this.shotSeed;
    this.tell(c, ox, oy, oz, ammo, yaw, pitch, cone, rays, seed, this.silencedShot);
    for (let k = 0; k < rays; k++) {
      shotDir(seed, k, yaw, pitch, cone, d);
      this.cast(c.ent, ox, oy, oz, d, view, this.ctx.combat.passOf(rec));
      this.strike(rec, weapon, quality, ammo, ox, oy, oz);
    }
  }

  /**
   * A round with no speed is not flown. It is one piece along `d` from the origin, tested at the shooter's view tick, and
   * kept to be told with the tick's rounds as one that ended where the piece did.
   */
  private ray(c: Shooter, rec: EntityRecord, weapon: number, quality: number, ammo: number, ox: number, oy: number, oz: number, d: readonly number[], view: number): void {
    const a = this.cast(c.ent, ox, oy, oz, d, view, this.ctx.combat.passOf(rec));
    this.keep(c, ox, oy, oz, d, ammo, 0, this.silencedShot ? BOLT_SILENCED : 0, Math.max(a.t, 0.1), 0, 0);
    this.strike(rec, weapon, quality, ammo, ox, oy, oz);
  }

  /**
   * Where one ray along `d` from the origin ends, against fields, the world, water and the bodies of the view tick, into
   * `at`. `self` is skipped, and so are the bodies of `spareTeam` if not 0. `pass` goes through the fields it passes.
   */
  private cast(self: number, ox: number, oy: number, oz: number, d: readonly number[], view: number, pass: number, most = HITSCAN_RANGE, spareTeam = 0, skipStructure = -1, clearWorld = false): typeof this.at {
    const { world, combat } = this.ctx;
    const hf = world.hf;
    const sea = hf.seaLevel;
    let reach = most;
    let on = -1;
    // Water stops a round fired from above it: the sea, or a lake's surface.
    if (oy > sea && d[1]! < 0 && (sea - oy) / d[1]! < reach && seaHere(hf.water, ox + (d[0]! * (sea - oy)) / d[1]!, oz + (d[2]! * (sea - oy)) / d[1]!)) {
      reach = (sea - oy) / d[1]!;
      on = -2;
    }
    const lake = bodyAlong(hf.water, ox, oy, oz, d[0]!, d[1]!, d[2]!, reach);
    if (lake < reach) {
      reach = lake;
      on = -2;
    }
    let built = -1;
    const a = this.at;
    a.reach = most;
    // A shell the shooter does not pass stops it, as the field stood at the view tick.
    let field = -1;
    const table = combat.fields.table;
    if (table.rows > 0) {
      const shell = table.ray(pass, ox, oy, oz, d[0]!, d[1]!, d[2]!, reach, view);
      if (shell < reach) {
        reach = shell;
        field = table.hit;
        on = FIELD_TARGET;
        a.nx = table.nx;
        a.ny = table.ny;
        a.nz = table.nz;
      }
    }
    const what = clearWorld ? HIT_NONE : castWorld(world, ox, oy, oz, d[0]!, d[1]!, d[2]!, reach, false, skipStructure);
    a.what = what;
    if (what !== HIT_NONE) {
      reach = rayHit.t;
      on = -1;
      field = -1;
      if (what === HIT_STRUCTURE) built = rayHit.ref;
      // The cast of bodies that follows may cast the world again.
      a.ref = rayHit.ref;
      a.nx = rayHit.nx;
      a.ny = rayHit.ny;
      a.nz = rayHit.nz;
    }
    let target = combat.castBodies(self, ox, oy, oz, d[0]!, d[1]!, d[2]!, reach, 0, view, 0, spareTeam);
    let t = target >= 0 ? combat.t : reach;
    if (target >= 0) field = -1;
    // A craft in the sky nearer than what it met, judged where it was at the view tick (server/sky.ts).
    const sky = combat.sky.targets.length > 0 ? combat.sky.ray(ox, oy, oz, d[0]!, d[1]!, d[2]!, t, view) : null;
    if (sky) {
      target = SKY_TARGET;
      t = combat.sky.t;
      field = -1;
    }
    a.sky = sky;
    a.field = field;
    a.x = ox + d[0]! * t;
    a.y = oy + d[1]! * t;
    a.z = oz + d[2]! * t;
    a.t = t;
    a.target = target;
    a.zone = combat.zone;
    a.panel = combat.panel;
    a.built = built;
    a.on = on;
    return a;
  }

  /** Lands the round the last `cast` ended: on the body it hit, or on the structure it met, at the share its distance leaves it. */
  private strike(rec: EntityRecord, weapon: number, quality: number, ammo: number, ox: number, oy: number, oz: number): void {
    const a = this.at;
    if (a.target === SKY_TARGET && a.sky) {
      this.lastShot.hits++;
      this.ended(a.x, a.y, a.z, -1);
      // A round with a blast goes off on the hull, and its blast is the whole of its harm, as on a body.
      if (this.ctx.world.reg.ammoBlast[ammo]! > 0) {
        const per = a.t > 0 ? 1 / a.t : 0;
        this.meet(SURFACE_VEHICLE, MADE_METAL, (ox - a.x) * per, (oy - a.y) * per, (oz - a.z) * per);
        this.explode(rec, weapon, quality, ammo, 1, ox, oz, a.x, a.y, a.z, -1);
      } else this.ctx.combat.sky.strike(a.sky, this.bring(rec, weapon, quality, ammo, 1, ox, oz, a.t), false, a.x, a.y, a.z);
      return;
    }
    // A round with a blast goes off where it ended, on a body or a little short of the world, the water or a shell. A miss
    // into the sky meets nothing and is lost.
    if (this.ctx.world.reg.ammoBlast[ammo]! > 0 && (a.target >= 0 || a.t < a.reach)) {
      const out = a.target >= 0 ? 0 : Math.min(BLAST_OUT, a.t);
      const k = a.t > 0 ? out / a.t : 0;
      // The way it came, for what it met.
      const per = a.t > 0 ? 1 / a.t : 0;
      const dx = (a.x - ox) * per, dy = (a.y - oy) * per, dz = (a.z - oz) * per;
      if (a.target >= 0) this.metBody(a.target, dx, dy, dz);
      else if (a.what !== HIT_NONE) this.metWorld(a.what, a.ref, a.nx, a.ny, a.nz, dx, dy, dz);
      else if (a.field >= 0) this.meet(SURFACE_AIR, MADE_UNKNOWN, a.nx, a.ny, a.nz);
      else this.meet(SURFACE_WATER, MADE_UNKNOWN, 0, 1, 0);
      this.ended(a.x, a.y, a.z, a.target >= 0 ? a.target : a.on);
      this.explode(rec, weapon, quality, ammo, 1, ox, oz, a.x - (a.x - ox) * k, a.y - (a.y - oy) * k, a.z - (a.z - oz) * k, a.target);
      return;
    }
    if (a.target >= 0) {
      this.lastShot.hits++;
      this.hit(rec, weapon, quality, ammo, 1, ox, oy, oz, a.target, a.zone, a.x, a.y, a.z, this.silencedShot, a.panel);
      return;
    }
    this.ended(a.x, a.y, a.z, a.on);
    if (a.field >= 0) {
      this.ctx.combat.strikeField(a.field, this.bring(rec, weapon, quality, ammo, 1, ox, oz, a.t), 1, false, a.x, a.y, a.z);
      return;
    }
    if (a.built >= 0) this.ctx.combat.hitStructure(this.bring(rec, weapon, quality, ammo, 1, ox, oz, a.t), a.built, a.x, a.y, a.z);
  }

  /** A round that flies leaves along `d`, and is flown from the view tick up to now before it joins the others. */
  private flight(c: Shooter, rec: EntityRecord, weapon: number, quality: number, ammo: number, draw: number, ox: number, oy: number, oz: number, d: readonly number[], view: number): void {
    const silenced = this.silencedShot;
    const world = this.ctx.world;
    const reg = world.reg;
    const now = world.tick;
    const sea = world.hf.waterAt(ox, oz);
    const wet = reg.saddlePulse[weapon] != null || (reg.weapon[weapon]?.wet ?? false);
    const full = reg.ammoSpeed[ammo]!;
    const speed = launchSpeed(full, draw) * (wet && oy < sea ? WATER_SPEED : 1);
    const back = now - view;
    const f: Flying = {
      x: ox, y: oy, z: oz, vx: d[0]! * speed, vy: d[1]! * speed, vz: d[2]! * speed,
      gravity: reg.ammoGravity[ammo]!, ammo, weapon, quality, draw, by: rec.pid, self: c.ent, ox, oy, oz,
      until: now + FLIGHT_TICKS, flown: now, gone: 0, reach: reg.ammoReach[ammo]!, wet, under: oy < sea, silenced,
      // One at full speed that will go off has a number, while there is one to give: its message says no other speed.
      id: speed === full && reg.ammoBlast[ammo]! > 0 ? this.number() : 0, born: view,
      team: this.mounting ? this.mountTeam : rec.team, pass: this.mounting ? this.mountTeam : this.ctx.combat.passOf(rec), mount: this.mounting,
    };
    // A numbered round is told by its number, before it is flown: one that ends as it is flown here is told, then its blast.
    const numbered = f.id !== 0;
    if (numbered) this.tellRocket(c, f, d, back);
    // Fly it from the view tick to now, one tick's piece at a time, each against the bodies of that tick,
    // then the leftover part of a tick. One whose reach is shorter than that is spent on the way.
    const whole = Math.floor(back);
    let flies = true;
    for (let j = 1; j <= whole && flies; j++) flies = this.flyOn(f, view + j, 1);
    if (flies && back - whole > 0.01) flies = this.flyOn(f, now, back - whole);
    // Nearby clients get any other's launch state and fly their own copy from there, told with the tick's others. They
    // are told the whole ticks it was flown, as a part of one is not tested to its end, and where it met something if it
    // has, as no client's copy would find the bodies of then.
    if (!numbered) this.keep(c, ox, oy, oz, d, ammo, whole, (silenced ? BOLT_SILENCED : 0) | (wet ? BOLT_WET : 0), !flies && this.stopped ? Math.max(f.gone, 0.1) : 0, speed, full);
    if (!flies) return;
    if (this.flying.length >= MAX_FLYING) {
      const old = this.flying.shift()!;
      const was = this.mounting;
      this.mounting = old.mount;
      this.spent(old);
      this.mounting = was;
      this.free(old);
    }
    this.flying.push(f);
  }

  /** Flies `f` as `fly` does, unless its time is up by tick `t`: then it is spent. Returns false, its number freed, if it is gone. */
  private flyOn(f: Flying, t: number, share: number): boolean {
    // What it lands is a mount's if it is a mount's bolt.
    const was = this.mounting;
    this.mounting = f.mount;
    if (Math.floor(t) > f.until) this.spent(f);
    else if (this.fly(f, t, share)) {
      this.mounting = was;
      return true;
    }
    this.mounting = was;
    this.free(f);
    return false;
  }

  /** A round is gone having met nothing: one with a blast goes off in the air where it is, so that whoever draws it ends it. */
  private spent(f: Flying): void {
    if (!(this.ctx.world.reg.ammoBlast[f.ammo]! > 0) || !Number.isFinite(f.x + f.y + f.z)) return;
    this.ended(f.x, f.y, f.z, -1);
    this.meet(SURFACE_AIR, MADE_UNKNOWN, 0, 1, 0);
    this.explode(this.ctx.records.byPid.get(f.by) ?? null, f.weapon, f.quality, f.ammo, f.draw, f.ox, f.oz, f.x, f.y, f.z, -1, f.id);
  }

  /** The next number in turn that no flying round has, or 0 when every one is taken. */
  private number(): number {
    if (this.numbered >= ROCKET_IDS - 1) return 0;
    let id = this.lastNumber;
    do {
      id = (id % (ROCKET_IDS - 1)) + 1;
    } while (this.numberFlies[id] !== 0);
    this.lastNumber = id;
    this.numberFlies[id] = 1;
    this.numbered++;
    return id;
  }

  /** `f` flies no more: its number may be given again. */
  private free(f: Flying): void {
    if (f.id === 0) return;
    this.numberFlies[f.id] = 0;
    this.numbered--;
    f.id = 0;
  }

  /** Tells a numbered round, `back` ticks after it left `c` along `d`, to all within hearing of its start and to `c` as its own: a thrower as any other. */
  private tellRocket(c: Shooter, f: Flying, d: readonly number[], back: number): void {
    for (const l of this.heard) l("shot", f.ox, f.oz, c.name, f.silenced, c.ent);
    const { world, game } = this.ctx;
    const ents = world.ents;
    if (game.clients.length > this.toldWide) this.widen(game.clients.length);
    const row = f.id * this.toldWide;
    const told = this.numberTold;
    told.fill(0, row, row + this.toldWide);
    packBolt(f.ox, f.oy, f.oz, d[0]!, d[1]!, d[2]!, this.numberPacked, f.id * 5);
    for (const other of game.clients) {
      if (!other?.active || other.closed) continue;
      if (other !== c) {
        const bx = other.ent >= 0 ? ents.x[other.ent]! : other.body.x;
        const bz = other.ent >= 0 ? ents.z[other.ent]! : other.body.z;
        if ((bx - f.ox) * (bx - f.ox) + (bz - f.oz) * (bz - f.oz) > HEARD * HEARD && !game.eyes.shows(other, f.ox, f.oy, f.oz)) continue;
      }
      told[row + other.id] = 1;
      const w = game.begin(S_EVENT);
      w.u8(EVENT_ROCKET);
      writeRocket(w, this.numberPacked, f.id * 5, f.ammo, f.id, back, other === c && !this.toShooter, f.mount ? this.ctx.records.byPid.get(f.by)?.at : -1);
      game.endOwn(other);
    }
  }

  /** Tells the numbered round `f` to each client that is now within hearing of where it is and has not been told of it. */
  private tellLate(f: Flying, tick: number): void {
    const age = tick - f.born;
    if (age > ROCKET_AGE_MOST) return;
    const { world, game } = this.ctx;
    const ents = world.ents;
    if (game.clients.length > this.toldWide) this.widen(game.clients.length);
    const row = f.id * this.toldWide;
    const told = this.numberTold;
    for (const other of game.clients) {
      if (!other?.active || other.closed || told[row + other.id] !== 0) continue;
      const bx = other.ent >= 0 ? ents.x[other.ent]! : other.body.x;
      const bz = other.ent >= 0 ? ents.z[other.ent]! : other.body.z;
      // An eye away sees one that flies in its square from a start under open sky.
      if ((bx - f.x) * (bx - f.x) + (bz - f.z) * (bz - f.z) > HEARD * HEARD && !(game.eyes.shows(other, f.x, f.y, f.z) && game.eyes.shows(other, f.ox, f.oy, f.oz))) continue;
      told[row + other.id] = 1;
      const w = game.begin(S_EVENT);
      w.u8(EVENT_ROCKET);
      writeRocket(w, this.numberPacked, f.id * 5, f.ammo, f.id, age, false, f.mount ? this.ctx.records.byPid.get(f.by)?.at : -1);
      game.endOwn(other);
    }
  }

  /** The server was given room for more clients: each number's row of who was told grows to `wide`. */
  private widen(wide: number): void {
    const next = new Uint8Array(ROCKET_IDS * wide);
    for (let id = 0; id < ROCKET_IDS; id++) next.set(this.numberTold.subarray(id * this.toldWide, (id + 1) * this.toldWide), id * wide);
    this.numberTold = next;
    this.toldWide = wide;
  }

  step(): void {
    const tick = this.ctx.world.tick;
    // Rounds fired between ticks are told before they are flown on, so that none is told a tick it may have ended in.
    this.tellKept();
    const flying = this.flying;
    let kept = 0;
    for (let i = 0; i < flying.length; i++) {
      const f = flying[i]!;
      // A shot fired this tick has already been flown up to now.
      if (f.flown < tick && !this.flyOn(f, tick, 1)) continue;
      // Each numbered round takes its own tick of the eight to look for new listeners.
      if (f.id !== 0 && ((tick + f.id) & (LATE_EVERY - 1)) === 0) this.tellLate(f, tick);
      flying[kept++] = f;
    }
    flying.length = kept;

    const thrown = this.thrown;
    kept = 0;
    for (let i = 0; i < thrown.length; i++) {
      const g = thrown[i]!;
      if (tick >= g.until) {
        this.burst(g);
        continue;
      }
      if (!g.resting) this.roll(g);
      thrown[kept++] = g;
    }
    thrown.length = kept;

    const flares = this.flares;
    kept = 0;
    for (let i = 0; i < flares.length; i++) {
      const f = flares[i]!;
      if (!this.drift(f)) {
        this.out(f);
        continue;
      }
      flares[kept++] = f;
    }
    flares.length = kept;

    const stuck = this.stuck;
    const ents = this.ctx.world.ents;
    while (stuck.length > 0 && (tick >= stuck[0]!.until || !this.stands(stuck[0]!))) {
      const s = stuck.shift()!;
      if (this.stands(s)) ents.destroy(s.ent);
    }
    if (tick % PICKUP_EVERY === 0 && stuck.length > 0) this.pickUp();
    this.tellKept();
  }

  /**
   * Keeps a round that left `c`'s body along the unit way `d` at `speed`, of its ammunition's `full`, to be told when the
   * step ends. One with no speed (`full` 0) went `ended` metres to what it met.
   */
  private keep(c: Shooter, ox: number, oy: number, oz: number, d: readonly number[], ammo: number, back: number, flags: number, ended: number, speed: number, full: number): void {
    for (const l of this.heard) l("shot", ox, oz, c.name, (flags & BOLT_SILENCED) !== 0, c.ent);
    if (this.toldCount >= TOLD_MOST) this.tellKept();
    const n = this.toldCount++;
    const t = this.told;
    // Its way on the ground: to where it ended, to its reach, or as far as a round with none is looked for.
    const reach = this.ctx.world.reg.ammoReach[ammo]!;
    const way = ended > 0 ? ended : reach > 0 ? reach : Math.min(WAY_MOST, (speed * FLIGHT_TICKS) / TICK_RATE);
    t[n * 4] = ox;
    t[n * 4 + 1] = oz;
    t[n * 4 + 2] = ox + d[0]! * way;
    t[n * 4 + 3] = oz + d[2]! * way;
    this.toldY[n] = oy;
    this.toldEnded[n] = ended;
    this.toldSpeed[n] = full > 0 && speed < full ? speed / full : 1;
    packBolt(ox, oy, oz, d[0]!, d[1]!, d[2]!, this.toldPacked, n * 5);
    this.toldAmmo[n] = ammo;
    this.toldBack[n] = Math.min(255, Math.round(back));
    this.toldFlags[n] = flags | (this.secondBarrel ? BOLT_SECOND_BARREL : 0);
    this.toldBy[n] = c.id;
    this.toldShooter[n] = this.firing >= 0 ? this.firing : c.ent;
    this.toldEcho[n] = this.toShooter ? 1 : 0;
  }

  /** Tells the rounds kept since the step: for what fires after it in the tick, a vehicle's gun or one of Cast's people. */
  flush(): void {
    this.tellKept();
  }

  /**
   * Tells each client the rounds kept that left within its hearing or fly within its sight, its own left out, in as few
   * messages as hold them.
   */
  private tellKept(): void {
    const count = this.toldCount;
    if (count === 0) return;
    this.toldCount = 0;
    const { world, game } = this.ctx;
    const ents = world.ents;
    const t = this.told;
    for (const other of game.clients) {
      if (!other?.active || other.closed) continue;
      const bx = other.ent >= 0 ? ents.x[other.ent]! : other.body.x;
      const bz = other.ent >= 0 ? ents.z[other.ent]! : other.body.z;
      let w: BitWriter | null = null;
      let said = 0;
      let last = 0;
      for (let n = 0; n < count; n++) {
        // Its own shooter draws its own, but for a throw, which it is told of as its own.
        const mine = this.toldBy[n] === other.id;
        if (mine && this.toldEcho[n] === 0) continue;
        const ox = t[n * 4]!;
        const oz = t[n * 4 + 1]!;
        if ((bx - ox) * (bx - ox) + (bz - oz) * (bz - oz) > HEARD * HEARD) {
          // Out of hearing: how near its way comes, as the nearest point of that way on the ground.
          const wx = t[n * 4 + 2]! - ox;
          const wz = t[n * 4 + 3]! - oz;
          const along = wx * wx + wz * wz;
          const share = along > 0 ? Math.max(0, Math.min(1, ((bx - ox) * wx + (bz - oz) * wz) / along)) : 0;
          const nx = ox + wx * share - bx;
          const nz = oz + wz * share - bz;
          if (nx * nx + nz * nz > SEEN * SEEN && !game.eyes.shows(other, ox, this.toldY[n]!, oz)) continue;
        }
        if (!w) {
          w = game.begin(S_EVENT);
          w.u8(EVENT_BOLTS);
          w.u8(0);
        }
        writeBolt(w, this.toldPacked, n * 5, this.toldAmmo[n]!, this.toldBack[n]!, this.toldFlags[n]! | (mine ? BOLT_MINE : 0), last, this.toldEnded[n]!, this.toldSpeed[n]!, this.toldShooter[n]!);
        last = this.toldAmmo[n]!;
        if (++said === BOLTS_MOST) {
          // The count is the message's third byte, written last.
          w.bytes()[2] = said;
          game.endOwn(other);
          w = null;
          said = last = 0;
        }
      }
      if (w) {
        w.bytes()[2] = said;
        game.endOwn(other);
      }
    }
  }

  /** Flies `f` for `share` of a tick, to tick `t`, which is now or a tick the history remembers. Returns false if it ended. */
  private fly(f: Flying, t: number, share: number): boolean {
    const { world, combat, records } = this.ctx;
    const dt = share / TICK_RATE;
    f.flown = Math.floor(t);
    flyStep(f, f.gravity, dt);
    let length = piece.length;
    this.stopped = false;
    if (!(length > 0)) {
      this.spent(f);
      return false;
    }
    // The piece that reaches its reach is cut there, so that it ends at the same metre whenever it was fired.
    const last = f.reach > 0 && f.gone + length >= f.reach;
    if (last) length = f.reach - f.gone;
    if (!(length > 0)) {
      this.spent(f);
      return false;
    }
    const { x, y, z, dx, dy, dz } = piece;
    const hf = world.hf;
    const sea = hf.seaLevel;
    const blast = world.reg.ammoBlast[f.ammo]! > 0;
    // At the surface a shot from a dry weapon stops. One from a wet weapon goes on, slowed.
    let splash = false;
    if (!f.under && y > sea && y + dy * length <= sea && seaHere(hf.water, x + (dx * (sea - y)) / dy, z + (dz * (sea - y)) / dy)) {
      length = (sea - y) / dy;
      splash = true;
    }
    const lake = f.under ? Infinity : bodyAlong(hf.water, x, y, z, dx, dy, dz, length);
    if (lake <= length) {
      length = lake;
      splash = true;
    }
    let on = splash ? -2 : -1;
    let ends = splash && !f.wet;
    let built = -1;
    // A shell its shooter does not pass stops it, as the field stood at the tick it flies through.
    let field = -1;
    const table = combat.fields.table;
    if (table.rows > 0) {
      const shell = table.ray(f.pass, x, y, z, dx, dy, dz, length, t);
      if (shell < length) {
        length = shell;
        field = table.hit;
        on = FIELD_TARGET;
        ends = true;
        splash = false;
      }
    }
    const source = f.mount ? records.byPid.get(f.by)?.at ?? -1 : -1;
    const what = castWorld(world, x, y, z, dx, dy, dz, length, false, source);
    if (what !== HIT_NONE) {
      length = rayHit.t;
      on = -1;
      ends = true;
      splash = false;
      field = -1;
      if (what === HIT_STRUCTURE) built = rayHit.ref;
      // Read now: the cast of bodies that follows may cast the world again.
      if (blast) this.metWorld(what, rayHit.ref, rayHit.nx, rayHit.ny, rayHit.nz, dx, dy, dz);
    } else if (blast && field >= 0) this.meet(SURFACE_AIR, MADE_UNKNOWN, table.nx, table.ny, table.nz);
    else if (blast && splash) this.meet(SURFACE_WATER, MADE_UNKNOWN, 0, 1, 0);
    // Skip the shooter, if its entity slot still holds it.
    const shooter = (world.ents.flags[f.self]! & F_ALIVE) !== 0 && world.ents.pid[f.self] === f.by ? f.self : -1;
    // A piece cut short, by the world or by its reach, took that much less of the tick, and took it first: the bodies
    // are met where they were until then, not where they went in what was left of the tick.
    const took = (share * length) / piece.length;
    const target = combat.castBodies(shooter, x, y, z, dx, dy, dz, length, 0, t - share + took, took, f.mount ? f.team : 0);
    // A craft in the sky nearer than what it met, judged where it was halfway through the piece (server/sky.ts).
    const sky = combat.sky.targets.length > 0 ? combat.sky.ray(x, y, z, dx, dy, dz, target >= 0 ? combat.t : length, t - share + took * 0.5) : null;
    if (sky) {
      const at = combat.sky.t;
      const hx = x + dx * at, hy = y + dy * at, hz = z + dz * at;
      const by = records.byPid.get(f.by) ?? null;
      f.gone += at;
      this.stopped = true;
      this.ended(hx, hy, hz, -1);
      if (blast) {
        this.meet(SURFACE_VEHICLE, MADE_METAL, -dx, -dy, -dz);
        this.explode(by, f.weapon, f.quality, f.ammo, f.draw, f.ox, f.oz, hx, hy, hz, -1, f.id);
      } else combat.sky.strike(sky, this.bring(by, f.weapon, f.quality, f.ammo, f.draw, f.ox, f.oz, Math.sqrt((hx - f.ox) * (hx - f.ox) + (hy - f.oy) * (hy - f.oy) + (hz - f.oz) * (hz - f.oz))), false, hx, hy, hz);
      return false;
    }
    if (target >= 0) {
      const at = combat.t;
      f.gone += at;
      this.stopped = true;
      if (blast) {
        this.ended(x + dx * at, y + dy * at, z + dz * at, target);
        this.metBody(target, dx, dy, dz);
        this.explode(records.byPid.get(f.by) ?? null, f.weapon, f.quality, f.ammo, f.draw, f.ox, f.oz, x + dx * at, y + dy * at, z + dz * at, target, f.id);
      } else this.hit(records.byPid.get(f.by) ?? null, f.weapon, f.quality, f.ammo, f.draw, f.ox, f.oy, f.oz, target, combat.zone, x + dx * at, y + dy * at, z + dz * at, f.silenced, combat.panel);
      return false;
    }
    if (ends) {
      const hx = x + dx * length;
      const hy = y + dy * length;
      const hz = z + dz * length;
      f.gone += length;
      this.stopped = true;
      this.ended(hx, hy, hz, on);
      // A round with a blast goes off a little short of what it met, and the blast is the whole of its harm.
      if (blast) {
        const out = Math.min(BLAST_OUT, length);
        this.explode(records.byPid.get(f.by) ?? null, f.weapon, f.quality, f.ammo, f.draw, f.ox, f.oz, hx - dx * out, hy - dy * out, hz - dz * out, -1, f.id);
        return false;
      }
      // A shell takes it, and nothing stands in a shell.
      if (field >= 0) {
        combat.strikeField(field, this.bring(records.byPid.get(f.by) ?? null, f.weapon, f.quality, f.ammo, f.draw, f.ox, f.oz, Math.sqrt((hx - f.ox) * (hx - f.ox) + (hy - f.oy) * (hy - f.oy) + (hz - f.oz) * (hz - f.oz))), 1, false, hx, hy, hz);
        return false;
      }
      // A structure it hit takes the damage. If that destroyed it, the arrow has nothing to stand in.
      const gone = built >= 0 && combat.hitStructure(this.bring(records.byPid.get(f.by) ?? null, f.weapon, f.quality, f.ammo, f.draw, f.ox, f.oz), built, hx, hy, hz) > 0 && combat.lastStructure.left === 0;
      // An arrow that hit the world and did not break stands where it landed.
      if (on === -1 && !gone && this.rng.float() < world.reg.ammoRecover[f.ammo]!) this.stand(f.ammo, hx - dx * STAND_OUT, hy - dy * STAND_OUT, hz - dz * STAND_OUT, dx, dy, dz);
      return false;
    }
    if (last) {
      // Gone at its reach, having met nothing: one with a blast goes off there.
      f.x = x + dx * length;
      f.y = y + dy * length;
      f.z = z + dz * length;
      f.gone = f.reach;
      this.spent(f);
      return false;
    }
    f.gone += piece.length;
    flyEnd(f, f.gravity, dt);
    if (splash) {
      f.under = true;
      f.vx *= WATER_SPEED;
      f.vy *= WATER_SPEED;
      f.vz *= WATER_SPEED;
    } else if (f.under && f.y > hf.waterAt(f.x, f.z)) f.under = false;
    if (f.x >= 0 && f.z >= 0 && f.x <= world.hf.sizeX && f.z <= world.hf.sizeZ && f.y > -1000) return true;
    this.spent(f);
    return false;
  }

  /** Says what the round being ended met. A way out of no length is up. */
  private meet(surface: number, made: number, nx: number, ny: number, nz: number): void {
    const m = this.met;
    const l = nx * nx + ny * ny + nz * nz;
    const k = l > 1e-12 ? 1 / Math.sqrt(l) : 0;
    m.surface = surface;
    m.made = made;
    m.nx = nx * k;
    m.ny = k === 0 ? 1 : ny * k;
    m.nz = nz * k;
  }

  /** The round being ended met body `target`, going along (dx, dy, dz): the way out is back the way it came. */
  private metBody(target: number, dx: number, dy: number, dz: number): void {
    const world = this.ctx.world;
    this.meet(world.reg.vehicle[world.ents.kind[target]!] ? SURFACE_VEHICLE : SURFACE_BODY, MADE_UNKNOWN, -dx, -dy, -dz);
  }

  /** The round being ended met the world as castWorld said (`what`, `ref`, the way out), going along (dx, dy, dz). A tree or a rock is built if its kind says of what. */
  private metWorld(what: number, ref: number, nx: number, ny: number, nz: number, dx: number, dy: number, dz: number): void {
    const { world, combat } = this.ctx;
    if (!(nx * nx + ny * ny + nz * nz > 0.25)) {
      nx = -dx;
      ny = -dy;
      nz = -dz;
    }
    let surface = SURFACE_GROUND;
    let made = MADE_UNKNOWN;
    if (what !== HIT_TERRAIN) {
      const store = what === HIT_STRUCTURE ? world.structs : world.nodes;
      const placed = what === HIT_STRUCTURE ? combat.city.kindOf(ref) : 0;
      made = this.madeOf[placed !== 0 ? placed : (store?.chunks[Math.floor(ref / 65536)]?.kind[ref & 0xffff] ?? 0)] ?? MADE_UNKNOWN;
      if (what === HIT_STRUCTURE || made !== MADE_UNKNOWN) surface = SURFACE_BUILT;
    }
    this.meet(surface, made, nx, ny, nz);
  }

  private hit(by: EntityRecord | null, weapon: number, quality: number, ammo: number, draw: number, ox: number, oy: number, oz: number, target: number, zone: number, x: number, y: number, z: number, silenced = false, panel = -1): void {
    const far = Math.sqrt((x - ox) * (x - ox) + (y - oy) * (y - oy) + (z - oz) * (z - oz));
    const src = this.bring(by, weapon, quality, ammo, draw, ox, oz, far);
    src.silenced = silenced;
    this.struck++;
    this.ended(x, y, z, target);
    if (this.ctx.bus.n[PROJECTILE_HIT] !== 0) this.ctx.bus.after(PROJECTILE_HIT, { byPid: by ? by.pid : 0, ammo: this.ctx.world.reg.ids[ammo]!, target: this.ctx.world.ents.pid[target]! });
    this.ctx.combat.land(src, target, zone, x, y, z, far, undefined, true, panel);
  }

  /** Returns the round's shared Source, filled for a round of `ammo` from `weapon` that came `far` metres (none given: no falloff). */
  private bring(by: EntityRecord | null, weapon: number, quality: number, ammo: number, draw: number, ox: number, oz: number, far = 0): Source {
    const reg = this.ctx.world.reg;
    const src = this.round;
    src.far = falloff(far, reg.ammoFalloffFull[ammo]!, reg.ammoFalloffNone[ammo]!);
    src.ranged = true;
    src.by = by;
    src.x = ox;
    src.z = oz;
    src.item = weapon;
    src.base = reg.damage[ammo]! * reg.power[weapon]!;
    src.type = reg.damageType[ammo]!;
    src.quality = QUALITY_MUL[quality] ?? 1;
    src.draw = draw;
    src.attack = 1;
    src.torporInstant = reg.ammoTorpor[ammo]!;
    src.torporOver = reg.ammoTorporOver[ammo]!;
    src.torporSeconds = reg.ammoTorporSeconds[ammo]!;
    src.buff = reg.ammoBuff[ammo]!;
    src.silenced = false;
    src.pierce = reg.ammoPierce[ammo]!;
    src.mount = this.mounting;
    return src;
  }

  /**
   * A round of `ammo` with a blast goes off at (x, y, z), as a grenade does (M8 of planning/reference/weapons-plan.md): every
   * body and structure within its reach takes it by distance, the body it hit straight on among them, so nothing is harmed
   * twice: `direct`, the body it struck, if any, takes it in full. Structures take it times the weapon's own factor
   * (`weapon.structures`, D435). A blast does not fall off with the distance the round flew.
   */
  private explode(by: EntityRecord | null, weapon: number, quality: number, ammo: number, draw: number, ox: number, oz: number, x: number, y: number, z: number, direct: number, id = 0): void {
    const radius = this.ctx.world.reg.ammoBlast[ammo]!;
    const src = this.bring(by, weapon, quality, ammo, draw, ox, oz);
    this.blasts++;
    const m = this.met;
    this.boom(x, y, z, radius, by && by.keyHash !== null ? by.name : null, undefined, ammo, m.surface, m.made, id, m.nx, m.ny, m.nz);
    this.ctx.combat.blast(src, x, y, z, radius, direct);
  }

  /** Nearby listeners and the operator watching through a remote camera receive the blast, with what blew, what it met and its round's number (shared/net/rockets.ts). */
  boom(x: number, y: number, z: number, radius: number, by: string | null = null, operator?: Client, item = 0, surface = SURFACE_AIR, made = MADE_UNKNOWN, id = 0, nx = 0, ny = 1, nz = 0): void {
    for (const l of this.heard) l("blast", x, z, by, false);
    const { world, game } = this.ctx;
    const ents = world.ents;
    const w = game.begin(S_EVENT);
    w.u8(EVENT_BLAST);
    writeBlast(w, x, y, z, nx, ny, nz, radius, item, id, surface, made);
    for (const other of game.clients) {
      if (!other?.active || other.closed) continue;
      const bx = other.ent >= 0 ? ents.x[other.ent]! : other.body.x;
      const bz = other.ent >= 0 ? ents.z[other.ent]! : other.body.z;
      // One told of the round is told its end however far off, or its copy would wait for a blast that never comes.
      const knows = id !== 0 && other.id < this.toldWide && this.numberTold[id * this.toldWide + other.id] !== 0;
      if (other !== operator && !knows && (bx - x) * (bx - x) + (bz - z) * (bz - z) > HEARD * HEARD && !game.eyes.shows(other, x, y, z)) continue;
      game.endOwn(other);
    }
  }

  /**
   * Sends a round of `ammo` that carries a light (the flare gun's flare) from the eye along `d`: a prop, so every client
   * draws it and rendering can light it from it (M9, D436), that rises, sinks slowly once it falls, harms nothing, and is out
   * where it lands. `draw` buys speed, as for any round.
   */
  private flare(ammo: number, draw: number, ox: number, oy: number, oz: number, d: readonly number[], pass: number): void {
    const world = this.ctx.world;
    const ents = world.ents;
    const reg = world.reg;
    if (this.flareKind === 0) return;
    const x = ox + d[0]! * 0.5;
    const y = oy + d[1]! * 0.5;
    const z = oz + d[2]! * 0.5;
    const ent = ents.create(this.flareKind, x, y, z, F_PROP);
    if (ent < 0) return;
    if (this.flares.length >= MAX_THROWN) this.out(this.flares.shift()!);
    const speed = launchSpeed(reg.ammoSpeed[ammo]!, draw);
    this.flares.push({ x, y, z, vx: d[0]! * speed, vy: d[1]! * speed, vz: d[2]! * speed, gravity: reg.ammoGravity[ammo]!, pass, until: world.tick + FLARE_TICKS, ent, gen: ents.gen[ent]! });
  }

  /** One tick of a flare. False once it is out: it met the world or the sea, or burned its time. */
  private drift(f: Flare): boolean {
    const world = this.ctx.world;
    if (world.tick >= f.until) return false;
    // Falling, it slows across the ground and sinks at its canopy's pace.
    if (f.vy <= 0) {
      f.vx *= FLARE_KEEP;
      f.vz *= FLARE_KEEP;
    }
    const gravity = f.vy <= -FLARE_FALL ? 0 : f.gravity;
    flyStep(f, gravity);
    const length = piece.length;
    if (!(length > 0)) return false;
    if (castWorld(world, piece.x, piece.y, piece.z, piece.dx, piece.dy, piece.dz, length) !== HIT_NONE) return false;
    const table = this.ctx.combat.fields.table;
    if (table.rows > 0 && table.ray(f.pass, piece.x, piece.y, piece.z, piece.dx, piece.dy, piece.dz, length, world.tick) <= length) return false;
    flyEnd(f, gravity);
    if (f.vy < -FLARE_FALL) f.vy = -FLARE_FALL;
    const hf = world.hf;
    if (f.y <= hf.waterAt(f.x, f.z) || f.x < 0 || f.z < 0 || f.x > hf.sizeX || f.z > hf.sizeZ) return false;
    if ((world.ents.flags[f.ent]! & F_ALIVE) === 0 || world.ents.gen[f.ent] !== f.gen) return false;
    world.ents.setPosition(f.ent, f.x, f.y, f.z);
    return true;
  }

  /** A flare goes out: its prop leaves the world. */
  private out(f: Flare): void {
    const ents = this.ctx.world.ents;
    if ((ents.flags[f.ent]! & F_ALIVE) !== 0 && ents.gen[f.ent] === f.gen) ents.destroy(f.ent);
  }

  /**
   * Throws one `item` that flies and hits (M5 of planning/reference/weapons-plan.md, the bola): a thrown weapon with an
   * ammo facet of its own is its own round, flown as an arrow is from `c`'s eye at its view tick. `draw`, how long a charged
   * throw was held (W2), buys speed and nothing else ("Charging up the Bola will increase its velocity, but not its
   * immobilization time", Bola). Unlike a shot, the thrower is told of it too, since its client predicts no round for it.
   */
  fling(c: Client, rec: EntityRecord, item: number, quality: number, draw: number): void {
    this.toShooter = true;
    this.launch(c, rec, item, quality, item, draw);
    this.toShooter = false;
  }

  /**
   * A gun fixed to a vehicle or a saddle: one round of `ammo` from `weapon` along the unit `d` from (ox, oy,
   * oz), cast and struck as a round with no speed is, at `c`'s view tick, so its rewind and its credit to `rec` are a
   * hand-held shot's. The pilot and the vehicle it sits in are not in the round's way. The round names `vehicle`, the
   * vehicle's entity, as its shooter, and the pilot is told of it too, since its client predicts no round for a vehicle's gun.
   */
  vehicleRound(c: Client, rec: EntityRecord, vehicle: number, weapon: number, ammo: number, ox: number, oy: number, oz: number, d: readonly number[], barrel = 0): void {
    if (c.ent < 0 || ammo === 0) return;
    const view = this.ctx.combat.viewTick(c);
    this.fired++;
    this.lastShot.rays = 1;
    this.lastShot.hits = 0;
    this.silencedShot = false;
    this.toShooter = true;
    this.firing = vehicle;
    this.secondBarrel = barrel === 1;
    try {
      if (this.ctx.world.reg.ammoSpeed[ammo]! > 0) this.flight(c, rec, weapon, 0, ammo, 1, ox, oy, oz, d, view);
      else this.ray(c, rec, weapon, 0, ammo, ox, oy, oz, d, view);
    } finally {
      this.toShooter = false;
      this.firing = -1;
      this.secondBarrel = false;
    }
  }

  /** The shooter of a mount's rounds: no client and no body, so every client near is told of a bolt. */
  private readonly mountShooter = { ent: -1, id: -1, name: null as string | null };

  /**
   * A mount fires one round of `ammo` from `weapon` along the unit `d` from (ox, oy, oz), out to `reach` metres, judged now:
   * a mount has no view to rewind to. `by` is its structure's record, credited with the blow; the bodies of `team` are
   * not in the round's way. clearWorld reuses the mount's sight cast through reach. Returns the metres the round went.
   */
  mountRound(by: EntityRecord, team: number, weapon: number, ammo: number, ox: number, oy: number, oz: number, d: readonly number[], reach: number, clearWorld = false): number {
    if (ammo === 0) return 0;
    this.fired++;
    this.lastShot.rays = 1;
    this.lastShot.hits = 0;
    this.silencedShot = false;
    const was = this.mounting;
    this.mounting = true;
    const a = this.cast(-1, ox, oy, oz, d, this.ctx.world.tick, team, reach, team, by.at, clearWorld);
    const went = a.t;
    this.strike(by, weapon, 0, ammo, ox, oy, oz);
    this.mounting = was;
    return went;
  }

  /**
   * A mount sends one round of `ammo` that flies, as a Tek turret's bolt, along the unit `d` from (ox, oy, oz), from now.
   * It is told as any flying round, passes the bodies of `team` and lands as `by`'s, a mount's.
   */
  mountBolt(by: EntityRecord, team: number, weapon: number, ammo: number, ox: number, oy: number, oz: number, d: readonly number[]): void {
    if (ammo === 0) return;
    this.fired++;
    this.silencedShot = false;
    const was = this.mounting;
    this.mounting = true;
    this.mountTeam = team;
    this.flight(this.mountShooter, by, weapon, 0, ammo, 1, ox, oy, oz, d, this.ctx.world.tick);
    this.mounting = was;
    this.mountTeam = 0;
  }

  /**
   * Visits every round in the air that will go off, but a mount's: a numbered rocket by its number, a grenade by -1 less its prop's
   * handle. `team` is its thrower's or shooter's. A mount that shoots one down calls `intercept` with that handle.
   */
  eachExplosive(visit: (handle: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, team: number) => void): void {
    const blast = this.ctx.world.reg.ammoBlast;
    for (const f of this.flying) if (f.id !== 0 && blast[f.ammo]! > 0 && !f.mount) visit(f.id, f.x, f.y, f.z, f.vx, f.vy, f.vz, f.team);
    const ents = this.ctx.world.ents;
    for (const g of this.thrown) if (!g.resting) visit(-1 - ents.handleOf(g.ent), g.x, g.y, g.z, g.vx, g.vy, g.vz, g.team);
  }

  /** The round `eachExplosive` named by `handle` is shot down: it goes off where it is. False if it is gone. */
  intercept(handle: number): boolean {
    if (handle > 0) {
      const at = this.flying.findIndex((f) => f.id === handle);
      if (at < 0) return false;
      const f = this.flying[at]!;
      this.flying.splice(at, 1);
      const was = this.mounting;
      this.mounting = f.mount;
      this.spent(f);
      this.mounting = was;
      this.free(f);
      return true;
    }
    const ents = this.ctx.world.ents;
    const at = this.thrown.findIndex((g) => -1 - ents.handleOf(g.ent) === handle && ents.gen[g.ent] === g.gen);
    if (at < 0) return false;
    const g = this.thrown[at]!;
    this.thrown.splice(at, 1);
    this.burst(g);
    return true;
  }

  /**
   * A guided missile goes off at (x, y, z), going along (dx, dy, dz), as a round of `ammo` with a blast does: told to those
   * near with what it met, and its blast the whole of its harm to bodies, structures and craft in the sky. What it met is
   * `end`: the body struck, else the world as its cast found it, else water, a craft in the sky or the open air.
   */
  detonate(by: EntityRecord | null, weapon: number, ammo: number, ox: number, oz: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, end: MissileEnd): void {
    if (end.body >= 0) this.metBody(end.body, dx, dy, dz);
    else if (end.what !== HIT_NONE) this.metWorld(end.what, end.ref, end.nx, end.ny, end.nz, dx, dy, dz);
    else if (end.water) this.meet(SURFACE_WATER, MADE_UNKNOWN, 0, 1, 0);
    else if (end.sky) this.meet(SURFACE_VEHICLE, MADE_METAL, -dx, -dy, -dz);
    else this.meet(SURFACE_AIR, MADE_UNKNOWN, 0, 1, 0);
    this.ended(x, y, z, end.body);
    this.explode(by, weapon, 0, ammo, 1, ox, oz, x, y, z, end.body);
  }

  /** Throws one `item` from the eye of `c`'s body. It goes off when its fuse runs out, wherever it then is. */
  lob(c: Client, rec: EntityRecord, item: number, quality: number): void {
    const world = this.ctx.world;
    const ents = world.ents;
    const reg = world.reg;
    const e = c.ent;
    const live = this.liveByItem.get(item) ?? this.liveKind;
    if (e < 0 || live === 0) return;
    const d = this.dir;
    lookDirection(ents.yaw[e]!, ents.pitch[e]!, d);
    const speed = reg.throwSpeed[item]!;
    this.ctx.combat.eye(e, this.eyeAt);
    // Check the short release segment too; a throw cannot skip a nearby roof/wall.
    const obstruction = castWorld(world, this.eyeAt[0]!, this.eyeAt[1]!, this.eyeAt[2]!, d[0]!, d[1]!, d[2]!, .5);
    let ahead = obstruction === HIT_NONE ? .5 : Math.max(0, rayHit.t - .01);
    // Nor a shell it leans on: it is let go of outside, short of it.
    const fields = this.ctx.combat.fields.table;
    const shell = fields.rows > 0 ? fields.ray(this.ctx.combat.passOf(rec), this.eyeAt[0]!, this.eyeAt[1]!, this.eyeAt[2]!, d[0]!, d[1]!, d[2]!, ahead, world.tick) : Infinity;
    if (shell < ahead) ahead = Math.max(0, shell - BLAST_OUT);
    const x = this.eyeAt[0]! + d[0]! * ahead, y = this.eyeAt[1]! + d[1]! * ahead, z = this.eyeAt[2]! + d[2]! * ahead;
    const ent = ents.create(live, x, y, z, F_PROP);
    if (ent < 0) return;
    if (this.thrown.length >= MAX_THROWN) this.burst(this.thrown.shift()!);
    this.thrown.push({ x, y, z, vx: d[0]! * speed, vy: d[1]! * speed + LOFT, vz: d[2]! * speed, item, quality, by: rec.pid, team: rec.team, pass: this.ctx.combat.passOf(rec), until: world.tick + reg.fuseTicks[item]!, ent, gen: ents.gen[ent]!, resting: false });
    this.fired++;
  }

  /** One tick of falling and bouncing. */
  private roll(g: Thrown): void {
    const world = this.ctx.world;
    let left = 1;
    for (let bounce = 0; bounce < 3 && left > 0.001 && !g.resting; bounce++) {
      const dt = left / TICK_RATE;
      flyStep(g, GRAVITY, dt);
      const length = piece.length;
      if (!(length > 1e-6)) break;
      // A shell its thrower does not pass is a surface it bounces on.
      const table = this.ctx.combat.fields.table;
      const shell = table.rows > 0 ? table.ray(g.pass, piece.x, piece.y, piece.z, piece.dx, piece.dy, piece.dz, length, world.tick) : Infinity;
      const onShell = shell < length;
      let at: number, nx: number, ny: number, nz: number;
      if (castWorld(world, piece.x, piece.y, piece.z, piece.dx, piece.dy, piece.dz, onShell ? shell : length) !== HIT_NONE) {
        at = rayHit.t;
        nx = rayHit.nx;
        ny = rayHit.ny;
        nz = rayHit.nz;
      } else if (onShell) {
        at = shell;
        nx = table.nx;
        ny = table.ny;
        nz = table.nz;
      } else {
        flyEnd(g, GRAVITY, dt);
        break;
      }
      // It hit something partway. Place it 3 cm off the surface, with the speed it had by then.
      const part = at / length;
      g.x = piece.x + piece.dx * at + nx * 0.03;
      g.y = piece.y + piece.dy * at + ny * 0.03;
      g.z = piece.z + piece.dz * at + nz * 0.03;
      g.vy -= GRAVITY * dt * part;
      const into = g.vx * nx + g.vy * ny + g.vz * nz;
      if (into < 0) {
        g.vx = (g.vx - into * nx) * SLIDE - into * nx * BOUNCE;
        g.vy = (g.vy - into * ny) * SLIDE - into * ny * BOUNCE;
        g.vz = (g.vz - into * nz) * SLIDE - into * nz * BOUNCE;
      }
      left *= 1 - part;
      // Slow, on a surface near level, it comes to rest.
      if (ny > 0.7 && g.vx * g.vx + g.vy * g.vy + g.vz * g.vz < REST_SPEED * REST_SPEED) {
        g.resting = true;
        g.vx = g.vy = g.vz = 0;
      }
    }
    const hf = world.hf;
    g.x = g.x < 0 ? 0 : g.x > hf.sizeX ? hf.sizeX : g.x;
    g.z = g.z < 0 ? 0 : g.z > hf.sizeZ ? hf.sizeZ : g.z;
    if ((world.ents.flags[g.ent]! & F_ALIVE) !== 0 && world.ents.gen[g.ent] === g.gen) world.ents.setPosition(g.ent, g.x, g.y, g.z);
  }

  private burst(g: Thrown): void {
    const { world, records } = this.ctx;
    const ents = world.ents;
    const reg = world.reg;
    if ((ents.flags[g.ent]! & F_ALIVE) !== 0 && ents.gen[g.ent] === g.gen) ents.destroy(g.ent);
    // W5: a grenade with a cloud leaves it where it went off, and one that does no harm (smoke, poison) has no blast.
    if (reg.cloudProp[g.item] !== 0) {
      this.onCloud?.(g.item, g.x, g.y, g.z, g.by);
      if (!(reg.damage[g.item]! > 0)) {
        this.bursts++;
        return;
      }
    }
    const src = this.src;
    src.by = records.byPid.get(g.by) ?? null;
    src.x = g.x;
    src.z = g.z;
    src.item = g.item;
    src.base = reg.damage[g.item]!;
    src.type = reg.damageType[g.item]!;
    src.quality = QUALITY_MUL[g.quality] ?? 1;
    src.draw = 1;
    src.attack = 1;
    src.torporInstant = src.torporOver = src.torporSeconds = 0;
    src.buff = 0;
    src.silenced = false;
    src.pierce = 0;
    const radius = reg.blast[g.item]!;
    this.bursts++;
    this.ended(g.x, g.y, g.z, -1);
    // At rest or a little over the ground it goes off on it, and else in the air.
    const grounded = g.resting || castWorld(world, g.x, g.y + 0.05, g.z, 0, -1, 0, GROUND_NEAR + 0.05) !== HIT_NONE;
    this.boom(g.x, g.y, g.z, radius, src.by && src.by.keyHash !== null ? src.by.name : null, undefined, g.item, grounded ? SURFACE_GROUND : SURFACE_AIR);
    this.ctx.combat.blast(src, g.x, g.y + 0.05, g.z, radius);
  }

  private ended(x: number, y: number, z: number, on: number): void {
    const last = this.lastEnd;
    last.x = x;
    last.y = y;
    last.z = z;
    last.on = on;
  }

  private stand(ammo: number, x: number, y: number, z: number, dx: number, dy: number, dz: number): void {
    const ents = this.ctx.world.ents;
    if (this.stuckKind === 0) return;
    if (this.stuck.length >= MAX_STUCK) {
      const old = this.stuck.shift()!;
      if (this.stands(old)) ents.destroy(old.ent);
    }
    const e = ents.create(this.stuckKind, x, y, z, F_PROP);
    if (e < 0) return;
    // Yaw and pitch point it the way it was flying. Both are sent like any body's.
    ents.yaw[e] = Math.round((Math.atan2(dx, dz) / TAU) * 65536) & 0xffff;
    ents.pitch[e] = Math.round((Math.asin(dy < -1 ? -1 : dy > 1 ? 1 : dy) / (Math.PI / 2)) * 16384);
    ents.pose(e);
    this.stuck.push({ ent: e, gen: ents.gen[e]!, ammo, until: this.ctx.world.tick + STUCK_TICKS });
  }

  /** Whether the arrow's entity is still the one made for it. */
  private stands(s: Stuck): boolean {
    const ents = this.ctx.world.ents;
    return (ents.flags[s.ent]! & F_ALIVE) !== 0 && ents.gen[s.ent] === s.gen && ents.kind[s.ent] === this.stuckKind;
  }

  private pickUp(): void {
    const { world, game, records, items } = this.ctx;
    const ents = world.ents;
    const stuck = this.stuck;
    for (const c of game.clients) {
      if (!c?.active || c.ent < 0) continue;
      const rec = records.byPid.get(c.pid);
      if (!rec) continue;
      const x = ents.x[c.ent]!;
      const y = ents.y[c.ent]!;
      const z = ents.z[c.ent]!;
      for (let i = 0; i < stuck.length; i++) {
        const s = stuck[i]!;
        const dx = ents.x[s.ent]! - x;
        const dz = ents.z[s.ent]! - z;
        const dy = ents.y[s.ent]! - y;
        if (dx * dx + dz * dz > PICKUP_REACH * PICKUP_REACH || dy < -1 || dy > 2.2 || !this.stands(s)) continue;
        if (items.mint(rec, s.ammo, 1) !== 1) continue;
        ents.destroy(s.ent);
        stuck.splice(i--, 1);
        this.recovered++;
      }
    }
  }

  /**
   * Sends a shot of many `rays` (W3 of planning/reference/weapons-plan.md) to every client within hearing but the shooter:
   * its aim and cone, the `seed` its rays are laid from, and the entity that fired it. `silenced` is its weapon's
   * silencer (W7): others draw no flash.
   */
  private tell(shooter: Shooter, ox: number, oy: number, oz: number, ammo: number, yaw: number, pitch: number, cone: number, rays: number, seed: number, silenced: boolean): void {
    for (const l of this.heard) l("shot", ox, oz, shooter.name, silenced, shooter.ent);
    const game = this.ctx.game;
    const ents = this.ctx.world.ents;
    const w = game.begin(S_EVENT);
    w.u8(EVENT_SHOT);
    w.f32(ox);
    w.f32(oy);
    w.f32(oz);
    w.u16(ammo);
    w.f32(yaw);
    w.f32(pitch);
    w.f32(cone);
    w.u8(rays);
    w.u32(seed);
    w.bool(silenced);
    w.bool(shooter.ent >= 0);
    if (shooter.ent >= 0) w.varint(shooter.ent);
    for (const other of game.clients) {
      if (!other?.active || other.closed || other === shooter) continue;
      const bx = other.ent >= 0 ? ents.x[other.ent]! : other.body.x;
      const bz = other.ent >= 0 ? ents.z[other.ent]! : other.body.z;
      if ((bx - ox) * (bx - ox) + (bz - oz) * (bz - oz) > HEARD * HEARD && !game.eyes.shows(other, ox, oy, oz)) continue;
      game.endOwn(other);
    }
  }
}
