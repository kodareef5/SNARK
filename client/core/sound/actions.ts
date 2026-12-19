// What is heard of fighting and of the player's own state, from what the client already has: the combat events the
// session queues (hits for the attacker, hurt and death for the victim, shots and blasts for those near), the player's
// predicted actions and shots, the actions in other survivors' pose words, and the player's vitals and progress. The
// events are copied as they arrive, before the hit marks and tracers take them (Sounds.absorb). A weapon's sounds are
// asked of the weapon: the player's own as predicted, another's shot as the weapon in its shooter's hand that fires its
// round, else the first weapon that fires it.

import { ZONE_HEAD, ZONE_NONE } from "../../../shared/anim/human.ts";
import { LOOK_BYTES, LOOK_SEX } from "../../../shared/anim/look.ts";
import { AnimState } from "../../../shared/anim/pose.ts";
import { JACKED_OUT, seatMoveOf } from "../../../shared/anim/reactions.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import type { ItemDef } from "../../../shared/content/kinds/items.ts";
import { BURST_LOOKS } from "../../../shared/content/kinds/weapons.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { madeBy } from "../../../shared/net/made.ts";
import { EVENT_GATHER_NOTICE, GATHER_BROKE, EVENT_BLAST, EVENT_DEATH, EVENT_HIT, EVENT_HURT, EVENT_KILL, EVENT_ROCKET, EVENT_SHOT, EVENT_SPORT_CONTACT, EVENT_WHISTLE, ORDER_ATTACK, ORDER_FOLLOW, ORDER_STAY, ORDER_YOURS, SHOT_HEARD } from "../../../shared/net/protocol.ts";
import { MADE_METAL, MADE_STONE, MADE_THATCH, MADE_UNKNOWN, MADE_WOOD } from "../../../shared/net/rockets.ts";
import { shotDir } from "../../../shared/sim/aim.ts";
import { FLIGHT_TICKS, HITSCAN_RANGE, launchSpeed } from "../../../shared/sim/projectiles.ts";
import { GEAR_COUNT, GEAR_HELD } from "../../../shared/sim/entities.ts";
import { V_FOOD, V_HEALTH, V_OXYGEN, V_WATER, type Vitals } from "../../../shared/sim/vitals.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_RELOAD, ACT_SWING, FISTS, HOLD_NAMES, HOLD_PISTOL, HOLD_RIFLE, HOLD_THROW, POSE_LAUNCHER } from "../../../shared/sim/weapon.ts";
import { VARIANTS, cueKey } from "../../../shared/sound/cues.ts";
import { WRECK } from "../../../shared/world/breaking.ts";
import { lookDirection } from "../../../shared/world/ray.ts";
import { handleIndex } from "../../../shared/ids.ts";
import type { CombatEvent, LocalShot, RemoteSample } from "../session.ts";
import type { Hear } from "./bodies.ts";
import { SOUND_SPEED, STRIKE_LATEST } from "./supply.ts";
import type { OwnedLoop } from "./sounds.ts";

/** Within this many metres a blast is near, and past this many a shot is far. */
const BLAST_NEAR = 120;
const SHOT_FAR = 150;
/** A rocket's blast throws debris and sends a wave that are heard within these many metres. */
const DEBRIS_NEAR = 60;
const WAVE_NEAR = 45;
/** Seconds after a blast that what it threw is heard coming down. */
const DEBRIS_AFTER = 0.35;
/** Another's round told within this many ticks of leaving is heard to leave: one just fired is as old as the server looked back. */
const LEFT_NOW = 16;
/** The first of the loops' numbers that are flying rounds', and how many they turn through. */
export const ROCKET_LOOPS = 900000;
const ROCKET_LOOP_MOST = 1024;
/** Milliseconds a flying round's loop takes to come up and go, and those the player's own may fly unnumbered. */
const WHOOSH_FADE = 160;
const UNTOLD_MS = 2000;
const ROCKET = BURST_LOOKS.indexOf("rocket");
const GRENADE = BURST_LOOKS.indexOf("grenade");
const ENERGY = BURST_LOOKS.indexOf("energy");
/** A hitscan line that passes this near the ear whizzes. */
const WHIZ = 4;
/** Health below this share beats; food or water below this share growls. */
const HEART = 0.25;
const HUNGER = 0.1;
/** A rise of food or water at least this share at once is eating or drinking, not the slow mend. */
const GULP = 0.02;
/** Oxygen that fell below this share and rises again is a gasp for air; drowning is voiced at most this often, in ms. */
const GASP_BELOW = 0.7;
const DROWN_MS = 2000;
/** How far the air's share must move back before it counts as turned: far more than it moves in a frame. */
const AIR_TURN = 0.02;
/** Metres from the ear within which another's arrow passing is heard, and how near its start the ear may be and not be its archer. */
const ARROW_PASS = 3;
const ARROW_FROM = 3;
/** Points along an arrow's flight looked at for its nearest pass. */
const ARROW_POINTS = 24;

