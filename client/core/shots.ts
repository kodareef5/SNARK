// Pictures of shots: arrows and darts in the air, and tracer lines. They decide nothing. The server flies every shot
// (server/projectiles.ts), and the client draws its own with the same arithmetic (shared/sim/projectiles.ts).

import { tekWallKinds } from "../../shared/world/lattice/tek-walls.ts";
import { Assets } from "./assets/assets.ts";
import type { ItemDef } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import type { Pack } from "../../shared/pack/pack.ts";
import { BURST_LOOKS, HELD_MUZZLE, HELD_VENT } from "../../shared/content/kinds/weapons.ts";
import { handleIndex } from "../../shared/ids.ts";
import { EVENT_BLAST, EVENT_ROCKET, EVENT_SHOT } from "../../shared/net/protocol.ts";
import { MADE_METAL, MADE_STONE, MADE_THATCH, MADE_UNKNOWN, MADE_WOOD, SURFACE_AIR, SURFACE_BODY, SURFACE_BUILT, SURFACE_GROUND, SURFACE_VEHICLE, SURFACE_WATER, blastSeed } from "../../shared/net/rockets.ts";
import { madeBy } from "../../shared/net/made.ts";
import { nodeForms } from "../../shared/world/nodes.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { STANCE_STAND, stanceHeight } from "../../shared/sim/character.ts";
import { FLIGHT_TICKS, HITSCAN_RANGE, WATER_SPEED, flyEnd, flyStep, launchSpeed, piece, type Flight } from "../../shared/sim/projectiles.ts";
import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import { HIT_NONE, HIT_NODE, HIT_STRUCTURE, castWorld, rayBox, rayHit } from "../../shared/world/ray.ts";
import { waterAlong } from "../../shared/world/water.ts";
import { shotDir } from "../../shared/sim/aim.ts";
import { shotRays } from "../../shared/content/registry.ts";
import { TekImpacts, TEK_IMPACT_REACH } from "./render/tek-impacts.ts";
import type { Blasts } from "./render/blasts.ts";
import type { Camera } from "./render/camera.ts";
import type { Characters } from "./render/characters.ts";
import type { FramePacket } from "./render/packet.ts";
import { PilotFeedback } from "./pilot-feedback.ts";
import { SOURCE_BODY, SOURCE_MOUNT, SOURCE_SADDLE, SOURCE_VEHICLE, type Emitter, type ShotSource } from "./emitters.ts";
import { PLASMA_CATCH_MS, PLASMA_FAR, boreFrom, plasmaSegment, type PlasmaBore } from "./plasma-flight.ts";
import type { ShotEnd } from "./occasions.ts";
import type { ClientSession, CombatEvent, RemoteSample } from "./session.ts";
import { crossMs, streak, streakWide } from "./tracer.ts";
import { MAX_VIEW } from "../../shared/net/view.ts";
import { FIELDS_SEEN, type FieldsSeen } from "./fields-seen.ts";
import { GROUND_STONE, groundAt } from "./sound/ground.ts";

/**
 * A round from a gun flashes at the muzzle for this long, unless its gun has a silencer: others see "no muzzle flash"
 * (Silencer Attachment). The flash is its round's `ammo.flash` metres long, this share of that across (a shot of
 * pellets' this), and shrinks by this share as it lives.
 */
export const FLASH_MS = 50;
const FLASH_WIDE = 0.6;
const FLASH_WIDE_PELLETS = 0.85;
const FLASH_SHRINK = 0.45;
/** A bolt of light (ammo.bolt): its flash and its burst, in milliseconds and in metres across at a size of 1, and its tail's length. */
export const BOLT_FLASH_MS = 80;
export const BOLT_BURST_MS = 160;
const BOLT_FLASH = 0.24;
const BOLT_BURST = 0.7;
const BOLT_TAIL = 2.2;
/** A bolt's tail reaches back to where its head was this many milliseconds ago, so its first frames join it to the muzzle. */
export const BOLT_TRAIL_MS = 50;
/** A bolt is drawn this many times its modelled width: at 7 cm it is a hairline a few metres off. */
export const BOLT_WIDE = 2.5;
/** Metres off that the materials of a shot's meshes are kept as if at, while no shot is drawn. */
const PRELOAD = 30;
/** Bursts drawn at once. */
const MAX_BURSTS = 64;
/** Metres about where a round left, on the ground, within which a body is taken for its shooter over its first two ticks. */
const SHOOTER = 1;
/** Bodies are sorted into squares this many metres wide, so that a flight is tested against those near it. A power of two of them. */
const NEAR_CELL = 8;
const NEAR_CELLS = 2048;
const MAX_FLYING = 256;
/** Flashes and streaks kept at once: what 500 shots a second have alive. */
const MAX_FLASHES = 48;
const MAX_STREAKS = 96;
/** A shot of many rays draws this many streaks and strikes at most, and a pellet's streak is no longer than this, in metres. */
const PELLET_STREAKS = 6;
const PELLET_STRIKES = 4;
const PELLET_TAIL = 3;
/** Metres across the tracer's mesh, and the seconds of flight a round drawn with it trails. */
const TRACER_WIDE = 0.025;
const STREAK_S = 0.02;
/** Another's round whose gun is not drawn leaves a hand point: this far ahead of its eye, to its right and below. Metres. */
const HAND_AHEAD = 0.75;
const HAND_RIGHT = 0.12;
const HAND_BELOW = 0.2;
/** The viewer's own leaves this far along its shot, clear of the face. */
const OWN_AHEAD = 2;
/** What a struck round met, as `OnStrike` is told it: a SURFACE_ of shared/net/rockets.ts, a field's shell, or a tree or rock. */
export const STRIKE_SHELL = 6;
export const STRIKE_NODE = 7;
/** The sound's material word for what a struck thing is made of, by its MADE_. */
const MADE_MATERIAL: Readonly<Record<number, string>> = { [MADE_THATCH]: "thatch", [MADE_WOOD]: "wood", [MADE_STONE]: "stone", [MADE_METAL]: "metal" };
const ENERGY = BURST_LOOKS.indexOf("energy");
/** Metres a second a tracer is told crossing the water at: a rifle round's, about. */
const HITSCAN_SPEED = 400;
/** Milliseconds a round that goes off is kept, once it has met something here, for the blast that ends it. */
export const AWAIT_MS = 500;
/** Metres over which a round drawn from its gun's muzzle comes onto its true path, which starts at its shooter's eye. */
export const LEAVE = 8;
/**
 * Another's round told within this many ticks of leaving is seen to leave: its launcher flashes and it starts at the
 * muzzle. A round just fired is already as old as the server looked back for its shooter (BOLT_BACK_MOST).
 */
const LEFT_NOW = 16;
/** Metres behind the eye and below it a launcher's vent is taken to be, where its body is not drawn. */
const VENT_BEHIND = 0.5;
const VENT_BELOW = 0.1;
/** Ticks its own round may fly with no number told: past them it was told as any round is, and ends by this client's judgement. */
const UNTOLD_TICKS = 30;
/** Turns a second a round with a motor rolls as it flies. */
const ROLL = 0.6;

interface Flying extends Flight {
  mount: number;
  bore: PlasmaBore | null;
  gravity: number;
  mesh: number;
  ammo: number;
  /** Ticks left to fly, and ticks flown. */
  left: number;
  age: number;
  /** Metres flown, and the metres at which it is gone (0 for one with no reach). */
  flown: number;
  reach: number;
  /** Where it left on the ground: whoever stands there fired it, and it does not meet them. */
  sx: number;
  sz: number;
  /** The viewer's own, which does not meet the body it left. */
  own: boolean;
  /** Its weapon works under water, so it goes on there, slowed; and whether it is under water now. */
  wet: boolean;
  under: boolean;
  /**
   * Its next piece, looked along when its last was flown (`look`, then `bodies`): the metres of it free of the ground,
   * a wall, the water, its reach and the bodies drawn; the metres of it that may be drawn; and what is at the end of the
   * free part: something it meets, the end of its reach, or the water it goes on into.
   */
  clear: number;
  lead: number;
  met: boolean;
  /** What it meets is a body drawn. */
  body: boolean;
  gone: boolean;
  splash: boolean;
  /** The free part of its next piece ends at the water's surface. */
  water: boolean;
  /** It has just left, and its first piece has not been tested against the bodies drawn. */
  fresh: boolean;
  fieldRef: number;
  fieldNx: number;
  fieldNz: number;
  /** What it met at the end of its free part is a field's shell. */
  shell: boolean;
  /**
   * A round that goes off where it ends (EVENT_ROCKET): the server ends it, by its blast, and it meets no body here.
   * Its number, 0 until it is told, and the name the fire knows it by.
   */
  rocket: boolean;
  id: number;
  key: number;
  /** Whether the fire was told of it, which it is if it has a motor. */
  lit: boolean;
  /** Where it is drawn from its path as it leaves: its muzzle less its path's start. It closes over LEAVE metres. */
  ox: number;
  oy: number;
  oz: number;
  /** When a round that met something here is dropped if no blast has come, in milliseconds; 0 while it flies. */
  waits: number;
}

/** Lines of shots drawn after the players' streaks, with the tracer's and the muzzle flash's meshes (-1 for none). */
export interface ShotLines {
  draw(ch: Characters, p: FramePacket, cam: Camera, tracer: number, flash: number, now: number): void;
}

/** A line a mount's streak crosses (mounts-late.ts): where it starts, its unit way, its metres, and when it is over. */
export interface Tracer {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  length: number;
  until: number;
}

/**
 * Told once, when a struck round's streak reaches its end: where that is, snapped to the face a probe found there; the
 * unit way out of what it met, or back the way it came where that is not known; what it met and which; its ammunition;
 * and the moment, in milliseconds. `surface` is SURFACE_GROUND, SURFACE_BUILT (`ref` the structure's), STRIKE_NODE
 * (`ref` the tree's or rock's), SURFACE_WATER, SURFACE_BODY or SURFACE_VEHICLE (`ref` its entity's index) or
 * STRIKE_SHELL; `ref` is -1 for the rest. A round that met nothing is not told.
 */
