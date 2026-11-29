// Pictures of shots: arrows and darts in the air, and tracer lines. They decide nothing. The server flies every shot
// (server/projectiles.ts), and the client draws its own with the same arithmetic (shared/sim/projectiles.ts).

import { tekWallKinds } from "../../shared/world/lattice/tek-walls.ts";
import { Assets } from "./assets/assets.ts";
import type { ItemDef } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import type { Pack } from "../../shared/pack/pack.ts";
import { HELD_MUZZLE, HELD_VENT } from "../../shared/content/kinds/weapons.ts";
import { EVENT_BALL, EVENT_BLAST, EVENT_ROCKET, EVENT_SHOT } from "../../shared/net/protocol.ts";
import { blastSeed } from "../../shared/net/rockets.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { STANCE_STAND, stanceHeight } from "../../shared/sim/character.ts";
import { FLIGHT_TICKS, HITSCAN_RANGE, WATER_SPEED, flyEnd, flyStep, launchSpeed, piece, type Flight } from "../../shared/sim/projectiles.ts";
import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import { HIT_NONE, HIT_STRUCTURE, castWorld, lookDirection, rayBox, rayHit } from "../../shared/world/ray.ts";
import { bodyAlong, seaHere } from "../../shared/world/water.ts";
import { shotDir } from "../../shared/sim/aim.ts";
import { shotRays } from "../../shared/content/registry.ts";
import { TekImpacts, TEK_IMPACT_REACH } from "./render/tek-impacts.ts";
import type { Blasts } from "./render/blasts.ts";
import type { Camera } from "./render/camera.ts";
import type { Characters } from "./render/characters.ts";
import type { FramePacket } from "./render/packet.ts";
import { SOURCE_BODY, type Emitter, type ShotSource } from "./emitters.ts";
import { PLASMA_CATCH_MS, PLASMA_FAR, boreFrom, plasmaSegment, type PlasmaBore } from "./plasma-flight.ts";
import type { ShotEnd } from "./occasions.ts";
import type { ClientSession, RemoteSample } from "./session.ts";
import { MAX_VIEW } from "../../shared/net/view.ts";
import { FIELDS_SEEN, type FieldsSeen } from "./fields-seen.ts";

export const TRACER_MS = 90;
export const BLAST_MS = 220;
/** Milliseconds the flash of a tame going into a soul ball or coming out is drawn. */
export const BALL_MS = 320;
/**
 * A round from a gun flashes at the muzzle, unless its gun has a silencer: others see "no muzzle flash" (Silencer
 * Attachment). The flash is the blast's cube at this many metres across, for FLASH_MS (ours).
 */
export const FLASH_MS = 50;
export const FLASH_SIZE = 0.14;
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
/** Two shotguns' worth of pellets and a few more. */
const MAX_TRACERS = 48;
/** Its own shot is drawn from ahead of the eye and a little below, so it is seen to leave. Metres. */
const AHEAD = 0.7;
const BELOW = 0.1;
/** Longest tracer drawn, in metres. */
const TRACER_REACH = 300;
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
/** Metres behind the eye a launcher's vent is taken to be, where its body is not drawn. */
const VENT_BEHIND = 0.5;
/** Ticks its own round may fly with no number told: past them it was told as any round is, and ends by this client's judgement. */
const UNTOLD_TICKS = 30;
/** Turns a second a round with a motor rolls as it flies. */
const ROLL = 0.6;