const by = (f: (h: string) => string): number[] => HOLD_NAMES.map((h) => cueKey(f(h)));
// A throw begins as a swing of what is thrown.
const SWING = by((h) => (h === "throw" ? "throw" : `swing/${h}`));
const DRAW = by((h) => `draw/${h}`);
const RELEASE = by((h) => `release/${h}`);
const FIRE = by((h) => `fire/${h}`);
const RELOAD = by((h) => `reload/${h}`);
const K = {
  drive: cueKey("saw/drive"),
  cut: cueKey("saw/cut"),
  saddlePulse: cueKey("mount/bolt"),
  equip: cueKey("equip"),
  pump: cueKey("pump"),
  shell: cueKey("shell"),
  dry: cueKey("dry"),
  far: cueKey("fire/far"),
  whiz: cueKey("whiz"),
  ricochet: cueKey("ricochet"),
  near: cueKey("blast/near"),
  blastFar: cueKey("blast/far"),
  launch: cueKey("launch"),
  fly: cueKey("rocket/fly"),
  rocket: cueKey("burst/rocket"),
  fireball: cueKey("burst/fireball"),
  debris: cueKey("burst/debris"),
  wave: cueKey("burst/shockwave"),
  distant: cueKey("burst/distant"),
  energy: cueKey("burst/energy"),
  marker: cueKey("hit/marker"),
  head: cueKey("hit/head"),
  kill: cueKey("kill"),
  flesh: cueKey("impact/flesh"),
  wood: cueKey("impact/wood"),
  stone: cueKey("impact/stone"),
  metal: cueKey("impact/metal"),
  thatch: cueKey("impact/thatch"),
  heart: cueKey("heartbeat"),
  hungry: cueKey("hungry"),
  broken: cueKey("break"),
  levelUp: cueKey("level_up"),
  engram: cueKey("engram"),
  respawn: cueKey("respawn"),
  dead: cueKey("dead"),
  tamed: cueKey("tame/done"),
  thump: cueKey("thump"),
  ballKeep: cueKey("ball/keep"),
  ballLoose: cueKey("ball/loose"),
  ballStream: cueKey("ball/stream"),
  ballShut: cueKey("ball/shut"),
  ballCatch: cueKey("ball/catch"),
  arrow: cueKey("fly/arrow"),
  stick: cueKey("stick"),
  zap: cueKey("zap"),
  bola: cueKey("bola"),
  sportRelease: cueKey("sport/release"),
  sportBounce: cueKey("sport/bounce"),
  sportBody: cueKey("sport/body"),
};
const VOICE = (n: string): number[] => [cueKey(`voice/male/${n}`), cueKey(`voice/female/${n}`)];
/** By hold, what the item in hand makes; and what a blow or a shot of it lands as. */
const IN_HAND = HOLD_NAMES.map((_, h) => [SWING[h]!, DRAW[h]!, RELEASE[h]!, FIRE[h]!, RELOAD[h]!, K.equip, K.pump, K.shell, ...(h === HOLD_RIFLE || h === HOLD_PISTOL ? [K.dry] : [])]);
const LANDS = [K.flesh, K.wood, K.stone, K.metal];
/** What a blow on something built lands as, by the MADE_ of shared/net/rockets.ts its material says: stone where it says none. */
const BUILT: number[] = [];
BUILT[MADE_UNKNOWN] = K.stone;
BUILT[MADE_THATCH] = K.thatch;
BUILT[MADE_WOOD] = K.wood;
BUILT[MADE_STONE] = K.stone;
BUILT[MADE_METAL] = K.metal;
/** A hitscan line's end, by the material the tracers found it met. */
const RICOCHET = new Map(VARIANTS.material!.map((m) => [m, cueKey(`ricochet/${m}`)]));
const MARKS = [K.marker, K.head, K.kill];
const HURT = VOICE("hurt");
const HURT_BADLY = VOICE("hurt/badly");
const DEATH = VOICE("death");
const EAT = VOICE("eat");
const DRINK = VOICE("drink");
const GASP = VOICE("gasp");
const DROWN = VOICE("drown");
const WHISTLE = { follow: cueKey("whistle/follow"), stay: cueKey("whistle/stay"), attack: cueKey("whistle/attack"), all: cueKey("whistle/all") };

/** The parts of the player's state heard here. */
export interface OwnState {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  act: number;
  /** Ticks into the act: back to 0 where a held button starts the next swing while the act stays a swing. */
  actTicks: number;
  sportGrip?: number;
  /** The content index of the item in hand, 0 for none. */
  held: number;
  /** Presses of an empty gun's trigger so far (ClientSession.dry): each new one clicks. */
  dry?: number;
  react?: number;
  female: boolean;
  vitals: Vitals | null;
  tick: number;
  level: number;
  engrams: number;
  /** The record kind of the container open, 0 for none. */
  open?: number;
}

/** Plays a loop while `on`, keyed by `id`, at the ear. */
export type Hold = (id: number, owner: number, key: number, level: number, on: boolean) => void;

/** A round with a motor heard in flight: where and when it left by the frame's clock, its number (0 for the player's own until told) and its loop's. */
interface Whoosh {
  id: number;
  own: boolean;
  ammo: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  born: number;
  until: number;
  loop: number;
}