export type OnStrike = (x: number, y: number, z: number, nx: number, ny: number, nz: number, surface: number, ref: number, ammo: number, atMs: number) => void;

/** A struck round's streak: where it starts, the muzzle it left; its unit way and its metres to its end; and when it was fired. Its record is used again. */
export interface Streak {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  length: number;
  born: number;
  /** Where it ends. */
  ex: number;
  ey: number;
  ez: number;
  /** Metres across as modelled, and the most metres of it shown. */
  wide: number;
  tail: number;
  /** What fired it: its start is put on that gun's muzzle through its first frame, and kept. */
  source: ShotSource;
  row: number;
  /** When its head arrives and its strike is told, 0 for none left to tell; and what the strike says. */
  strike: number;
  surface: number;
  ref: number;
  nx: number;
  ny: number;
  nz: number;
}

/** A flash where a round left. It follows the gun of its `source` while that is drawn. Its record is used again. */
export interface Flash {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  born: number;
  until: number;
  mesh: number;
  /** Metres along its way and across, and the radians it is rolled about it. */
  long: number;
  wide: number;
  roll: number;
  source: ShotSource;
  /** A bolt of light's. */
  bore: PlasmaBore | null;
  row: number;
}

const newSource = (): ShotSource => ({ kind: SOURCE_BODY, id: -1, own: false, ammo: 0, x: 0, y: 0, z: 0 });
/** Every record a ring will use is made with it, so a firefight makes none. */
const ring = <T>(most: number, make: () => T): T[] => Array.from({ length: most }, make);
const newFlash = (): Flash => ({ x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, born: 0, until: 0, mesh: -1, long: 0, wide: 0, roll: 0, source: newSource(), bore: null, row: -1 });
const newStreak = (): Streak => ({ x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, length: 0, born: 0, ex: 0, ey: 0, ez: 0, wide: 0, tail: 0, source: newSource(), row: -1, strike: 0, surface: 0, ref: -1, nx: 0, ny: 1, nz: 0 });

/** A record's own source is made as `s` is: field by field, which makes nothing. */
function sourced(to: ShotSource, s: ShotSource): void {
  to.kind = s.kind;
  to.id = s.id;
  to.own = s.own;
  to.ammo = s.ammo;
  to.barrel = s.barrel;
  to.x = s.x;
  to.y = s.y;
  to.z = s.z;
}

/** A record for `live`, put last in it: one of `spare`, or the oldest of `live` when none is. */
function take<T>(live: T[], spare: T[]): T {
  const t = spare.pop() ?? live.shift()!;
  live.push(t);
  return t;
}

/** The square of the sort that the cell (cx, cz) falls in: cells far apart may share one, and are then searched together. */
function nearSquare(cx: number, cz: number): number {
  return ((cx * 73) ^ (cz * 151)) & (NEAR_CELLS - 1);
}

/** Shot ends kept for small details, which find what a shot struck (client/core/occasions.ts). */
const ENDS = 32;

export class Shots {
  readonly pilot = new PilotFeedback();
  /** Where shots lately ended, newest last: where the last piece began, its way, and when, in milliseconds. */
  readonly ends: ShotEnd[] = [];
  readonly flying: Flying[] = [];
  /** Streaks of rounds that struck as they were fired, oldest first. */
  readonly tracers: Streak[] = [];
  /** Flashes of rounds from guns with no silencer, oldest first: the muzzle flash, or a bolt's own mesh at its size. */
  readonly flashes: Flash[] = [];
  private readonly spareStreaks = ring(MAX_STREAKS, newStreak);
  private readonly spareFlashes = ring(MAX_FLASHES, newFlash);
  /** Told when a struck round's streak reaches what it met (shot-strikes-late.ts). */
  onStrike: OnStrike | null = null;
  /**
   * What the last struck round cast or probed here met, as `OnStrike` says it, SURFACE_AIR for nothing; and where it
   * ended, once `fired` or `terminalContact` has said: an end the server told is snapped to the face found there.
   */
  readonly met = { surface: SURFACE_AIR, ref: -1, ex: 0, ey: 0, ez: 0, nx: 0, ny: 1, nz: 0 };
  /** Where a bolt of light ended on something: its burst's mesh and size. */
  readonly bursts: { x: number; y: number; z: number; born: number; mesh: number; size: number }[] = [];
  private flashOfAmmo: Int32Array = new Int32Array(0);
  private burstOfAmmo: Int32Array = new Int32Array(0);
  /** Each square links the bodies in it in sample order. */
  private readonly nearHead = new Int16Array(NEAR_CELLS);
  private readonly nearNext = new Int16Array(MAX_VIEW);
  /** The widest of them, which a flight's search is widened by. */
  private nearWide = 0;
  private bodiesSorted = false;
  /** The body the last `bodyReach` ended on: its place in the sample, -2 for the viewer's own, -1 for none. */
  private hit = -1;
  /** The vehicles of the sample, by their place in it: found when a told end needs them, once a frame. */
  private readonly cars: number[] = [];
  private carsFound = false;
  private flashMesh = -1;
  private now = 0;
  /** Metres a pixel is wide a metre from the eye, in the frame being drawn. */
  private pixel = 0;
  private meshOfAmmo: Int32Array = new Int32Array(0);
  private tracerMesh = -1;
  /**
   * The client's own body as last absorbed, which another's round may meet: its feet, how wide it is and how tall as it
   * stands, crouches or lies. No width while it has none in the world to meet: spectating, dead, or sat in something.
   */
  private readonly me = { x: 0, y: 0, z: 0, r: 0, h: 0, id: 0 };
  /** A body's state as it is sent, read to find how tall it stands (`tall`). */
  private readonly posed = new AnimState();
  /** The scene's assets, once it has named them (`bind`), and every mesh a shot is drawn with: few and small, and kept asked for. */
  private assets: Assets | null = null;
  private kept: number[] = [];
  /** The owner replaces this when the server's tuning arrives. */
  reg: Registry;
  /** Where what flies and goes off is drawn alight, which the scene gives. */
  fire: Blasts | null = null;
  /** Told where a round that is not a rocket crosses the water's surface, going at (vx, vy, vz) (water-hits.ts). */
  onWater: ((x: number, y: number, z: number, vx: number, vy: number, vz: number, ammo: number) => void) | null = null;
  /** Told where a flown round of `ammo` ended in a body or the world, not the water or a shield (the sounds' stick, zap and bola). */
  onEnd: ((x: number, y: number, z: number, ammo: number, body: boolean) => void) | null = null;
  /** Who says where the gun of each kind of source is drawn (emitters.ts). `draw` puts the bodies it is given at SOURCE_BODY. */
  private readonly emitters: (Emitter | undefined)[] = [];
  /** The kind of source that fires an ammunition, by content index. None for a body's gun. */
  private readonly sourceOfAmmo: number[] = [];
  private readonly dir = [0, 0, 0];
  private readonly muzzle: [number, number, number] = [0, 0, 0];
  private readonly boreAxis: [number, number, number] = [0, 0, 0];
  private readonly boltHead = [0, 0, 0];
  private readonly boltTail = [0, 0, 0];
  private readonly span = [0, 0];
  /** The struck round being laid, which its flash and streaks copy. */
  private readonly shot = newSource();
  private readonly launchesToPose: Flying[] = [];
  private readonly flashesToPose: Flash[] = [];
  private readonly streaksToPose: Streak[] = [];
  private readonly closing: { flight: Flying; distance: number; until: number }[] = [];
  /** Blasts whose round's picture is still on its way to them, and when it arrives. */
  private readonly late: { ev: CombatEvent; at: number }[] = [];
  private readonly vent = [0, 0, 0];
  /** Rounds kept that have met something and wait for their blast. */
  private waiting = 0;
  /** The name of the viewer's last round that goes off, counted down from -1: no told round has one below zero. */
  private ownKey = 0;
  /** The rounds in the viewer's own gun as it predicts them, or -1: the bodies' draw is told. */
  private ownRounds = -1;
  /** The whole tick the flights have been flown through. */
  private tick = -1;

  readonly tekImpacts: TekImpacts;
  /** The session's fields as this frame sees them, or null while it has none (fields-seen.ts). */
  fieldsSeen: FieldsSeen | null = null;
  /** Mounts' streaks and flashes, which mounts-late.ts keeps apart from the players'; null until it has come. */
  mountLines: ShotLines | null = null;

  constructor(reg: Registry, pack?: Pack) {
    this.reg = reg;
    for (const ammo of reg.saddleAmmo) this.sourceOfAmmo[ammo] = SOURCE_SADDLE;
    this.tekImpacts = new TekImpacts(tekWallKinds(reg.index));
    if (pack) this.name(new Assets(reg, pack));
  }

  /**
   * Finds the meshes of shots among the scene's own assets, which name every mesh and number them as the scene draws
   * them. A client that streams its assets starts with a pack that holds none of these: they come in pages.
   */
  bind(assets: Assets): void {
    this.name(assets);
    this.assets = assets;
  }

  private name({ table, bind }: Assets): void {
    const reg = this.reg;
    // Its own mesh and no stand-in: ammunition without one is drawn as a tracer.
    this.meshOfAmmo = Int32Array.from(reg.defs, (d) => (d?.type === "item" && d.ammo ? bind.own(d.id, "shot") : -1));
    this.flashOfAmmo = Int32Array.from(reg.defs, (d) => (d?.type === "item" && d.ammo?.bolt ? bind.own(d.id, "flash") : -1));
    this.burstOfAmmo = Int32Array.from(reg.defs, (d) => (d?.type === "item" && d.ammo?.bolt ? bind.own(d.id, "burst") : -1));
    this.tracerMesh = table.find("core:tracer");
    this.flashMesh = table.find("core:muzzle_flash");
    this.kept = [...new Set([...this.meshOfAmmo, ...this.flashOfAmmo, ...this.burstOfAmmo, this.tracerMesh, this.flashMesh])].filter((m) => m >= 0);
  }

