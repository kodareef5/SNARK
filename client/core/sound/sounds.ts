// The world's sounds for one client, each frame. What is heard is found by the producers, each reading what the client
// already has: creatures.ts (creatures), bodies.ts (survivors' and people's steps, jumps, landings and water), people.ts
// (people's voices, others' cries, a crowd's murmur), actions.ts (fighting and the player's own state), build.ts (building
// and nodes) and world.ts (beds, shore, wind). Each hands an occasion of
// an owner to `hear`, which finds its sound through the catalogue (resolve.ts, shared/sound/cues.ts). The sounds near
// enough are held (library.ts), each heard one gets a voice or is dropped (mixer.ts), and what the device must do goes
// out as a packet (packet.ts). Only an app with a sound sink makes one of these, so a client without audio does none of it.

import type { Corpse } from "../ragdoll-load.ts";
import type { CreatureAnim } from "../../../shared/anim/creature.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import type { Manifest } from "../../../shared/pack/manifest.ts";
import type { DetailSheet } from "../../../shared/pack/details.ts";
import { Rng } from "../../../shared/rng.ts";
import { KEYS, vehicleFamilies, type CueKind } from "../../../shared/sound/cues.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import type { AssetPort } from "../assets/port.ts";
import type { RemoteSample } from "../session.ts";
import { ActionSounds, type OwnState } from "./actions.ts";
import { BodySounds, type Hear, type OwnBody } from "./bodies.ts";
import { SUIT_AIR, SuitSounds, type SuitBody } from "./suit.ts";
import { BuildSounds, type Lit } from "./build.ts";
import { CreatureSounds } from "./creatures.ts";
import { PeopleSounds, type PeopleView } from "./people.ts";
import { ArmedThreats } from "./threats.ts";
import { AMBIENCE_FACTS } from "../../../shared/sound/ambience.ts";
import { JET_CUIRASS, MODE_SWIM } from "../../../shared/sim/character.ts";
import { InlineDecoder, SoundLibrary, type SoundDecoder } from "./library.ts";
import { FLAT, KIND_NAMES, KIND_RADIO, KIND_STEP, KIND_VOCAL, LOOP, Mixer, spread, type Ear } from "./mixer.ts";
import { SoundPacket, type SoundSink } from "./packet.ts";
import { TOP_HZ, earAxes, semitones } from "./place.ts";
import { MusicDirector, type MusicState, type MusicTrack, type Travel } from "./music.ts";
import { ONAIR, RadioPlayer, type RadioCatalog, type RadioData, type RadioPlan, type RadioSource, type RadioView } from "./radio.ts";
import { hourOfDay } from "../../../shared/sim/clock.ts";
import { paved, type Floor } from "./ground.ts";
import { PropSounds } from "./props.ts";
import { V_HEALTH } from "../../../shared/sim/vitals.ts";
import { Resolver } from "./resolve.ts";
import { VehicleSounds, type DriveView } from "./vehicles.ts";
import { WorldSounds } from "./world.ts";
import type { AmbienceMap, AmbienceOut } from "./ambience.ts";
import type { AirSupportView } from "../../../shared/sim/air-support.ts";
import { AirSounds } from "./air-support.ts";
import { SupplySounds } from "./supply.ts";
import { SplashSounds } from "./splashes.ts";
import type { WaterHitRing } from "../water-hits.ts";
import { OrbSounds } from "./orb.ts";
import { generatorSound } from "./generator.ts";
import type { GeneratorSpot } from "../tek-near.ts";
import { FieldSounds } from "./fields.ts";
import type { FieldsSeen } from "../fields-seen.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { ZONE_NONE } from "../../../shared/anim/human.ts";
import { EVENT_HIT, EVENT_HORN } from "../../../shared/net/protocol.ts";
import { handleIndex } from "../../../shared/ids.ts";
import type { SupplyList } from "../../../shared/sim/supply.ts";
import type { OrbSite } from "../../../shared/world/orb.ts";
import { WIELD } from "../wield-hooks.ts";

interface Pending {
  sound: number;
  key: number;
  owner: number;
  kind: number;
  weight: number;
  entity: number;
  x: number;
  y: number;
  z: number;
  lift: number;
  level: number;
  rate: number;
  delay: number;
  flags: number;
}

/** Where the ear is and which way it faces: a camera. */
export interface Listener {
  x: number;
  y: number;
  z: number;
  /** Radians. Yaw 0 faces +Z, and positive pitch looks up. */
  yaw: number;
  pitch: number;
}

/** The volumes the player set: over everything, and of each bus. */
export interface Volumes {
  master: number;
  effects: number;
  ambience: number;
  music: number;
  interface: number;
  /** The radio's bus; absent, the music's. */
  radio?: number;
}

/** What the producers read of the player each frame (view.ts makes it from the session). Null while there is none. */
export interface SoundView extends PeopleView {
  ownId: number;
  /** The predicted body, or null while there is no living one. */
  body: OwnBody | null;
  /** The same body as the suit hears it (suit.ts), or null. */
  suit?: SuitBody | null;
  own: OwnState;
  hour: number;
  /** The hour moved since the last frame by a setting or a turn of the sundial, not by the clock. */
  turned?: boolean;
  /** Trees within `r` metres of (x, z), for the beds. */
  trees: (x: number, z: number, r: number) => number;
  /** The structures that burn near (x, z), for their crackle. */
  lit?: Lit;
  /** The vehicle the player sits in, or -1. */
  vehicle?: number;
  /** The car the player drives, as predicted, or null. */
  drive?: DriveView | null;
  /** The supply drops the session is told of, and the tick they are heard at (supply.ts). */
  airSupport?: AirSupportView;
  supply?: { list: SupplyList; tick: number };
  /** The map's orbs, for their hum (orb.ts). */
  orbs?: readonly OrbSite[];
  /** The session's fields' shells, for their hum and strikes (fields.ts). */
  fields?: FieldsSeen | null;
  generator?: GeneratorSpot | null;
  /** What the ambience reads of the map near the ear: the buildings and the pieces of the chunks held (ambience.ts). */
  map?: AmbienceMap | null;
  /** The clocks and the map, for the radio's schedule (radio.ts), and the station of the radio in the player's hand. */
  radio?: RadioView;
  ownRadio?: number;
  /** A menu shows with no body in play: the creator, or the screen where a body rises (music.ts). */
  menu?: boolean;
  /** The player's tribe, 0 for none: its tames and its people are no threat. */
  team?: number;
  /** What the player drives or rides, or null on foot. */
  ride?: Ride | null;
  /** Counts the structures within about `r` metres of (x, z) that the player's tribe owns, and the Tek ones. */
  built?: (x: number, z: number, r: number, out: BuiltNear) => void;
  /** The ground kind of the built piece under a foot, or -1 (ground.ts Floor). */
  floor?: Floor;
  /** The kind of a bed within a few metres of (x, y, z), or 0 for none. */
  bedAt?: (x: number, y: number, z: number) => number;
  /** The station the player has open, where it stands and whether it makes a unit now; null for none. */
  station?: { kind: number; x: number; y: number; z: number; at: boolean } | null;
}