interface Flying extends Flight {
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

/** Lines of shots drawn after the players' tracers, with the tracer's and the blast's meshes (-1 for none). */
export interface ShotLines {
  draw(ch: Characters, p: FramePacket, cam: Camera, tracer: number, blast: number, now: number): void;
}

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

/** The square of the sort that the cell (cx, cz) falls in: cells far apart may share one, and are then searched together. */
function nearSquare(cx: number, cz: number): number {
  return ((cx * 73) ^ (cz * 151)) & (NEAR_CELLS - 1);
}

/** Shot ends kept for small details, which find what a shot struck (client/core/occasions.ts). */
const ENDS = 32;

interface Flash { x: number; y: number; z: number; dx: number; dy: number; dz: number; born: number; until: number; mesh: number; size: number; bore?: PlasmaBore; row: number }

export class Shots {
  /** Where shots lately ended, newest last: where the last piece began, its way, and when, in milliseconds. */
  readonly ends: ShotEnd[] = [];
  readonly flying: Flying[] = [];
  readonly tracers: Tracer[] = [];
  readonly blasts: { x: number; y: number; z: number; radius: number; born: number }[] = [];
  /** A tame going into a soul ball or coming out of one (EVENT_BALL): the middle of its body and its size. */
  readonly balls: { x: number; y: number; z: number; size: number; into: boolean; born: number }[] = [];
  /** Muzzle flashes of rounds from guns with no silencer: the blast's cube, or a bolt's own mesh at its size. */
  readonly flashes: Flash[] = [];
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
  private blastMesh = -1;
  /** The flash of a tame going into a soul ball or coming out (tools/pack/balls.ts), or the blast's where a pack has none. */
  private ballMesh = -1;
  private now = 0;
  private meshOfAmmo: Int32Array = new Int32Array(0);
  private tracerMesh = -1;
  /**
   * The client's own body as last absorbed, which another's round may meet: its feet, how wide it is and how tall as it
   * stands, crouches or lies. No width while it has none in the world to meet: spectating, dead, or sat in something.
   */
  private readonly me = { x: 0, y: 0, z: 0, r: 0, h: 0 };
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
  private hf: Heightfield | null = null;
  /** Who says where the gun of each kind of source is drawn (emitters.ts). `draw` puts the bodies it is given at SOURCE_BODY. */
  private readonly emitters: (Emitter | undefined)[] = [];
  /** The kind of source that fires an ammunition, by content index. None for a body's gun. */
  private readonly sourceOfAmmo: number[] = [];
  private readonly dir = [0, 0, 0];
  private readonly muzzle: [number, number, number] = [0, 0, 0];
  private readonly boreAxis: [number, number, number] = [0, 0, 0];
  private readonly boltHead = [0, 0, 0];
  private readonly boltTail = [0, 0, 0];
  private readonly launchesToPose: Flying[] = [];
  private readonly flashesToPose: Flash[] = [];
  private readonly closing: { flight: Flying; distance: number; until: number }[] = [];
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
  /** Mounts' tracers and flashes, which mounts-late.ts keeps apart from the players' MAX_TRACERS; null until it has come. */
  mountLines: ShotLines | null = null;

  constructor(reg: Registry, pack?: Pack) {
    this.reg = reg;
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
    this.blastMesh = table.find("core:blast");
    const flash = table.find("core:soul_flash");
    this.ballMesh = flash >= 0 ? flash : this.blastMesh;
    this.kept = [...new Set([...this.meshOfAmmo, ...this.flashOfAmmo, ...this.burstOfAmmo, this.tracerMesh, this.blastMesh, this.ballMesh])].filter((m) => m >= 0);
  }