  absorb(session: ClientSession, world: CollisionWorld, nowMs: number, remote: RemoteSample | null = null): void {
    this.bodiesSorted = this.carsFound = false;
    const fields = (this.fieldsSeen = FIELDS_SEEN.of?.(session) ?? null);
    fields?.frame(session, nowMs);
    const reg = this.reg;
    const d = this.dir;
    // Its own gun's silencer is on its own books.
    const inv = session.inventory;
    const held = inv && inv.hotbar >= 0 && session.held >= 0 ? inv.hotbar + session.held : -1;
    const fitted = held >= 0 ? inv!.attach[held]! : 0;
    const silenced = fitted !== 0 && (reg.defs[fitted] as ItemDef | null)?.attachment === "silencer";
    this.ownRounds = held >= 0 && session.own ? session.own.rounds : -1;
    const me = this.me;
    const own = session.own;
    const move = reg.move[own.kind];
    me.x = own.x;
    me.y = own.y;
    me.z = own.z;
    me.r = move && session.ownHandle !== 0 && session.driving < 0 && own.seat === 0 ? reg.bodyRadius[own.kind]! : 0;
    me.h = move ? stanceHeight(move, own.stance) : 0;
    me.id = handleIndex(session.ownHandle);
    for (const s of session.fired) {
      if (s.vehicle !== undefined) {
        const source = { kind: SOURCE_VEHICLE, id: s.vehicle, own: true, ammo: s.ammo, x: s.x, y: s.y, z: s.z };
        if (this.placeOnGun(source, HELD_MUZZLE, this.muzzle, this.boreAxis)) this.flare(source, this.muzzle, this.boreAxis, true, false, s.seed, nowMs);
        continue;
      }
      // Its own shot leaves along the server's ray: the same aim, cone and seed (shared/sim/aim.ts).
      const full = reg.ammoSpeed[s.ammo]!;
      if (full <= 0) {
        // A shot of many rays is laid from its aim and cone as 32-bit floats, as the server lays and sends it.
        const rays = shotRays(reg, s.weapon, s.ammo), many = rays > 1;
        this.fired(world, remote, nowMs, s.x, s.y, s.z, s.ammo, -1, true, silenced, s.seed, rays, many ? Math.fround(s.yaw) : s.yaw, many ? Math.fround(s.pitch) : s.pitch, many ? Math.fround(s.cone) : s.cone);
        continue;
      }
      shotDir(s.seed, 0, s.yaw, s.pitch, s.cone, d);
      const speed = launchSpeed(full, s.draw);
      // It flies its true path from the eye, and is drawn from its gun's muzzle onto it.
      this.fly(world, s.x, s.y, s.z, d[0]! * speed, d[1]! * speed, d[2]! * speed, s.ammo, -1, silenced, nowMs, 0, reg.weapon[s.weapon]?.wet ?? false, true, reg.ammoBlast[s.ammo]! > 0);
    }
    session.fired.length = 0;
    // Shot and blast events are taken here. The rest stay for Feedback.absorb.
    const events = session.events;
    let kept = 0;
    for (const ev of events) {
      if (ev.kind === EVENT_BLAST) {
        // Its round ends here, wherever this client had flown it to. A bolt's picture may still be on its way: its blast waits for it.
        const at = ev.id !== 0 ? this.finish(ev.id, ev.x, ev.y, ev.z, nowMs) : nowMs;
        if (at > nowMs) this.late.push({ ev, at });
        else this.blast(ev, nowMs);
        continue;
      }
      if (ev.kind === EVENT_ROCKET) {
        this.told(world, ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, ev.item, ev.back, ev.id, ev.own, nowMs, ev.mount);
        continue;
      }
      if (ev.kind !== EVENT_SHOT) {
        events[kept++] = ev;
        continue;
      }
      if (ev.flies) this.fly(world, ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, ev.item, ev.back, ev.silenced, nowMs, ev.far, ev.wet ?? false, ev.mine ?? false, false, 0, ev.shooter, -1, ev.barrel);
      else {
        this.fired(world, remote, nowMs, ev.x, ev.y, ev.z, ev.item, ev.shooter ?? -1, ev.mine ?? false, ev.silenced || !!ev.previewed, ev.seed, ev.rays > 1 ? ev.rays : 0, ev.vx, ev.vy, ev.vz);
        // The sound hears a line's end by what it met (sound/actions.ts), later in the frame.
        if (ev.rays <= 1) ev.material = this.metMaterial(world);
      }
    }
    events.length = kept;
  }

  /** A blast is drawn: by the fire, and one of the energy look as its round's burst too, as wide as it harms. */
  private blast(ev: CombatEvent, nowMs: number): void {
    const look = this.reg.burstLook[ev.item] ?? 0, burst = this.burstOfAmmo[ev.item] ?? -1;
    this.fieldsSeen?.blast(ev.x, ev.y, ev.z, ev.far, nowMs);
    this.fire?.burst(look, ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, ev.far, ev.surface, ev.made, blastSeed(ev.id, ev.x, ev.y, ev.z), nowMs);
    if (look === ENERGY && burst >= 0) this.burst(ev.x, ev.y, ev.z, nowMs, burst, 2 * ev.far);
  }

  private burst(x: number, y: number, z: number, born: number, mesh: number, size: number): void {
    if (this.bursts.length >= MAX_BURSTS) this.bursts.shift();
    this.bursts.push({ x, y, z, born, mesh, size });
  }

  /**
   * A shot that struck in the tick it was fired: its flash, a streak for each ray it draws, and the strike each will
   * tell. With `rays`, each is laid from `seed` about the aim (a, b) within the cone `c`, and cast here; with none,
   * the server told where its one ray ended, (a, b, c).
   */
  private fired(world: CollisionWorld, remote: RemoteSample | null, nowMs: number, x: number, y: number, z: number, ammo: number, shooter: number, own: boolean, silenced: boolean, seed: number, rays: number, a: number, b: number, c: number): void {
    const d = this.dir, m = this.met, from = this.muzzle, axis = this.boreAxis, lines = this.tracers, s = this.shot;
    const long = this.reg.ammoFlash[ammo]!;
    s.kind = this.sourceOfAmmo[ammo] ?? SOURCE_BODY;
    s.id = shooter;
    s.own = own;
    s.ammo = ammo;
    s.x = x;
    s.y = y;
    s.z = z;
    // Pistols, rifles and a cannon by their flash; a pellet is thinner than any.
    const wide = rays > 1 ? 0.015 : long < 0.18 ? 0.02 : long > 0.45 ? 0.04 : TRACER_WIDE;
    let strikes = PELLET_STRIKES;
    for (let k = 0; k < (rays || 1); k++) {
      let length = 0;
      if (rays === 0) {
        this.terminalContact(world, x, y, z, a, b, c, nowMs);
        d[0] = m.ex - x;
        d[1] = m.ey - y;
        d[2] = m.ez - z;
        length = Math.hypot(d[0], d[1], d[2]);
        if (!(length > 0.01)) return;
        d[0] /= length;
        d[1] /= length;
        d[2] /= length;
        // One that ran out its range met nothing.
        if (m.surface === SURFACE_AIR && length < HITSCAN_RANGE - 1) this.probeBody(remote, own, d[0], d[1], d[2], length);
      } else {
        shotDir(seed, k, a, b, c, d);
        if (k < PELLET_STREAKS) {
          length = this.castTracer(world, x, y, z, d, own, remote, nowMs);
          const body = this.bodyReach(own, !own, x, z, x, y, z, d[0]!, d[1]!, d[2]!, length, remote);
          if (body < length) {
            length = body;
            this.metBody(remote, d[0]!, d[1]!, d[2]!);
          }
        }
      }
      const dx = d[0]!, dy = d[1]!, dz = d[2]!;
      this.ended(x, y, z, dx, dy, dz, nowMs);
      // The rest of a shot's rays are not drawn.
      if (k >= PELLET_STREAKS) continue;
      // Water stops a round fired from above it, as the server stops it: a told end that nothing explains may be a little short of it.
      const wet = this.waterAlong(world.hf, x, y, z, dx, dy, dz, length + (rays === 0 && m.surface === SURFACE_AIR ? 0.4 : 0));
      if (wet < Infinity) {
        length = wet;
        m.surface = SURFACE_WATER;
        m.ref = -1;
        m.nx = m.nz = 0;
        m.ny = 1;
        this.onWater?.(x + dx * wet, y + dy * wet, z + dz * wet, dx * HITSCAN_SPEED, dy * HITSCAN_SPEED, dz * HITSCAN_SPEED, ammo);
      }
      if (k === 0) {
        this.emitters[s.kind]?.fired?.(s, dx, dy, dz, nowMs);
        const drawn = this.leaves(s, dx, dy, dz, from, axis);
        if (!silenced) this.flare(s, from, axis, drawn, rays > 1, seed, nowMs);
      }
      // The oldest streak makes room, and tells its strike first.
      if (lines.length >= MAX_STREAKS && lines[0]!.strike !== 0) this.struck(lines[0]!);
      const t = take(lines, this.spareStreaks);
      sourced(t.source, s);
      t.ex = m.ex = x + dx * length;
      t.ey = m.ey = y + dy * length;
      t.ez = m.ez = z + dz * length;
      // Water or a nearer body can stop a tracer short of the shell it would reach.
      if (m.surface === STRIKE_SHELL || (rays === 0 && m.surface === SURFACE_AIR)) this.fieldsSeen?.ended(t.ex, t.ey, t.ez, nowMs);
      t.surface = m.surface;
      t.ref = m.ref;
      t.nx = m.nx;
      t.ny = m.ny;
      t.nz = m.nz;
      t.x = from[0];
      t.y = from[1];
      t.z = from[2];
      t.born = nowMs;
      t.wide = wide;
      t.tail = rays > 1 ? PELLET_TAIL : Infinity;
      t.row = -1;
      this.aim(t);
      t.strike = m.surface !== SURFACE_AIR && strikes-- > 0 ? nowMs + crossMs(t.length) : 0;
    }
  }