/** What the player drives or rides, as the music hears travel: how it goes, and its speed over the ground in m/s. */
export interface Ride {
  way: "car" | "air" | "board" | "beast";
  speed: number;
}
export interface BuiltNear {
  own: number;
  tek: number;
}

/** A looping sound kept playing while it is asked for each frame (Sounds.loop), by its owner's number. */
export type OwnedLoop = (id: number, owner: number, key: number, x: number, y: number, z: number, level: number, on: boolean, flat: boolean, fadeMs?: number, rate?: number) => void;

/** What a late file hears each frame after the rest (mapevent-late.ts): given the ear, owners' numbers by id, hear and loop. */
export interface SoundProducer {
  update(ear: Readonly<Ear>, owner: (id: string) => number, hear: Hear, loop: OwnedLoop): void;
  /** What it has holding on the player this frame, and firing at it, which the music counts as threats. */
  readonly threat?: { readonly aimed: number; readonly firing: number };
  /** A stinger it asks of the music, by track id, until the sounds take it. */
  sting?: string;
}

/** What became of an occasion asked for: the sound board and the in-game log read these. */
export const HEARD_PLAYED = 0;
export const HEARD_DROPPED = 1;
export const HEARD_WAITING = 2;
export const HEARD_MISSING = 3;
const HEARD_WORDS = ["played", "dropped", "not held yet", "no sound"];
const LOG_LINES = 20;

/** How much each kind of occasion weighs when voices are short, where its producer does not say. */
const KIND_WEIGHT: Readonly<Record<CueKind, number>> = { vocal: 0.8, step: 0.25, hit: 0.6, weapon: 0.85, build: 0.6, item: 0.4, ui: 1, bed: 1, music: 1, vehicle: 0.75, ambient: 0.3 };
/** Semitones a body's own voice sits above or below its kind's, by its id, at most; its steps and blows a third of that. */
const VOICE_SPREAD = 1.2;
/** dB a play may be louder or quieter than its sound, at random. */
const LEVEL_JITTER = 1.5;
/** Of one sound, at most this many start within CROWD_MS; more are dropped (steps more, being many and short). */
const CROWD_STARTS = 3;
const CROWD_STEP_STARTS = 6;
const CROWD_MS = 250;
/** Milliseconds a looping sound takes to fade in or out. */
const FADE_MS = 1500;
/** The shared sounds of things meeting water (splashes.ts), held from the start as the steps are, so the first is not late. */
const SPLASH_SOUNDS = ["core:body/sound/splash/", "core:surface/sound/land/water", "core:surface/sound/impact/water", "core:ballistic/sound/impact/water", "core:movement/sound/wade", "core:vehicle/sound/splash"];
/** What is wanted ahead of time (the start set, the music, what the hand and a near vehicle may make) waits until the asset library has nothing coming, or this long after the first frame. */
const AHEAD_MS = 5000;
/** The score's share under a radio played where the listener sits (about -14 dB). */
const RADIO_DUCK = 0.2;
/** A caller's turn is heard down a phone line, no brighter than this. */
const PHONE_HZ = 3400;
/** Seconds into a line within which it may still start: one tuned in later waits for the next. */
const LINE_LATE = 0.3;
/** The ambience's fact of a city, and how long a change of it must hold before the music takes it, in ms. */
const F_CITY = Object.keys(AMBIENCE_FACTS).indexOf("city");
const CITY_HOLD_MS = 2000;
/** Metres round the ear the player's base and Tek are looked for, the player's pieces there that make a base, and metres past an orb's skin it is near. */
const BUILT_NEAR = 35;
const BASE_PIECES = 3;
const ORB_NEAR = 80;
/** Metres a second a car or a board must go for its ride to begin, and ms aloft on foot that make a flight. */
const RIDE_MOVING = 4;
const ALOFT_MS = 2000;
/** Ms between the music's hearings past which what happened was not heard; metres within which a drop called is near. */
const STALE_MS = 500;
const SUPPLY_NEAR = 1000;
/** Metres from a killing blow a body may stand and be the one it felled, and killing blows kept a frame at most. */
const KILL_NEAR = 6;
const KILLS_KEPT = 8;

interface Looping {
  owner: number;
  key: number;
  sound: number;
  serial: number;
  level: number;
  target: number;
  x: number;
  y: number;
  z: number;
  flat: boolean;
  /** Milliseconds it takes to fade in or out. */
  fade: number;
  /** The rate it is asked to play at, times its own, and the rate its voice was last told. */
  rate: number;
  bent: number;
}