export class ActionSounds {
  private readonly events: CombatEvent[] = [];
  private readonly fired: LocalShot[] = [];
  private tamed = 0;
  private readonly reg: Registry;
  private readonly st = new AnimState();
  private readonly dir = [0, 0, 0];
  private readonly rockets: Whoosh[] = [];
  private loops = 0;
  private readonly acts = new Map<number, number>();
  private readonly ejections = new Map<number, number>();
  private frame = 0;
  private act = 0;
  private actTicks = 0;
  private alive = true;
  private level = -1;
  private engrams = -1;
  private dry = -1;
  private food = -1;
  private water = -1;
  private hungry = false;
  /** Whether oxygen's share is rising, the least it fell to while not, and the most it rose to while it is; and when drowning was last voiced. */
  private airRising = false;
  private airLeast = 1;
  private airTop = 1;
  private drownedMs = -Infinity;
  /** The player rose this frame: Sounds then asks whether at a bed. */
  respawned = false;
  /** The frame's time, set by Sounds; and when the player was last hurt and last struck something (ms), for the music. */
  nowMs = 0;
  hurtAtMs = -Infinity;
  fightAtMs = -Infinity;

  /** A body pulled from its seat lands with a thump; a survivor cries out, a person in its own voice (people.ts). */
  private ejected(id: number, owner: number, sex: number, x: number, y: number, z: number, flat: boolean, hear: Hear, voiced = true): void {
    if (!this.ejections.has(id)) {
      hear(owner, K.thump, flat ? -1 : id, x, y, z, flat ? 0 : .8, 1, flat);
      if (voiced) hear(owner, HURT[sex]!, flat ? -1 : id, x, y, z, flat ? 0 : 1.4, 1, flat);
    }
    this.ejections.set(id, this.frame);
  }

  /**
   * `ownerOf` gives the resolver's owner number of an id: a weapon's sounds are its own (`core:shotgun/sound/fire`), or
   * its shared family's under its name (`core:weapon/sound/fire/shotgun`), before those of how it is held.
   */
  constructor(reg: Registry, ownerOf: (id: string) => number) {
    this.reg = reg;
    const n = reg.defs.length;
    for (const pulse of reg.saddlePulse) if (pulse) this.saddleBolts.add(pulse.ammo);
    this.ammoWeapon = new Int32Array(n);
    this.itemOwner = new Int32Array(n).fill(-1);
    this.pumps = new Uint8Array(n);
    this.loud = new Uint8Array(n);
    this.cased = new Uint8Array(n);
    this.firedAs = new Int8Array(n).fill(-1);
    this.pointed = new Uint8Array(n);
    reg.defs.forEach((d, kind) => {
      const w = reg.weapon[kind];
      if (w && d) this.itemOwner[kind] = ownerOf(d.id);
      const item = d as ItemDef | null, f = item?.weapon;
      if (item?.ammo?.type === "bullet") this.cased[kind] = 1;
      if (!w || !f) return;
      if (f.pump) this.pumps[kind] = 1;
      // A thrown weapon held as a gun (the flare gun) fires as it leaves the hand.
      if (f.kind === "thrown" && (f.hold === "pistol" || f.hold === "rifle")) this.firedAs[kind] = f.hold === "pistol" ? HOLD_PISTOL : HOLD_RIFLE;
      for (const id of f.ammo ?? []) {
        const a = reg.index.get(id);
        if (a !== undefined && /:(\w+_)?(arrow|dart)(_|$)/.test(id)) this.pointed[a] = 1;
        if (a === undefined) continue;
        this.fires.add(kind * n + a);
        const type = (reg.defs[a] as ItemDef | null)?.ammo?.type;
        if (type === "bullet" || type === "energy") this.loud[kind] = 1;
        if (this.ammoWeapon[a] === 0) this.ammoWeapon[a] = kind;
      }
    });
  }

  /** The weapon that fires each kind of ammunition (the first that does), by content index; 0 for none. */
  private readonly ammoWeapon: Int32Array;
  /** Ammunition with a point, an arrow or a dart: it sticks where it lands and is heard passing. A slingshot's stone has none. */
  private readonly pointed: Uint8Array;
  /** Each weapon and a round it fires, as weapon times the content count plus the round. */
  private readonly fires = new Set<number>();
  /** By content index: a gun worked by a pump; a gun heard far off, which fires bullets or bolts of light; a round that leaves a spent case. */
  private readonly pumps: Uint8Array;
  private readonly loud: Uint8Array;
  private readonly cased: Uint8Array;
  /** By content index, the hold a thrown weapon fires as, or -1: the flare gun is fired from a pistol's hold. */
  private readonly firedAs: Int8Array;
  private readonly saddleBolts = new Set<number>();
  /** By content index, the owner number a held item's sounds are found under; -1 for none. */
  private readonly itemOwner: Int32Array;

  /** Whose sounds a body's action is: the item in its hand, else the body's own (bare hands). */
  private ownerOf(item: number, body: number): number {
    return item > 0 && this.itemOwner[item]! >= 0 ? this.itemOwner[item]! : body;
  }