  /** Points streak `t` from where it starts to its end. One that starts past its end, seen from its shooter, has no length. */
  private aim(t: Streak): void {
    const s = t.source, vx = t.ex - t.x, vy = t.ey - t.y, vz = t.ez - t.z, length = Math.hypot(vx, vy, vz);
    t.length = length > 0.01 && vx * (t.ex - s.x) + vy * (t.ey - s.y) + vz * (t.ez - s.z) > 0 ? length : 0;
    if (t.length === 0) return;
    t.dx = vx / length;
    t.dy = vy / length;
    t.dz = vz / length;
  }

  /** The strike of `t` is told, once. */
  private struck(t: Streak): void {
    this.onStrike?.(t.ex, t.ey, t.ez, t.nx, t.ny, t.nz, t.surface, t.ref, t.source.ammo, t.strike);
    t.strike = 0;
  }

  /**
   * Where a round of `s` going the unit (dx, dy, dz) is seen to leave, into `out`, and the way its barrel points, into
   * `axis`: its gun's muzzle where that is drawn. With none drawn, false: another body's leaves a hand point by its eye,
   * the viewer's own leaves a little along its shot and never its face, and any other source's leaves where its line starts.
   */
  private leaves(s: ShotSource, dx: number, dy: number, dz: number, out: number[], axis: number[]): boolean {
    if (this.placeOnGun(s, HELD_MUZZLE, out, axis)) return true;
    const body = s.kind === SOURCE_BODY, hand = body && !s.own, ahead = hand ? HAND_AHEAD : body ? OWN_AHEAD : 0;
    const side = hand ? HAND_RIGHT / (Math.hypot(dx, dz) || 1) : 0;
    out[0] = s.x + dx * ahead - dz * side;
    out[1] = s.y + dy * ahead - (hand ? HAND_BELOW : 0);
    out[2] = s.z + dz * ahead + dx * side;
    axis[0] = dx;
    axis[1] = dy;
    axis[2] = dz;
    return false;
  }

  /**
   * The flash of a round of `s` that left `at` along `axis`: a bolt of light's own, else the muzzle flash at its round's
   * size, rolled and stretched from `seed`. The viewer's own whose gun is not drawn has none. One that no gun carries
   * and no body fired lives a frame: what fired it moves on.
   */
  private flare(s: ShotSource, at: number[], axis: number[], drawn: boolean, pellets: boolean, seed: number, nowMs: number, bore: PlasmaBore | null = null): void {
    const body = s.kind === SOURCE_BODY;
    if (!drawn && body && s.own) return;
    const reg = this.reg, lit = bore ? this.flashOfAmmo[s.ammo]! : -1;
    let mesh = lit, long = BOLT_FLASH * reg.ammoBoltSize[s.ammo]!, wide = long, ms = BOLT_FLASH_MS, roll = 0;
    if (lit < 0) {
      const h = Math.imul(seed ^ Math.imul(nowMs * 8 + s.x * 16 + s.z, 0x9e3779b1), 0x85ebca6b) >>> 0;
      mesh = this.flashMesh;
      ms = FLASH_MS;
      roll = (h & 1023) * (Math.PI / 512);
      long = reg.ammoFlash[s.ammo]!;
      wide = long * (pellets ? FLASH_WIDE_PELLETS : FLASH_WIDE) * (0.85 + ((h >>> 10) & 1023) * (0.3 / 1023));
      long *= 0.8 + (h >>> 22) * (0.45 / 1023);
    }
    if (mesh < 0 || !(long > 0)) return;
    const f = take(this.flashes, this.spareFlashes);
    sourced(f.source, s);
    f.x = at[0]!;
    f.y = at[1]!;
    f.z = at[2]!;
    f.dx = axis[0]!;
    f.dy = axis[1]!;
    f.dz = axis[2]!;
    f.born = nowMs;
    f.until = nowMs + (drawn || body ? ms : 1);
    f.mesh = mesh;
    f.long = long;
    f.wide = wide;
    f.roll = roll;
    f.bore = bore;
    f.row = -1;
  }

  /** Whether (x, y, z) is in water as the fields are drawn: a dry shell holds it out (shared/world/water.ts). */
  private wetAt(hf: Heightfield, x: number, y: number, z: number): boolean {
    const fields = this.fieldsSeen, table = fields?.table ?? null, top = hf.waterAt(x, z);
    return y < (table ? table.waterTop(x, y, z, top, fields!.tick) : top);
  }

  /** Metres along the unit way to where a round goes from air into water, as the server finds it (waterAlong). */
  private waterAlong(hf: Heightfield, x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number): number {
    const fields = this.fieldsSeen;
    return waterAlong(hf, fields?.table ?? null, x, y, z, dx, dy, dz, length, fields?.tick ?? 0);
  }

  private nearImpact(x: number, y: number, z: number): boolean {
    const me = this.me;
    return (x - me.x) ** 2 + (y - me.y) ** 2 + (z - me.z) ** 2 <= (TEK_IMPACT_REACH + 3) ** 2;
  }

  /**
   * Metres a struck round goes along the unit `d` from (x, y, z) before a shell or the world ends it. What that is, is
   * left in `met`. A body in the way is its caller's to find (`bodyReach`).
   */
  castTracer(world: CollisionWorld, x: number, y: number, z: number, d: readonly number[], own: boolean, remote: RemoteSample | null, now: number, skipStructure = -1): number {
    const dx = d[0]!, dy = d[1]!, dz = d[2]!, m = this.met;
    m.surface = SURFACE_AIR;
    m.ref = -1;
    m.nx = -dx;
    m.ny = -dy;
    m.nz = -dz;
    // A shell that stops the round ends it first, unless the world or a body is nearer.
    const fields = this.fieldsSeen, shell = fields ? fields.stop(x, y, z, dx, dy, dz, HITSCAN_RANGE, own) : Infinity;
    const range = shell < HITSCAN_RANGE ? shell : HITSCAN_RANGE;
    if (castWorld(world, x, y, z, dx, dy, dz, range, false, skipStructure) === HIT_NONE) {
      if (range < HITSCAN_RANGE) m.surface = STRIKE_SHELL;
      return range;
    }
    this.metWorld();
    const { kind, ref, t, nx, nz } = rayHit;
    const ex = x + dx * t, ey = y + dy * t, ez = z + dz * t;
    if (kind !== HIT_STRUCTURE || !this.tekImpacts.accepts(world.structs.chunks[ref >>> 16]?.kind[ref & 65535]) || !this.nearImpact(ex, ey, ez)) return t;
    if (this.waterAlong(world.hf, x, y, z, dx, dy, dz, t) < t || this.bodyReach(own, !own, x, z, x, y, z, dx, dy, dz, t, remote) < t) return t;
    this.tekImpacts.hit(world.structs, ref, ex, ey, ez, nx, nz, dx, dy, dz, now);
    return t;
  }

  /**
   * The server supplies another shooter's endpoint as its message packs it (shared/net/bolts.ts): off by centimetres near
   * and by more the longer the shot. A probe along the line about the end recovers the struck shell or face, and leaves
   * in `met` what is there and where: the end as told, where it finds nothing.
   */
  private terminalContact(world: CollisionWorld, x: number, y: number, z: number, ex: number, ey: number, ez: number, now: number): void {
    const fields = this.fieldsSeen, m = this.met;
    m.surface = SURFACE_AIR;
    m.ref = -1;
    m.ex = ex;
    m.ey = ey;
    m.ez = ez;
    const length = Math.hypot(ex - x, ey - y, ez - z);
    if (length < 0.03) return;
    const dx = (ex - x) / length, dy = (ey - y) / length, dz = (ez - z) / length;
    m.nx = -dx;
    m.ny = -dy;
    m.nz = -dz;
    // What the packing can move the end along its line where it meets a face aslant: 6 cm, and 6 more each 100 m.
    const slack = Math.min(0.4, 0.06 + length * 0.0006), back = Math.min(slack, length), reach = back + slack;
    const ox = ex - dx * back, oy = ey - dy * back, oz = ez - dz * back;
    let at = reach;
    if (fields) {
      const shell = fields.stop(ox, oy, oz, dx, dy, dz, reach, false);
      if (shell < reach) {
        m.surface = STRIKE_SHELL;
        at = shell;
      }
    }
    const kind = castWorld(world, ox, oy, oz, dx, dy, dz, reach);
    if (kind !== HIT_NONE && rayHit.t <= at) {
      this.metWorld();
      at = rayHit.t;
      if (kind === HIT_STRUCTURE && this.tekImpacts.kinds.solid && this.nearImpact(ex, ey, ez)) {
        this.tekImpacts.hit(world.structs, rayHit.ref, ox + dx * at, oy + dy * at, oz + dz * at, rayHit.nx, rayHit.nz, dx, dy, dz, now);
      }
    }
    if (at < reach) {
      m.ex = ox + dx * at;
      m.ey = oy + dy * at;
      m.ez = oz + dz * at;
    }
  }