export class Sounds {
  readonly packet = new SoundPacket();
  /** Each bus's volume this frame, in bus order. */
  private readonly busLevels = [0, 0, 0, 0, 0];
  readonly library: SoundLibrary;
  readonly mixer = new Mixer();
  readonly resolver: Resolver;
  readonly creatures: CreatureSounds;
  readonly bodies = new BodySounds();
  /** People's voices, others' cries and a crowd's murmur (people.ts). */
  readonly people: PeopleSounds;
  readonly suit = new SuitSounds();
  readonly actions: ActionSounds;
  readonly build: BuildSounds;
  readonly props: PropSounds;
  readonly world: WorldSounds;
  readonly vehicles: VehicleSounds;
  /** What meets water (splashes.ts), from the water hits the app hands it (`waterHits`). */
  readonly splashes: SplashSounds;
  /** The music director, once the build's music.json has come (setMusic); null for none. */
  music: MusicDirector | null = null;
  /** The radio, once the build's stations have come (setRadio); null for none. */
  radio: RadioPlayer | null = null;
  private readonly musicState: MusicState = { alive: false, menu: false, place: "grass", night: false, city: false, travel: "", tek: false, home: false, hunters: 0, chasers: 0, apex: false, sinceHurt: Infinity, sinceFight: Infinity, health: 1 };
  /** What the music hears besides: others' weapons on the player, the player's base and Tek near, and its kills and tames. */
  private readonly armed = new ArmedThreats();
  private readonly isBody = (kind: number): boolean => this.isSurvivor(kind) || this.isPerson(kind);
  private readonly builtNear = { own: 0, tek: 0 };
  private builtAtMs = -Infinity;
  private cityAtMs = 0;
  private aloftMs = -1;
  private airOrder = 0;
  private heardMs = -Infinity;
  private tamedNow = 0;
  /** Where the player's killing blows landed since the music last heard, x, y and z each. */
  private readonly kills: number[] = [];
  /** Plays only the takes made by this (a take's `from`, as "moss"), where a sound has any, or "" for every take. */
  from = "";
  /** The last occasions asked for, newest last: key, owner, sound (-1 for none) and what became of it. */
  readonly log: { key: number; owner: number; sound: number; heard: number }[] = [];
  readonly ui: number;
  readonly survivor: number;
  private readonly isSurvivor: (kind: number) => boolean;
  private readonly isPerson: (kind: number) => boolean;
  private readonly isVehicle: (kind: number) => boolean;
  private readonly ear: Ear = { x: 0, y: 0, z: 0 };
  private readonly rng = new Rng(11);
  /** The last two takes of each sound played, so the next is another. */
  private readonly lastTakes = new Map<number, number[]>();
  /** When each sound last started, for the crowd's limit. */
  private readonly started = new Map<number, number[]>();
  private readonly pending: Pending[] = [];
  private readonly crowd = new Map<number, number>();
  private readonly loops = new Map<number, Looping>();
  /** What the supply drops are heard by, and the capsule's number among the owners. */
  private readonly airLoop = (id: number, owner: number, key: number, x: number, y: number, z: number, level: number, on: boolean, flat: boolean, fadeMs?: number, rate?: number): void => this.loop(id, owner, key, x, y, z, level, on, flat, fadeMs, rate);
  private readonly airSounds = new AirSounds();
  private readonly helicopter: number;
  private readonly supply = new SupplySounds();
  private readonly capsule: number;
  private readonly orbs = new OrbSounds();
  private readonly orb: number;
  private readonly fields = new FieldSounds();
  private readonly shield: number;
  private readonly generator: number;
  private readonly peopleLoop = (id: number, owner: number, key: number, x: number, y: number, z: number, level: number, on: boolean, flat: boolean): void => this.loop(id, owner, key, x, y, z, level, on, flat);
  private readonly shieldLoop = (id: number, key: number, x: number, y: number, z: number, level: number, on: boolean): void => this.loop(id, this.shield, key, x, y, z, level, on, false);
  /** How the ambience is heard (ambience.ts). */
  private worldOwner = -1;
  private readonly worldLoop = (id: number, key: number, level: number, on: boolean): void => this.loop(id, this.worldOwner, key, 0, 0, 0, level, on, true);
  private readonly worldOnce = (key: number): void => this.hear(this.worldOwner, key, -1, 0, 0, 0, 0, 1, true);
  private readonly ambientOut: AmbienceOut = {
    spot: (key, x, y, z, level) => this.hear(this.worldOwner, key, -1, x, y, z, 0, level, false),
    emit: (id, key, x, y, z, level) => this.loop(id, this.worldOwner, key, x, y, z, level, true, false),
    want: (key, metres) => this.ahead(this.worldOwner, key, metres),
  };
  /** What late files add to be heard each frame (SoundProducer). */
  readonly producers: SoundProducer[] = [];
  private readonly ownerOf = (id: string): number => this.resolver.owner(id);
  private readonly asked: { sound: number; x: number; y: number; z: number; untilMs: number }[] = [];
  private lastMs = -1;
  private firstMs = -1;
  /** Whether the asset library has nothing coming, as the app sets it each frame; without one, nothing is. */
  assetsIdle = true;
  private early = true;
  /** The start set: the interface, the player's own body but its voice, the shared steps and the shared splashes. */
  private readonly startSet: number[] = [];
  private pinnedSex = "";
  private yaw = NaN;
  private pitch = NaN;
  private readonly emit = (sound: number, kind: number, weight: number, entity: number, x: number, y: number, z: number, lift: number, level: number, rate: number, delay: number): void => {
    this.push({ sound, key: -1, owner: -1, kind, weight, entity, x, y, z, lift, level, rate, delay, flags: 0 });
  };
  private readonly want = (sound: number, metres: number): void => this.library.want(sound, this.library.sounds[sound]!.range / Math.max(1, metres));
  /** Wants what `owner` makes for `key` before it is heard, once nothing else waits for the network; from afar, least urgently. */
  private readonly ahead = (owner: number, key: number, metres = Infinity): void => {
    const s = this.early ? -1 : this.resolver.peek(owner, key);
    if (s >= 0) this.want(s, metres);
  };
  private readonly locate = (entity: number, out: number[]): boolean => {
    const b = this.creatures.bodies.get(entity) ?? this.bodies.walkers.get(entity);
    if (!b) return false;
    out[0] = b.x;
    out[1] = b.y;
    out[2] = b.z;
    return true;
  };
  /** Hears occasion `key` of `owner` (bodies.ts Hear). */
  readonly hear = (owner: number, key: number, entity: number, x: number, y: number, z: number, lift: number, level: number, flat: boolean, delay = 0, rate = 1): void => {
    const s = this.resolver.find(owner, key);
    if (s < 0) {
      this.note(key, owner, -1, HEARD_MISSING);
      return;
    }
    const cue = KEYS[key]!.cue;
    if (!flat) this.want(s, Math.hypot(x - this.ear.x, y - this.ear.y, z - this.ear.z));
    else this.library.want(s, 10);
    this.push({ sound: s, key, owner, kind: KIND_NAMES.indexOf(cue.kind), weight: KIND_WEIGHT[cue.kind], entity, x, y, z, lift, level, rate: rate * this.resolver.rate(owner, key), delay, flags: flat || cue.space === "ear" ? FLAT : 0 });
  };