  /**
   * A shot of `weapon`, held as `h`, firing `ammo`: a gun's report, then its pump if it has one and a spent case for the
   * player's own bullet; a bow's loosing. A round with a motor is `launched` instead.
   */
  private shot(h: number, weapon: number, ammo: number, survivor: number, x: number, y: number, z: number, flat: boolean, own: boolean, hear: Hear, launched = false): void {
    const o = this.ownerOf(weapon, survivor);
    if (launched) return hear(o, K.launch, -1, x, y, z, 0, 1, flat);
    const gun = h === HOLD_RIFLE || h === HOLD_PISTOL;
    hear(o, gun ? FIRE[h]! : RELEASE[h]!, -1, x, y, z, 0, 1, flat);
    if (!gun) return;
    if (this.pumps[weapon] === 1) hear(o, K.pump, -1, x, y, z, 0, 0.8, flat, 0.35);
    if (own && this.cased[ammo] === 1) hear(o, K.shell, -1, x, y - 1.4, z, 0, 0.5, flat, 0.5);
  }

  /** The weapon a shot told of left: its shooter's in hand where that fires its round, else the first weapon that does. */
  private shotWeapon(e: CombatEvent, remote: RemoteSample): number {
    if (e.shooter !== undefined) {
      for (let i = 0; i < remote.count; i++) {
        if (remote.id[i] !== e.shooter) continue;
        const held = remote.gear[i * GEAR_COUNT + GEAR_HELD]!;
        if (this.fires.has(held * this.reg.defs.length + e.item)) return held;
        break;
      }
    }
    return this.ammoWeapon[e.item]!;
  }

  /** A soul ball's moment (soul-show.ts BALL_POP and the rest) at (x, y, z), kept or loosed, which the next update plays. */
  ball(moment: number, keep: boolean, x: number, y: number, z: number): void {
    this.balls.push({ moment, keep, x, y, z });
  }

  private readonly balls: { moment: number; keep: boolean; x: number; y: number; z: number }[] = [];

  /** A flown round of `ammo` ended at (x, y, z) in a body or else the world (shots.ts), which the next update hears. */
  ended(x: number, y: number, z: number, ammo: number, body: boolean): void {
    this.ends.push(x, y, z, ammo, body ? 1 : 0);
  }

  private readonly ends: number[] = [];

  /**
   * Copies what the session queued this frame, before others take it. A shot is kept as told, not copied: the tracers
   * write on it what its line met (CombatEvent.material) before it is heard.
   */
  absorb(events: readonly CombatEvent[], fired: readonly LocalShot[], tamed: number): void {
    for (const e of events) this.events.push(e.kind === EVENT_SHOT ? e : { ...e });
    for (const f of fired) this.fired.push({ ...f });
    this.tamed += tamed;
  }

  /** A round with a motor flies from (x, y, z), having left `ago` milliseconds back. */
  private whoosh(id: number, own: boolean, ammo: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, ago: number): void {
    const born = this.nowMs - ago;
    this.loops = (this.loops + 1) % ROCKET_LOOP_MOST;
    // It is heard to its reach, or for as long as a round with none flies.
    const reach = this.reg.ammoReach[ammo]!, speed = Math.hypot(vx, vy, vz);
    const flies = reach > 0 && speed > 0 ? Math.min(FLIGHT_TICKS / TICK_RATE, reach / speed) : FLIGHT_TICKS / TICK_RATE;
    this.rockets.push({ id, own, ammo, x, y, z, vx, vy, vz, born, until: born + flies * 1000, loop: ROCKET_LOOPS + this.loops });
  }

  private motor(place: OwnedLoop, item: number, id: number, act: number, x: number, y: number, z: number): void {
    if (act !== ACT_SWING && act !== ACT_RELOAD) return;
    const owner = this.itemOwner[item]!, flat = id < 0, base = 2400000 + (id + 1) * 2;
    const load = act === ACT_SWING ? 1 : 0;
    place(base, owner, K.drive, x, y + 1, z, .54 + load * .28, true, flat, 137, .88 + load * .71);
    if (load > 0) place(base + 1, owner, K.cut, x, y + 1, z, 1, true, flat, 78, 1);
  }