  /**
   * What the last struck round met, as a word of the sound catalogue's materials (shared/sound/cues.ts VARIANTS), or
   * undefined where nothing was found: built things and trees or rocks by what their material says they are made of.
   */
  private metMaterial(world: CollisionWorld): string | undefined {
    const m = this.met;
    if (m.surface === SURFACE_BODY) return "flesh";
    if (m.surface === SURFACE_WATER) return "water";
    if (m.surface === SURFACE_VEHICLE) return "metal";
    if (m.surface === SURFACE_GROUND) return groundAt(world.hf, m.ex, m.ey, m.ez) === GROUND_STONE ? "stone" : "dirt";
    if (m.surface !== SURFACE_BUILT && m.surface !== STRIKE_NODE) return undefined;
    const reg = this.reg;
    if (this.made?.reg !== reg) {
      const of = Uint8Array.from(reg.defs, (d) => (d?.type === "structure" || d?.type === "node" ? madeBy(d.material) : MADE_UNKNOWN));
      this.made = { reg, of, form: Uint8Array.from(nodeForms(reg).kind, (kind) => of[kind]!) };
    }
    const built = m.surface === SURFACE_BUILT, store = built ? world.structs : world.nodes;
    const kind = store?.chunks[m.ref >>> 16]?.kind[m.ref & 65535] ?? 0;
    // A plant is what a node made of nothing named is.
    return MADE_MATERIAL[(built ? this.made.of[kind] : this.made.form[kind]) ?? MADE_UNKNOWN] ?? (built ? "stone" : "foliage");
  }

  /** What each structure or node kind is made of (a MADE_), and each node form, for the registry they were found for. */
  private made: { reg: Registry; of: Uint8Array; form: Uint8Array } | null = null;

  /** What castWorld last found is what the round met, with its way out where the cast says one. */
  private metWorld(): void {
    const m = this.met, { kind, ref, nx, ny, nz } = rayHit;
    m.surface = kind === HIT_STRUCTURE ? SURFACE_BUILT : kind === HIT_NODE ? STRIKE_NODE : SURFACE_GROUND;
    m.ref = m.surface === SURFACE_GROUND ? -1 : ref;
    if (!(nx * nx + ny * ny + nz * nz > 0.25)) return;
    m.nx = nx;
    m.ny = ny;
    m.nz = nz;
  }

  /** The body `bodyReach` last ended on is what the round met, going (dx, dy, dz). */
  private metBody(remote: RemoteSample | null, dx: number, dy: number, dz: number): void {
    const m = this.met;
    m.surface = SURFACE_BODY;
    m.ref = this.hit < 0 ? this.me.id : remote!.id[this.hit]!;
    m.nx = -dx;
    m.ny = -dy;
    m.nz = -dz;
  }

  /**
   * An end the server told, `length` along (dx, dy, dz), that no shell or face explains: a body drawn there, else a
   * vehicle that stands about it. An end that still nothing explains met nothing this client knows of.
   */
  private probeBody(remote: RemoteSample | null, own: boolean, dx: number, dy: number, dz: number, length: number): void {
    const m = this.met, back = Math.min(length, 1.5), reach = back + 0.4;
    if (this.bodyReach(own, false, 0, 0, m.ex - dx * back, m.ey - dy * back, m.ez - dz * back, dx, dy, dz, reach, remote) < reach) return this.metBody(remote, dx, dy, dz);
    if (!remote) return;
    const cars = this.cars, vehicle = this.reg.vehicle;
    if (!this.carsFound) {
      this.carsFound = true;
      cars.length = 0;
      for (let i = 0; i < remote.count; i++) if (vehicle[remote.kind[i]!]) cars.push(i);
    }
    for (const i of cars) {
      const spec = vehicle[remote.kind[i]!]!.spec, r = spec.halfLength + 0.5, up = m.ey - remote.y[i]!;
      if ((m.ex - remote.x[i]!) ** 2 + (m.ez - remote.z[i]!) ** 2 > r * r || up < -1 || up > spec.height + 1) continue;
      m.surface = SURFACE_VEHICLE;
      m.ref = remote.id[i]!;
      return;
    }
  }

  /**
   * The server tells of a round that goes off: number `id`, left (x, y, z) `age` ticks ago. One already kept under that
   * number is not started again. The viewer's `own` was drawn when it was fired, and takes the number: the newest of
   * its rounds of that ammunition that has none.
   */
  private told(world: CollisionWorld, x: number, y: number, z: number, vx: number, vy: number, vz: number, ammo: number, age: number, id: number, own: boolean, nowMs: number, mount = -1): void {
    const flying = this.flying;
    for (let i = 0; i < flying.length; i++) if (flying[i]!.rocket && flying[i]!.id === id) return;
    if (own) {
      for (let i = flying.length - 1; i >= 0; i--) {
        const f = flying[i]!;
        if (f.own && f.id === 0 && f.ammo === ammo) {
          f.id = id;
          return;
        }
      }
    }
    this.fly(world, x, y, z, vx, vy, vz, ammo, age, false, nowMs, 0, false, own, true, id, undefined, mount);
  }