  /**
   * `animOf` gives what a kind of creature plays, as it is drawn. `decoder` decodes away from the frame: in the browser,
   * client/sound's worker.
   */
  constructor(manifest: Pick<Manifest, "sounds" | "ambience">, port: AssetPort | null, reg: Registry, animOf: (kind: number) => CreatureAnim | null, decoder: SoundDecoder = new InlineDecoder(), sheets: readonly DetailSheet[] = []) {
    this.library = new SoundLibrary(manifest, port, decoder);
    // A vehicle falls back to its family's sounds (a helicopter's, a boat's) before the shared car's, whoever asks first.
    this.resolver = new Resolver(this.library.index, (id) => {
      const kind = reg.index.get(id);
      const d = kind !== undefined && reg.vehicle[kind] ? reg.defs[kind] : null;
      return d ? vehicleFamilies(id, "aliases" in d ? (d.aliases ?? []) : []) : [];
    });
    this.creatures = new CreatureSounds(reg, this.library, this.resolver, animOf, sheets);
    this.actions = new ActionSounds(reg, (id) => this.resolver.owner(id));
    this.build = new BuildSounds(reg, (id) => this.resolver.owner(id));
    this.props = new PropSounds(reg, (id) => this.resolver.owner(id));
    this.vehicles = new VehicleSounds(reg, (id) => this.resolver.owner(id));
    this.splashes = new SplashSounds(reg, (id) => this.resolver.owner(id));
    this.people = new PeopleSounds(reg, (id) => this.resolver.owner(id));
    this.ui = this.resolver.owner("core:ui");
    this.worldOwner = this.resolver.owner("core:world");
    this.world = new WorldSounds(manifest.ambience ?? null, reg.ids);
    this.helicopter = this.resolver.owner("core:helicopter");
    this.capsule = this.resolver.owner("core:supply_capsule");
    this.orb = this.resolver.owner("core:orb");
    this.shield = this.resolver.owner("core:tek_shield");
    this.generator = this.resolver.owner("core:tek_generator");
    const survivor = reg.defs.find((d) => d?.type === "species" && (d as { class?: string }).class === "survivor");
    this.survivor = this.resolver.owner(survivor?.id ?? "core:survivor");
    this.isSurvivor = (kind) => (reg.defs[kind] as { class?: string } | null)?.class === "survivor" && reg.defs[kind]?.type === "species";
    this.isVehicle = (kind) => reg.vehicle[kind] !== undefined && reg.vehicle[kind] !== null;
    this.isPerson = (kind) => (reg.defs[kind] as { class?: string } | null)?.class === "civilian" && reg.defs[kind]?.type === "species";
    // Held so that they are never late, with the voice of the player's own sex (pinVoice); the suit's and glider's long loops load when first heard.
    const own = `${this.resolver.owners[this.survivor]}/sound/`;
    const late = [`${own}voice/`, `${own}suit/`, `${own}glider/`];
    for (let s = 0; s < this.library.sounds.length; s++) {
      const id = this.library.sounds[s]!.id;
      if (!late.some((l) => id.startsWith(l)) && (id.startsWith("core:ui/") || id.startsWith(own) || id.startsWith("core:surface/sound/step/") || SPLASH_SOUNDS.some((w) => id.startsWith(w)))) this.startSet.push(s);
    }
  }

  /** The water hits to hear (client/core/water-hits.ts), read from the first frame after they are handed over. */
  get waterHits(): WaterHitRing | null { return this.splashes.hits; }
  set waterHits(ring: WaterHitRing | null) { this.splashes.hits = ring; }

  /** Holds the voice of the player's own sex once it is known. */
  private pinVoice(female: boolean): void {
    const sex = female ? "female" : "male";
    if (sex === this.pinnedSex) return;
    this.pinnedSex = sex;
    const voice = `${this.resolver.owners[this.survivor]}/sound/voice/${sex}/`;
    for (let s = 0; s < this.library.sounds.length; s++) if (this.library.sounds[s]!.id.startsWith(voice)) this.library.pin(s);
  }

  /** Copies what the session queued since the last frame, before the hit marks, tracers and the scene take it; `tamed` the handles of new tames. */
  absorb(events: Parameters<ActionSounds["absorb"]>[0], fired: Parameters<ActionSounds["absorb"]>[1], tamed: readonly number[], blows: Parameters<PeopleSounds["absorb"]>[2] = []): void {
    this.actions.absorb(events, fired, tamed.length);
    for (const t of tamed) this.creatures.tamed(handleIndex(t));
    this.people.absorb(events, fired, blows);
    this.tamedNow += tamed.length;
    for (const e of events) {
      if (e.kind === EVENT_HIT && e.zone === ZONE_NONE && !e.kill && e.struck) this.build.struck(e.struck, e.x, e.y, e.z, e.damage);
      else if (e.kind === EVENT_HIT && e.kill && !e.struck && this.kills.length < KILLS_KEPT * 3) this.kills.push(e.x, e.y, e.z);
      else if (e.kind === EVENT_HORN) this.vehicles.honk(handleIndex(e.id));
    }
  }