  /** `place` plays a loop where something is; without it no flying round is heard. */
  update(remote: RemoteSample, ex: number, ey: number, ez: number, own: OwnState, ownId: number, ui: number, survivor: number, isSurvivor: (kind: number) => boolean, hear: Hear, hold: Hold, place: OwnedLoop | null = null): void {
    const sex = own.female ? 1 : 0;
    const frame = ++this.frame;
    if (own.alive && seatMoveOf(own.react ?? 0) === JACKED_OUT) {
      this.ejected(ownId, survivor, sex, own.x, own.y, own.z, true, hear);
    }
    const reg = this.reg;
    const holdOf = (item: number): number => (this.reg.weapon[item] ?? FISTS).hold;
    // ---- The player's own actions, as predicted.
    if (own.alive && (own.act !== this.act || (!own.sportGrip && own.actTicks < this.actTicks))) {
      this.action(own.act, holdOf(own.held), own.held, survivor, -1, own.x, own.y, own.z, true, hear, !!own.sportGrip);
    }
    if (place && own.alive && reg.weapon[own.held]?.saw) {
      this.motor(place, own.held, -1, own.act, own.x, own.y, own.z);
    }
    this.act = own.act;
    this.actTicks = own.actTicks;
    // An empty gun's trigger clicks for its holder alone.
    if (own.dry !== undefined) {
      if (own.alive && this.dry >= 0 && own.dry > this.dry) hear(this.ownerOf(own.held, survivor), K.dry, -1, 0, 0, 0, 0, 1, true);
      this.dry = own.dry;
    }
    for (const f of this.fired) {
      const motor = reg.ammoFlame[f.ammo]! > 0, weapon = f.weapon || own.held;
      this.shot(holdOf(weapon), weapon, f.ammo, survivor, f.x, f.y, f.z, true, f.vehicle === undefined, hear, motor);
      if (!motor) continue;
      // Its own is heard from when it is fired, along the ray the server will cast (shared/sim/aim.ts).
      const d = this.dir, speed = launchSpeed(reg.ammoSpeed[f.ammo]!, f.draw);
      shotDir(f.seed, 0, f.yaw, f.pitch, f.cone, d);
      this.whoosh(0, true, f.ammo, f.x, f.y, f.z, d[0]! * speed, d[1]! * speed, d[2]! * speed, 0);
    }
    this.fired.length = 0;
    // ---- Other survivors' actions, from their pose words. Their shots come as events.
    const seen = new Set<number>();
    for (let i = 0; i < remote.count; i++) {
      const id = remote.id[i]!;
      if (id === ownId) continue;
      if (seatMoveOf(remote.react[i]!) === JACKED_OUT) {
        const voice = remote.look[i * LOOK_BYTES + LOOK_SEX] === 1 ? 1 : 0;
        this.ejected(id, survivor, voice, remote.x[i]!, remote.y[i]!, remote.z[i]!, false, hear, isSurvivor(remote.kind[i]!));
      }
      if (!isSurvivor(remote.kind[i]!)) continue;
      seen.add(id);
      this.st.unpack(remote.anim[i]!, remote.cue[i]!);
      // The act and the tick it began, so that a swing begun again as the last ends is heard too.
      const act = this.st.action & 7;
      const now = act | (this.st.actionStart << 3);
      const was = this.acts.get(id);
      const held = remote.gear[i * GEAR_COUNT + GEAR_HELD]!;
      if (was !== undefined && now !== was && act !== 0) this.action(act, (this.st.action >> 3) & 7, held, survivor, id, remote.x[i]!, remote.y[i]!, remote.z[i]!, false, hear, !!this.st.sportGrip);
      if (place && !this.st.dead && !this.st.out && reg.weapon[held]?.saw) {
        this.motor(place, held, id, act, remote.x[i]!, remote.y[i]!, remote.z[i]!);
      }
      this.acts.set(id, now);
    }
    for (const id of this.acts.keys()) if (!seen.has(id)) this.acts.delete(id);
    if (this.ejections.size) for (const [id, last] of this.ejections) if (last !== frame) this.ejections.delete(id);
    // ---- Combat events.
    for (const e of this.events) {
      if (e.kind === EVENT_GATHER_NOTICE && e.reason === GATHER_BROKE) {
        hear(this.ownerOf(e.item, survivor), K.broken, -1, 0, 0, 0, 0, 1, true);
      } else if (e.kind === EVENT_SPORT_CONTACT) {
        const ball = this.reg.sportBall[e.item];
        if (ball && e.contactSpeed) hear(this.ownerOf(e.item, survivor), e.contactBody ? K.sportBody : K.sportBounce, -1,
          e.x, e.y, e.z, 0, Math.min(1, 0.12 + 1.55 * e.contactSpeed / ball.speed), false);
      } else if (e.kind === EVENT_HIT) {
        this.fightAtMs = this.nowMs;
        // A blow that kills is followed by EVENT_KILL, which is where the kill is heard.
        hear(ui, e.zone === ZONE_HEAD ? K.head : K.marker, -1, 0, 0, 0, 0, 1, true);
        if (e.sportHit) continue;
        // Anything built is heard by what its material says it is made of, stone where it says nothing, and a wreck as
        // metal: no row tells its blows, so this is all that is heard of one. The weapon in hand struck it.
        const struck = e.struck ?? 0;
        const built = this.reg.breakFamily[struck] === WRECK ? K.metal : BUILT[madeBy((this.reg.defs[struck] as { material?: string } | null)?.material)]!;
        hear(this.ownerOf(own.held, survivor), e.zone === ZONE_NONE ? built : K.flesh, -1, e.x, e.y, e.z, 0, Math.min(1, 0.4 + e.damage / 60), false);
      } else if (e.kind === EVENT_HURT && own.vitals) {
        this.hurtAtMs = this.nowMs;
        const max = own.vitals.max[V_HEALTH]! || 1;
        // Out of air, the harm is drowning, voiced now and then.
        const air = own.vitals.max[V_OXYGEN]! > 0 ? own.vitals.at(V_OXYGEN, own.tick) / own.vitals.max[V_OXYGEN]! : 1;
        if (air <= 0.001) {
          if (this.nowMs - this.drownedMs >= DROWN_MS) {
            this.drownedMs = this.nowMs;
            hear(survivor, DROWN[sex]!, -1, 0, 0, 0, 0, 1, true);
          }
        } else hear(survivor, (e.damage * 1e6) / max >= 0.25 ? HURT_BADLY[sex]! : HURT[sex]!, -1, 0, 0, 0, 0, 1, true);
      } else if (e.kind === EVENT_WHISTLE) {
        this.whistle(remote, handleIndex(e.id), e.reason ?? 0, survivor, hear);
      } else if (e.kind === EVENT_DEATH) {
        hear(survivor, DEATH[sex]!, -1, 0, 0, 0, 0, 1, true);
      } else if (e.kind === EVENT_KILL) {
        hear(ui, K.kill, -1, 0, 0, 0, 0, 1, true);
      } else if (e.kind === EVENT_SHOT) {
        // A thrown weapon that is its own round, the bola, was heard as it was thrown.
        if (this.reg.weapon[e.item]?.hold === HOLD_THROW) continue;
        // One told for its round's sake, from past hearing on the ground, as the server measures it, has no report.
        if (!e.previewed && Math.hypot(e.x - ex, e.z - ez) <= SHOT_HEARD) {
          const d = Math.hypot(e.x - ex, e.y - ey, e.z - ez);
          const weapon = this.shotWeapon(e, remote);
          const h = weapon > 0 ? holdOf(weapon) : HOLD_RIFLE;
          // A crossbow is quiet: far off it is not heard as a gunshot, and its own report fades by its range.
          const far = (h === HOLD_RIFLE || h === HOLD_PISTOL) && (weapon === 0 || this.loud[weapon] === 1) && d > SHOT_FAR;
          if (this.saddleBolts.has(e.item)) hear(survivor, K.saddlePulse, -1, e.x, e.y, e.z, 0, 1, false);
          else if (far) hear(this.ownerOf(weapon, survivor), K.far, -1, e.x, e.y, e.z, 0, 1, false);
          else this.shot(h, weapon, e.item, survivor, e.x, e.y, e.z, false, false, hear);
        }
        if (!e.flies) this.line(e, ex, ey, ez, survivor, hear);
        else if (!e.mine) this.passing(e, ex, ey, ez, survivor, hear);
      } else if (e.kind === EVENT_ROCKET) {
        const motor = reg.ammoFlame[e.item]! > 0;
        if (e.own) {
          // The player's own was heard when it was fired, and takes the number: the newest of that ammunition with none.
          let mine: Whoosh | undefined;
          for (const r of this.rockets) if (r.own && r.id === 0 && r.ammo === e.item) mine = r;
          if (mine) mine.id = e.id;
          continue;
        }
        // One told again is the round already heard.
        if (this.rockets.some((r) => r.id === e.id)) continue;
        // A turret's bolt is heard from the turrets' code (sound/mounts.ts), not as a gun in hand.
        if (e.back < LEFT_NOW && e.mount === undefined) {
          const weapon = this.ammoWeapon[e.item]!;
          this.shot(weapon > 0 ? holdOf(weapon) : HOLD_RIFLE, weapon, e.item, survivor, e.x, e.y, e.z, false, false, hear, motor);
        }
        if (motor) this.whoosh(e.id, false, e.item, e.x, e.y, e.z, e.vx, e.vy, e.vz, (e.back * 1000) / TICK_RATE);
      } else if (e.kind === EVENT_BLAST) {
        const d = Math.hypot(e.x - ex, e.y - ey, e.z - ez);
        // Its round is heard no more; and the blast is heard as late as sound takes to come.
        if (e.id !== 0) for (let k = this.rockets.length - 1; k >= 0; k--) if (this.rockets[k]!.id === e.id) this.rockets.splice(k, 1);
        const late = Math.min(STRIKE_LATEST, d / SOUND_SPEED);
        const look = reg.burstLook[e.item] ?? 0;
        if (look === ROCKET) {
          if (d > BLAST_NEAR) hear(survivor, K.distant, -1, e.x, e.y, e.z, 0, 1, false, late);
          else {
            hear(survivor, K.rocket, -1, e.x, e.y, e.z, 0, 1, false, late);
            hear(survivor, K.fireball, -1, e.x, e.y, e.z, 0, 0.8, false, late);
            if (d <= WAVE_NEAR) hear(survivor, K.wave, -1, e.x, e.y, e.z, 0, 1 - 0.5 * (d / WAVE_NEAR), false, late);
            if (d <= DEBRIS_NEAR) hear(survivor, K.debris, -1, e.x, e.y, e.z, 0, 0.8, false, late + DEBRIS_AFTER);
          }
        } else if (look === ENERGY) hear(survivor, K.energy, -1, e.x, e.y, e.z, 0, 1, false, late);
        else {
          hear(survivor, d <= BLAST_NEAR ? K.near : K.blastFar, -1, e.x, e.y, e.z, 0, 1, false, late);
          if (look === GRENADE && d <= DEBRIS_NEAR) hear(survivor, K.debris, -1, e.x, e.y, e.z, 0, 0.5, false, late + DEBRIS_AFTER);
        }
      }
    }
    this.events.length = 0;
    // ---- A soul ball popping open, streaming, snapping shut and caught, as its show draws it (client/core/soul-show.ts).
    for (const b of this.balls) {
      const key = b.moment === 0 ? (b.keep ? K.ballKeep : K.ballLoose) : b.moment === 1 ? K.ballStream : b.moment === 2 ? K.ballShut : K.ballCatch;
      hear(survivor, key, -1, b.x, b.y, b.z, 0, b.moment === 3 ? 0.7 : 1, false);
    }
    this.balls.length = 0;
    // ---- Flown rounds that ended: an arrow or a dart sticks in the world; in a body a dart zaps and a snare wraps.
    const ends = this.ends;
    for (let i = 0; i < ends.length; i += 5) {
      const x = ends[i]!, y = ends[i + 1]!, z = ends[i + 2]!, ammo = ends[i + 3]!, buff = reg.ammoBuff[ammo] ?? 0;
      const roots = buff !== 0 && !this.pointed[ammo] && !!(reg.defs[buff] as { root?: boolean } | null)?.root;
      if (ends[i + 4] === 1) {
        if (roots) hear(this.ownerOf(ammo, survivor), K.bola, -1, x, y, z, 0, 1, false);
        // A shock dart's charge; a burning arrow's fire is its own.
        else if (buff !== 0 && this.pointed[ammo] && reg.ammoTorpor[ammo]! > 0) hear(survivor, K.zap, -1, x, y, z, 0, 1, false);
      } else if (this.pointed[ammo]) hear(survivor, K.stick, -1, x, y, z, 0, 0.8, false);
    }
    ends.length = 0;
    // ---- Rounds with a motor, each where its flight has it now. One not asked for fades out by itself.
    const rockets = this.rockets;
    let kept = 0;
    for (const r of rockets) {
      if (this.nowMs >= r.until || (r.id === 0 && this.nowMs - r.born > UNTOLD_MS)) continue;
      rockets[kept++] = r;
      const t = (this.nowMs - r.born) / 1000;
      place?.(r.loop, survivor, K.fly, r.x + r.vx * t, r.y + r.vy * t - 0.5 * reg.ammoGravity[r.ammo]! * t * t, r.z + r.vz * t, 1, true, false, WHOOSH_FADE);
    }
    rockets.length = kept;
    for (; this.tamed > 0; this.tamed--) hear(ui, K.tamed, -1, 0, 0, 0, 0, 1, true);
    // ---- The player's own state.
    const v = own.vitals;
    this.respawned = own.alive && !this.alive && this.level >= 0;
    if (this.respawned) hear(ui, K.respawn, -1, 0, 0, 0, 0, 1, true);
    // Risen with full air is no gasp, however low it was at the death.
    if (!own.alive) [this.airRising, this.airLeast] = [false, 1];
    if (!own.alive && this.alive && this.level >= 0) hear(ui, K.dead, -1, 0, 0, 0, 0, 1, true);
    this.alive = own.alive;
    if (this.level >= 0 && own.level > this.level) hear(ui, K.levelUp, -1, 0, 0, 0, 0, 1, true);
    if (this.engrams >= 0 && own.engrams > this.engrams) hear(ui, K.engram, -1, 0, 0, 0, 0, 1, true);
    this.level = own.level;
    this.engrams = own.engrams;
    if (!v || !own.alive) {
      hold(0, survivor, K.heart, 0, false);
      return;
    }
    const share = (i: number): number => v.at(i, own.tick) / (v.max[i]! || 1);
    const health = share(V_HEALTH);
    hold(0, survivor, K.heart, Math.min(1, (HEART - health) / HEART + 0.4), health < HEART);
    const food = share(V_FOOD);
    const water = share(V_WATER);
    if (this.food >= 0 && food - this.food >= GULP) hear(survivor, EAT[sex]!, -1, 0, 0, 0, 0, 1, true);
    if (this.water >= 0 && water - this.water >= GULP) hear(survivor, DRINK[sex]!, -1, 0, 0, 0, 0, 1, true);
    // Air that ran low and turns to rise is one gasp: the head is out of the water. The next is after it turns down again.
    const air = v.max[V_OXYGEN]! > 0 ? share(V_OXYGEN) : 1;
    if (this.airRising) {
      this.airTop = Math.max(this.airTop, air);
      if (air < this.airTop - AIR_TURN) [this.airRising, this.airLeast] = [false, air];
    } else {
      this.airLeast = Math.min(this.airLeast, air);
      if (air > this.airLeast + AIR_TURN) {
        if (this.airLeast < GASP_BELOW) hear(survivor, GASP[sex]!, -1, 0, 0, 0, 0, 1, true);
        [this.airRising, this.airTop] = [true, air];
      }
    }
    const low = food < HUNGER || water < HUNGER;
    if (low && !this.hungry && this.food >= 0) hear(survivor, K.hungry, -1, 0, 0, 0, 0, 1, true);
    this.hungry = low;
    this.food = food;
    this.water = water;
  }