  absorb(session: ClientSession, world: CollisionWorld, nowMs: number, remote: RemoteSample | null = null): void {
    this.bodiesSorted = false;
    const fields = (this.fieldsSeen = FIELDS_SEEN.of?.(session) ?? null);
    fields?.frame(session, nowMs);
    this.hf = world.hf;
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
    for (const s of session.fired) {
      // Its own shot leaves along the server's ray: the same aim, cone and seed (shared/sim/aim.ts).
      const full = reg.ammoSpeed[s.ammo]!;
      const rays = shotRays(reg, s.weapon, s.ammo);
      if (rays > 1) {
        // A shot of many rays is laid from its aim and cone as 32-bit floats, as the server lays and sends it.
        if (!silenced) {
          lookDirection(s.yaw, s.pitch, d);
          this.flash(s.x + d[0]! * AHEAD, s.y - BELOW + d[1]! * AHEAD, s.z + d[2]! * AHEAD, nowMs);
        }
        this.pellets(world, s.x, s.y, s.z, Math.fround(s.yaw), Math.fround(s.pitch), Math.fround(s.cone), s.seed, rays, true, nowMs, remote);
        continue;
      }
      shotDir(s.seed, 0, s.yaw, s.pitch, s.cone, d);
      if (full <= 0) {
        const reach = this.castTracer(world, s.x, s.y, s.z, d, true, remote, nowMs);
        if (!silenced) this.flash(s.x + d[0]! * AHEAD, s.y - BELOW + d[1]! * AHEAD, s.z + d[2]! * AHEAD, nowMs);
        this.line(s.x + d[0]! * AHEAD, s.y - BELOW + d[1]! * AHEAD, s.z + d[2]! * AHEAD, s.x + d[0]! * reach, s.y + d[1]! * reach, s.z + d[2]! * reach, nowMs, s.ammo);
      } else {
        const speed = launchSpeed(full, s.draw);
        const wet = reg.weapon[s.weapon]?.wet ?? false;
        // A round that goes off flies its true path from the eye, and is drawn from the muzzle onto it.
        const rocket = reg.ammoBlast[s.ammo]! > 0;
        if (rocket || reg.ammoBoltSize[s.ammo]! > 0) this.fly(world, s.x, s.y, s.z, d[0]! * speed, d[1]! * speed, d[2]! * speed, s.ammo, -1, silenced, nowMs, 0, wet, true, rocket);
        else this.fly(world, s.x + d[0]! * AHEAD, s.y - BELOW + d[1]! * AHEAD, s.z + d[2]! * AHEAD, d[0]! * speed, d[1]! * speed, d[2]! * speed, s.ammo, -1, silenced, nowMs, 0, wet, true);
      }
    }
    session.fired.length = 0;
    // Shot and blast events are taken here. The rest stay for Feedback.absorb.
    const events = session.events;
    let kept = 0;
    for (const ev of events) {
      if (ev.kind === EVENT_BLAST) {
        // Its round ends here, wherever this client had flown it to.
        if (ev.id !== 0) this.finish(ev.id, nowMs);
        fields?.blast(ev.x, ev.y, ev.z, ev.far, nowMs);
        if (this.fire) this.fire.burst(reg.burstLook[ev.item] ?? 0, ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, ev.far, ev.surface, ev.made, blastSeed(ev.id, ev.x, ev.y, ev.z), nowMs);
        else {
          if (this.blasts.length >= MAX_TRACERS) this.blasts.shift();
          this.blasts.push({ x: ev.x, y: ev.y, z: ev.z, radius: ev.far, born: nowMs });
        }
        continue;
      }
      if (ev.kind === EVENT_ROCKET) {
        this.told(world, ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, ev.item, ev.back, ev.id, ev.own, nowMs);
        continue;
      }
      if (ev.kind === EVENT_BALL) {
        if (this.balls.length >= MAX_TRACERS) this.balls.shift();
        // Half as large again as the body, so that it closes over it or opens round it.
        this.balls.push({ x: ev.x, y: ev.y + ev.vy / 2, z: ev.z, size: 1.5 * Math.max(2 * ev.far, ev.vy), into: ev.kill, born: nowMs });
        continue;
      }
      if (ev.kind !== EVENT_SHOT) {
        events[kept++] = ev;
        continue;
      }
      if (ev.flies) this.fly(world, ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, ev.item, ev.back, ev.silenced, nowMs, ev.far, ev.wet ?? false, ev.mine ?? false, false, 0, ev.shooter);
      else if (ev.rays > 1) {
        // The first ray's way stands for the muzzle's, as a silencer hides the flash of any shot.
        if (!ev.silenced) {
          lookDirection(ev.vx, ev.vy, d);
          this.flash(ev.x + d[0]! * AHEAD, ev.y - BELOW + d[1]! * AHEAD, ev.z + d[2]! * AHEAD, nowMs);
        }
        this.pellets(world, ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, ev.seed, ev.rays, false, nowMs, remote);
      } else {
        if (!ev.silenced) {
          const dx = ev.vx - ev.x;
          const dy = ev.vy - ev.y;
          const dz = ev.vz - ev.z;
          const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
          const k = l > AHEAD ? AHEAD / l : 0;
          this.flash(ev.x + dx * k, ev.y - BELOW + dy * k, ev.z + dz * k, nowMs);
        }
        this.terminalContact(world, ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, nowMs);
        this.line(ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, nowMs, ev.item);
      }
    }
    events.length = kept;
  }