  /** Round `id` went off at (x, y, z): it is gone, flying or waiting. The moment its picture is there: `nowMs`, or later for a bolt still on its way. */
  private finish(id: number, x: number, y: number, z: number, nowMs: number): number {
    const flying = this.flying;
    for (let i = 0; i < flying.length; i++) {
      const f = flying[i]!;
      if (!f.rocket || f.id !== id) continue;
      const flew = f.waits === 0;
      if (!flew) this.waiting--;
      else {
        const speed = Math.sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz) || 1;
        this.ended(f.x, f.y, f.z, f.vx / speed, f.vy / speed, f.vz / speed, nowMs);
        this.out(f, nowMs);
      }
      for (let k = i + 1; k < flying.length; k++) flying[k - 1] = flying[k]!;
      flying.length--;
      // One that waited put its picture on its way when it met something here.
      return this.close(f, x, y, z, nowMs, flew);
    }
    return nowMs;
  }

  /**
   * Bolt `f` ended at (x, y, z). Its picture left the muzzle later than its flight did and may not be there yet: to
   * `keep`, it flies on to that end. The moment it arrives, `nowMs` if it has.
   */
  private close(f: Flying, x: number, y: number, z: number, nowMs: number, keep = true): number {
    const b = f.bore;
    if (!b?.posed) return nowMs;
    const o = b.source, distance = (x - o.x) * b.dx + (y - o.y) * b.dy + (z - o.z) * b.dz;
    const until = b.born + Math.min((distance * 1000) / b.speed, PLASMA_CATCH_MS);
    if (!(until > nowMs)) return nowMs;
    if (keep) {
      if (this.closing.length >= MAX_BURSTS) this.closing.shift();
      this.closing.push({ flight: f, distance, until });
    }
    return until;
  }

  /** The fire is told that `f` flies no more. */
  private out(f: Flying, nowMs: number): void {
    if (!f.lit) return;
    f.lit = false;
    this.fire?.end(f.key, nowMs);
  }

  /**
   * A round of `ammo` left (x, y, z) `back` ticks ago, as its shooter saw it. The server has flown it that far already
   * and met no body, so it is flown that far at once against the world alone: it is then drawn where the server's is and
   * comes when its harm does. One the server flew to its end in that time is told with the metres it had gone, `ended`,
   * and bursts there. `back` is -1 for one that leaves now. `mine` is this client's own, which does not meet its own
   * body: its own shot, or its throw told back to it. A `rocket` goes off where it ends: it has the number `id`, 0 where
   * none is told yet. Its path starts at its shooter's eye whoever shot it: one seen to leave is drawn from the muzzle of
   * the gun that is drawn there, and comes onto its path.
   */
  private fly(world: CollisionWorld, x: number, y: number, z: number, vx: number, vy: number, vz: number, ammo: number, back: number, silenced: boolean, nowMs: number, ended = 0, wet = false, mine = false, rocket = false, id = 0, shooter?: number, mount = -1, barrel = 0): void {
    // A round with no mesh of its own flies as a streak: the sniper's.
    let mesh = this.meshOfAmmo[ammo] ?? -1;
    if (mesh < 0) mesh = this.tracerMesh;
    if (mesh < 0) return;
    const reg = this.reg;
    const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const source: ShotSource = { kind: mount >= 0 ? SOURCE_MOUNT : this.sourceOfAmmo[ammo] ?? SOURCE_BODY, id: mount >= 0 ? mount : shooter ?? -1, own: mine, ammo, barrel, x, y, z };
    const f: Flying = {
      x, y, z, vx, vy, vz, bore: null, gravity: reg.ammoGravity[ammo]!, mesh, ammo, left: FLIGHT_TICKS, age: 0, flown: 0, reach: reg.ammoReach[ammo]!, sx: x, sz: z,
      own: mine, wet, under: this.wetAt(world.hf, x, y, z), clear: 0, lead: 0, met: false, body: false, gone: false, splash: false, water: false, fresh: !rocket,
      mount, fieldRef: -1, fieldNx: 0, fieldNz: 0, shell: false, rocket, id, key: id, lit: false, ox: 0, oy: 0, oz: 0, waits: 0,
    };
    const flame = reg.ammoFlame[ammo]!;
    if (rocket && speed > 0 && mine && id === 0) f.key = --this.ownKey;
    // A round told late is not seen to leave: a bolt a listener comes into range of does not leave its gun again.
    if (back < LEFT_NOW && speed > 0) {
      const dx = vx / speed, dy = vy / speed, dz = vz / speed, m = this.muzzle, axis = this.boreAxis, v = this.vent;
      this.emitters[source.kind]?.fired?.(source, dx, dy, dz, nowMs);
      const drawn = this.leaves(source, dx, dy, dz, m, axis);
      if (reg.ammoBoltSize[ammo]! > 0) {
        // A bolt of light flies a line of its own from the muzzle (plasma-flight.ts).
        const b = (f.bore = boreFrom(source, dx, dy, dz, m[0], m[1], m[2], speed, nowMs));
        b.bx = axis[0];
        b.by = axis[1];
        b.bz = axis[2];
        // A saddle already sends its posed aperture, even when the rewind reaches the hit.
        b.posed = drawn || source.kind === SOURCE_SADDLE;
      }
      if (!silenced) this.flare(source, m, axis, drawn, false, 0, nowMs, f.bore);
      // Any other comes onto its path from the muzzle. A thrown thing, and an arrow whose bow is not drawn, start on it.
      if (drawn || rocket || (!mine && reg.ammoFlash[ammo]! > 0)) {
        f.ox = m[0] - x;
        f.oy = m[1] - y;
        f.oz = m[2] - z;
      }
      if (rocket) {
        if (!drawn || !this.placeOnGun(source, HELD_VENT, v)) {
          v[0] = x - dx * VENT_BEHIND;
          v[1] = y - dy * VENT_BEHIND - VENT_BELOW;
          v[2] = z - dz * VENT_BEHIND;
        }
        // A round with a motor leaves a launcher, which flashes ahead and blows out behind. Every client draws it from one seed.
        if (flame > 0) this.fire?.launch(m[0], m[1], m[2], v[0]!, v[1]!, v[2]!, dx, dy, dz, blastSeed(0, x, y, z), mine, nowMs);
      }
    }
    // The ticks the server flew are flown on its word: it met nothing in them, so only the water a wet round goes on
    // into is looked for. One that ended is flown to its end however many ticks that takes: `back` is whole ticks, and
    // its end was within one more. A rocket is told before the server flies it, so its way is looked along here.
    this.look(f, world, back <= 0 || rocket);
    for (let k = 0; k < (ended > 0 ? back + 2 : back) && f.waits === 0; k++) {
      if (ended > 0) {
        flyStep(f, f.gravity);
        if (f.flown + piece.length >= ended) {
          const length = ended - f.flown;
          this.terminalContact(world, piece.x, piece.y, piece.z, piece.x + piece.dx * length, piece.y + piece.dy * length, piece.z + piece.dz * length, nowMs);
          const m = this.met;
          if (m.surface === STRIKE_SHELL || m.surface === SURFACE_AIR) this.fieldsSeen?.ended(m.ex, m.ey, m.ez, nowMs);
          this.end(f, piece.x, piece.y, piece.z, piece.dx, piece.dy, piece.dz, length, nowMs);
          return;
        }
      }
      if (!this.advance(f, world, null, nowMs, false)) return;
    }
    if (ended > 0) return;
    // One flown on the server's word has its next piece looked along in full. A rocket's was, as it was flown.
    if (back > 0 && !rocket) this.look(f, world, true);
    if (this.flying.length >= MAX_FLYING) {
      const gone = this.flying.shift()!;
      if (gone.waits !== 0) this.waiting--;
      this.out(gone, nowMs);
    }
    this.flying.push(f);
    if (rocket && flame > 0 && f.waits === 0 && this.fire) {
      // Its smoke starts at the muzzle, when it passed there by this client's clock, and lies beside its path from then.
      f.lit = true;
      const lead = ((f.ox * vx + f.oy * vy + f.oz * vz) / (speed * speed)) * 1000;
      this.fire.fly(f.key, x + f.ox, y + f.oy, z + f.oz, vx, vy, vz, f.gravity, flame, nowMs - ((back > 0 ? back : 0) * 1000) / TICK_RATE + lead, mine);
    }
  }

  /** `f` met something `length` metres along the piece from (x, y, z): its end is kept for the details, and a bolt of light bursts there. */
  private end(f: Flying, x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number, nowMs: number): void {
    this.ended(x, y, z, dx, dy, dz, nowMs);
    const burst = this.burstOfAmmo[f.ammo]!;
    if (burst < 0) return;
    x += dx * length;
    y += dy * length;
    z += dz * length;
    // Its burst waits for its picture, which may still be on its way to an end this near.
    this.burst(x, y, z, this.close(f, x, y, z, nowMs), burst, BOLT_BURST * this.reg.ammoBoltSize[f.ammo]!);
  }

  /** Sorts the bodies of `remote` that a shot can meet into squares, for `advance` to find those near a flight's piece. */
  private sort(remote: RemoteSample): void {
    const reg = this.reg;
    const heads = this.nearHead;
    heads.fill(-1);
    let wide = 0;
    for (let i = remote.count - 1; i >= 0; i--) {
      const kind = remote.kind[i]!;
      const r = reg.bodyRadius[kind]!;
      if (reg.move[kind] === null || r <= 0) continue;
      if (r > wide) wide = r;
      const c = nearSquare(Math.floor(remote.x[i]! / NEAR_CELL), Math.floor(remote.z[i]! / NEAR_CELL));
      this.nearNext[i] = heads[c]!;
      heads[c] = i;
    }
    this.nearWide = wide;
  }

  /**
   * How tall body `i` of `remote` stands to a shot, as it is drawn: one that crouches or lies is as low as that, one
   * knocked out lies, and a dead one is met by nothing, as the server meets none.
   */
  private tall(remote: RemoteSample, i: number, kind: number): number {
    const move = this.reg.move[kind]!;
    const st = this.posed;
    remote.pose(st, i);
    if (st.dead) return 0;
    if (st.out) return move.proneHeight > 0 ? move.proneHeight : this.reg.bodyHeight[kind]!;
    return st.stance !== STANCE_STAND && move.crouchHeight > 0 ? stanceHeight(move, st.stance) : this.reg.bodyHeight[kind]!;
  }

  /**
   * Looks along the piece `f` flies next, as the server flies it: how far it is free of its reach, the water and the
   * world, and what is there. A round is never drawn further along a piece than it was found free, by this and by
   * `bodies`. Not `whole`, it is a piece the server has flown and met nothing in: its reach and, for a round that goes
   * on under water, the water are all that is looked for.
   */
  private look(f: Flying, world: CollisionWorld, whole: boolean): void {
    flyStep(f, f.gravity);
    let length = piece.length;
    const { x, y, z, dx, dy, dz } = piece;
    f.fieldRef = -1;
    f.shell = false;
    f.met = f.splash = f.water = f.body = false;
    // The piece that reaches its reach is cut there, as the server cuts it.
    f.gone = !(length > 0) || (f.reach > 0 && f.flown + length >= f.reach);
    if (f.gone) length = length > 0 ? Math.max(0, f.reach - f.flown) : 0;
    let wet = false;
    if (!f.under && length > 0 && (whole || f.wet)) {
      const water = this.waterAlong(world.hf, x, y, z, dx, dy, dz, length);
      if (water <= length) {
        length = water;
        wet = true;
      }
    }
    // At the surface one from a dry weapon stops. One from a wet weapon goes on, slowed.
    if (wet) {
      f.met = !f.wet;
      f.splash = f.wet;
      f.water = true;
    }
    if (whole && length > 0 && this.fieldsSeen) {
      const shell = this.fieldsSeen.stop(x, y, z, dx, dy, dz, length, f.own);
      if (shell < length) {
        length = shell;
        f.shell = f.met = true;
        f.splash = f.water = false;
      }
    }
    if (whole && length > 0 && castWorld(world, x, y, z, dx, dy, dz, length, false, f.mount) !== HIT_NONE) {
      f.shell = false;
      length = rayHit.t;
      if (rayHit.kind === HIT_STRUCTURE && this.tekImpacts.accepts(world.structs.chunks[rayHit.ref >>> 16]?.kind[rayHit.ref & 65535])) {
        f.fieldRef = rayHit.ref;
        f.fieldNx = rayHit.nx;
        f.fieldNz = rayHit.nz;
      }
      f.met = true;
      f.splash = f.water = false;
    }
    f.clear = length;
    // One that goes on into the water flies its whole piece, as the server moves it.
    f.lead = f.splash && !f.gone ? piece.length : length;
  }

  /**
   * Cuts the current flight `piece` at the first body in it: the client's own, which is not among
   * those it is sent, and the drawn bodies of `remote`. They are met where they are drawn now, a
   * tick before the round is there: near enough for a picture, and it lets the round be drawn no further than the body.
   */
  private bodies(f: Flying, remote: RemoteSample | null): void {
    f.fresh = false;
    // A round that goes off meets no body here: the server's blast ends it.
    if (f.rocket || !(f.clear > 0)) return;
    const { x, y, z, dx, dy, dz } = piece;
    const length = this.bodyReach(f.own, f.age < 2, f.sx, f.sz, x, y, z, dx, dy, dz, f.clear, remote);
    if (length >= f.clear) return;
    f.fieldRef = -1;
    f.shell = false;
    f.clear = length;
    if (length < f.lead) f.lead = length;
    f.met = f.body = true;
    f.splash = f.water = false;
  }

  private bodyReach(own: boolean, near: boolean, sx: number, sz: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number, remote: RemoteSample | null): number {
    const me = this.me;
    this.hit = -1;
    if (!own && me.r > 0) {
      const t = rayBox(x, y, z, dx, dy, dz, me.x - me.r, me.y, me.z - me.r, me.x + me.r, me.y + me.h, me.z + me.r);
      if (t < length) {
        length = t;
        this.hit = -2;
      }
    }
    if (remote && remote.count > 0) {
      if (!this.bodiesSorted) {
        this.sort(remote);
        this.bodiesSorted = true;
      }
      const reg = this.reg;
      // A shot starts inside its shooter's box, so over its first two pieces whoever stands where it left is passed over.
      const pad = this.nearWide;
      const ex = x + dx * length;
      const ez = z + dz * length;
      const minX = Math.min(x, ex), maxX = Math.max(x, ex);
      const x0 = Math.floor((minX - pad) / NEAR_CELL);
      const x1 = Math.floor((maxX + pad) / NEAR_CELL);
      const minZ = Math.min(z, ez), maxZ = Math.max(z, ez);
      const z0 = Math.floor((minZ - pad) / NEAR_CELL);
      const z1 = Math.floor((maxZ + pad) / NEAR_CELL);
      for (let cz = z0; cz <= z1; cz++) {
        for (let cx = x0; cx <= x1; cx++) {
          const c = nearSquare(cx, cz);
          for (let i = this.nearHead[c]!; i >= 0; i = this.nearNext[i]!) {
            const kind = remote.kind[i]!;
            const r = reg.bodyRadius[kind]!;
            const bx = remote.x[i]!, bz = remote.z[i]!;
            if (bx + r < minX || bx - r > maxX || bz + r < minZ || bz - r > maxZ) continue;
            if (near && (bx - sx) * (bx - sx) + (bz - sz) * (bz - sz) < (r + SHOOTER) * (r + SHOOTER)) continue;
            // As tall as its kind stands first: few are in the way at all, and only one that is has its stance read.
            const full = reg.bodyHeight[kind]!;
            let t = rayBox(x, y, z, dx, dy, dz, bx - r, remote.y[i]!, bz - r, bx + r, remote.y[i]! + full, bz + r);
            if (!(t < length)) continue;
            const tall = this.tall(remote, i, kind);
            if (!(tall > 0)) continue;
            if (tall < full) t = rayBox(x, y, z, dx, dy, dz, bx - r, remote.y[i]!, bz - r, bx + r, remote.y[i]! + tall, bz + r);
            if (t < length) {
              length = t;
              this.hit = i;
            }
          }
        }
      }
    }
    return length;
  }

  /**
   * Flies `f` one tick along the piece it last looked along. False when it ended: out of reach, or on what was found
   * in that piece. One that ended on something bursts there, if it is a bolt of light. When `live`, its next piece is
   * tested against the bodies drawn. A round flown at once to where the server has it is not `live`: the server met no
   * body on that way. A round that goes off is not ended here: where its way ends it is put to wait for its blast.
   */
  private advance(f: Flying, world: CollisionWorld, remote: RemoteSample | null, nowMs: number, live: boolean): boolean {
    if (f.rocket && f.id === 0 && f.age >= UNTOLD_TICKS) f.rocket = false;
    if (--f.left < 0) return f.rocket && this.wait(f, nowMs);
    flyStep(f, f.gravity);
    const whole = piece.length;
    if (f.fieldRef >= 0 || f.shell) {
      const { x, y, z, dx, dy, dz } = piece;
      const ex = x + dx * f.clear, ey = y + dy * f.clear, ez = z + dz * f.clear;
      if (f.shell) this.fieldsSeen?.ended(ex, ey, ez, nowMs);
      else if (this.nearImpact(ex, ey, ez)) this.tekImpacts.hit(world.structs, f.fieldRef, ex, ey, ez, f.fieldNx, f.fieldNz, dx, dy, dz, nowMs);
    }
    if (f.water && !f.rocket) this.onWater?.(piece.x + piece.dx * f.clear, piece.y + piece.dy * f.clear, piece.z + piece.dz * f.clear, f.vx, f.vy, f.vz, f.ammo);
    if (f.rocket && (f.met || f.gone)) {
      if (f.met) this.ended(piece.x, piece.y, piece.z, piece.dx, piece.dy, piece.dz, nowMs);
      f.x = piece.x + piece.dx * f.clear;
      f.y = piece.y + piece.dy * f.clear;
      f.z = piece.z + piece.dz * f.clear;
      return this.wait(f, nowMs);
    }
    if (f.met) {
      if (!f.water && !f.shell) this.onEnd?.(piece.x + piece.dx * f.clear, piece.y + piece.dy * f.clear, piece.z + piece.dz * f.clear, f.ammo, f.body);
      this.end(f, piece.x, piece.y, piece.z, piece.dx, piece.dy, piece.dz, f.clear, nowMs);
      return false;
    }
    if (f.gone) return false;
    flyEnd(f, f.gravity);
    f.age++;
    f.flown += whole;
    if (f.splash) {
      f.under = true;
      f.vx *= WATER_SPEED;
      f.vy *= WATER_SPEED;
      f.vz *= WATER_SPEED;
    } else if (f.under && !this.wetAt(world.hf, f.x, f.y, f.z)) f.under = false;
    // A rocket's way is looked along whoever flew it: the server tells of it before it has flown it.
    this.look(f, world, live || f.rocket);
    if (live) this.bodies(f, remote);
    return true;
  }

  /** A round that goes off met something here: its picture and its fire end, and it is kept a while for its blast. True, as it is kept. */
  private wait(f: Flying, nowMs: number): boolean {
    f.waits = nowMs + AWAIT_MS;
    this.waiting++;
    this.out(f, nowMs);
    // A bolt's picture flies on to where it met something.
    this.close(f, f.x, f.y, f.z, nowMs);
    return true;
  }

  /**
   * Flies each shot up to the whole tick of `tick`. A flight ends at the ground, a wall, water, or a drawn body; a round
   * that goes off ends when its blast is told, and waits for it AWAIT_MS where it met the world here.
   */
  step(world: CollisionWorld, remote: RemoteSample | null, tick: number, nowMs: number): void {
    const lines = this.tracers, flashes = this.flashes;
    let live = 0;
    for (const t of lines) {
      // Its strike is told when its head arrives, and it is kept until its tail has.
      const over = !streak(t.length, nowMs - t.born, this.span);
      if (t.strike !== 0 && (over || nowMs >= t.strike)) this.struck(t);
      if (over) this.spareStreaks.push(t);
      else lines[live++] = t;
    }
    lines.length = live;
    live = 0;
    for (const f of flashes) {
      if (nowMs >= f.until) this.spareFlashes.push(f);
      else flashes[live++] = f;
    }
    flashes.length = live;
    for (let i = this.late.length - 1; i >= 0; i--) if (nowMs >= this.late[i]!.at) this.blast(this.late.splice(i, 1)[0]!.ev, nowMs);
    for (let i = this.closing.length - 1; i >= 0; i--) if (nowMs >= this.closing[i]!.until) this.closing.splice(i, 1);
    for (let i = this.bursts.length - 1; i >= 0; i--) if (nowMs >= this.bursts[i]!.born + BOLT_BURST_MS) this.bursts.splice(i, 1);
    this.now = nowMs;
    const whole = Math.floor(tick);
    // After a clock jump, do not catch up tick by tick.
    if (this.tick < 0 || whole - this.tick > 8 || whole < this.tick) this.tick = whole - 1;
    // One that left since the last step has its first piece tested now, before it is drawn.
    this.bodiesSorted = false;
    for (const f of this.flying) if (f.fresh) {
      flyStep(f, f.gravity);
      this.bodies(f, remote);
    }
    for (; this.tick < whole; this.tick++) {
      let kept = 0;
      for (const f of this.flying) {
        if (f.waits !== 0 || this.advance(f, world, remote, nowMs, true)) this.flying[kept++] = f;
        else this.out(f, nowMs);
      }
      this.flying.length = kept;
    }
    if (this.waiting > 0) {
      // A round whose blast never came is dropped quietly.
      let kept = 0;
      for (const f of this.flying) {
        if (f.waits !== 0 && nowMs >= f.waits) this.waiting--;
        else this.flying[kept++] = f;
      }
      this.flying.length = kept;
    }
  }

  private ended(x: number, y: number, z: number, dx: number, dy: number, dz: number, at: number): void {
    if (this.ends.length >= ENDS) this.ends.shift();
    this.ends.push({ x, y, z, dx, dy, dz, at });
  }

  /**
   * Rounds of each `ammo` are fired by sources of `kind`, whose guns `emitter` places. A turret's drawing calls this
   * with its own kind and the rounds its heads fire.
   */
  emitFrom(kind: number, emitter: Emitter, ammo: readonly number[] = []): void {
    this.emitters[kind] = emitter;
    for (const a of ammo) this.sourceOfAmmo[a] = kind;
  }

  /** Place `which` of the gun that fired `source` as it is drawn, into `out`, and its barrel's way into `axis`. */
  private placeOnGun(source: ShotSource, which: number, out: number[], axis?: number[]): boolean {
    return this.emitters[source.kind]?.firedFrom?.(source, which, out, axis) ?? false;
  }

  private poseLaunch(b: PlasmaBore): void {
    if (!this.placeOnGun(b.source, HELD_MUZZLE, this.muzzle, this.boreAxis)) return;
    [b.mx, b.my, b.mz] = this.muzzle;
    [b.bx, b.by, b.bz] = this.boreAxis;
    b.posed = true;
  }

  /** Metres along its true line that the picture of `f` is aimed at: its end once that is found, else its reach. */
  private aimOf(f: Flying): number {
    return f.met || f.gone ? f.flown + f.clear : f.reach > 0 ? f.reach : PLASMA_FAR;
  }

  /** Metres of tail a bolt of light going `speed` is drawn with. */
  private tailOf(f: Flying, speed: number): number {
    return Math.max(BOLT_TAIL * this.reg.ammoBoltSize[f.ammo]!, speed * BOLT_TRAIL_MS * 0.001);
  }

  private drawPlasma(ch: Characters, p: FramePacket, cam: Camera, f: Flying, travelled: number, end: number, row = -1): boolean {
    const size = this.reg.ammoBoltSize[f.ammo]!, head = this.boltHead, tail = this.boltTail;
    plasmaSegment(f.bore!, travelled, end, this.tailOf(f, f.bore!.speed), this.now, head, tail);
    const x = head[0]! - cam.x, y = head[1]! - cam.y, z = head[2]! - cam.z;
    const dx = head[0]! - tail[0]!, dy = head[1]! - tail[1]!, dz = head[2]! - tail[2]!;
    // In view if any of it is: its tail is long, and may be all of it that is.
    if (!cam.boxVisible(Math.min(x, x - dx) - 1, Math.min(y, y - dy) - 1, Math.min(z, z - dz) - 1, Math.max(x, x - dx) + 1, Math.max(y, y - dy) + 1, Math.max(z, z - dz) + 1)) return true;
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.001) return true;
    if (row >= 0) {
      ch.poseLoose(p, row, x, y, z, dx / length, dy / length, dz / length, length, size * BOLT_WIDE);
      return true;
    }
    const first = p.boneCount;
    if (!ch.loose(p, f.mesh, x, y, z, dx / length, dy / length, dz / length, length, size * BOLT_WIDE)) return false;
    this.keepLaunch(f, first);
    return true;
  }

  private keepLaunch(f: Flying, row: number): void {
    if (!f.bore || f.bore.born !== this.now) return;
    f.bore.row = row;
    this.launchesToPose.push(f);
  }

  /**
   * Queues flash `f` where it was last put; or, the guns posed, puts it on its gun as that is drawn now and poses it
   * `again` in the bone row it has. It shrinks as it lives, if it is a muzzle's; the viewer's own is as large through a
   * sight as without one. False when the frame has no room.
   */
  private drawFlash(ch: Characters, p: FramePacket, cam: Camera, f: Flash, again = false): boolean {
    const m = this.muzzle, a = this.boreAxis;
    if (again) {
      // One whose gun is not drawn stays where it is.
      if (!this.placeOnGun(f.source, HELD_MUZZLE, m, a)) return true;
      f.x = m[0];
      f.y = m[1];
      f.z = m[2];
      f.dx = a[0];
      f.dy = a[1];
      f.dz = a[2];
    }
    const x = f.x - cam.x, y = f.y - cam.y, z = f.z - cam.z;
    const k = (f.mesh === this.flashMesh ? 1 - FLASH_SHRINK * Math.min(1, (this.now - f.born) / FLASH_MS) : 1) / (f.source.own ? cam.zoom || 1 : 1);
    if (again) ch.poseLoose(p, f.row, x, y, z, f.dx, f.dy, f.dz, f.long * k, f.wide * k, f.roll);
    else {
      // One too far to be half a pixel long is not drawn: a round may be told whose gun is out of sight.
      f.row = -1;
      if (f.long * k * 2 < this.pixel * Math.sqrt(x * x + y * y + z * z)) return true;
      const row = p.boneCount;
      if (!ch.loose(p, f.mesh, x, y, z, f.dx, f.dy, f.dz, f.long * k, f.wide * k, 0, f.roll)) return false;
      f.row = row;
    }
    return true;
  }

  /** Streak `t` starts at its gun's muzzle as that is drawn now. It keeps where it was last put. */
  private start(t: Streak): void {
    const m = this.muzzle;
    if (!this.placeOnGun(t.source, HELD_MUZZLE, m)) return;
    t.x = m[0];
    t.y = m[1];
    t.z = m[2];
    this.aim(t);
  }

  /** Queues streak `t` where it is along its line now, or poses it again in the bone row it has. False when the frame has no room. */
  private drawStreak(ch: Characters, p: FramePacket, cam: Camera, t: Streak, again = false): boolean {
    const s = this.span;
    if (!again) t.row = -1;
    if (!streak(t.length, this.now - t.born, s)) return true;
    const tail = Math.max(s[0]!, s[1]! - t.tail), long = s[1]! - tail;
    const x = t.x + t.dx * tail - cam.x, y = t.y + t.dy * tail - cam.y, z = t.z + t.dz * tail - cam.z;
    const hx = x + t.dx * long, hy = y + t.dy * long, hz = z + t.dz * long;
    // No thinner than a pixel and a half where its nearer end is.
    const wide = streakWide(t.wide, Math.sqrt(Math.min(x * x + y * y + z * z, hx * hx + hy * hy + hz * hz)), this.pixel) / TRACER_WIDE;
    if (again) ch.poseLoose(p, t.row, x, y, z, t.dx, t.dy, t.dz, long, wide);
    else {
      const row = p.boneCount;
      if (!ch.loose(p, this.tracerMesh, x, y, z, t.dx, t.dy, t.dz, long, wide)) return false;
      t.row = row;
    }
    return true;
  }

  /** Effects keep their bone rows while the scene poses the guns that carry them: each is put on its gun as posed this frame. */
  poseOnGuns(ch: Characters, p: FramePacket, cam: Camera): void {
    for (const f of this.launchesToPose) {
      const b = f.bore!;
      this.poseLaunch(b);
      if (b.posed) this.drawPlasma(ch, p, cam, f, 0, b.aim > 0 ? b.aim : this.aimOf(f), b.row);
    }
    for (const f of this.flashesToPose) this.drawFlash(ch, p, cam, f, true);
    for (const t of this.streaksToPose) {
      this.start(t);
      this.drawStreak(ch, p, cam, t, true);
    }
  }

  /** `tick` may be fractional. A flight is drawn that far along its next piece. `viewHeight` is the view's pixels. */
  draw(ch: Characters, p: FramePacket, cam: Camera, tick: number, viewHeight = 720): void {
    this.emitters[SOURCE_BODY] = ch;
    this.emitters[SOURCE_SADDLE] = ch;
    this.launchesToPose.length = 0;
    this.flashesToPose.length = 0;
    this.streaksToPose.length = 0;
    ch.ownRounds = this.ownRounds;
    const pixel = (this.pixel = (2 * Math.tan(cam.fovY / 2)) / viewHeight);
    // Asked for every frame as a draw asks, shot or no shot, so that each mesh is on the card with its surface and its
    // materials before the first shot needs them: a surface is not sent for until its level is there.
    const assets = this.assets;
    if (assets) {
      for (const mesh of this.kept) {
        if (!assets.known(mesh)) continue;
        // Its materials are said to be thirty metres off, so their pictures are kept small until a shot is near.
        assets.wantTextured(mesh, 0, PRELOAD);
        const held = assets.level(mesh, 0);
        if (held >= 0) assets.textured(mesh, held);
      }
    }
    const ahead = (tick - Math.floor(tick)) * TICK_DT;
    const fire = this.fire;
    let room = true;
    for (const f of this.flying) {
      if (f.waits !== 0) continue;
      const speed = Math.sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz);
      if (!(speed > 0)) continue;
      // Between ticks it is drawn along its next piece, and no further than that was found free: not past a wall, the
      // water or its reach, which the next tick ends it at.
      const per = 1 / speed, along = Math.min(speed * ahead, f.lead) * per, gone = f.flown + speed * along;
      if (f.bore && f.bore.born === this.now) this.poseLaunch(f.bore);
      if (f.bore?.posed) {
        if (room) room = this.drawPlasma(ch, p, cam, f, gone, this.aimOf(f));
        continue;
      }
      let x = f.x + f.vx * along;
      let y = f.y + f.vy * along;
      let z = f.z + f.vz * along;
      let roll = 0;
      // One seen to leave its gun's muzzle comes onto its path over its first metres.
      if (gone < LEAVE) {
        const k = 1 - gone / LEAVE, share = k * k * (3 - 2 * k);
        x += f.ox * share;
        y += f.oy * share;
        z += f.oz * share;
      }
      // The fire is told where it is drawn whether or not the meshes have room.
      if (f.lit) {
        fire!.at(f.key, x, y, z, f.vx * per, f.vy * per, f.vz * per);
        roll = (this.now / 1000) * ROLL * 2 * Math.PI + f.key;
      }
      x -= cam.x;
      y -= cam.y;
      z -= cam.z;
      if (!room || !cam.boxVisible(x - 1, y - 1, z - 1, x + 1, y + 1, z + 1)) continue;
      // A bolt of light is its head with a tail behind it, no longer than it has flown.
      const size = this.reg.ammoBoltSize[f.ammo]!;
      const dx = f.vx * per, dy = f.vy * per, dz = f.vz * per;
      let tail = size > 0 ? Math.max(0.2 * size, Math.min(this.tailOf(f, speed), gone)) : 1, wide = size > 0 ? size * BOLT_WIDE : 1;
      if (f.mesh === this.tracerMesh) {
        // A streak's mesh starts at its tail: it trails a little of its flight, and is no thinner than a streak is.
        tail = Math.max(0.01, Math.min(speed * STREAK_S, gone));
        wide = streakWide(TRACER_WIDE, Math.sqrt(x * x + y * y + z * z), pixel) / TRACER_WIDE;
        x -= dx * tail;
        y -= dy * tail;
        z -= dz * tail;
      }
      const first = p.boneCount;
      room = ch.loose(p, f.mesh, x, y, z, dx, dy, dz, tail, wide, 0, roll);
      if (room && f.bore) this.keepLaunch(f, first);
    }
    if (!room) return;
    for (const b of this.closing) {
      const bore = b.flight.bore!;
      if (bore.born === this.now) this.poseLaunch(bore);
      if (!this.drawPlasma(ch, p, cam, b.flight, b.distance, b.distance)) return;
    }
    for (const f of this.flashes) {
      if (!this.drawFlash(ch, p, cam, f)) return;
      if (f.row >= 0) this.flashesToPose.push(f);
    }
    // A burst swells from a third of its size to all of it, turning a quarter turn.
    for (const b of this.bursts) {
      if (this.now < b.born) continue;
      const t = Math.min(1, (this.now - b.born) / BOLT_BURST_MS);
      const size = b.size * (0.35 + 0.65 * t);
      const a = (t * Math.PI) / 2;
      if (!ch.loose(p, b.mesh, b.x - cam.x, b.y - cam.y, b.z - cam.z, Math.sin(a), 0, Math.cos(a), size, size)) return;
    }
    if (this.tracerMesh < 0) return;
    for (const t of this.tracers) {
      if (!this.drawStreak(ch, p, cam, t)) return;
      // Through its first frame its start is put on the muzzle, once that is posed.
      if (t.born === this.now && t.row >= 0) this.streaksToPose.push(t);
    }
    this.mountLines?.draw(ch, p, cam, this.tracerMesh, this.flashMesh, this.now);
  }
}