  /** Tells `want` of each sound the item in the player's hand may make, so that the first of each is not late. */
  ahead(own: OwnState, ui: number, survivor: number, want: (owner: number, key: number) => void): void {
    const o = this.ownerOf(own.held, survivor);
    if (this.reg.weapon[own.held]?.saw) {
      for (const k of [K.drive, K.cut, K.dry]) want(o, k);
    } else if (this.reg.sportBall[own.held]) {
      want(o, K.sportRelease); want(o, K.sportBounce); want(o, K.sportBody);
    } else for (const k of IN_HAND[(this.reg.weapon[own.held] ?? FISTS).hold]!) if (k !== K.pump || this.pumps[own.held] === 1) want(o, k);
    if (this.reg.holdPose[own.held] === POSE_LAUNCHER) want(o, K.launch);
    if (this.firedAs[own.held]! >= 0) want(o, FIRE[this.firedAs[own.held]!]!);
    for (const k of LANDS) want(o, k);
    for (const k of MARKS) want(ui, k);
  }

  /** An action begun with `item` in hand (0 for none), by a body whose own sounds are `body`'s: a swing, a draw, a reload or taking something in hand. */
  private action(act: number, hold: number, item: number, body: number, entity: number, x: number, y: number, z: number, flat: boolean, hear: Hear, sport = false): void {
    const owner = this.ownerOf(item, body);
    if (this.reg.weapon[item]?.saw && act !== ACT_EQUIP) return;
    if (sport && act !== ACT_EQUIP) {
      if (act === ACT_COOL) hear(owner, K.sportRelease, entity, x, y, z, flat ? 0 : 1.2, 0.85, flat);
      return;
    }
    // A flare gun's throw is its shot, heard as its round leaves the hand.
    if (act === ACT_SWING && this.firedAs[item]! >= 0) {
      const w = this.reg.weapon[item]!;
      return hear(owner, FIRE[this.firedAs[item]!]!, entity, x, y, z, flat ? 0 : 1.4, 1, flat, w.strikeTick / TICK_RATE);
    }
    const key = act === ACT_SWING ? SWING[hold] : act === ACT_DRAW ? DRAW[hold] : act === ACT_RELOAD ? RELOAD[hold] : act === ACT_EQUIP ? K.equip : undefined;
    if (key !== undefined) hear(owner, key, entity, x, y, z, flat ? 0 : 1.2, 0.9, flat);
  }