  private nearImpact(x: number, y: number, z: number): boolean {
    const me = this.me;
    return (x - me.x) ** 2 + (y - me.y) ** 2 + (z - me.z) ** 2 <= (TEK_IMPACT_REACH + 3) ** 2;
  }

  castTracer(world: CollisionWorld, x: number, y: number, z: number, d: readonly number[], own: boolean, remote: RemoteSample | null, now: number): number {
    const dx = d[0]!, dy = d[1]!, dz = d[2]!;
    // A shell that stops the round ends it first, unless the world or a body is nearer.
    const fields = this.fieldsSeen, shell = fields ? fields.stop(x, y, z, dx, dy, dz, HITSCAN_RANGE, own) : Infinity;
    const range = shell < HITSCAN_RANGE ? shell : HITSCAN_RANGE;
    if (castWorld(world, x, y, z, dx, dy, dz, range) === HIT_NONE) {
      if (range < HITSCAN_RANGE && this.bodyReach(own, !own, x, z, x, y, z, dx, dy, dz, range, remote) >= range) fields!.ended(x + dx * range, y + dy * range, z + dz * range, now);
      return range;
    }
    const { kind, ref, t, nx, nz } = rayHit;
    const ex = x + dx * t, ey = y + dy * t, ez = z + dz * t;
    if (kind !== HIT_STRUCTURE || !this.tekImpacts.accepts(world.structs.chunks[ref >>> 16]?.kind[ref & 65535]) || !this.nearImpact(ex, ey, ez)) return t;
    const sea = world.hf.seaLevel;
    if (y > sea && ey < sea && seaHere(world.hf.water, x + dx * (sea - y) / dy, z + dz * (sea - y) / dy)) return t;
    if (bodyAlong(world.hf.water, x, y, z, dx, dy, dz, t) < t || this.bodyReach(own, !own, x, z, x, y, z, dx, dy, dz, t, remote) < t) return t;
    this.tekImpacts.hit(world.structs, ref, ex, ey, ez, nx, nz, dx, dy, dz, now);
    return t;
  }

  /** The server supplies another shooter's endpoint. A short probe recovers the struck face. */
  private terminalContact(world: CollisionWorld, x: number, y: number, z: number, ex: number, ey: number, ez: number, now: number): void {
    this.fieldsSeen?.ended(ex, ey, ez, now);
    if (!this.tekImpacts.kinds.solid || !this.nearImpact(ex, ey, ez)) return;
    const length = Math.hypot(ex - x, ey - y, ez - z);
    if (length < 0.03) return;
    const dx = (ex - x) / length, dy = (ey - y) / length, dz = (ez - z) / length;
    const ox = ex - dx * 0.03, oy = ey - dy * 0.03, oz = ez - dz * 0.03;
    if (castWorld(world, ox, oy, oz, dx, dy, dz, 0.033) !== HIT_STRUCTURE || Math.abs(rayHit.t - 0.03) > 0.003) return;
    this.tekImpacts.hit(world.structs, rayHit.ref, ox + dx * rayHit.t, oy + dy * rayHit.t, oz + dz * rayHit.t, rayHit.nx, rayHit.nz, dx, dy, dz, now);
  }

  /** A flash at (x, y, z). The blast's cube looks the same every way; a bolt's own points along (dx, dy, dz), the way its shot left. */
  private flash(x: number, y: number, z: number, nowMs: number, mesh = this.blastMesh, size = FLASH_SIZE, ms = FLASH_MS, dx = 0, dy = 0, dz = 1, bore?: PlasmaBore): void {
    if (this.flashes.length >= MAX_TRACERS) this.flashes.shift();
    this.flashes.push({ x, y, z, dx, dy, dz, born: nowMs, until: nowMs + ms, mesh, size, bore, row: -1 });
  }