  /** One frame: what everything did is heard by `ear` at `volumes`, and the device is told in one packet. */
  frame(sink: SoundSink, nowMs: number, remote: RemoteSample, hf: Heightfield, ear: Listener, volumes: Volumes, view: SoundView | null = null, corpses?: readonly Corpse[]): void {
    const p = this.packet;
    p.clear();
    const dt = this.lastMs < 0 ? 0 : Math.min(0.25, (nowMs - this.lastMs) / 1000);
    this.lastMs = nowMs;
    if (this.firstMs < 0) this.firstMs = nowMs;
    const lib = this.library;
    if (this.early && (this.assetsIdle || nowMs - this.firstMs >= AHEAD_MS)) {
      this.early = false;
      for (const s of this.startSet) lib.pin(s);
    }
    lib.begin(nowMs, p);
    // What was heard between frames (a click) is wanted again: begin forgets the last frame's wants.
    for (const e of this.pending) lib.want(e.sound, 10);
    this.mixer.expire(nowMs);
    this.ear.x = ear.x;
    this.ear.y = ear.y;
    this.ear.z = ear.z;
    p.turned = ear.yaw !== this.yaw || ear.pitch !== this.pitch;
    this.yaw = ear.yaw;
    this.pitch = ear.pitch;
    earAxes(ear.yaw, ear.pitch, p.ear);
    const buses = this.busLevels;
    buses[0] = volumes.effects;
    buses[1] = volumes.ambience;
    buses[2] = volumes.music;
    buses[3] = volumes.interface;
    buses[4] = volumes.radio ?? volumes.music;
    // The radio is heard only while its volume is up, and the score makes way for one played where the listener sits.
    p.radio = this.radio ? this.hearRadio(view, remote, nowMs, !this.early && sink.running && volumes.master > 0 && buses[4] > 0) : null;
    if (p.radio?.inside && p.radio.station !== 0) buses[2] *= RADIO_DUCK;
    p.mix(volumes.master, buses);
    // What was heard since the last frame (the interface hears between frames) is kept until it is played below.
    for (const l of this.loops.values()) l.target = 0;
    this.creatures.floor = this.bodies.floor = view?.floor ?? null;
    this.creatures.update(remote, hf, ear.x, ear.y, ear.z, this.emit, this.want, corpses);
    this.vehicles.update(remote, hf, ear.x, ear.y, ear.z, view?.vehicle ?? -1, this.hear, (id, owner, key, x, y, z, level, on, flat, fadeMs) => this.loop(id, owner, key, x, y, z, level, on, flat, fadeMs), this.ahead, view?.drive ?? null);
    if (view) {
      if (!this.early) this.pinVoice(view.own.female);
      if (view.own.alive) this.actions.ahead(view.own, this.ui, this.survivor, this.ahead);
      this.bodies.update(dt, remote, hf, ear.x, ear.y, ear.z, view.ownId, view.body, view.own.female, this.survivor, this.isSurvivor, this.hear, this.isPerson);
      this.suit.update(remote, ear.x, ear.y, ear.z, view.ownId, view.suit ?? null, view.supply?.tick ?? view.own.tick, this.survivor, this.isSurvivor, this.hear, (id, key, x, y, z, level, on, flat) => this.loop(id, flat && key === SUIT_AIR ? this.resolver.owner("core:world") : this.survivor, key, x, y, z, level, on, flat));
      this.actions.update(remote, ear.x, ear.y, ear.z, view.own, view.ownId, this.ui, this.survivor, this.isSurvivor, this.hear, (id, owner, key, level, on) => this.loop(id, owner, key, 0, 0, 0, level, on, true), this.airLoop);
      if (this.actions.respawned && view.body && view.bedAt) this.build.bed(view.bedAt(view.body.x, view.body.y, view.body.z));
      this.build.open(view.own.open ?? 0);
      const st = view.station;
      this.build.station(st?.kind ?? 0, st?.x ?? 0, st?.y ?? 0, st?.z ?? 0, st?.at ?? false);
      this.world.update(nowMs, hf, ear.x, ear.y, ear.z, view.hour, view.trees, this.worldLoop, this.worldOnce, view.turned ?? false, view.body && view.body.glide !== 0 ? Math.hypot(view.body.vx, view.body.vy, view.body.vz) : 0, view.map ?? null, this.ambientOut);
      this.people.update(nowMs, remote, ear.x, ear.y, ear.z, view, this.world.night, this.survivor, this.isSurvivor, this.hear, this.peopleLoop);
    }
    this.splashes.update(ear.x, ear.y, ear.z, this.hear);
    if (view?.airSupport) this.airSounds.update(view.airSupport, this.helicopter, this.capsule, this.hear, this.airLoop, ear);
    if (view?.supply) this.supply.update(view.supply.list, view.supply.tick, TICK_RATE, ear.x, ear.y, ear.z, this.capsule, this.hear, (id, key, x, y, z, level, on) => this.loop(id, this.capsule, key, x, y, z, level, on, false));
    this.orbs.update(view?.orbs, ear.x, ear.y, ear.z, (id, key, x, y, z, level, on) => this.loop(id, this.orb, key, x, y, z, level, on, false));
    generatorSound(view?.generator, ear.x, ear.y, ear.z, this.generator, this.airLoop);
    this.fields.update(view?.fields, ear.x, ear.y, ear.z, this.shield, this.hear, this.shieldLoop);
    for (let i = 0; i < this.producers.length; i++) this.producers[i]!.update(this.ear, this.ownerOf, this.hear, this.airLoop);
    WIELD.hearing?.update(this.ear, this.ownerOf, this.hear, this.airLoop);
    this.actions.nowMs = nowMs;
    this.build.update(ear.x, ear.y, ear.z, this.hear, (id, owner, key, x, y, z, on) => this.loop(1000 + id, owner < 0 ? this.ui : owner, key, x, y, z, 1, on, false), view?.lit ?? null);
    this.props.update(remote, ear.x, ear.y, ear.z, this.hear, this.airLoop);
    for (const a of this.asked) {
      lib.want(a.sound, Infinity);
      if (lib.ready(a.sound)) this.push({ sound: a.sound, key: -1, owner: -1, kind: KIND_VOCAL, weight: 2, entity: -1, x: a.x, y: a.y, z: a.z, lift: 0, level: 1, rate: 1, delay: 0, flags: 0 });
    }
    for (let k = this.asked.length - 1; k >= 0; k--) if (lib.ready(this.asked[k]!.sound) || this.asked[k]!.untilMs < nowMs) this.asked.splice(k, 1);
    // Nothing starts before the device plays, or it would all play at once when it did.
    const running = sink.running && volumes.master > 0;
    for (const e of this.pending) {
      const heard = running ? this.start(e, nowMs) : HEARD_DROPPED;
      if (e.key >= 0) this.note(e.key, e.owner, e.sound, heard);
    }
    this.pending.length = 0;
    this.crowd.clear();
    this.uiHeard.clear();
    this.fade(dt, running, nowMs);
    // Music that would not be heard (muted, or its volume at nothing) is not streamed, and its director waits.
    p.music = this.music && view && !this.early && volumes.master > 0 && volumes.music > 0 ? this.music.update(nowMs, this.hearing(view, hf, ear, nowMs, remote)) : null;
    this.mixer.follow(p, this.ear, this.locate);
    lib.end(p);
    sink.apply(p);
  }