  /** Another's arrow or dart in flight: heard as it passes where its way comes nearest the ear, if near enough. */
  private passing(e: CombatEvent, ex: number, ey: number, ez: number, owner: number, hear: Hear): void {
    const reg = this.reg, ammo = e.item, speed = Math.hypot(e.vx, e.vy, e.vz);
    if (speed <= 0 || !this.pointed[ammo]) return;
    if (Math.hypot(e.x - ex, e.y - ey, e.z - ez) < ARROW_FROM) return;
    const g = reg.ammoGravity[ammo]!, flies = Math.min(FLIGHT_TICKS / TICK_RATE, e.far > 0 ? e.far / speed : FLIGHT_TICKS / TICK_RATE);
    let best = Infinity, at = 0;
    for (let k = 1; k <= ARROW_POINTS; k++) {
      const t = (flies * k) / ARROW_POINTS;
      const d = Math.hypot(e.x + e.vx * t - ex, e.y + e.vy * t - 0.5 * g * t * t - ey, e.z + e.vz * t - ez);
      if (d < best) [best, at] = [d, t];
    }
    const late = at - e.back / TICK_RATE;
    if (best > ARROW_PASS || late < 0) return;
    hear(owner, K.arrow, -1, e.x + e.vx * at, e.y + e.vy * at - 0.5 * g * at * at, e.z + e.vz * at, 0, 1 - best / (2 * ARROW_PASS), false, late);
  }