  /**
   * A tracer for each of a shot's `rays` from (x, y, z), each shotDir(seed, k, ...) about the aim `yaw`, `pitch` within
   * `cone`, as the server cast them, to the world it meets. `own`: drawn from ahead of the eye, as its own shot is.
   */
  private pellets(world: CollisionWorld, x: number, y: number, z: number, yaw: number, pitch: number, cone: number, seed: number, rays: number, own: boolean, nowMs: number, remote: RemoteSample | null): void {
    const d = this.dir;
    for (let k = 0; k < rays; k++) {
      shotDir(seed, k, yaw, pitch, cone, d);
      const reach = this.castTracer(world, x, y, z, d, own, remote, nowMs);
      const ahead = own ? AHEAD : 0;
      this.line(x + d[0]! * ahead, y - (own ? BELOW : 0) + d[1]! * ahead, z + d[2]! * ahead, x + d[0]! * reach, y + d[1]! * reach, z + d[2]! * reach, nowMs);
    }
  }

  /**
   * The server tells of a round that goes off: number `id`, left (x, y, z) `age` ticks ago. One already kept under that
   * number is not started again. The viewer's `own` was drawn when it was fired, and takes the number: the newest of
   * its rounds of that ammunition that has none.
   */
  private told(world: CollisionWorld, x: number, y: number, z: number, vx: number, vy: number, vz: number, ammo: number, age: number, id: number, own: boolean, nowMs: number): void {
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
    this.fly(world, x, y, z, vx, vy, vz, ammo, age, false, nowMs, 0, false, own, true, id);
  }