  /**
   * Keeps a looping sound `id` playing while it is asked for each frame with `on`, fading in to `level`; one not asked
   * for, or asked for with `on` false, fades out and stops. `fadeMs` is how long its fades take, for one that must be quick.
   * `rate` times its own is the rate it plays at, and one that plays glides to a new one.
   */
  loop(id: number, owner: number, key: number, x: number, y: number, z: number, level: number, on: boolean, flat: boolean, fadeMs = FADE_MS, rate = 1): void {
    let l = this.loops.get(id);
    if (!on) {
      if (l) l.target = 0;
      return;
    }
    const s = this.resolver.peek(owner, key);
    if (s < 0) return;
    const d = flat ? 0 : Math.hypot(x - this.ear.x, y - this.ear.y, z - this.ear.z);
    // Past its range it is not heard, so it is not held either.
    if (d >= this.library.sounds[s]!.range) {
      if (l) l.target = 0;
      return;
    }
    this.library.want(s, flat ? 5 : this.library.sounds[s]!.range / Math.max(1, d));
    if (!l || l.sound !== s) {
      if (l && l.serial !== 0) this.mixer.end(l.serial, this.packet);
      this.loops.set(id, (l = { owner, key, sound: s, serial: 0, level: 0, target: level, x, y, z, flat, fade: fadeMs, rate, bent: rate }));
    }
    l.target = Math.max(0.001, level);
    l.rate = rate;
    l.x = x;
    l.y = y;
    l.z = z;
  }

  private fade(dt: number, running: boolean, nowMs: number): void {
    for (const [id, l] of this.loops) {
      const step = (dt * 1000) / l.fade;
      l.level += Math.max(-step, Math.min(step, l.target - l.level));
      if (l.serial === 0 && l.target > 0 && running && this.library.ready(l.sound)) {
        const sound = this.library.sounds[l.sound]!;
        const take = this.library.first[l.sound]! + this.rng.int(this.library.takes(l.sound));
        const kind = KIND_NAMES.indexOf(KEYS[l.key]!.cue.kind);
        l.serial = this.mixer.play(this.packet, this.ear, nowMs, l.sound, take, this.library.seconds[take]!, sound.range, kind, 1, -1, l.x, l.y, l.z, 0, Math.max(0.001, l.level), this.resolver.rate(l.owner, l.key) * l.rate, 0, LOOP | (l.flat ? FLAT : 0));
        l.bent = l.rate;
        if (l.serial !== 0) this.library.played(l.sound);
      } else if (l.serial !== 0) {
        this.library.played(l.sound);
        if (!this.mixer.gain(l.serial, l.level, l)) l.serial = 0;
        // A change of rate under a hundredth is not heard.
        else if (Math.abs(l.rate - l.bent) > 0.01 * l.bent) this.packet.bends.push(l.serial, this.resolver.rate(l.owner, l.key) * (l.bent = l.rate));
      }
      if (l.target === 0 && l.level <= 0.001) {
        if (l.serial !== 0) this.mixer.end(l.serial, this.packet);
        this.loops.delete(id);
      }
    }
  }

  /**
   * Stops every voice and every loop at once: the world is gone, as when the session closes. The volume falls silent with
   * them, so the world's sounds rise from silence when it comes back.
   */
  hush(sink: SoundSink): void {
    if (this.loops.size === 0 && this.mixer.playing === 0 && !this.radio?.plan.song) return;
    const p = this.packet;
    p.clear();
    this.mixer.silence(p);
    p.fallSilent();
    this.loops.clear();
    this.pending.length = 0;
    // The radio's song lets its stream go with the rest.
    if (this.radio) {
      this.radio.plan.song = this.radio.plan.line = "";
      p.radio = this.radio.plan;
      this.radioSerial = 0;
    }
    sink.apply(p);
  }

  /** Starts the radio on the stations of stations.json and the songs and jingles songs.json lists; the lines are core:onair's. */
  setRadio(data: RadioData, songs: readonly { id: string; seconds: number }[]): void {
    const lib = this.library;
    const seconds = new Map(songs.map((s) => [s.id, s.seconds]));
    const lines = new Map<string, readonly number[] | null>();
    const index = (this.radioLines = new Map());
    const catalog: RadioCatalog = {
      song: (track) => seconds.get(track) ?? 0,
      line: (slot) => {
        let takes = lines.get(slot);
        if (takes === undefined) {
          const s = lib.index.get(`${ONAIR}/sound/${slot}`);
          if (s !== undefined) index.set(slot, s);
          const row = s === undefined ? undefined : lib.sounds[s]!;
          lines.set(slot, (takes = row && row.takes.length > 0 ? row.takes.map((t) => t.samples / row.rate) : null));
        }
        return takes;
      },
    };
    this.radio = new RadioPlayer(data, catalog);
  }

  private readonly radioSources: RadioSource[] = [];
  /** A line's slot to its sound, filled as the schedule asks of the catalog, so a frame builds no key. */
  private radioLines = new Map<string, number>();
  private readonly radioAt = { x: 0, y: 0, z: 0 };
  private radioView: RadioView | null = null;
  private readonly radioHour = (seconds: number): number => (this.radioView ? hourOfDay(seconds * TICK_RATE, this.radioView.dayOffset, this.radioView.scales) : 12);
  /** The line voice playing, the play of the schedule it is, and whether it is heard at the ear. */
  private radioSerial = 0;
  private radioItem = -1;
  private radioFlat = false;