  /** Another survivor near whistled `order` to every creature that hears it, heard from its body if it is drawn (keys.ts whistleCue). */
  private whistle(remote: RemoteSample, id: number, order: number, owner: number, hear: Hear): void {
    for (let i = 0; i < remote.count; i++) {
      if (remote.id[i] !== id) continue;
      const key = order === ORDER_ATTACK || order === ORDER_YOURS ? WHISTLE.attack : order === ORDER_FOLLOW || order === ORDER_STAY ? WHISTLE.all : WHISTLE.follow;
      hear(owner, key, id, remote.x[i]!, remote.y[i]!, remote.z[i]!, 1.6, 1, false);
      return;
    }
  }

  /**
   * A hitscan shot's line: a whiz where it passes near the ear, and a ricochet where it ends, by what the tracers found
   * there. One of many rays tells its aim, not its ends.
   */
  private line(e: CombatEvent, ex: number, ey: number, ez: number, owner: number, hear: Hear): void {
    const d = this.dir, many = e.rays > 1;
    let dx = e.vx - e.x, dy = e.vy - e.y, dz = e.vz - e.z;
    if (many) {
      lookDirection(e.vx, e.vy, d);
      dx = d[0]! * HITSCAN_RANGE;
      dy = d[1]! * HITSCAN_RANGE;
      dz = d[2]! * HITSCAN_RANGE;
    }
    const len2 = dx * dx + dy * dy + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((ex - e.x) * dx + (ey - e.y) * dy + (ez - e.z) * dz) / len2));
    const near = Math.hypot(e.x + dx * t - ex, e.y + dy * t - ey, e.z + dz * t - ez);
    if (near < WHIZ && t > 0.02 && t < 0.98) hear(owner, K.whiz, -1, e.x + dx * t, e.y + dy * t, e.z + dz * t, 0, 1, false);
    if (!many) hear(owner, RICOCHET.get(e.material ?? "") ?? K.ricochet, -1, e.vx, e.vy, e.vz, 0, 0.7, false);
  }
}