  /** Round `id` went off: it is gone, flying or waiting. */
  private finish(id: number, nowMs: number): void {
    const flying = this.flying;
    for (let i = 0; i < flying.length; i++) {
      const f = flying[i]!;
      if (!f.rocket || f.id !== id) continue;
      if (f.waits !== 0) this.waiting--;
      else {
        const speed = Math.sqrt(f.vx * f.vx + f.vy * f.vy + f.vz * f.vz) || 1;
        this.ended(f.x, f.y, f.z, f.vx / speed, f.vy / speed, f.vz / speed, nowMs);
        this.out(f, nowMs);
      }
      for (let k = i + 1; k < flying.length; k++) flying[k - 1] = flying[k]!;
      flying.length--;
      return;
    }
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
   * and bursts there. `back` is -1 for one that leaves now from ahead of the eye. `mine` is this client's own, which
   * does not meet its own body: its own shot, or its throw told back to it. A `rocket` goes off where it ends: it has
   * the number `id`, 0 where none is told yet, starts at its shooter's eye whoever shot it, and is drawn from the muzzle
   * of the gun that is drawn there.
   */
  private fly(world: CollisionWorld, x: number, y: number, z: number, vx: number, vy: number, vz: number, ammo: number, back: number, silenced: boolean, nowMs: number, ended = 0, wet = false, mine = false, rocket = false, id = 0, shooter?: number): void {
    const mesh = this.meshOfAmmo[ammo] ?? -1;
    if (mesh < 0) return;
    const reg = this.reg;
    const size = reg.ammoBoltSize[ammo]!;
    const lit = this.flashOfAmmo[ammo]!;
    const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const source: ShotSource = { kind: this.sourceOfAmmo[ammo] ?? SOURCE_BODY, id: shooter ?? -1, own: mine, ammo, x, y, z };
    // Until its gun is found a body's round leaves from ahead of the eye and a little below. Any other starts at its barrel.
    const ahead = source.kind === SOURCE_BODY ? AHEAD : 0, below = source.kind === SOURCE_BODY ? BELOW : 0;
    let bore: PlasmaBore | null = null;
    if (size > 0 && speed > 0) {
      const dx = vx / speed, dy = vy / speed, dz = vz / speed;
      bore = boreFrom(source, dx, dy, dz, x + dx * ahead, y + dy * ahead - below, z + dz * ahead, speed, nowMs);
      this.poseLaunch(bore);
    }
    if (lit >= 0 && !silenced && bore) {
      this.flash(bore.mx, bore.my, bore.mz, nowMs, lit, BOLT_FLASH * size, BOLT_FLASH_MS, bore.bx, bore.by, bore.bz, bore);
    }
    const f: Flying = {
      x, y, z, vx, vy, vz, bore, gravity: reg.ammoGravity[ammo]!, mesh, ammo, left: FLIGHT_TICKS, age: 0, flown: 0, reach: reg.ammoReach[ammo]!, sx: x, sz: z,
      own: mine, wet, under: y < world.hf.waterAt(x, z), clear: 0, lead: 0, met: false, gone: false, splash: false, water: false, fresh: !rocket,
      fieldRef: -1, fieldNx: 0, fieldNz: 0, shell: false, rocket, id, key: id, lit: false, ox: 0, oy: 0, oz: 0, waits: 0,
    };
    const flame = reg.ammoFlame[ammo]!;
    if (rocket && speed > 0) {
      if (mine && id === 0) f.key = --this.ownKey;
      if (back < LEFT_NOW) {
        // Seen to leave: from its gun's muzzle where that is drawn, else from ahead of the eye as every shot was.
        const dx = vx / speed, dy = vy / speed, dz = vz / speed, m = this.muzzle, v = this.vent;
        const drawn = this.placeOnGun(source, HELD_MUZZLE, m);
        if (!drawn) {
          m[0] = x + dx * ahead;
          m[1] = y + dy * ahead - below;
          m[2] = z + dz * ahead;
        }
        if (!drawn || !this.placeOnGun(source, HELD_VENT, v)) {
          v[0] = x - dx * VENT_BEHIND;
          v[1] = y - dy * VENT_BEHIND - BELOW;
          v[2] = z - dz * VENT_BEHIND;
        }
        f.ox = m[0]! - x;
        f.oy = m[1]! - y;
        f.oz = m[2]! - z;
        // A round with a motor leaves a launcher, which flashes ahead and blows out behind. Every client draws it from one seed.
        if (flame > 0) this.fire?.launch(m[0]!, m[1]!, m[2]!, v[0]!, v[1]!, v[2]!, dx, dy, dz, blastSeed(0, x, y, z), mine, nowMs);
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
    if (this.bursts.length >= MAX_BURSTS) this.bursts.shift();
    if (f.bore?.posed) {
      const distance = f.flown + length;
      // Its burst waits for its picture, which is still on its way to an end this near.
      const until = f.bore.born + Math.min((distance * 1000) / f.bore.speed, PLASMA_CATCH_MS);
      if (until > nowMs) {
        if (this.closing.length >= MAX_BURSTS) this.closing.shift();
        this.closing.push({ flight: f, distance, until });
        nowMs = until;
      }
    }
    this.bursts.push({ x: x + dx * length, y: y + dy * length, z: z + dz * length, born: nowMs, mesh: burst, size: BOLT_BURST * this.reg.ammoBoltSize[f.ammo]! });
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
    st.unpack(remote.anim[i]!, remote.cue[i]!);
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
    f.met = f.splash = f.water = false;
    // The piece that reaches its reach is cut there, as the server cuts it.
    f.gone = !(length > 0) || (f.reach > 0 && f.flown + length >= f.reach);
    if (f.gone) length = length > 0 ? Math.max(0, f.reach - f.flown) : 0;
    let wet = false;
    if (!f.under && length > 0 && (whole || f.wet)) {
      const sea = world.hf.seaLevel;
      if (y > sea && y + dy * length <= sea && seaHere(world.hf.water, x + (dx * (sea - y)) / dy, z + (dz * (sea - y)) / dy)) {
        length = (sea - y) / dy;
        wet = true;
      }
      const lake = bodyAlong(world.hf.water, x, y, z, dx, dy, dz, length);
      if (lake <= length) {
        length = lake;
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
    if (whole && length > 0 && castWorld(world, x, y, z, dx, dy, dz, length) !== HIT_NONE) {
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
    f.met = true;
    f.splash = f.water = false;
  }

  private bodyReach(own: boolean, near: boolean, sx: number, sz: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number, remote: RemoteSample | null): number {
    const me = this.me;
    if (!own && me.r > 0) {
      const t = rayBox(x, y, z, dx, dy, dz, me.x - me.r, me.y, me.z - me.r, me.x + me.r, me.y + me.h, me.z + me.r);
      if (t < length) length = t;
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
            if (t < length) length = t;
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
    } else if (f.under && f.y > world.hf.waterAt(f.x, f.z)) f.under = false;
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
    return true;
  }

  private line(x: number, y: number, z: number, ex: number, ey: number, ez: number, nowMs: number, ammo = -1): void {
    const dx = ex - x;
    const dy = ey - y;
    const dz = ez - z;
    const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!(length > 0.01)) return;
    const wet = this.onWater && this.hf ? surfaceAlong(this.hf, x, y, z, dx / length, dy / length, dz / length, length) : Infinity;
    if (wet < Infinity) this.onWater!(x + (dx * wet) / length, y + (dy * wet) / length, z + (dz * wet) / length, (dx / length) * HITSCAN_SPEED, (dy / length) * HITSCAN_SPEED, (dz / length) * HITSCAN_SPEED, ammo);
    if (this.tracers.length >= MAX_TRACERS) this.tracers.shift();
    this.ended(x, y, z, dx / length, dy / length, dz / length, nowMs);
    this.tracers.push({ x, y, z, dx: dx / length, dy: dy / length, dz: dz / length, length: length > TRACER_REACH ? TRACER_REACH : length, until: nowMs + TRACER_MS });
  }

  /**
   * Flies each shot up to the whole tick of `tick`. A flight ends at the ground, a wall, water, or a drawn body; a round
   * that goes off ends when its blast is told, and waits for it AWAIT_MS where it met the world here.
   */
  step(world: CollisionWorld, remote: RemoteSample | null, tick: number, nowMs: number): void {
    while (this.tracers.length > 0 && nowMs >= this.tracers[0]!.until) this.tracers.shift();
    while (this.blasts.length > 0 && nowMs >= this.blasts[0]!.born + BLAST_MS) this.blasts.shift();
    while (this.balls.length > 0 && nowMs >= this.balls[0]!.born + BALL_MS) this.balls.shift();
    // The flashes are not all as long, so the first out is found among them.
    for (let i = this.flashes.length - 1; i >= 0; i--) if (nowMs >= this.flashes[i]!.until) this.flashes.splice(i, 1);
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

  /** Metres of tail a bolt of light is drawn with. */
  private tailOf(f: Flying): number {
    return Math.max(BOLT_TAIL * this.reg.ammoBoltSize[f.ammo]!, (f.bore?.speed ?? 0) * BOLT_TRAIL_MS * 0.001);
  }

  private drawPlasma(ch: Characters, p: FramePacket, cam: Camera, f: Flying, travelled: number, end: number, row = -1): boolean {
    const size = this.reg.ammoBoltSize[f.ammo]!, head = this.boltHead, tail = this.boltTail;
    plasmaSegment(f.bore!, travelled, end, this.tailOf(f), this.now, head, tail);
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

  /** Effects keep their bone slots while the scene poses the guns which carry them. */
  posePlasma(ch: Characters, p: FramePacket, cam: Camera): void {
    for (const f of this.launchesToPose) {
      const b = f.bore!;
      this.poseLaunch(b);
      if (b.posed) this.drawPlasma(ch, p, cam, f, 0, b.aim > 0 ? b.aim : this.aimOf(f), b.row);
    }
    for (const f of this.flashesToPose) {
      if (!this.placeOnGun(f.bore!.source, HELD_MUZZLE, this.muzzle, this.boreAxis)) continue;
      [f.x, f.y, f.z] = this.muzzle;
      [f.dx, f.dy, f.dz] = this.boreAxis;
      ch.poseLoose(p, f.row, f.x - cam.x, f.y - cam.y, f.z - cam.z, f.dx, f.dy, f.dz, f.size, f.size);
    }
  }

  /** `tick` may be fractional. A flight is drawn that far along its next piece. */
  draw(ch: Characters, p: FramePacket, cam: Camera, tick: number): void {
    this.emitters[SOURCE_BODY] = ch;
    this.launchesToPose.length = 0;
    this.flashesToPose.length = 0;
    ch.ownRounds = this.ownRounds;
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
      const along = Math.min(speed * ahead, f.lead) / speed;
      if (f.bore && f.bore.born === this.now) this.poseLaunch(f.bore);
      if (f.bore?.posed) {
        if (room) room = this.drawPlasma(ch, p, cam, f, f.flown + speed * along, this.aimOf(f));
        continue;
      }
      let x = f.x + f.vx * along;
      let y = f.y + f.vy * along;
      let z = f.z + f.vz * along;
      let roll = 0;
      if (f.rocket) {
        // It leaves its muzzle and comes onto its path over its first metres.
        const k = 1 - (f.flown + speed * along) / LEAVE;
        if (k > 0) {
          const share = k * k * (3 - 2 * k);
          x += f.ox * share;
          y += f.oy * share;
          z += f.oz * share;
        }
        // The fire is told where it is drawn whether or not the meshes have room.
        if (f.lit) {
          fire!.at(f.key, x, y, z, f.vx / speed, f.vy / speed, f.vz / speed);
          roll = (this.now / 1000) * ROLL * 2 * Math.PI + f.key;
        }
      }
      x -= cam.x;
      y -= cam.y;
      z -= cam.z;
      if (!room || !cam.boxVisible(x - 1, y - 1, z - 1, x + 1, y + 1, z + 1)) continue;
      // A bolt of light is its head with a tail behind it, no longer than it has flown.
      const size = this.reg.ammoBoltSize[f.ammo]!;
      const tail = size > 0 ? Math.max(0.2 * size, Math.min(this.tailOf(f), f.flown + speed * along)) : 1;
      const first = p.boneCount;
      room = ch.loose(p, f.mesh, x, y, z, f.vx / speed, f.vy / speed, f.vz / speed, tail, size > 0 ? size * BOLT_WIDE : 1, 0, roll);
      if (room && f.bore) this.keepLaunch(f, first);
    }
    if (!room) return;
    for (const b of this.closing) {
      const bore = b.flight.bore!;
      if (bore.born === this.now) this.poseLaunch(bore);
      if (!this.drawPlasma(ch, p, cam, b.flight, b.distance, b.distance)) return;
    }
    // A blast is a flash that swells from a quarter of its reach to most of it.
    for (const b of this.blasts) {
      const size = b.radius * (0.25 + 0.75 * Math.min(1, (this.now - b.born) / BLAST_MS)) * 0.9;
      if (this.blastMesh >= 0 && !ch.loose(p, this.blastMesh, b.x - cam.x, b.y - cam.y, b.z - cam.z, 0, 0, 1, size, size)) return;
    }
    // A tame into a ball is a flash its size that closes to nothing; one out of a ball opens from nothing to its size.
    for (const b of this.balls) {
      const t = Math.min(1, (this.now - b.born) / BALL_MS);
      const size = b.size * (b.into ? 1 - t : t);
      // It turns as it goes, a quarter turn over its life.
      const a = (t * Math.PI) / 2;
      if (this.ballMesh >= 0 && size > 0.01 && !ch.loose(p, this.ballMesh, b.x - cam.x, b.y - cam.y, b.z - cam.z, Math.sin(a), 0, Math.cos(a), size, size)) return;
    }
    for (const f of this.flashes) {
      if (f.bore && this.placeOnGun(f.bore.source, HELD_MUZZLE, this.muzzle, this.boreAxis)) {
        [f.x, f.y, f.z] = this.muzzle;
        [f.dx, f.dy, f.dz] = this.boreAxis;
      }
      if (f.mesh < 0) continue;
      f.row = p.boneCount;
      if (!ch.loose(p, f.mesh, f.x - cam.x, f.y - cam.y, f.z - cam.z, f.dx, f.dy, f.dz, f.size, f.size)) return;
      if (f.bore) this.flashesToPose.push(f);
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
    for (const t of this.tracers) if (!ch.loose(p, this.tracerMesh, t.x - cam.x, t.y - cam.y, t.z - cam.z, t.dx, t.dy, t.dz, t.length)) return;
    this.mountLines?.draw(ch, p, cam, this.tracerMesh, this.blastMesh, this.now);
  }
}

/** Metres along (dx, dy, dz) from (x, y, z), within `length`, to the first water surface it goes down through, or Infinity. */
function surfaceAlong(hf: Heightfield, x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number): number {
  const sea = hf.seaLevel;
  const t = y > sea && y + dy * length <= sea && seaHere(hf.water, x + (dx * (sea - y)) / dy, z + (dz * (sea - y)) / dy) ? (sea - y) / dy : Infinity;
  const lake = bodyAlong(hf.water, x, y, z, dx, dy, dz, length);
  return lake <= length && lake < t ? lake : t;
}