  /** The radio this frame: the station of the vehicle the listener is in or the radio held, else the nearest playing. */
  private hearRadio(view: SoundView | null, remote: RemoteSample, nowMs: number, heard: boolean): RadioPlan {
    const radio = this.radio!;
    const rv = (this.radioView = view?.radio ?? null);
    const sources = this.radioSources;
    let n = 0;
    if (rv && heard && view) {
      const tuned = remote.radio;
      for (let i = 0; i < remote.count; i++) {
        const station = tuned[i]!;
        if (station === 0) continue;
        const id = remote.id[i]!;
        const s = (sources[n] ??= { station: 0, x: 0, y: 0, z: 0, inside: false, held: false });
        s.station = station;
        s.x = remote.x[i]!;
        s.y = remote.y[i]! + 1;
        s.z = remote.z[i]!;
        s.inside = id === view.vehicle || id === view.ownId;
        s.held = !this.isVehicle(remote.kind[i]!);
        n++;
      }
      // The player's own body is not in the view: its radio in hand is told apart.
      if (view.ownRadio) {
        const s = (sources[n++] ??= { station: 0, x: 0, y: 0, z: 0, inside: false, held: false });
        s.station = view.ownRadio;
        s.x = this.ear.x;
        s.y = this.ear.y;
        s.z = this.ear.z;
        s.inside = s.held = true;
      }
    }
    sources.length = n;
    const s = rv ? rv.tick / TICK_RATE : 0;
    const key = rv ? rv.dayOffset * 64 + rv.scales.cycle * 8 + rv.scales.day * 2 + rv.scales.night : 0;
    const plan = radio.update(s, sources, this.ear, rv?.city ?? "", this.radioHour, key);
    // The lines to come are held before they are due, each up to the take it will play.
    const lib = this.library;
    for (const slot of plan.soon) {
      const sound = this.radioLines.get(slot);
      if (sound === undefined) continue;
      lib.want(sound, 20);
      if (slot === plan.line && lib.takes(sound) <= plan.take) lib.grow(sound);
    }
    const line = plan.line === "" ? undefined : this.radioLines.get(plan.line);
    if (this.radioSerial !== 0 && (line === undefined || plan.lineItem !== this.radioItem || plan.flat !== this.radioFlat)) {
      this.mixer.end(this.radioSerial, this.packet);
      this.radioSerial = 0;
    }
    if (line !== undefined && plan.lineItem !== this.radioItem) {
      this.radioItem = plan.lineItem;
      this.radioFlat = plan.flat;
      if (heard && plan.lineInto < LINE_LATE && lib.takes(line) > plan.take) {
        const buffer = lib.first[line]! + plan.take;
        const dull = plan.phone ? PHONE_HZ : plan.flat ? TOP_HZ : plan.low;
        this.radioSerial = this.mixer.play(this.packet, this.ear, nowMs, line, buffer, lib.seconds[buffer]!, plan.range, KIND_RADIO, 2, -1, plan.wx, plan.wy, plan.wz, 0, plan.level, 1, 0, plan.flat ? FLAT : 0, dull);
        if (this.radioSerial !== 0) lib.played(line);
      }
    } else if (this.radioSerial !== 0) {
      lib.played(line!);
      const at = this.radioAt;
      at.x = plan.wx;
      at.y = plan.wy;
      at.z = plan.wz;
      if (!this.mixer.gain(this.radioSerial, plan.level, at)) this.radioSerial = 0;
    }
    return plan;
  }

  /** Starts the music director on the tracks the build lists. */
  setMusic(tracks: readonly MusicTrack[]): void {
    this.music = new MusicDirector(tracks, new Rng(23));
  }

  /** What the player is going through, for the music, from what the producers saw this frame; and the stingers it asks. */
  private hearing(view: SoundView, hf: Heightfield, ear: Listener, nowMs: number, remote: RemoteSample): MusicState {
    const m = this.musicState;
    const w = this.world;
    const own = view.own;
    m.alive = own.alive;
    m.menu = view.menu ?? false;
    m.place = w.under ? "under" : w.openSea ? "sea" : paved(hf, ear.x, ear.z) ? "ruins" : (["beach", "jungle", "grass"] as const)[w.biome] ?? "grass";
    m.night = w.night;
    // The city as the ambience last surveyed it, taken once it has held a while, so that its edge does not flicker.
    const city = w.ambience ? w.ambience.facts[F_CITY] === 1 : m.place === "ruins";
    if (city === m.city) this.cityAtMs = nowMs;
    else if (nowMs - this.cityAtMs >= CITY_HOLD_MS) {
      m.city = city;
      this.cityAtMs = nowMs;
    }
    m.travel = this.travel(view, nowMs);
    if (nowMs - this.builtAtMs >= 1000) {
      this.builtAtMs = nowMs;
      const b = this.builtNear;
      b.own = b.tek = 0;
      view.built?.(ear.x, ear.z, BUILT_NEAR, b);
      let orb = false;
      for (const o of view.orbs ?? []) if (Math.hypot(o.x - ear.x, o.z - ear.z) < o.radius + ORB_NEAR) orb = true;
      m.home = b.own >= BASE_PIECES;
      m.tek = b.tek > 0 || orb;
    }
    // Threats: hunting creatures but the player's own, others' weapons on the player, and turrets on it.
    const c = this.creatures;
    c.team = view.team ?? 0;
    c.riding = view.vehicle ?? -1;
    let aimed = 0, firing = 0;
    if (own.alive) {
      this.armed.update(remote, view.ownId, view.team ?? 0, own.x, own.y, own.z, this.isBody);
      aimed = this.armed.aiming;
      firing = this.armed.firing;
      for (const p of this.producers) {
        aimed += p.threat?.aimed ?? 0;
        firing += p.threat?.firing ?? 0;
      }
    }
    m.hunters = c.hunters + aimed;
    m.chasers = c.chasers + firing;
    m.apex = c.apex;
    m.sinceHurt = (nowMs - this.actions.hurtAtMs) / 1000;
    m.sinceFight = (nowMs - this.actions.fightAtMs) / 1000;
    const v = own.vitals;
    m.health = v ? v.at(V_HEALTH, own.tick) / (v.max[V_HEALTH] || 1) : 1;
    this.stingers(view, remote, nowMs);
    return m;
  }

  /** How the player travels: a ride on the ground once it moves, one in the air at once, and on foot a while aloft. */
  private travel(view: SoundView, nowMs: number): Travel {
    const r = view.ride;
    if (r) {
      this.aloftMs = -1;
      if (r.way === "air") return "flight";
      if (r.way === "beast") return "";
      const t = r.way === "board" ? "skate" : "drive";
      return this.musicState.travel === t || r.speed >= RIDE_MOVING ? t : "";
    }
    const s = view.suit;
    const aloft = !!s && view.own.alive && !s.grounded && !s.seat && s.mode !== MODE_SWIM && (s.glide !== 0 || (s.jetGear & JET_CUIRASS) !== 0);
    if (!aloft) this.aloftMs = -1;
    else if (this.aloftMs < 0) this.aloftMs = nowMs;
    return aloft && nowMs - this.aloftMs >= ALOFT_MS ? "flight" : "";
  }

  /**
   * The stingers what happened since the last frame asks: a tame, a kill of a player or a big creature, a supply drop
   * called near or freight ordered, and what the producers ask (an event's notice, an ion strike). What happened while
   * the music was not heard asks none.
   */
  private stingers(view: SoundView, remote: RemoteSample, nowMs: number): void {
    const music = this.music!;
    const fresh = nowMs - this.heardMs < STALE_MS && view.own.alive;
    this.heardMs = nowMs;
    const order = view.airSupport?.order ?? 0;
    if (fresh) {
      if (this.tamedNow > 0) music.sting("sting_tame", nowMs);
      if (this.felled(remote, view.ownId)) music.sting("sting_kill", nowMs);
      if (this.supply.called < SUPPLY_NEAR || (order !== 0 && this.airOrder === 0)) music.sting("sting_supply", nowMs);
      for (const p of this.producers) if (p.sting) music.sting(p.sting, nowMs);
    }
    for (const p of this.producers) if (p.sting) p.sting = "";
    this.tamedNow = 0;
    this.kills.length = 0;
    this.supply.called = Infinity;
    this.airOrder = order;
  }

  /** Whether a killing blow of the player's felled another player or a big creature: the body nearest where it landed. */
  private felled(remote: RemoteSample, ownId: number): boolean {
    const k = this.kills;
    for (let j = 0; j < k.length; j += 3) {
      let best = -1;
      let bd = KILL_NEAR;
      for (let i = 0; i < remote.count; i++) {
        const d = Math.hypot(remote.x[i]! - k[j]!, remote.z[i]! - k[j + 2]!), up = k[j + 1]! - remote.y[i]!;
        if (remote.id[i] !== ownId && d < bd && up > -1 && up < KILL_NEAR) {
          best = i;
          bd = d;
        }
      }
      if (best < 0) continue;
      const kind = remote.kind[best]!;
      if (this.isSurvivor(kind) || this.creatures.big(kind, remote.id[best]!)) return true;
    }
    return false;
  }

  /** Plays a sound at (x, y, z) as soon as it is held, or not at all if that takes more than five seconds. */
  ask(sound: number, x: number, y: number, z: number, nowMs: number): void {
    this.asked.push({ sound, x, y, z, untilMs: nowMs + 5000 });
  }

  /** Hears an occasion of the interface: a click, a panel, a craft. Never placed, and each cue at most once a frame. */
  hearUi(key: number): void {
    if (this.uiHeard.has(key)) return;
    this.uiHeard.add(key);
    this.hear(this.ui, key, -1, 0, 0, 0, 0, 1, true);
  }

  /** The interface's cues heard since the last frame. */
  private readonly uiHeard = new Set<number>();

  private push(e: Pending): void {
    // Each body has a voice of its own: two raptors calling together are two raptors, not one twice.
    if (e.entity >= 0) e.rate *= semitones(voiceOf(e.entity) * (e.kind === KIND_VOCAL ? VOICE_SPREAD : VOICE_SPREAD / 3));
    this.pending.push(e);
    this.crowd.set(e.sound, (this.crowd.get(e.sound) ?? 0) + 1);
  }

  private note(key: number, owner: number, sound: number, heard: number): void {
    this.log.push({ key, owner, sound, heard });
    if (this.log.length > LOG_LINES) this.log.shift();
  }

  private start(e: Pending, nowMs: number): number {
    const lib = this.library;
    const held = lib.takes(e.sound);
    if (held === 0) return HEARD_WAITING;
    const sound = lib.sounds[e.sound]!;
    // A crowd is not a chorus: of one sound, only a few start together.
    const recent = (this.started.get(e.sound) ?? []).filter((ms) => nowMs - ms < CROWD_MS);
    if (recent.length >= (e.kind === KIND_STEP ? CROWD_STEP_STARTS : CROWD_STARTS)) return HEARD_DROPPED;
    // A take neither playing now nor among the last two, of those held and made by `from` if it has any.
    const all = Array.from({ length: held }, (_, k) => k);
    const takes = all.filter((k) => this.from === "" || sound.takes[k]!.from === this.from);
    const pool = takes.length > 0 ? takes : all;
    const first = lib.first[e.sound]!;
    const last = this.lastTakes.get(e.sound) ?? [];
    const free = pool.filter((k) => !this.mixer.playingTake(first + k));
    const unheld = this.from !== "" && takes.length === 0 && sound.takes.some((t) => t.from === this.from);
    // No take plays twice at once, and no other maker's stands in for `from`'s, while the sound has more to hold.
    if ((free.length === 0 || unheld) && held < sound.takes.length) {
      lib.grow(e.sound);
      return HEARD_WAITING;
    }
    let others = free.filter((k) => !last.includes(k));
    if (others.length === 0) others = pool.filter((k) => k !== last[0]);
    if (others.length === 0) others = pool;
    const take = others[this.rng.int(others.length)]!;
    this.lastTakes.set(e.sound, [take, last[0] ?? -1]);
    const buffer = first + take;
    const rate = e.rate * semitones(sound.vary * this.rng.range(-1, 1));
    const level = e.level * 10 ** (this.rng.range(-LEVEL_JITTER, LEVEL_JITTER) / 20);
    const delay = e.delay + spread(this.rng, this.crowd.get(e.sound) ?? 1);
    const serial = this.mixer.play(this.packet, this.ear, nowMs, e.sound, buffer, lib.seconds[buffer]!, sound.range, e.kind, e.weight, e.entity, e.x, e.y, e.z, e.lift, level, rate, delay, e.flags);
    if (serial === 0) return HEARD_DROPPED;
    recent.push(nowMs);
    this.started.set(e.sound, recent);
    lib.played(e.sound);
    lib.grow(e.sound);
    return HEARD_PLAYED;
  }

  /** The sounds in a line, for a developer's eye. */
  line(): string {
    const m = this.mixer;
    let missing = 0;
    for (const n of this.resolver.missed) missing += n > 0 ? 1 : 0;
    return `${this.library.line()}, ${m.playing} playing, ${this.loops.size} looping, ${m.stats.started} started, ${m.stats.dropped} dropped, ${m.stats.stolen} taken over, ${missing} cues silent`;
  }

  /** The log in lines, newest first: the console's `sound log`. */
  logLines(): string[] {
    return this.log
      .slice()
      .reverse()
      .map((l) => `${KEYS[l.key]!.key} of ${this.resolver.owners[l.owner] ?? "?"}: ${l.sound >= 0 ? this.library.sounds[l.sound]!.id : "-"} (${HEARD_WORDS[l.heard]})`);
  }
}

/** A body's own voice, from its id: a fixed number from -1 to 1 that stays with it. */
export function voiceOf(entity: number): number {
  let h = (entity + 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 0x80000000 - 1;
}
