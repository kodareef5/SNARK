// Cast's stage: the bodies of the stories players can see. A woken story's people come in from where no player is
// looking (outside every player's ring, the side away from them), walk to the scene and play their scripts (each kind of
// step a verb in server/cast/verbs: go, wait, face, emote, say, queue, serve, wait for each other), answer players by their reaction tables (step aside, wave back,
// say something, run), and leave toward where no one is, going from the world only once no player can see them. A body
// no player is near sleeps in the creature systems; the stage walks it itself then, in a straight line at its pace,
// since nobody is there to see it. Rules only, a few bodies a tick: never a model call here.

import { beatOf, END, JOINED, leavesOf, PET_REACTIONS, WILD_REACTIONS, type Material, type Order, type PinAt, PASSED, stanceOf, startOf, stepsOf, traitsFit, WATCHED, type Archetype, type Catalogue, type Next, type Outcome, type Response, type Role, type Roll, type Scene, type SceneIf, type Signal, type SpotTag, type Stance, type Step, type Stimulus, type Target, type Traits, type Way } from "../../shared/cast/catalogue.ts";
import { Queue } from "../../shared/cast/queue.ts";
import type { Character, Part, Story } from "../../shared/cast/state.ts";
import { Rng } from "../../shared/rng.ts";
import { COMPACT_SIZE, Driver, inCone, navigable, SEA_CRUISE, seaKeys, seaSearch, type CarState, type PassLeg, type Route, type Spot } from "./drive.ts";
import { airGoal, clearFlight, CLEAR_M, cruiseAlt, LAP_POINTS, lapPoint, padAt, padNear, type AirState, type Craft, type Flight, type FlyHow } from "./fly.ts";
import type { CarrierGoal } from "../../shared/autopilot.ts";
import { CAST_BEAST_LEVEL, everyday, RESCUE, type Cast, type Stage } from "./engine.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { gunfight, gunfire, type Foe } from "./gunfire.ts";
import { ADJUSTER, BOUNTY, CastMenace, FEATURED, FEARED, FILMED, HARASS, HURT, KILL, NAMED, REPORTER, REVENGE, ROB, TALKED, WARY } from "./menace.ts";
import { VIEW_M } from "./density.ts";
import { deepen, freshMemory, luckNow, meets, readVar, saw, VARS_MOST } from "./memory.ts";
import { styleOf, type Intent } from "./style.ts";
import { PACE, SPEED, STEP_MOST, TURN, type Body, type Intruder, type StageApi } from "./verbs/api.ts";
import { verbOf } from "./verbs/index.ts";
import { Footways, wayOut } from "./footways.ts";
import type { CastPlayer, CastPoint, CastWorld } from "./world.ts";

export { PACE };

/** People of a role who come in together from one place; a bigger role comes in as several such groups. */
const GROUP = 3;
const LAND_ENTRY_REACH = 1000, CRAFT_ENTRY_REACH = 1600;
/** Metres a player is noticed within, and the closeness that is "near". */
const NOTICE_M = 15, NEAR_M = 3;
/** Seconds between a body's reactions, and between the same reaction to the same player. */
const REACT_GAP = 4, REACT_AGAIN = 25;
/** Radians a player's look may be off a body and still be a stare, and the seconds it takes. */
const STARE_RAD = 0.2, STARE_S = 2;
const WAVES = new Set(["wave", "wave_big", "beckon", "salute", "thumbs_up"]);
/** Seconds a fight lasts at most, and metres a player gets away to end it: a scene's fight breaks off, never hounds. */
const FIGHT_MOST = 25, FIGHT_AWAY = 40;
/** Metres from where it gets out that a driver parks, and about it that it looks for a free place at the kerb. */
const PARK_M = 25, KERB_M = 14;
// A road driver has time to back out and replan several times before giving up.
const STALL_M = 3, STALL_S = 15, PEDAL_S = 2;
/** Metres between two cars stopped in line, and the metres a second under which a car is standing. */
const SPOT_GAP = 1.5, STANDING = 0.5;
/** Metres a goal moves before its parking spot is chosen again; metres a second a quarry is never seen to go past. */
const SPOT_MOVED_M = 3, QUARRY_MOST = 80;
/** The goal each spot was chosen for. */
const spotFor = new WeakMap<Spot, { x: number; z: number }>();
/** Metres a parked car keeps from the kerb; the most points of road about a goal it tries; how far along and across a
 * road it looks from one. */
const KERB_GAP = 0.3, KERB_TRIES = 4, ALONG_M = 12, ACROSS_M = 8;
/** Metres from whoever gave an order that its driver is let go. */
const ERRAND_M = 500;
/** A boat's route search: new cells one slice looks at, new cells all searches may look at in one tick, seconds before a failed
 * search is tried again, and metres a target may move and still count as the same target. */
const ROUTE_SLICE = 500, ROUTE_LOOKS = 2000, ROUTE_AGAIN_S = 10, ROUTE_SAME_M = 12;
/** Metres an officer of the stage's comes from when called. */
const COP_M = 140;
/** Trouble as people take it: how far off each kind is noticed, and as what. A runner's panic is trouble to those within
 * a few strides of it, so a crowd stampedes. */
/** `beast`: a wild hunter going for one of the stage's people. */
export type IncidentKind = "fight" | "death" | "gunshot" | "explosion" | "panic" | "beast";
const REACH: Record<IncidentKind, number> = { fight: 25, death: 40, gunshot: 60, explosion: 90, panic: 12, beast: 30 };
const SEEN_AS: Record<IncidentKind, Stimulus> = { fight: "fight", death: "fight", gunshot: "gunshot", explosion: "gunshot", panic: "danger", beast: "danger" };
/** Metres within which a body with a gun in hand still uses its fists. */
const FIST_M = 1.6;
/** Lines said about one incident at most, all told: a few cries, not a chorus. */
const CRIES = 3;
/** Metres people run from trouble before they head off out of sight, and stand back to watch it. */
const FLEE_M = 35, WATCH_M = 18;
/** Nears, stares and bumps by one player on one story within HARASS_S seconds that make it harassment. */
const HARASS_N = 3, HARASS_S = 30;
/** Seconds between the menace one person's pest adds. */
const PEST_S = 60;
/** Metres from a story's people a player comes within to be about it, and goes beyond to have left it. */
const CAME_M = 25, LEFT_M = 60;
/** Beats one signal may move a story through at once: a loop of beats that never waits stops there. */
const MOVES_MOST = 8;
/** How much luck leans a roll: a good branch's weight times this to the power of the player's luck, a bad one's divided. */
const LEAN = 1.5;
/** Metres about a person a pin's landmark, creature or loot is looked for within, and nearer than which it is no news. */
const FIND_M = 200, FIND_NEAR_M = 12;
/** Metres a player known as a menace is "near" within, against everyone's NEAR_M: people step aside sooner. */
const WARY_NEAR_M = 8;
/** Seconds one playing dead lies at least, and the player must look away for before it gets up; metres off it the
 * player is gone. */
const DOWN_S = 4, AWAY_S = 3, DOWN_GONE_M = 20;
/** Metres a person runs to an officer from at most, and the stage looks for witnesses of a death within. */
const COP_RUN_M = 200, WITNESS_M = 40;
/** Metres from a story's place the people about it may be taken into it from. */
const TAKE_M = 60;
/** A body's day: the stories it plays at least and at most, and the seconds it stays out at least and at most. */
const DAY_STORIES: [number, number] = [3, 8], DAY_S: [number, number] = [1800, 3600];
/** Metres within which people of two sides take each other in, seconds before the same two do again, and the chance two
 * hostile ones meeting play their clash. */
const SIDE_M = 14, SIDE_AGAIN_S = 90, CLASH_CHANCE = 0.25;
/** Seconds an animal heels by its owner, and an owner's command holds unless it says; metres it keeps from whom it heels
 * or follows by order. */
const HEEL_S = 12, HEEL_M = 2.5;
/** Metres a step aimed at the nearest wild creature looks within. */
const WILD_M = 40;
/** How much a feeding warms an animal to the one who fed it, and how warm it must be to let that one past its guard. */
const FED_STANCE = 0.35, FRIEND_STANCE = 0.3;
/** The scene a call for a friend plays: a friend for anyone, two of its gang for a gang member. */
export const FRIEND = "cast:friend_comes";
const BACKUP: Record<string, string> = { "cast:gang_red": "cast:backup_red", "cast:gang_teal": "cast:backup_teal" };

/** What the stage keeps of a story's players while it runs: who came about it, their recent nears, whether `left` was raised. */
interface Marks {
  came: Set<string>;
  pokes: Map<string, { t: number; pid: number }[]>;
  left: boolean;
  /** Survivors who sat down in one of its vehicles. */
  aboard: Set<string>;
}

interface Incident {
  id: number;
  x: number;
  z: number;
  kind: IncidentKind;
  /** The survivor who caused it, if one did. */
  by: string | null;
  /** The story whose own fight it is: its people do not take fright at it. */
  story: string | null;
  /** The record pid of what caused it when that is no survivor (a hunter, one of the stage's own), else -1. */
  from: number;
  t: number;
  /** Lines said about it, shared with the screams it spreads: one allowance for the whole of one disturbance. */
  cry: { n: number };
}

/** What the stage asks of the bodies in the world. The server's is server/cast/host.ts; a body is known by its pid. */
export interface CastBodies {
  /** A new body for a person at (x, z) facing yaw, or for an animal (an archetype of another species) of a level; its
   * pid, or -1 if there is no room there. */
  spawn(c: Character, a: Archetype, x: number, z: number, yaw: number, level?: number): number;
  remove(pid: number): void;
  alive(pid: number): boolean;
  at(pid: number): { x: number; y: number; z: number } | null;
  /** The creature systems step it (a player is near); otherwise the stage moves it. */
  awake(pid: number): boolean;
  /** Puts a sleeping body at (x, z), on the ground. */
  place(pid: number, x: number, z: number): void;
  goTo(pid: number, x: number, z: number, pace: number): void;
  arrived(pid: number, r: number): boolean;
  face(pid: number, x: number, z: number): void;
  emote(pid: number, id: string): boolean;
  stopEmote(pid: number): void;
  say(pid: number, name: string, text: string): void;
  /** A vehicle of a species at (x, z) facing yaw, nobody's; its pid, or -1. */
  spawnCar(kind: string, x: number, z: number, yaw: number): number;
  removeCar(car: number): void;
  /** A survivor's claim releases a parked car from the stage without removing it. */
  parkedCar?(car: number): "claimed" | "keep" | "hidden";
  /** Where a seat's door is: the driver's unless the passenger's is asked for. */
  door(car: number, seat?: "driver" | "passenger"): { x: number; z: number } | null;
  /** Begins getting in at the wheel, or beside it; false if it cannot. */
  board(pid: number, car: number, seat?: "driver" | "passenger"): boolean;
  seated(pid: number): boolean;
  /** Whether its getting in or out is still under way; a refused one is not. */
  boarding?(pid: number): boolean;
  alight(pid: number): boolean;
  car(car: number): CarState | null;
  drive(car: number, moveX: number, moveZ: number, handbrake: boolean): void;
  /** The survivors sitting in a vehicle, by name. */
  aboard?(car: number): string[];
  /** Takes an item it carries into its hand, or puts away what it holds (null). */
  hold(pid: number, item: string | null): void;
  /** Makes items in its bag (a weapon ready on its hotbar): a scene's props. */
  equip?(pid: number, items: Readonly<Record<string, number>>): void;
  /** Goes for a body (one of the stage's, by pid) or a survivor (by name), as a creature hunts. */
  attack(pid: number, target: { pid: number } | { player: string }): boolean;
  /** Stops a fight. */
  calm(pid: number): void;
  fighting(pid: number): boolean;
  /** Firing a held gun at a target. */
  gun?: CastGun;
  /** Working a node of the world: a tree, a rock, a bush. */
  node?: CastNode;
  /** Sailing a boat. */
  boat?: CastBoat;
  /** Flying an aircraft. */
  air?: CastAir;
  /**
   * A body in a tek suit flown by the server's trained flyer (server/flight.ts) to land on what is uppermost at (x, z):
   * "flying" on the way, "landed" once down there (and its legs its own again), null with no suit to fly or asleep.
   */
  suitFly?(pid: number, x: number, z: number): "flying" | "landed" | null;
  /** Riding a creature. */
  mount?: CastMount;
  /** Giving, taking and carrying items. */
  bag?: CastBag;
  /** A worker's carrying, handing over, picking up and trading from its own stock. */
  carry?: CastCarry;
  /** Hunting wild creatures and butchering them. */
  wild?: CastWild;
  /** What an animal of a creature role does that a person does not. */
  beast?: CastBeasts;
}

/** An animal of a creature role as the stage meets it (server/behavior.ts minds it, server/creatures.ts cues it). */
export interface CastBeasts {
  /** Its own call: the client plays its species' roar, or its sound where it has no such move. */
  sound(pid: number): void;
  /** The nearest awake creature within r metres of (x, z) that is none of the stage's: a wild one, or with `tames` a
   * survivor's; its pid, or -1. */
  near(x: number, z: number, r: number, tames: boolean): number;
}

/** What an admin's cheat asks of a driver of the stage's (server/commands/castdrive.ts): it chases or runs from the
 * survivor who gave it, parks at a spot, or drives to a point. */
export interface Errand {
  by: string;
  intent: Intent;
  to?: { x: number; z: number };
  spot?: Spot;
}

/** The gun in a body's hand (server/cast/gunfire.ts runs a gunfight with it). */
export interface CastGun {
  /** Rounds loaded and carried for it and seconds between its shots; null when it holds no gun. */
  held(pid: number): { loaded: number; carried: number; interval: number } | null;
  /** Loads it from what it carries; the seconds that takes. */
  reload(pid: number): number;
  /** Fires a round at (x, y, z), its aim off by yaw and pitch degrees; false if none was loaded. */
  fire(pid: number, x: number, y: number, z: number, yaw: number, pitch: number): boolean;
  /** Nothing of the world stands between its eye and (x, y, z). */
  sees(pid: number, x: number, y: number, z: number): boolean;
  /** Where to aim at a foe (a body's chest, or a metre over a place) and how fast it moves; null once it is down or gone. */
  mark(foe: Foe): { x: number; y: number; z: number; speed: number } | null;
}

/** Who a body gives to or follows: one of the stage's bodies (by pid) or a survivor (by name). */
export type Someone = { pid: number } | { player: string };

/** The world's trees, rocks and bushes as a worker meets them (server/harvest.ts). */
export interface CastNode {
  /** The nearest standing node of a material within r metres that `skip` passes over: its key, where it stands, and how
   * far out its trunk is. */
  nearest(x: number, z: number, r: number, material: Material, skip?: (key: number) => boolean): { key: number; x: number; z: number; r: number } | null;
  /** Takes into its hand the best tool it carries for a material; whether it holds one now. */
  grip(pid: number, material: Material): boolean;
  /** One swing at a node it stands by, gathered into its bag; false when the node is used up, gone or out of reach. */
  strike(pid: number, key: number): boolean;
  standing(key: number): boolean;
}
/** A boat as its skipper meets it: the car's own drive moves it (Urban.drive), so it needs only this beside a car's. */
export interface CastBoat {
  /** Dry ground a few metres off either side of the hull, a step or two up from its deck (a quay, a dock, a shore):
   * where its skipper steps ashore; null at sea. */
  ashore(car: number): { x: number; z: number } | null;
}

/** A helicopter as its pilot meets it (server/urban.ts's pilots, shared/autopilot.ts's autopilot). */
export interface CastAir {
  /** Where it is and how it moves; null once it is gone. */
  state(car: number): AirState | null;
  /** Its pilot makes for this goal each tick from now on, till another is given; null takes the pilot's hands off. */
  steer(car: number, goal: CarrierGoal | null): void;
  /** The height of the highest thing at (x, z): the ground, a roof, a deck. */
  top(x: number, z: number): number;
}
/**
 * Riding an animal of a creature role (server/riding.ts). While a body sits on one, its goTo, place, face, arrived,
 * awake, attack, calm and fighting are the animal's: what walks it walks the animal under it, which carries it on its seat.
 */
export interface CastMount {
  /** Whether it stands near enough to an animal to get on it. */
  reaches(pid: number, mount: number): boolean;
  /** Begins getting on an animal (one of the stage's, by pid) that stands within reach, saddling it first from what the
   * rider or the animal carries if it wears none; false if it cannot. */
  seat(pid: number, mount: number): boolean;
  /** The pid of the animal it sits on now, not getting on or off; -1 for none. */
  on(pid: number): number;
  /** Whether its getting on or off an animal is under way. */
  boarding(pid: number): boolean;
  /** Begins getting off; false if it cannot. */
  alight(pid: number): boolean;
}

/** What a body carries, through the items' ledger: what it hands over or drops is moved, never made. */
export interface CastBag {
  /** What it carries by item, not what it wears, and the item in its hand among them (or null). */
  carried(pid: number): { items: Record<string, number>; held: string | null };
  /** Hands `n` of an item it carries to a survivor, all or none; how many went. */
  hand(pid: number, player: string, item: string, n: number): number;
  /** Drops what it carries of these items, whole, in a bag at its feet; how many went. */
  drop(pid: number, items: readonly string[]): number;
}

/** A worker's items going between it, other bodies, survivors and the ground (server/items.ts), moved, never made. */
export interface CastCarry {
  count(pid: number, item: string): number;
  /** Takes an item it carries into its hand, onto its belt first if it must; whether it holds it now. */
  ready(pid: number, item: string): boolean;
  /** Gives n of an item from its bag to another's, all or nothing. */
  give(pid: number, to: Someone, item: string, n: number): boolean;
  /** Lets n of an item fall at its feet in a bag. */
  drop(pid: number, item: string, n: number): boolean;
  /** The nearest bag lying within r metres, holding the item if one is named. */
  lying(x: number, z: number, r: number, item?: string): { pid: number; x: number; z: number } | null;
  /** Takes what a lying bag holds (only the item, if named) into its own; how many it took. */
  pickUp(pid: number, bag: number, item?: string): number;
  /** The nearest within r metres who holds an item in hand: a survivor or one of the stage's bodies. */
  holder(item: string, x: number, z: number, r: number): Someone | null;
  where(who: Someone): { x: number; z: number } | null;
  /** A trade from its own stock: the player pays `cost` into its bag and gets `gives` out of it, all or nothing. "" when
   * done, else `short:<item>` (the player lacks it), `stock:<item>` (the body does) or `full`. */
  trade(pid: number, player: string, cost: Readonly<Record<string, number>>, gives: Readonly<Record<string, number>>): string;
}

/** Wild creatures as a hunter meets them (server/behavior.ts), and the carcasses it butchers (server/corpses.ts). */
export interface CastWild {
  /** The nearest awake wild creature within r metres, of the kinds if given (any game animal otherwise); -1 for none. */
  near(x: number, z: number, r: number, kinds?: readonly string[]): number;
  /** Where a creature is while it lives; null once it is dead or gone. */
  where(pid: number): { x: number; z: number } | null;
  /** The pid of the body it is hunting or fighting, or -1. */
  targetOf(pid: number): number;
  /** The nearest carcass of a creature within r metres that a body may butcher. */
  carcass(x: number, z: number, r: number): { pid: number; x: number; z: number } | null;
  /** One blow on a carcass, with what it holds, into its bag; false once nothing is left of it. */
  butcher(pid: number, carcass: number): boolean;
}

/** A player as the stage sees it: where it is, where it looks (radians, along (sin, cos)), the emote it plays. */
export interface StagePlayer extends CastPlayer {
  yaw?: number;
  emote?: string;
  /** For trouble no survivor caused (a nameless one): the record pid of what did, to fight back at. */
  pid?: number;
}

export class CastStage implements Stage {
  private readonly cast: Cast;
  private readonly bodies: CastBodies;
  private readonly world: CastWorld;
  private readonly cat: Catalogue;
  private readonly feet = new Footways();
  private readonly declined = new WeakSet<Body>();
  private readonly warnings: { x: number; z: number; until: number }[] = [];
  private readonly byPid = new Map<number, Body>();
  /** Each body by its person's id. */
  private readonly byChar = new Map<string, Body>();
  /** The step's own list of the bodies it walks while some leave: filled anew at each walk. */
  private readonly stepping: Body[] = [];
  /** The bodies of a side free to take in the others about, filled anew each second. */
  private readonly sided: Body[] = [];
  private readonly stories = new Set<Story>();
  private readonly queues = new Map<number, Queue>();
  private readonly synced = new Map<string, Set<string>>();
  /** Where each group of a story's roles comes in, while it is coming in (`story:role/group`). */
  private readonly entries = new Map<string, { x: number; z: number }>();
  private readonly entryTurns = new WeakMap<Part, number>();
  private readonly heard: { speaker: string; x: number; z: number; text: string; t: number }[] = [];
  private readonly incidents: Incident[] = [];
  private nextIncident = 1;
  private readonly marks = new Map<string, Marks>();
  /** Bodies walking in each survivor's view, by name: counted each second, and each walk let through since. */
  private readonly walkers = new Map<string, number>();
  /** Beats being moved through now, against a loop that never waits; and every move made, so a step knows one happened. */
  private depth = 0;
  private moves = 0;
  /** The branch the next roll takes, whatever its weights (the dry run's). */
  forceRoll: string | null = null;
  /** New cells route searches may still look at in tick `routeTick`. */
  private routeTick = -1;
  private routeLooks = 0;
  private readonly rng: Rng;
  /** What every verb is handed: made once, its tick and players set at each step. */
  private readonly api: StageApi;
  /** Counts for the admin page and tests: bodies brought in, sent away, reactions, lines said; and every place a
   * body came into or left the world, with whether a player could see it (a test checks none could). */
  readonly counts = { entered: 0, left: 0, reactions: 0, said: 0, slept: 0, cars: 0, boats: 0, flights: 0, landed: 0, capped: 0, swept: 0, arrived: 0, incidents: 0, fled: 0, watched: 0, cowered: 0, calls: 0, cries: 0, robbed: 0, walkedOn: 0, taken: 0, home: 0, glares: 0, clashes: 0, routes: 0, routeCells: 0, noRoute: 0 };
  /** How often each response was given, for the admin page and tests. */
  readonly answers: Partial<Record<Response, number>> = {};
  /** Each survivor's menace and what the city has heard of it. */
  readonly menace: CastMenace;
  /** An item's name as a player reads it. */
  itemName: (item: string) => string = (item) => item.slice(item.indexOf(":") + 1).replace(/_/g, " ");
  readonly log: { pid: number; what: "in" | "out"; x: number; z: number; seen: boolean; t: number }[] = [];
  /** Keep the log of comings and goings (tests); off in a server. */
  logging = false;
  /** The body whose car is being driven, and the players it sees: so its driver's look needs no function made each turn. */
  private driving: Body | null = null;
  private drivingPlayers: readonly StagePlayer[] = [];
  private readonly aheadOf = (car: CarState): boolean => this.ahead(this.driving!, car, this.drivingPlayers);

  /** Who drives a new body's car: the trained road driver when the host gives one, else the hand driver. */
  roadDriver?: () => Driver;

  constructor(cast: Cast, bodies: CastBodies, seed: number, roadDriver?: () => Driver) {
    this.cast = cast;
    this.roadDriver = roadDriver;
    this.bodies = bodies;
    this.world = cast.world;
    this.cat = cast.cat;
    this.rng = new Rng(seed);
    this.menace = new CastMenace(cast, seed ^ 0x6d656e);
    const api: StageApi = (this.api = {
      tick: 0,
      players: [],
      rng: this.rng,
      world: this.world,
      cast,
      bodies,
      byPid: this.byPid,
      synced: this.synced,
      target: (b, t) => this.target(b, t, api.players),
      walk: (b, pace) => this.walk(b, pace),
      carry: (b, pace) => this.carry(b, pace),
      there: (b, r) => this.there(b, r),
      stand: (b) => this.stand(b),
      hold: (b, seconds) => this.hold(b, api.tick, seconds),
      advance: (b) => this.advance(b, api.tick),
      next: (sc, s, part, from) => this.next(sc, s, part, from),
      speak: (b, key) => this.speak(b, key),
      queueAt: (s) => this.queueAt(s),
      fight: (b, t) => this.fight(b, api.tick, api.players, t),
      foe: (b, t) => this.foe(b, api.tick, api.players, t),
      getIn: (b) => this.getIn(b),
      driveTo: (b, t, then, fast) => this.driveTo(b, api.tick, api.players, t, then, fast),
      flyTo: (b, t, how) => this.flyTo(b, api.tick, api.players, t, how),
      leave: (b, pace) => this.leave(b, api.tick, api.players, pace),
      steps: (s, role) => this.steps(s, role),
      outcome: (b, o) => {
        if (!this.outcome(b.story!, o, b)) this.advance(b, api.tick);
      },
      incident: (x, z, kind, from) => this.incident(x, z, kind, null, null, { n: 0 }, from),
      intruder: (b, x, z, r, tames) => this.intruder(b, x, z, r, tames, api.tick, api.players),
      scare: (o, by) => this.scare(o, by, api.tick),
      engage: (b, foe) => !("x" in foe) && this.engage(b, foe, api.tick),
      command: (b, role, what, t, seconds) => {
        const pets: Body[] = [];
        for (const p of b.story?.parts ?? []) {
          const o = p.role === role && p.pid !== undefined && !p.gone ? this.byPid.get(p.pid) : undefined;
          if (o?.beast) pets.push(o);
        }
        const foe = t !== undefined && pets[0] ? this.foe(pets[0], api.tick, api.players, t) : null;
        return this.command(b, pets, what, foe, seconds, api.tick);
      },
      mounting: (b, animal) => {
        b.mount = animal.pid;
        b.saddled = false;
        b.alighting = false;
        animal.rider = b.pid;
        animal.thrown = false;
        animal.order = null;
      },
      unmount: (b, calm) => this.unmount(b, calm, api.tick),
    });
  }

  get count(): number {
    return this.byPid.size;
  }

  /** Its cars, boats and helicopters in the world: each driver's, and each left behind not yet swept. */
  get vehicles(): number {
    let n = this.orphans.size;
    for (const b of this.byPid.values()) if (b.car >= 0 && !b.passenger) n++;
    return n;
  }

  /** Its vehicles within r metres of a point, or on their way to a story there. */
  vehiclesNear(x: number, z: number, r: number): number {
    let n = 0;
    const near = (car: number, s: Story | null) => {
      const at = this.bodies.car(car);
      if ((at && Math.hypot(at.x - x, at.z - z) < r) || (s && Math.hypot(s.x - x, s.z - z) < r)) n++;
    };
    for (const b of this.byPid.values()) if (b.car >= 0 && !b.passenger) near(b.car, b.story);
    for (const car of this.orphans.keys()) near(car, null);
    return n;
  }
  /** Earliest sweep after a stall. Other abandoned vehicles wait until everyone leaves. */
  private readonly orphans = new Map<number, number>();

  near(x: number, z: number, r: number): number {
    let n = 0;
    for (const b of this.byPid.values()) {
      const at = this.bodies.at(b.pid);
      if (at && Math.hypot(at.x - x, at.z - z) < r) n++;
    }
    return n;
  }

  /** Bodies within r metres: all of them, those the creature systems step, and of those, with drivers at the wheel,
   * the ones walking, driving, running or leaving. */
  census(x: number, z: number, r: number): { heads: number; awake: number; movers: number } {
    let heads = 0, awake = 0, movers = 0;
    const r2 = r * r;
    for (const b of this.byPid.values()) {
      const at = this.bodies.at(b.pid);
      if (!at || (at.x - x) ** 2 + (at.z - z) ** 2 >= r2) continue;
      heads++;
      const up = this.bodies.awake(b.pid);
      if (up) awake++;
      // One at the wheel is not stepped as a body, but its car moves.
      if ((up || (b.car >= 0 && !b.passenger && this.bodies.seated(b.pid))) && this.moving(b)) movers++;
    }
    return { heads, awake, movers };
  }

  /** Bodies within r metres still in a story: not walking off. */
  staying(x: number, z: number, r: number): number {
    let n = 0;
    for (const b of this.byPid.values()) {
      if (!b.story || !b.part || b.part.out || b.fleeing) continue;
      const at = this.bodies.at(b.pid);
      if (at && (at.x - x) ** 2 + (at.z - z) ** 2 < r * r) n++;
    }
    return n;
  }

  where(pid: number): { x: number; z: number } | null {
    return this.byPid.has(pid) ? this.bodies.at(pid) : null;
  }

  /** Whether its step now takes it somewhere: a walk, a drive, running from trouble, or leaving. One held at the
   * walker gate is not. */
  private moving(b: Body): boolean {
    if (b.fleeing) return true;
    if (b.waiting) return false;
    // A reaction holds its step: one that cowers stays put, one that goes to watch walks there.
    if (b.aside > this.world.tick()) return !!b.watching && !this.there(b, 2);
    const st = this.stepOf(b);
    return !st || verbOf(st)?.moves === true;
  }

  has(character: string): boolean {
    return this.byChar.has(character);
  }

  // --- Lives: walking on, people taken from what they do ------------------------------------------------------------

  /** Whether a body is free of trouble and of what it was asked: no reaction, fight, gun, car or tense scene. */
  private easy(b: Body, tick: number): boolean {
    if (!b.story || !b.part || b.part.gone || b.part.out || b.fleeing || b.fleeAfter || b.watching || b.down || b.gun || b.shaken || b.home) return false;
    if (b.aside > tick || b.car >= 0 || b.passenger || b.mount !== undefined || b.rider !== undefined || this.bodies.fighting(b.pid)) return false;
    const sc = this.cast.scenes.get(b.story.scene);
    return !!sc && everyday(sc) && !sc.tags.includes("tense");
  }

  /** Whether a body may be taken from its story now: free of trouble, and alone in its story, on its way off, or passing
   * time among more than its role's fewest. */
  private loose(b: Body, tick: number): boolean {
    const s = b.story!;
    if (!this.easy(b, tick) || (s.phase !== "active" && s.phase !== "leaving")) return false;
    if (s.parts.length === 1 || this.stepOf(b)?.do === "leave") return true;
    const sc = this.cast.scenes.get(s.scene)!;
    if (!sc.idle) return false;
    // A crowd keeps its fewest: what is left of it is still a crowd.
    if (this.liveAt !== tick) (this.live.clear(), (this.liveAt = tick));
    const key = `${s.id}/${b.part!.role}`;
    let n = this.live.get(key);
    if (n === undefined) {
      n = 0;
      for (const p of s.parts) if (p.role === b.part!.role && !p.gone && !p.out) n++;
      this.live.set(key, n);
    }
    return n > (sc.roles.find((r) => r.role === b.part!.role)?.count[0] ?? 1);
  }
  /** Parts still in each story's role, counted once a tick for `loose`. */
  private readonly live = new Map<string, number>();
  private liveAt = -1;

  interruptible(character: string): boolean {
    const b = this.byChar.get(character);
    return !!b && this.loose(b, this.world.tick());
  }

  /** People about a story's place who may be taken into a role of it: free to, of an archetype it lists, and with the
   * leanings and things it wants. Nearest first, `most` at most. */
  takers(_sc: Scene, s: Story, role: Role, most: number, not: ReadonlySet<string>): Character[] {
    if (most <= 0) return [];
    const tick = this.world.tick(), found: { b: Body; d: number }[] = [];
    for (const b of this.byPid.values()) {
      if (b.story === s || not.has(b.c.id) || !role.archetypes.includes(b.c.archetype)) continue;
      const at = this.bodies.at(b.pid);
      const d = at ? Math.hypot(at.x - s.x, at.z - s.z) : Infinity;
      if (!at || d > TAKE_M || !this.loose(b, tick) || this.exposed(b, at) > 0) continue;
      if (role.wants?.traits && !traitsFit(b.c.traits, role.wants.traits)) continue;
      if (role.wants?.carries) {
        const has = this.bodies.bag?.carried(b.pid).items ?? {};
        if (Object.entries(role.wants.carries).some(([item, n]) => (has[item] ?? 0) < n)) continue;
      }
      found.push({ b, d });
    }
    found.sort((a, b) => a.d - b.d);
    const out: Character[] = [];
    for (const { b } of found) {
      if (out.length >= most) break;
      // Each one taken from a crowd counts against what it keeps.
      const key = `${b.story!.id}/${b.part!.role}`, n = this.live.get(key);
      if (n !== undefined && b.story!.parts.length > 1 && this.stepOf(b)?.do !== "leave") {
        if (n <= (this.cast.scenes.get(b.story!.scene)!.roles.find((r) => r.role === b.part!.role)?.count[0] ?? 1)) continue;
        this.live.set(key, n - 1);
      }
      out.push(b.c);
    }
    return out;
  }

  /** The body plays a new part, of another story or the same: its old part is closed as if it had gone, and it begins. */
  private takeOver(b: Body, s: Story, part: Part, tick: number): void {
    if (b.part === part) return;
    this.closePart(b, tick);
    fresh(b, s, part);
    this.equip(b, s, part.role);
    b.c.story = s.id;
    part.pid = b.pid;
    part.since = tick;
    part.step = this.next(this.cast.scenes.get(s.scene)!, s, part, -1);
    this.counts.taken++;
    this.cast.people.haunt(b.c, s.x, s.z);
  }

  /** A body comes into a role: the scene's props for it are made in its bag, and kept count of to burn with it. */
  private equip(b: Body, s: Story, role: string): void {
    const props = this.cast.scenes.get(s.scene)?.props?.[role];
    if (!props || !this.bodies.equip) return;
    this.bodies.equip(b.pid, props);
    b.props ??= {};
    for (const [item, n] of Object.entries(props)) b.props[item] = (b.props[item] ?? 0) + n;
  }

  /** What of a body's bag its scenes gave it, to burn as it dies. */
  propsOf(pid: number): Readonly<Record<string, number>> | null {
    return this.byPid.get(pid)?.props ?? null;
  }

  /** Its part is over as `gone` ends one, but the body stays in the world. */
  private closePart(b: Body, tick: number): void {
    for (const q of this.queues.values()) q.leave(b.c.id);
    this.bodies.stopEmote(b.pid);
    if (b.c.story === b.storyId) delete b.c.story;
    const s = b.story, part = b.part;
    if (part) {
      part.gone = true;
      delete part.pid;
    }
    if (!s || !part) return;
    if (s.parts.every((p) => p.gone)) this.cast.finish(s, tick);
    else this.checkDone(s);
  }

  /**
   * Its part is over: by its routine it walks on to its next scene near, the same body in a new story, unless the views
   * about it hold more than they ask (or it is in none), its day is long, it is shaken, or its routine sends it home.
   * Whether it did; a body sent home is so for good.
   */
  private walkOn(b: Body, tick: number, players: readonly StagePlayer[]): boolean {
    if (b.home || b.shaken || b.fleeing || b.screamed || b.car >= 0 || b.passenger || b.down || b.watching || b.mount !== undefined || b.rider !== undefined) return false;
    const at = this.bodies.at(b.pid);
    if (!at) return false;
    const got = b.played < b.most && tick < b.dayEnd && this.cast.crowded(at.x, at.z) === false ? this.cast.walkOn(b.c, at.x, at.z, tick, players) : null;
    if (!got) {
      b.home = true;
      this.counts.home++;
      return false;
    }
    this.takeOver(b, got.story, got.part, tick);
    b.played++;
    this.counts.walkedOn++;
    return true;
  }

  /**
   * Once a second: people of two sides within a few strides take each other in by their stance: friends nod, the wary
   * glare, and the hostile glare or now and then play their side's clash there (two crews on one corner).
   */
  private sides(tick: number, players: readonly StagePlayer[]): void {
    const fs = this.sided;
    fs.length = 0;
    for (const b of this.byPid.values()) if (this.cast.people.archetype(b.c.archetype)?.faction && this.easy(b, tick)) fs.push(b);
    for (let i = 0; i < fs.length; i++) {
      const a = fs[i]!, pa = this.bodies.at(a.pid), fa = this.cast.people.archetype(a.c.archetype)!.faction;
      if (!pa || a.aside > tick) continue;
      for (let j = i + 1; j < fs.length; j++) {
        const o = fs[j]!, po = this.bodies.at(o.pid);
        if (!po || o.aside > tick || Math.hypot(pa.x - po.x, pa.z - po.z) > SIDE_M) continue;
        const fo = this.cast.people.archetype(o.c.archetype)!.faction;
        const stance = stanceOf(this.cat, fa, fo);
        const key = `side:${o.c.id}`;
        if (!stance || tick - (a.reacted.get(key) ?? -Infinity) < SIDE_AGAIN_S * this.world.rate) continue;
        a.reacted.set(key, tick);
        if (stance === "hostile" && this.rng.float() < CLASH_CHANCE) {
          const scene = this.cat.factions?.find((f) => f.id === fa)?.clash ?? this.cat.factions?.find((f) => f.id === fo)?.clash;
          if (scene && this.cast.clash(scene, (pa.x + po.x) / 2, (pa.z + po.z) / 2, tick, players)) {
            this.counts.clashes++;
            break;
          }
        }
        this.takeIn(a, o, stance, tick);
        this.takeIn(o, a, stance, tick);
        break;
      }
    }
    fs.length = 0;
  }

  /** One of a side takes in another's: a nod for a friend, a stare for the wary, a hard look and a word for the hostile. */
  private takeIn(b: Body, o: Body, stance: Stance, tick: number): void {
    const at = this.bodies.at(o.pid);
    if (!at) return;
    this.stand(b);
    this.bodies.face(b.pid, at.x, at.z);
    const cop = this.cast.people.archetype(b.c.archetype)?.faction === this.copSide();
    this.bodies.emote(b.pid, stance === "friendly" ? "nod" : cop ? "watching_you" : stance === "hostile" ? "cross_arms" : "stare");
    if (stance === "hostile" && this.rng.float() < 0.5) this.speak(b, "warn");
    b.aside = tick + Math.round((stance === "friendly" ? 1.5 : 3 + this.rng.float() * 2) * this.world.rate);
    b.lastReact = tick;
    this.counts.glares++;
  }

  /** The side the police are on: the one that guards everyone. */
  private copSide(): string | undefined {
    return this.cat.factions?.find((f) => f.guards)?.id;
  }

  /** A survivor wronged one of the stage's people: its menace rises, and its standing with the person's side falls. */
  private harm(b: Body, player: string, by: number, x: number, z: number): void {
    this.menace.add(player, by, x, z);
    this.menace.regard(player, this.cast.people.archetype(b.c.archetype)?.faction, -by);
  }

  *people(): Iterable<string> {
    for (const b of this.byPid.values()) yield b.c.id;
  }

  /** The pids of the bodies in the world now. */
  pids(): Iterable<number> {
    return this.byPid.keys();
  }

  /** The story a body came in for, or null for none of the stage's. */
  storyOf(pid: number): string | null {
    return this.byPid.get(pid)?.storyId ?? null;
  }

  /** Bodies in the world now, with whose they are, for the admin page. */
  list(): { pid: number; character: string; story: string | null; step: string }[] {
    return [...this.byPid.values()].map((b) => ({ pid: b.pid, character: b.c.id, story: b.story?.id ?? null, step: b.errand ? `${b.errand.intent} for ${b.errand.by}` : b.story && b.part ? (this.stepOf(b)?.do ?? "") : "leaving" }));
  }

  /** A driver's pid, its car's, its order and its driving (its style, quarry and spot): the drivers admins put. */
  errands(): { pid: number; car: number; errand: Errand; drive: Driver }[] {
    const out = [];
    for (const b of this.byPid.values()) if (b.errand) out.push({ pid: b.pid, car: b.car, errand: b.errand, drive: b.drive });
    return out;
  }

  /** The driving of one of its bodies, for tests and the admin's look. */
  driverOf(pid: number): Driver | null {
    return this.byPid.get(pid)?.drive ?? null;
  }

  /**
   * A driver put by an admin's cheat: a new person of an archetype in a new car of a kind, at the first of `at` (a place
   * and a heading) both fit, getting in at its wheel, then doing as ordered. It is the stage's like any other, kept while
   * whoever gave the errand is within ERRAND_M, and leaves as anyone does after. Its pid, or why not.
   */
  errand(o: Errand, kind: string, archetype: string, at: readonly { x: number; z: number; yaw: number }[], traits?: Partial<Traits>): number | string {
    const a = this.cast.people.archetype(archetype);
    if (!a) return `no archetype ${archetype}`;
    const tick = this.world.tick();
    const c = this.cast.people.mint(archetype, this.cast.spots.regionAt(at[0]?.x ?? 0, at[0]?.z ?? 0), this.rng.int(0x7fffffff), tick);
    Object.assign(c.traits, traits);
    for (const p of at) {
      const car = this.bodies.spawnCar(kind, p.x, p.z, p.yaw);
      if (car < 0) continue;
      const door = this.bodies.door(car);
      const pid = door ? this.bodies.spawn(c, a, door.x, door.z, p.yaw) : -1;
      if (pid < 0) {
        this.bodies.removeCar(car);
        continue;
      }
      this.bodies.board(pid, car);
      const b = body(pid, c, car, p.x, p.z, tick, this.world.rate, this.driverFor(car));
      b.errand = o;
      this.byPid.set(pid, b);
      this.byChar.set(c.id, b);
      b.drive.spot = o.spot ?? null;
      this.intend(b, o.intent);
      this.counts.entered++;
      this.counts.cars++;
      return pid;
    }
    this.cast.people.byId.delete(c.id);
    return `no room for a ${kind} and its driver there`;
  }

  /** Takes the drivers an admin put (all of them without a name) from the world at once; how many. */
  stopOrders(by: string | null): number {
    const tick = this.world.tick();
    let n = 0;
    for (const b of [...this.byPid.values()]) {
      if (!b.errand || (by !== null && b.errand.by !== by)) continue;
      this.gone(b, tick);
      n++;
    }
    return n;
  }

  /** A body's person and what it is doing now, for the console's `cast who`; null for a body that is none of Cast's. */
  doing(pid: number): { pid: number; c: Character; story: Story | null; role: string; choices: Record<string, string>; step: string } | null {
    const b = this.byPid.get(pid);
    if (!b) return null;
    const step = b.errand ? `${b.errand.intent} for ${b.errand.by}` : b.down ? "playing dead" : b.watching ? "watching trouble" : b.fleeing || b.fleeAfter ? "running from trouble" : !b.story ? "leaving" : b.part?.out ? "leaving" : stepWords(this.stepOf(b)) || "waiting for what comes next";
    return { pid, c: b.c, story: b.story, role: b.part?.role ?? "", choices: { ...b.story?.choices, ...b.part?.choices }, step };
  }

  // --- Talk (server/cast/talk.ts) ----------------------------------------------------------------------------------

  /** A body a player may talk to: its person, story and role, and whether it is too taken up to (running, watching
   * trouble, fighting, in a car or getting into one). One who stands by its boat or helicopter talks. Null for a body
   * that is none of Cast's. */
  talkable(pid: number): { c: Character; story: Story | null; role: string; busy: boolean } | null {
    const b = this.byPid.get(pid);
    if (!b || !this.bodies.alive(pid)) return null;
    const aboard = b.car >= 0 && (b.craft === undefined || b.craft === "car" || this.bodies.seated(pid) || b.boarding);
    const busy = b.fleeing || b.fleeAfter !== null || b.watching !== null || b.down !== null || aboard || this.bodies.fighting(pid);
    return { c: b.c, story: b.story, role: b.part && !b.part.out ? b.part.role : "", busy };
  }

  /** A player spoke to it in the talk panel, as a word in local chat would: it is someone now and remembers the player,
   * and its story hears `talked`. */
  talkedTo(pid: number, player: string): void {
    const b = this.byPid.get(pid);
    if (!b) return;
    const tick = this.world.tick();
    this.cast.people.met(b.c, player, 0.05, `${player} spoke to me`, tick);
    b.reacted.set(`${player}:talk`, tick);
    // A word with one of a side's people goes a little way with the side, once a person.
    if (!b.reacted.has(`${player}:regard`)) {
      b.reacted.set(`${player}:regard`, tick);
      this.menace.regard(player, this.cast.people.archetype(b.c.archetype)?.faction, TALKED);
    }
    const s = b.story;
    if (!s) return;
    if (!s.engaged.includes(player)) s.engaged.push(player);
    s.importance = Math.min(1, s.importance + 0.1);
    this.cast.engaged(s);
    this.signal(s, "talked", player);
  }

  /** Holds it where it stands, facing (x, z), for `seconds`: its step waits, as for a reaction. */
  holdFor(pid: number, x: number, z: number, seconds: number): void {
    const b = this.byPid.get(pid);
    if (!b) return;
    const tick = this.world.tick();
    if (b.aside <= tick) this.stand(b);
    this.bodies.face(pid, x, z);
    b.aside = tick + Math.round(seconds * this.world.rate);
    b.lastReact = tick;
  }

  /** Lets it go on with its step a moment from now. */
  letGo(pid: number): void {
    const b = this.byPid.get(pid);
    if (b && b.aside > 0) b.aside = Math.min(b.aside, this.world.tick() + this.world.rate);
  }

  /** How many of an item a body has to sell; Infinity where bodies cannot carry (the tests' points). */
  stock(pid: number, item: string): number {
    const bag = this.bodies.carry;
    return !bag ? Infinity : this.byPid.has(pid) ? bag.count(pid, item) : 0;
  }

  /** A trade from a body's own stock (CastCarry.trade); null where bodies cannot carry. */
  stockTrade(pid: number, player: string, cost: Readonly<Record<string, number>>, gives: Readonly<Record<string, number>>): string | null {
    const bag = this.bodies.carry;
    return !bag ? null : this.byPid.has(pid) ? bag.trade(pid, player, cost, gives) : "stock:";
  }

  bodyAt(pid: number): { x: number; z: number } | null {
    return this.byPid.has(pid) ? this.bodies.at(pid) : null;
  }

  gesture(pid: number, emote: string): void {
    if (this.byPid.has(pid)) this.bodies.emote(pid, emote);
  }

  /** Says words out loud, as its own. */
  sayOut(pid: number, text: string): void {
    const b = this.byPid.get(pid);
    if (!b || !text) return;
    this.bodies.say(pid, b.c.name, text);
    this.counts.said++;
  }

  /** A line of a kind for it: the planner's own for its story, else one of its archetype's, its scene's or `more`, its
   * story's slots put in. */
  lineFor(pid: number, key: string, more: readonly string[] = []): string {
    const b = this.byPid.get(pid);
    if (!b) return "";
    const a = this.cast.people.archetype(b.c.archetype);
    const sc = b.story ? this.cast.scenes.get(b.story.scene) : undefined;
    const own = b.story?.slots[`line.${key}`];
    if (own) return fill(own, b.story!.slots);
    const pool = [...(a?.lines[key] ?? []), ...(sc?.lines?.[key] ?? []), ...more];
    return fill(pool[this.rng.int(pool.length)] ?? "", b.story?.slots);
  }

  /** The menace people about a body know of a player, its own grudge among it; 0 for a body none of Cast's. */
  knownTo(pid: number, player: string): number {
    const b = this.byPid.get(pid), at = b ? this.bodies.at(pid) : null;
    return b && at ? this.menace.known(player, at.x, at.z, b.c.relations[player]?.stance) : 0;
  }

  /** The side a body is on, by name, and its standing of a player; null for a body of no side. */
  sideOf(pid: number, player: string): { name: string; standing: number } | null {
    const b = this.byPid.get(pid), f = b ? this.cast.people.archetype(b.c.archetype)?.faction : undefined;
    const side = f ? this.cat.factions?.find((x) => x.id === f) : undefined;
    return side ? { name: side.name, standing: this.menace.standing(player, f) } : null;
  }

  /** Gives a talk's outcome to `player`, where the body stands; the player leads its story now. */
  giveFor(pid: number, o: Outcome, player: string): string | undefined {
    const b = this.byPid.get(pid);
    if (!b) return;
    if (b.story) b.story.lead = player;
    if (o.do === "pin" && o.at === "safe_landmark") {
      const at = this.bodies.at(b.pid);
      if (at) return this.directions(o, at, player);
    }
    this.outcome(b.story, o, b, player);
  }

  private readonly refusedEntries = new Map<string, number>();

  /** Check the prospective roles before the director marks the scene seen or promises its opening rewards. */
  admits(story: Story, parts: Part[], players: readonly CastPlayer[]): boolean {
    if (!this.world.exposure || this.world.defended?.(story, CRAFT_ENTRY_REACH) === false) return true;
    const sc = this.cast.scenes.get(story.scene)!, tick = this.world.tick();
    const preview = { ...story, parts };
    if (sc.beats) preview.beat = startOf(sc);
    const ahead = story.asked?.ahead && !this.world.seen(story.x, story.z);
    const entries = new Map<string, { x: number; z: number }>();
    const waiting = new Set<string>();
    for (const [k, part] of parts.entries()) {
      if (this.byChar.has(part.character)) continue;
      const c = this.cast.people.byId.get(part.character)!;
      const species = this.cast.people.archetype(c.archetype)!.species;
      const { level, craft, group, room } = this.entryRole(sc, preview, c, part);
      if (this.world.defended?.(story, craft === "boat" || craft === "air" ? CRAFT_ENTRY_REACH : LAND_ENTRY_REACH) === false) continue;
      const party = [{ species, level: level ?? 1 }];
      let guarded = false;
      const clear = (x: number, z: number) => {
        if (this.world.exposure!({ x, z }, undefined, party) === 0) return true;
        guarded = true;
        return false;
      };
      const slot = ahead && !craft ? this.slotAt(preview, k) ?? this.about(preview, k) : null;
      if (slot && !this.world.seen(slot.x, slot.z) && clear(slot.x, slot.z)) continue;
      const key = `${story.id}:${group}`;
      const old = entries.get(key);
      if (old && clear(old.x, old.z)) continue;
      const area = `${story.spot}/${group}/${craft ?? room}/${species}/${level ?? 1}`;
      if ((this.refusedEntries.get(area) ?? -1) > tick) {
        this.liveAt = -1;
        return false;
      }
      const at = waiting.has(area) ? null : this.hiddenFor(craft, preview, players, room, this.bearing(group), clear);
      if (at) entries.set(key, at);
      else if (guarded) {
        this.refusedEntries.set(area, tick + this.world.rate);
        if (this.refusedEntries.size > 256) this.refusedEntries.delete(this.refusedEntries.keys().next().value!);
        this.liveAt = -1;
        return false;
      } else {
        // Ordinary visibility and terrain waits keep the stage's retry and leave its first beat intact.
        waiting.add(area);
        part.enterAt = Math.max(part.enterAt ?? tick, tick + this.world.rate);
      }
    }
    for (const [key, at] of entries) this.entries.set(key, at);
    return true;
  }

  private entryRole(sc: Scene, s: Story, c: Character, part: Part) {
    const role = sc.roles.find(r => r.role === part.role);
    const lv = role?.creature?.level ?? CAST_BEAST_LEVEL;
    const level = role?.creature ? lv[0] + new Rng(c.seed).int(lv[1] - lv[0] + 1) : undefined;
    const first = this.steps(s, part.role)[this.next(sc, s, part, -1)]?.do;
    const craft: Craft | null = first === "drive" ? "car" : first === "sail" ? "boat" : first === "fly" ? "air" : null;
    const group = `${part.role}/${Math.floor(s.parts.filter(q => q.role === part.role).indexOf(part) / GROUP)}`;
    const room = craft ? 3 : role?.creature ? 1.2 : 0.35;
    return { role, level, craft, group, room };
  }

  private hiddenFor(craft: Craft | null, at: CastPoint, players: readonly CastPlayer[], room: number, turn: number | undefined, clear: (x: number, z: number) => boolean) {
    if (craft === "boat") return this.hiddenSea(at.x, at.z, players, turn, clear);
    if (craft === "air") return this.hiddenPad(at.x, at.z, players, turn, clear);
    return this.hidden(at.x, at.z, players, room, turn, clear);
  }

  enter(story: Story): void {
    this.stories.add(story);
    // People cast from about the place are in the world already: they leave what they did and go to it.
    const tick = this.world.tick();
    for (const part of story.parts) {
      const b = this.byChar.get(part.character);
      if (b && b.part !== part) this.takeOver(b, story, part, tick);
    }
    const sc = this.cast.scenes.get(story.scene);
    if (sc?.beats) for (const o of beatOf(sc, story.beat)?.then ?? []) this.outcome(story, o, null);
  }

  end(story: Story, home = false): void {
    this.stories.delete(story);
    this.marks.delete(story.id);
    for (const b of this.byPid.values()) {
      if (b.story !== story) continue;
      this.release(b);
      if (home) b.home = true;
    }
    for (const k of [...this.synced.keys()]) if (k.startsWith(`${story.id}:`)) this.synced.delete(k);
    for (const k of [...this.entries.keys()]) if (k.startsWith(`${story.id}:`)) this.entries.delete(k);
  }

  /** A survivor said a line: people near it, or named in it, hear it (a talk stimulus). */
  hear(speaker: string, x: number, z: number, text: string): void {
    this.heard.push({ speaker, x, z, text, t: this.world.tick() });
    if (this.heard.length > 32) this.heard.shift();
  }

  /** Called every tick: brings in the people of woken stories, then works a third of the bodies. */
  step(players: readonly StagePlayer[]): void {
    const tick = this.world.tick();
    this.api.tick = tick;
    this.api.players = players;
    for (const s of this.stories) this.bringIn(s, tick, players);
    this.menace.spread(tick);
    if (tick % this.world.rate === 0) {
      for (const s of this.stories) this.clock(s, tick, players);
      this.sides(tick, players);
      this.sweep(tick);
      this.walkers.clear();
      for (const p of players) this.walkers.set(p.name, this.census(p.x, p.z, VIEW_M).movers);
    }
    const bodies = this.stepping;
    bodies.length = 0;
    for (const b of this.byPid.values()) bodies.push(b);
    for (let k = 0, n = bodies.length; k < n; k++) {
      const b = bodies[k]!;
      if (b.errand) this.track(b, b.errand.by, players);
      if ((b.pid + tick) % TURN !== 0) continue;
      if (!this.bodies.alive(b.pid)) {
        this.died(b, tick);
        continue;
      }
      if (b.stall?.exit !== undefined) {
        this.leaveStalled(b, tick);
        continue;
      }
      if (b.mount !== undefined) this.stillOn(b, tick);
      // A ridden animal's rider answers for it; its own steps wait.
      if (b.rider !== undefined) {
        const r = this.byPid.get(b.rider);
        if (r?.mount === b.pid && this.bodies.alive(r.pid)) continue;
        // Its rider fell dead before the rider's own turn came.
        if (r?.mount === b.pid) this.unmount(r, false, tick);
        b.rider = undefined;
        b.begun = false;
      }
      if (this.avoidTurrets(b, tick)) continue;
      if (b.story && b.part) this.react(b, tick, players);
      if (!b.errand) this.witness(b, tick);
      if (!this.declined.has(b)) this.work(b, tick, players);
      if (this.declined.delete(b)) this.turnBack(b, tick);
    }
    bodies.length = 0;
    const old = tick - 5 * this.world.rate;
    while (this.heard.length && this.heard[0]!.t < old) this.heard.shift();
    while (this.incidents.length && this.incidents[0]!.t < tick - 3 * this.world.rate) this.incidents.shift();
  }

  // --- Coming and going ---------------------------------------------------------------------------------------------

  /** A woken story's people who have no body yet get one, a few a tick, each where no player can see. */
  private bringIn(s: Story, tick: number, players: readonly StagePlayer[]): void {
    let made = 0;
    const sc = this.cast.scenes.get(s.scene)!;
    const now = !!s.asked?.now;
    // Made ahead of a survivor and still out of everyone's sight: its people are stood in place, not walked in.
    const ahead = !now && !!s.asked?.ahead && !this.world.seen(s.x, s.z);
    for (const part of s.parts) {
      if (part.pid !== undefined || part.gone || made >= (now || ahead ? 12 : 4)) continue;
      if (part.enterAt !== undefined && part.enterAt > tick) continue;
      const c = this.cast.people.byId.get(part.character);
      const a = c && this.cast.people.archetype(c.archetype);
      if (!c || !a) {
        part.gone = true;
        continue;
      }
      const k = s.parts.indexOf(part);
      const { role, level, craft, group, room } = this.entryRole(sc, s, c, part);
      const party = [{ species: a.species, level: level ?? 1 }];
      const guarded = !now && this.guarded();
      const clear = (x: number, z: number) => !guarded || this.world.exposure!({ x, z }, undefined, party) === 0;
      let denied = false;
      const entryClear = (x: number, z: number) => {
        if (clear(x, z)) return true;
        denied = true;
        return false;
      };
      if (!clear(s.x, s.z)) {
        this.cast.finish(s, tick, true);
        return;
      }
      let placed = ahead && !craft ? (this.slotAt(s, k) ?? this.about(s, k)) : null;
      if (placed && !entryClear(placed.x, placed.z)) placed = null;
      let at = placed ?? this.entries.get(`${s.id}:${group}`);
      if (at && !entryClear(at.x, at.z)) at = undefined;
      if (!at) {
        const turn = (this.bearing(group) ?? 0) + (this.entryTurns.get(part) ?? 0);
        const found = (now && !craft ? this.about(s, k) : null) ??
          this.hiddenFor(craft, s, players, room, turn, entryClear);
        if (!found) {
          part.enterAt = tick + this.world.rate;
          if (denied && tick - s.since >= 10 * this.world.rate) this.cast.finish(s, tick, true);
          return;
        }
        this.entries.set(`${s.id}:${group}`, (at = found));
      }
      // One that drives, sails or flies comes in its vehicle: the vehicle out of sight, the person at its door, getting in.
      let car = -1;
      if (craft) {
        if (!this.roomForVehicle(s, players)) {
          this.counts.capped++;
          if (tick - s.since > STEP_MOST * this.world.rate) part.gone = true;
          continue;
        }
        const own = sc.roles.find((r) => r.role === part.role)?.vehicles;
        const kinds = own?.length ? own : sc.vehicles?.length ? sc.vehicles : [craft === "boat" ? "core:boat" : craft === "air" ? "core:helicopter" : "core:compact"];
        const yaw = Math.atan2(s.x - at.x, s.z - at.z);
        // Vehicles of one role side by side, each where no player can see it.
        const side = s.parts.filter((q) => q.role === part.role).indexOf(part);
        const gap = craft === "car" ? 7 : 16;
        const cx = at.x + side * gap * Math.cos(yaw), cz = at.z - side * gap * Math.sin(yaw);
        car = this.world.seen(cx, cz) || !entryClear(cx, cz) ? -1 : this.bodies.spawnCar(kinds[this.rng.int(kinds.length)]!, cx, cz, yaw);
        if (car >= 0) {
          const d = this.bodies.door(car);
          if (!d || this.world.seen(d.x, d.z) || !entryClear(d.x, d.z)) {
            this.bodies.removeCar(car);
            car = -1;
          }
        }
        if (car < 0) {
          if (denied || craft === "car") {
            this.entries.delete(`${s.id}:${group}`);
            this.entryTurns.set(part, (this.entryTurns.get(part) ?? 0) + 2.39996);
            if (denied && tick - s.since >= 10 * this.world.rate) return this.cast.finish(s, tick, true);
          }
          if (tick - s.since > STEP_MOST * this.world.rate) part.gone = true;
          // No vehicle could be placed: try again in a second, not on every tick.
          part.enterAt = tick + this.world.rate;
          continue;
        }
        this.counts[craft === "car" ? "cars" : craft === "boat" ? "boats" : "flights"]++;
      }
      const door = car >= 0 ? this.bodies.door(car) : null;
      let x = door ? door.x : placed ? placed.x : at.x + (k % 3) * 0.9, z = door ? door.z : placed ? placed.z : at.z + (Math.floor(k / 3) % 3) * 0.9;
      // Never where a player can see (but for an admin's `now`): that place, else a few metres about.
      const hide = !now || car >= 0;
      if (now && car < 0) ({ x, z } = this.about(s, k) ?? { x, z });
      let pid = (hide && this.world.seen(x, z)) || !entryClear(x, z) ? -1 : this.bodies.spawn(c, a, x, z, Math.atan2(s.x - x, s.z - z), level);
      // No room just there (a bin, a parked car): a few metres about, still out of sight.
      for (let tries = 0; pid < 0 && car < 0 && tries < 4; tries++) {
        const jx = at.x + this.rng.range(-6, 6), jz = at.z + this.rng.range(-6, 6);
        if ((hide && this.world.seen(jx, jz)) || !entryClear(jx, jz)) continue;
        x = jx;
        z = jz;
        pid = this.bodies.spawn(c, a, x, z, Math.atan2(s.x - x, s.z - z), level);
      }
      if (pid < 0) {
        if (denied) {
          this.entries.delete(`${s.id}:${group}`);
          this.entryTurns.set(part, (this.entryTurns.get(part) ?? 0) + 2.39996);
          part.enterAt = tick + this.world.rate;
          if (tick - s.since >= 10 * this.world.rate) {
            if (car >= 0) this.bodies.removeCar(car);
            return this.cast.finish(s, tick, true);
          }
        }
        // Its vehicle is removed again, so the next try waits a second instead of spawning one on every tick.
        if (car >= 0) {
          this.bodies.removeCar(car);
          part.enterAt = tick + this.world.rate;
        }
        if (tick - s.since > STEP_MOST * this.world.rate) part.gone = true;
        continue;
      }
      made++;
      this.entryTurns.delete(part);
      part.pid = pid;
      part.since = tick;
      part.step = this.next(sc, s, part, -1);
      // Stood in place, it is there already: on to what it does there.
      for (let st = this.steps(s, part.role)[part.step]; placed && st?.do === "goto" && (st.to === "place" || st.to === "slot"); st = this.steps(s, part.role)[part.step]) part.step = this.next(sc, s, part, part.step);
      if (car >= 0) this.bodies.board(pid, car);
      const b = body(pid, c, car, x, z, tick, this.world.rate, this.driverFor(car));
      if (craft) b.craft = craft;
      if (role?.creature) b.beast = { tame: role.creature.tame !== false, owner: role.creature.owner ?? null };
      fresh(b, s, part);
      this.equip(b, s, part.role);
      this.byPid.set(pid, b);
      this.byChar.set(c.id, b);
      this.cast.people.haunt(c, s.x, s.z);
      this.counts.entered++;
      if (this.logging) this.log.push({ pid, what: "in", x, z, seen: this.world.seen(x, z), t: tick });
    }
    if (s.phase === "entering" && s.parts.every((p) => p.pid !== undefined || p.gone)) {
      s.phase = "active";
      s.since = tick;
      for (const key of [...this.entries.keys()]) if (key.startsWith(`${s.id}:`)) this.entries.delete(key);
      this.checkDone(s);
    }
  }

  /** Vehicles left without a driver go from the world once nobody sees them and nobody sits in them. */
  private sweep(tick: number): void {
    for (const [car, check] of this.orphans) {
      const at = this.bodies.car(car);
      const parked = check === Infinity ? undefined : this.bodies.parkedCar?.(car);
      if (!at || parked === "claimed") {
        this.orphans.delete(car);
        continue;
      }
      if (parked === "keep") {
        this.orphans.set(car, Math.max(check, tick + 5 * this.world.rate));
        continue;
      }
      if (this.world.seen(at.x, at.z) && (tick < check || parked !== "hidden")) continue;
      if ((this.bodies.aboard?.(car).length ?? 0) > 0) continue;
      if ([...this.byPid.values()].some((o) => o.car === car)) continue;
      this.bodies.removeCar(car);
      this.orphans.delete(car);
      this.counts.swept++;
    }
  }

  /** Whether one more vehicle may come in for a story: within CastMaxBodies, and no survivor about its place already
   * seeing CastVehiclesMost of them. */
  private roomForVehicle(s: Story, players: readonly StagePlayer[]): boolean {
    const set = this.cast.settings;
    if (this.count + this.vehicles >= set.maxBodies) return false;
    const most = set.vehiclesMost;
    for (const p of players) if (Math.hypot(p.x - s.x, p.z - s.z) < VIEW_M && this.vehiclesNear(p.x, p.z, VIEW_M) >= most) return false;
    return true;
  }

  /** The nearest water a boat may come in on from (x, z) that no player can see: outward, away from players first. */
  private hiddenSea(x: number, z: number, players: readonly CastPlayer[], turn?: number, clear?: (x: number, z: number) => boolean): { x: number; z: number } | null {
    const w = this.world;
    return this.outOfSight(x, z, players, turn, (px, pz) => navigable(w, px, pz) && navigable(w, px + 8, pz) && navigable(w, px - 8, pz) && navigable(w, px, pz + 8) && navigable(w, px, pz - 8) && this.unseenAbout(px, pz) && this.clearOfVehicles(px, pz, 20) && (!clear || clear(px, pz)));
  }

  /** Nobody sees a vehicle's length about (x, z): its doors and its far end are out of sight too. */
  private unseenAbout(x: number, z: number, r = 10): boolean {
    const w = this.world;
    return !w.seen(x + r, z) && !w.seen(x - r, z) && !w.seen(x, z + r) && !w.seen(x, z - r);
  }

  /** No vehicle of the stage's within r metres: room for one more to come in. */
  private clearOfVehicles(x: number, z: number, r: number): boolean {
    for (const b of this.byPid.values()) {
      const at = b.car >= 0 && !b.passenger ? this.bodies.car(b.car) : null;
      if (at && Math.hypot(at.x - x, at.z - z) < r) return false;
    }
    return true;
  }

  /** Dry open ground no player can see with room for a helicopter's rotor, clear of the stage's other vehicles. */
  private hiddenPad(x: number, z: number, players: readonly CastPlayer[], turn?: number, clear?: (x: number, z: number) => boolean): { x: number; z: number } | null {
    const w = this.world;
    return this.outOfSight(x, z, players, turn, (px, pz) => w.ground(px, pz) >= 0 && w.water(px, pz) <= 0 && !w.blocked(px, pz, 7) && this.unseenAbout(px, pz) && this.clearOfVehicles(px, pz, 20) && (!clear || clear(px, pz)));
  }

  /** A point of the sky no player can see, for a helicopter on its way out. */
  private hiddenSky(x: number, z: number, players: readonly CastPlayer[]): { x: number; z: number } | null {
    return this.outOfSight(x, z, players, undefined, () => true);
  }

  private outOfSight(x: number, z: number, players: readonly CastPlayer[], turn: number | undefined, ok: (x: number, z: number) => boolean): { x: number; z: number } | null {
    let ax = 0, az = 0;
    for (const p of players) {
      const d = Math.hypot(x - p.x, z - p.z) || 1;
      ax += (x - p.x) / d;
      az += (z - p.z) / d;
    }
    const away = (ax === 0 && az === 0 ? this.rng.float() * Math.PI * 2 : Math.atan2(ax, az)) + (turn ?? 0);
    const w = this.world;
    for (let r = 40; r <= CRAFT_ENTRY_REACH; r += 24) {
      for (let k = 0; k < 12; k++) {
        const a = away + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 6);
        const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
        if (px < 8 || pz < 8 || px > w.sizeX - 8 || pz > w.sizeZ - 8 || w.seen(px, pz) || !ok(px, pz)) continue;
        return { x: px, z: pz };
      }
    }
    return null;
  }

  /** A bearing for a group of a role to come in from: the first from away from players, the rest about the compass. */
  private bearing(group: string): number | undefined {
    const n = Number(group.slice(group.lastIndexOf("/") + 1));
    return n === 0 ? undefined : n * 2.39996;
  }

  /** Where a story's k-th person's `slot` is, if it is free. */
  private slotAt(s: Story, k: number): { x: number; z: number } | null {
    const r = 1.6 * Math.sqrt(k + 1), x = s.x + Math.sin(k * 2.39996) * r, z = s.z + Math.cos(k * 2.39996) * r;
    return this.world.ground(x, z) >= 0 && this.world.water(x, z) <= 0.2 && !this.world.blocked(x, z) ? { x, z } : null;
  }

  /** A free place about a story's own for its k-th person, for one an admin asked to be there at once. */
  private about(s: Story, k: number): { x: number; z: number } | null {
    for (let tries = 0; tries < 6; tries++) {
      const r = 2 + 1.6 * Math.sqrt(k + 1) + tries * 2, a = k * 2.39996 + tries;
      const x = s.x + Math.sin(a) * r, z = s.z + Math.cos(a) * r;
      if (this.world.ground(x, z) >= 0 && this.world.water(x, z) <= 0.2 && !this.world.blocked(x, z)) return { x, z };
    }
    return null;
  }

  /** The nearest dry, open place from (x, z) that no player can see, searched outward, the side away from players
   * first; null if there is none within a kilometre. */
  hidden(x: number, z: number, players: readonly CastPlayer[], room = 0.35, turn?: number, clear?: (x: number, z: number) => boolean): { x: number; z: number } | null {
    let ax = 0, az = 0;
    for (const p of players) {
      const d = Math.hypot(x - p.x, z - p.z) || 1;
      ax += (x - p.x) / d;
      az += (z - p.z) / d;
    }
    const away = (ax === 0 && az === 0 ? this.rng.float() * Math.PI * 2 : Math.atan2(ax, az)) + (turn ?? 0);
    const w = this.world;
    for (let r = 40; r <= LAND_ENTRY_REACH; r += 24) {
      for (let k = 0; k < 12; k++) {
        const a = away + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 6);
        const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
        if (px < 4 || pz < 4 || px > w.sizeX - 4 || pz > w.sizeZ - 4) continue;
        if (w.seen(px, pz) || w.ground(px, pz) < 0 || w.water(px, pz) > 0.2 || w.blocked(px, pz, room) || (clear && !clear(px, pz))) continue;
        return { x: px, z: pz };
      }
    }
    return null;
  }

  /** Its story is over: it walks on to its next scene, or leaves toward where no one is. */
  private release(b: Body): void {
    this.feet.forget(b.pid);
    if (b.story) this.queues.get(b.story.spot)?.leave(b.c.id);
    b.walking = false;
    delete b.footAim;
    b.story = null;
    b.part = null;
    b.order = null;
    b.seek = null;
    b.begun = false;
    b.out = false;
  }

  private gone(b: Body, tick: number): void {
    this.feet.forget(b.pid);
    const at = this.bodies.at(b.pid);
    // One in a seat goes with its vehicle, and is seen where it is seen.
    const by = b.car >= 0 && this.bodies.seated(b.pid) ? (this.bodies.car(b.car) ?? at) : at;
    if (this.logging && by) this.log.push({ pid: b.pid, what: "out", x: by.x, z: by.z, seen: this.world.seen(by.x, by.z), t: tick });
    this.bodies.remove(b.pid);
    this.byPid.delete(b.pid);
    this.byChar.delete(b.c.id);
    // A featured person is where it left until it is cast again, and its last place is one of its haunts.
    if (b.c.tier === "featured" && at) {
      b.c.away = { x: Math.round(at.x), z: Math.round(at.z), t: tick };
      this.cast.people.haunt(b.c, b.px, b.pz);
    }
    if (b.car >= 0 && !b.passenger) {
      // Its passengers go with its car.
      for (const o of [...this.byPid.values()]) if (o.passenger && o.car === b.car) this.gone(o, tick);
      this.bodies.removeCar(b.car);
    }
    // A rider's animal goes with it.
    const animal = b.mount !== undefined ? this.byPid.get(b.mount) : undefined;
    b.mount = undefined;
    if (animal?.rider === b.pid) {
      animal.rider = undefined;
      this.gone(animal, tick);
    }
    if (b.c.story === b.storyId) delete b.c.story;
    for (const q of this.queues.values()) q.leave(b.c.id);
    if (b.part) {
      b.part.gone = true;
      delete b.part.pid;
    }
    this.counts.left++;
    if (b.story && b.story.parts.every((p) => p.gone)) this.cast.finish(b.story, tick);
    // The last of a beat to go may be what makes it done.
    else if (b.story) this.checkDone(b.story);
  }

  /** One of the stage's bodies is dying at (x, z), struck last by a survivor (by name) or not: told before its body goes. */
  fallen(pid: number, killer: string | null, x: number, z: number): void {
    const b = this.byPid.get(pid);
    if (!b) return;
    if (killer && !b.killer) b.killer = killer;
    this.fell.set(pid, { x, z });
  }
  private readonly fell = new Map<number, { x: number; z: number }>();

  /** Whether a survivor fought one who went for it first: this body, or another of its story. */
  private defending(b: Body, player: string): boolean {
    if (b.first.has(player)) return true;
    for (const o of this.byPid.values()) if (o !== b && o.storyId !== null && o.storyId === b.storyId && o.first.has(player)) return true;
    return false;
  }

  /** How much someone's harm counts: more for a featured person, most for a named one. */
  private weight(b: Body): number {
    return b.c.person !== undefined ? NAMED : b.mattered ? FEATURED : 1;
  }

  /**
   * A survivor killed one of the stage's people, not in its own defence: its menace rises by who it was, witnesses
   * remember it, and something comes of it later. A featured person's kin comes back for it; one killed among friends
   * gets a bounty jar on a porch; with no friends about, a reporter who heard of it from those who saw it. A vendor's
   * cart is a claim for the insurers.
   */
  private killed(b: Body, killer: string, x: number, z: number, tick: number): void {
    const weight = this.weight(b);
    this.harm(b, killer, KILL * weight, x, z);
    let witnesses = 0;
    for (const o of this.byPid.values()) {
      const at = o === b ? null : this.bodies.at(o.pid);
      if (!at || Math.hypot(at.x - x, at.z - z) > WITNESS_M) continue;
      witnesses++;
      this.cast.people.met(o.c, killer, -0.3, `saw ${killer} kill ${b.c.name}`, tick);
    }
    const slots = this.menace.slots(b.c.name, "killed");
    if (weight > 1) this.menace.later(killer, REVENGE, slots);
    const friends = !!b.story && b.story.parts.some((p) => p !== b.part && !p.gone);
    if (friends) this.menace.later(killer, BOUNTY, slots);
    else if (witnesses > 0) this.menace.later(killer, REPORTER, slots);
    if (b.c.archetype === "cast:vendor") this.menace.later(killer, ADJUSTER, { ...slots, what: "food cart" });
  }

  /** A survivor wrecked one of the stage's cars: a claim against it. */
  wrecked(player: string, x: number, z: number): void {
    this.menace.add(player, ROB, x, z);
    this.menace.later(player, ADJUSTER, { ...this.menace.slots("", "wrecked"), what: "car" });
  }

  private died(b: Body, tick: number): void {
    this.feet.forget(b.pid);
    b.c.dead = true;
    this.cast.people.remember(b.c, `died at tick ${tick}`, tick, true);
    const where = this.fell.get(b.pid) ?? this.bodies.at(b.pid) ?? (b.story ? { x: b.story.x, z: b.story.z } : null);
    this.fell.delete(b.pid);
    if (b.killer && where && !this.defending(b, b.killer)) this.killed(b, b.killer, where.x, where.z, tick);
    // A rider shot off leaves its animal to its temper; an animal shot from under its rider leaves it on foot.
    if (b.mount !== undefined) this.unmount(b, false, tick);
    const rider = b.rider !== undefined ? this.byPid.get(b.rider) : undefined;
    if (rider?.mount === b.pid) this.unmount(rider, false, tick);
    this.byPid.delete(b.pid);
    this.byChar.delete(b.c.id);
    if (b.c.story === b.storyId) delete b.c.story;
    for (const q of this.queues.values()) q.leave(b.c.id);
    // Its vehicle stays where it is (a helicopter comes down unpowered), till nobody sees it.
    if (b.car >= 0 && !b.passenger) {
      if (b.craft === "air") this.bodies.air?.steer(b.car, null);
      this.orphans.set(b.car, Infinity);
    }
    if (b.part) {
      b.part.gone = true;
      delete b.part.pid;
    }
    if (b.story) {
      const s = b.story;
      s.importance = Math.min(1, s.importance + 0.5);
      s.history.push(`${b.c.name} died`);
      if (b.part) {
        this.signal(s, `died:${b.part.role}`);
        if (b.killer) this.signal(s, `killed:${b.part.role}`, b.killer);
      }
      if (s.parts.every((p) => p.gone)) this.cast.finish(s, tick);
      else this.checkDone(s);
    }
  }

  // --- Scripts ------------------------------------------------------------------------------------------------------

  /** The index of the part's next step after `from` that its own choices, then its story's, allow. */
  private next(sc: Scene, s: Story, part: Part, from: number): number {
    const steps = this.steps(s, part.role);
    for (let i = from + 1; i < steps.length; i++) {
      const w = steps[i]!.when;
      if (!w || Object.entries(w).every(([k, v]) => (part.choices?.[k] ?? s.choices[k]) === v)) return i;
    }
    // A plain script stays on its last step, which leaves; a beat's part is through with it, and waits for the next.
    return sc.beats ? steps.length : steps.length - 1;
  }

  /** A role's steps in the story's beat now: every reading of a script goes through here. */
  private steps(s: Story, role: string): readonly Step[] {
    return stepsOf(this.cast.scenes.get(s.scene)!, s.beat, role);
  }

  private stepOf(b: Body): Step | null {
    if (!b.story || !b.part || b.part.out) return null;
    return this.steps(b.story, b.part.role)[b.part.step] ?? null;
  }

  private advance(b: Body, tick: number): void {
    if (this.declined.has(b)) return;
    this.feet.forget(b.pid);
    delete b.lastStop;
    delete b.passedStops;
    const s = b.story!, part = b.part!, sc = this.cast.scenes.get(s.scene)!;
    // A spot to park at belongs to the drive it was chosen on.
    if (!b.errand) b.drive.spot = null;
    part.step = this.next(sc, s, part, part.step);
    part.since = tick;
    b.begun = false;
    b.until = 0;
    b.gun = null;
    b.hurry = false;
    if (s.phase === "active" && s.parts.every((p) => p.gone || p.out || this.steps(s, p.role)[p.step]?.do === "leave")) {
      s.phase = "leaving";
      s.since = tick;
    }
    this.checkDone(s);
  }

  /** Done with its story's script for good (it ran from trouble, or watched it): it only leaves now. */
  private quit(b: Body): void {
    b.shaken = true;
    if (!b.part || !b.story) return;
    if (!this.cast.scenes.get(b.story.scene)!.beats) {
      b.part.step = this.steps(b.story, b.part.role).length - 1;
      return;
    }
    b.part.out = true;
    this.checkDone(b.story);
  }

  // --- Beats and signals --------------------------------------------------------------------------------------------

  /**
   * Something happened in a story: a player took part (by name), or its people did something. The player is its lead
   * now, and its memory of the scene goes as deep as this; a situation's beat that listens for it moves the story on.
   * `done` and `timeout` end a beat that names nowhere for them. Whether the story moved.
   */
  signal(story: Story | string, sig: Signal, player: string | null = null): boolean {
    const s = typeof story === "string" ? this.cast.stories.get(story) : story;
    const sc = s && this.cast.scenes.get(s.scene);
    if (!s || !sc || s.phase === "done" || s.phase === "planned") return false;
    if (player) {
      s.lead = player;
      const m = this.cast.survivors.memory(player);
      const depth = sig === "watched" || sig === "near" ? WATCHED : sig === "left" || sig === "done" || sig === "timeout" ? PASSED : JOINED;
      if (m) {
        if (!m.seen[sc.id]) saw(m, sc.id, s.began ?? this.world.tick());
        if (deepen(m, sc.id, depth)) this.cast.survivors.changed(player);
      }
    }
    if (!sc.beats) return false;
    const on = beatOf(sc, s.beat)?.on;
    // The role's own signal first (attacked:guard), then the plain one.
    const colon = sig.indexOf(":"), plain = sig.slice(0, colon);
    const way = on?.[sig] ?? (colon > 0 && (plain === "attacked" || plain === "harassed") ? on?.[plain as Signal] : undefined);
    const tick = this.world.tick();
    const then: Outcome[] = [];
    let to = way === undefined ? null : this.resolve(s, way, tick, then);
    if (to === null && (sig === "done" || sig === "timeout")) to = END;
    if (to === null) return false;
    this.go(s, sc, to, tick, then);
    return true;
  }

  /** Moves a story to a beat (or end) from outside its signals: a talk's answer that rolled one. */
  move(s: Story, to: string, player: string | null): void {
    const sc = this.cast.scenes.get(s.scene);
    if (!sc?.beats || s.phase === "done" || s.phase === "planned") return;
    if (player) s.lead = player;
    this.go(s, sc, to, this.world.tick(), []);
  }

  /** The beat a way leads to now, its outcomes along the way put in `then`; null where no branch fits. */
  private resolve(s: Story, way: Next | Way, tick: number, then: Outcome[]): string | null {
    if (typeof way === "string") return way;
    if (Array.isArray(way)) {
      const forced = this.forceRoll;
      const br = forced !== null && way.some((b) => leavesOf(b.to).includes(forced)) ? way.find((b) => leavesOf(b.to).includes(forced)) : way.find((b) => !b.if || this.fits(s, b.if, tick));
      if (!br) return null;
      if (br.then) then.push(...br.then);
      return this.resolve(s, br.to, tick, then);
    }
    if ("roll" in way) return this.roll(way, s.lead ?? null, s, tick);
    if (way.then) then.push(...way.then);
    return this.resolve(s, way.to, tick, then);
  }

  /** Whether a condition holds for a story's lead (or nearest player), read with the story's own vars. */
  private fits(s: Story, c: SceneIf, tick: number): boolean {
    const who = this.leadOf(s), sv = this.cast.survivors;
    const m = who ? sv.memory(who) : null;
    return meets(c, m ?? freshMemory(), tick, this.world.hour(), (item) => (who ? sv.count(who, item) : 0), () => this.rng.float(), s.vars);
  }

  /** Every part through its beat's script, gone, or out of it: the beat is done. */
  private checkDone(s: Story): void {
    const sc = this.cast.scenes.get(s.scene);
    if (!sc?.beats || (s.phase !== "active" && s.phase !== "leaving")) return;
    if (s.parts.every((p) => p.gone || p.out || p.step >= this.steps(s, p.role).length)) this.signal(s, "done");
  }

  /**
   * The story goes to its next beat, or ends. The way's own outcomes are given first; then every part still in it
   * begins the new beat's script afresh, as a body's loop does, and the beat's outcomes are given.
   */
  private go(s: Story, sc: Scene, to: string, tick: number, then: readonly Outcome[]): void {
    if (this.depth >= MOVES_MOST) return;
    this.depth++;
    this.moves++;
    try {
      s.history.push(`${s.beat ?? sc.start} to ${to}`);
      if (s.history.length > 24) s.history.splice(1, 1);
      const was = this.moves;
      for (const o of then) this.outcome(s, o, null);
      // An outcome of the way moved it already (a take it could not pay raised lacks:).
      if (this.moves !== was) return;
      if (to === END) return this.cast.finish(s, tick);
      s.beat = to;
      s.beatAt = tick;
      const marks = this.marks.get(s.id);
      if (marks) marks.left = false;
      for (const k of [...this.synced.keys()]) if (k.startsWith(`${s.id}:`)) this.synced.delete(k);
      const queue = this.queues.get(s.spot);
      for (const part of s.parts) {
        if (part.gone || part.out) continue;
        part.step = this.next(sc, s, part, -1);
        part.since = tick;
        delete part.loops;
        queue?.leave(part.character);
      }
      for (const b of this.byPid.values()) {
        if (b.story !== s || !b.part || b.part.out) continue;
        this.feet.forget(b.pid);
        delete b.lastStop;
        delete b.passedStops;
        b.begun = false;
        b.until = 0;
        b.served = false;
        b.air = null;
      }
      if (s.phase === "leaving") {
        s.phase = "active";
        s.since = tick;
      }
      for (const o of beatOf(sc, to)?.then ?? []) this.outcome(s, o, null);
      this.checkDone(s);
    } finally {
      this.depth--;
    }
  }

  /**
   * A branch of a roll, leaning to the good for a lucky player and to the bad for an unlucky one, and as much again by
   * the var it leans on (the player's, or the story's for `story.<name>`).
   */
  roll(r: Roll, player: string | null, s: Story | null, tick = this.world.tick()): string {
    const forced = this.forceRoll;
    if (forced !== null && Object.hasOwn(r.roll, forced)) {
      this.forceRoll = null;
      return forced;
    }
    const m = player ? this.cast.survivors.memory(player) : null;
    let luck = m ? luckNow(m, tick) : 0;
    if (r.lean) luck += (Number(readVar(m, r.lean.var, tick, s?.vars)) || 0) * (r.lean.per ?? 1);
    const names = Object.keys(r.roll);
    const ws = names.map((n) => Math.max(0, r.roll[n]!) * (r.good?.includes(n) ? LEAN ** luck : r.bad?.includes(n) ? LEAN ** -luck : 1));
    let total = 0;
    for (const w of ws) total += w;
    let x = this.rng.float() * total;
    for (let i = 0; i < names.length; i++) if ((x -= ws[i]!) < 0) return names[i]!;
    return names.at(-1)!;
  }

  /** The player a story's outcomes go to: its lead, else the nearest of its players about it. */
  private leadOf(s: Story): string | null {
    if (s.lead) return s.lead;
    let best: string | null = null, bestD = Infinity;
    for (const p of this.world.players()) {
      if (!s.for.includes(p.name) && !s.engaged.includes(p.name)) continue;
      const d = Math.hypot(p.x - s.x, p.z - s.z);
      if (d < bestD) (best = p.name), (bestD = d);
    }
    return best;
  }

  /** Gives an outcome to the story's player (or `who`), where the body `b` is if one runs it. Whether the story moved on
   * (a take it could not pay raised `lacks:<item>`, which a beat answered). A body let go of its story gives to `who`. */
  private outcome(s: Story | null, o: Outcome, b: Body | null, who = s ? this.leadOf(s) : null): boolean {
    const was = this.moves, tick = this.world.tick();
    const sv = this.cast.survivors;
    const m = who ? sv.memory(who) : null;
    switch (o.do) {
      case "give":
        if (who) sv.give(who, o.item, o.n ?? 1);
        break;
      case "take":
        if ((!who || !sv.take(who, o.item, o.n ?? 1)) && s) this.signal(s, `lacks:${o.item}`);
        break;
      case "set":
      case "add": {
        // The story's own vars need no player; the player's are kept on its memory.
        const vars = o.scope === "story" ? (s ? (s.vars ??= {}) : null) : m?.vars;
        if (!vars || !(Object.hasOwn(vars, o.name) || Object.keys(vars).length < VARS_MOST)) break;
        vars[o.name] = o.do === "set" ? o.to : (Number(vars[o.name]) || 0) + o.by;
        break;
      }
      case "follow_up": {
        if (!who) break;
        const same: Record<string, string> = {};
        const part = o.same ? s?.parts.find((p) => p.role === o.same) : undefined;
        const c = part && this.cast.people.byId.get(part.character);
        if (c && !c.dead) {
          same[o.same!] = c.id;
          // Kept with Cast's save, so the person is there to come back.
          this.cast.people.remember(c, `will see ${who} again`, tick, true);
        }
        // Its slots go on with it, so a chain of scenes keeps who and what it is about; the planner's lines stay.
        const slots = s ? Object.fromEntries(Object.entries(s.slots).filter(([k]) => !k.startsWith("line.") && k !== "culprit")) : undefined;
        this.cast.followUp(who, o.scene, this.rng.range(o.after[0], o.after[1]), same, slots);
        break;
      }
      case "pin": {
        const at = (b ? this.bodies.at(b.pid) : null) ?? (s ? { x: s.x, z: s.z } : null);
        if (!who || !at) break;
        if (o.at === "safe_landmark") {
          sv.notice(who, this.directions(o, at, who));
          break;
        }
        const found = this.findFor(o.at ?? "here", at.x, at.z);
        if (found) sv.pin(who, found.x, found.z, o.label.replace("{where}", found.name));
        else sv.notice(who, "Nothing like that around here, it seems.");
        break;
      }
      case "notice":
        if (who) sv.notice(who, fill(o.text, s?.slots));
        break;
      case "luck":
        if (m) m.luck = { by: o.by, until: tick + Math.round(o.s * this.world.rate) };
        break;
      case "menace":
      case "rumour": {
        const at = (b ? this.bodies.at(b.pid) : null) ?? (s ? { x: s.x, z: s.z } : null);
        if (!who || !at) break;
        if (o.do === "menace") this.menace.add(who, o.by, at.x, at.z);
        else this.menace.feed(who, at.x, at.z, o.by);
        break;
      }
    }
    if (who && m && (((o.do === "set" || o.do === "add") && o.scope !== "story") || o.do === "luck")) sv.changed(who);
    return this.moves !== was;
  }

  private directions(o: Extract<Outcome, { do: "pin" }>, at: CastPoint, who: string): string {
    const from = this.world.players().find((p) => p.name === who) ?? at;
    const found = this.findFor("safe_landmark", from.x, from.z, who);
    if (!found) return "I don't know a clear way from here.";
    this.cast.survivors.pin(who, found.x, found.z, o.label.replace("{where}", found.name));
    return `Try ${found.name}. I've marked it on your map.`;
  }

  /** Where a pin goes: here, or the nearest landmark, wild creature or loot about (x, z) but not on top of it. */
  private findFor(at: PinAt, x: number, z: number, player?: string): { x: number; z: number; name: string } | null {
    if (at === "here") return { x, z, name: "here" };
    if (at === "wild" || at === "loot") return this.world.find?.(at, x, z, FIND_M) ?? null;
    let best: { x: number; z: number; name: string } | null = null, bestD = FIND_M;
    for (const p of this.world.places()) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (p.kind !== "landmark" || d <= FIND_NEAR_M || d >= bestD) continue;
      if (at === "safe_landmark" && this.guarded() && this.world.exposure!({ x, z }, p, player ? [player] : undefined) > 0) continue;
      best = p;
      bestD = d;
    }
    return best;
  }

  /** Once a second for a situation: its beat's time runs out, or its players have all gone off. */
  private clock(s: Story, tick: number, players: readonly StagePlayer[]): void {
    const sc = this.cast.scenes.get(s.scene);
    if (!sc?.beats || (s.phase !== "active" && s.phase !== "leaving" && s.phase !== "entering")) return;
    const beat = beatOf(sc, s.beat);
    if (beat?.most !== undefined && s.beatAt !== undefined && tick - s.beatAt >= beat.most * this.world.rate) {
      this.signal(s, "timeout");
      return;
    }
    if (beat?.on?.boarded !== undefined && this.bodies.aboard) {
      // A survivor who sat down in one of its vehicles: once each, by name.
      const marks = this.marksOf(s);
      for (const part of s.parts) {
        const b = part.pid !== undefined ? this.byPid.get(part.pid) : undefined;
        if (!b || b.car < 0 || b.passenger) continue;
        for (const name of this.bodies.aboard(b.car)) {
          if (marks.aboard.has(name)) continue;
          marks.aboard.add(name);
          if (this.signal(s, "boarded", name)) return;
        }
      }
    }
    if (beat?.on?.left === undefined) return;
    const marks = this.marksOf(s);
    if (marks.left) return;
    let away = marks.came.size > 0;
    for (const p of players) {
      if (!s.for.includes(p.name) && !s.engaged.includes(p.name)) continue;
      const d = this.nearest(s, p);
      if (d < CAME_M) marks.came.add(p.name);
      if (marks.came.has(p.name) && d <= LEFT_M) away = false;
    }
    if (!away) return;
    marks.left = true;
    this.signal(s, "left");
  }

  private marksOf(s: Story): Marks {
    let m = this.marks.get(s.id);
    if (!m) this.marks.set(s.id, (m = { came: new Set(), pokes: new Map(), left: false, aboard: new Set() }));
    return m;
  }

  /** Metres from a player to the nearest of a story's people, or its place when none is in the world. */
  private nearest(s: Story, p: StagePlayer): number {
    let best = Infinity;
    for (const part of s.parts) {
      const at = part.pid !== undefined ? this.bodies.at(part.pid) : null;
      if (at) best = Math.min(best, Math.hypot(at.x - p.x, at.z - p.z));
    }
    return best === Infinity ? Math.hypot(s.x - p.x, s.z - p.z) : best;
  }

  /** A player noticed by one of a story's people: its signal, and harassment if it keeps on. */
  private poke(s: Story, on: Stimulus, p: StagePlayer, tick: number, pid: number): void {
    const player = p.name;
    const sig: Signal = on === "talk" ? "talked" : on === "wave" ? "waved" : on === "stare" ? "watched" : "near";
    if (!this.signal(s, sig, player) && on !== "talk" && on !== "wave") {
      const pokes = this.marksOf(s).pokes;
      const seen = (pokes.get(player) ?? []).filter((k) => tick - k.t < HARASS_S * this.world.rate);
      seen.push({ t: tick, pid });
      if (seen.length >= HARASS_N) {
        pokes.delete(player);
        // Only one it kept at is harassed itself: walking through a crowd is not.
        const twice = new Set(seen.filter((k) => seen.filter((o) => o.pid === k.pid).length >= 2).map((k) => k.pid));
        let role: string | null = null;
        for (const q of twice) {
          const b = this.byPid.get(q), at = b && this.bodies.at(q);
          if (b && at && b.story === s && b.part && !b.part.out && !b.gun && !b.down && !b.fleeing) {
            this.pestered(b, p, tick, at);
            role ??= b.part.role;
          }
        }
        // The role of the first it kept at, where it kept at one; else the story as a whole.
        this.signal(s, role ? `harassed:${role}` : "harassed", player);
      } else pokes.set(player, seen);
    }
  }

  /** A player kept at one of the stage's people, or struck it to no harm: it answers by its table, and the player's menace
   * rises a little, once a minute a person at most. */
  private pestered(b: Body, p: StagePlayer, tick: number, at: { x: number; z: number }): void {
    const key = `${p.name}:pest`;
    if (p.name && tick - (b.reacted.get(key) ?? -Infinity) >= PEST_S * this.world.rate) {
      b.reacted.set(key, tick);
      this.harm(b, p.name, HARASS, at.x, at.z);
    }
    this.respond(b, "harassed", p, tick, at, true);
  }

  private work(b: Body, tick: number, players: readonly StagePlayer[]): void {
    if (b.landAt && !this.bodies.seated(b.pid) && !(this.bodies.boarding?.(b.pid) ?? false)) {
      const at = this.bodies.at(b.pid);
      if (at && this.exposed(b, at, b.landAt) > 0) {
        b.landAt = null;
        return this.blockedTrip(b);
      }
      if (at && Math.hypot(at.x - b.landAt.x, at.z - b.landAt.z) > 1) this.bodies.place(b.pid, b.landAt.x, b.landAt.z);
      b.landAt = null;
    }
    if (b.errand) return this.follow(b, tick, players);
    if (b.down) return this.lieStill(b, tick, players);
    if (b.aside > tick && b.gun) {
      // Shooting back: until the foe is down or gone, then on; out of rounds, with its fists.
      const r = gunfight(b, this.api, b.gun);
      if (r === "on") return;
      const foe = b.gun.foe;
      b.gun = null;
      if (r === "done" || "x" in foe || !this.bodies.attack(b.pid, foe)) b.aside = tick;
      return;
    }
    if (b.aside > tick) {
      // Watching from a way off: there, it turns to the trouble and gets its phone out.
      if (b.watching && this.there(b, 2) && !b.begun) {
        this.stand(b);
        this.bodies.face(b.pid, b.watching.x, b.watching.z);
        this.bodies.emote(b.pid, this.rng.float() < 0.5 ? "phone" : "point");
        b.begun = true;
      }
      return;
    }
    if (b.aside !== 0) {
      b.aside = 0;
      b.begun = false;
      b.gun = null;
      // A reaction stood it where it was: one on its way out on foot sets off again, or it would stand there for good.
      if (b.out && !b.fleeing && b.car < 0 && !b.passenger) b.out = false;
      if (this.bodies.fighting(b.pid)) this.bodies.calm(b.pid);
      // After the fright: one that cowered runs now; one that watched goes on its way out.
      if (b.fleeAfter) {
        const from = b.fleeAfter;
        b.fleeAfter = null;
        return this.run(b, tick, { name: "", x: from.x, z: from.z }, from.cry);
      }
      if (b.watching) {
        b.watching = null;
        this.bodies.stopEmote(b.pid);
        this.quit(b);
      }
    }
    // What its owner told it comes before its own steps, which begin again after.
    if (b.order) {
      if (tick < b.order.until && this.obey(b, b.order, tick)) return;
      if (b.order.what === "attack") this.bodies.calm(b.pid);
      b.order = null;
      b.begun = false;
      this.stand(b);
    }
    const st = this.stepOf(b);
    if (!st) {
      // Through its beat's script: it stands and waits for the story's next beat.
      if (b.story && b.part && !b.part.out) {
        if (!b.begun) this.stand(b);
        b.begun = true;
        return;
      }
      // Its story is over: on to its next scene, or away.
      if (!b.out && this.walkOn(b, tick, players)) return;
      if (this.holds(b, null, players)) return;
      return this.leave(b, tick, players, undefined);
    }
    const v = verbOf(st);
    if (!v) return this.advance(b, tick);
    // Its part is played: on to its next scene, or it leaves as its script says.
    if (st.do === "leave" && !b.out && this.walkOn(b, tick, players)) return;
    if (this.holds(b, st, players)) return;
    const age = (tick - b.part!.since) / this.world.rate;
    if (v.over ? v.over(b, this.api) : age > (v.most ?? STEP_MOST)) {
      if (this.feet.detouring(b.pid)) return this.blockedTrip(b);
      return this.advance(b, tick);
    }
    v.run(b, st, this.api);
  }

  /** Playing dead: it lies still until the player has looked away a while or gone off, then gets up and slips away. */
  private lieStill(b: Body, tick: number, players: readonly StagePlayer[]): void {
    const down = b.down!, at = this.bodies.at(b.pid);
    if (!at || tick - down.since < DOWN_S * this.world.rate) return;
    const p = players.find((q) => q.name === down.player);
    const d = p ? Math.hypot(p.x - at.x, p.z - at.z) : Infinity;
    const looking = !!p && p.yaw !== undefined && d <= NOTICE_M * 2 && Math.abs(angle(p.yaw - Math.atan2(at.x - p.x, at.z - p.z))) < 0.6;
    if (looking) down.away = -1;
    else if (down.away < 0) down.away = tick;
    if (d <= DOWN_GONE_M && (down.away < 0 || tick - down.away < AWAY_S * this.world.rate)) return;
    b.down = null;
    b.aside = 0;
    this.bodies.stopEmote(b.pid);
    this.cast.people.remember(b.c, `played dead till ${down.player} went`, tick);
    this.quit(b);
    b.begun = false;
    b.out = false;
    this.leave(b, tick, players, "walk");
  }

  /**
   * The walker gate: a new walk on foot (a goto begun, a way out set off on) waits, standing, while a survivor's view
   * that the body or its story's place is in holds CastWalkersMost walking. Let through, it counts in each such view
   * until the next count. Running from trouble never waits, nor one in or by a car.
   */
  private holds(b: Body, st: Step | null, players: readonly StagePlayer[]): boolean {
    const leg = st ? (st.do === "goto" && !b.begun) || (st.do === "leave" && !b.out) : !b.out;
    if (!leg || b.fleeing || b.screamed || b.car >= 0 || b.passenger) return (b.waiting = false);
    const at = this.bodies.at(b.pid);
    if (!at) return (b.waiting = false);
    const most = this.cast.settings.walkersMost, s = b.story;
    const sees = (p: StagePlayer) => Math.hypot(p.x - at.x, p.z - at.z) < VIEW_M || (!!s && Math.hypot(p.x - s.x, p.z - s.z) < VIEW_M);
    if (players.some((p) => (this.walkers.get(p.name) ?? 0) >= most && sees(p))) {
      if (!b.waiting) this.stand(b);
      return (b.waiting = true);
    }
    for (const p of players) if (sees(p)) this.walkers.set(p.name, (this.walkers.get(p.name) ?? 0) + 1);
    return (b.waiting = false);
  }

  /**
   * A scripted fight: goes for another role's body or the story's player (only at hostility 2, the scene having been
   * cast for it), until the target is down or out of reach, or the fight has run its time; then the script goes on.
   */
  private fight(b: Body, tick: number, players: readonly StagePlayer[], t: Target): void {
    const s = b.story!;
    if (!b.begun) {
      const target = this.foe(b, tick, players, t);
      if (!target || "x" in target || !this.engage(b, target, tick)) return this.advance(b, tick);
      s.history.push(`${b.c.name} ${b.gun ? "opened fire on" : "went for"} ${"player" in target ? target.player : "a rival"}`);
      s.importance = Math.min(1, s.importance + 0.3);
      b.begun = true;
      b.tx = tick;
      return;
    }
    const at = this.bodies.at(b.pid);
    // A fight is trouble to everyone near it, told again every few seconds while it goes on.
    if (at && tick - b.lastIncident > 4 * this.world.rate) {
      b.lastIncident = tick;
      this.incident(at.x, at.z, "fight", null, s.id);
    }
    const away = (t === "player" || t === "culprit") && at && !players.some((p) => (s.for.includes(p.name) || p.name === s.slots.culprit) && Math.hypot(p.x - at.x, p.z - at.z) < FIGHT_AWAY);
    let on = this.bodies.fighting(b.pid);
    if (b.gun) {
      const r = gunfight(b, this.api, b.gun);
      const foe = b.gun.foe;
      if (r !== "on") b.gun = null;
      // Out of rounds, it closes in with its fists.
      on = r === "on" || (r === "empty" && !("x" in foe) && this.bodies.attack(b.pid, foe));
    }
    if (!on || away || tick - b.tx > FIGHT_MOST * this.world.rate) {
      b.gun = null;
      this.bodies.calm(b.pid);
      this.advance(b, tick);
    }
  }

  /**
   * Whom a step's target means to fight: another role's body, the story's player (only at hostility 2, the scene having
   * been cast for it, and never one spared), the culprit (at hostility 1), or for the place or a spot, that point.
   */
  private foe(b: Body, tick: number, players: readonly StagePlayer[], t: Target): Foe | null {
    const f = this.foeFor(b, tick, players, t);
    // An animal goes for a survivor only in a hostile scene, never for one spared.
    if (b.beast && f && "player" in f && !this.bites(b, f.player, tick)) {
      b.first.delete(f.player);
      return null;
    }
    return f;
  }

  private foeFor(b: Body, tick: number, players: readonly StagePlayer[], t: Target): Foe | null {
    const s = b.story!;
    if (t === "wild") {
      const at = this.bodies.at(b.pid), w = at ? (this.bodies.beast?.near(at.x, at.z, WILD_M, false) ?? -1) : -1;
      return w >= 0 ? { pid: w } : null;
    }
    if (t === "player") {
      if (this.cast.settings.hostility < 2) return null;
      const at = this.bodies.at(b.pid);
      let best: StagePlayer | null = null;
      // Never one just risen or at home, whoever the scene was woken for.
      for (const p of players) if (s.for.includes(p.name) && !this.cast.spared(p.name, tick) && at && (!best || Math.hypot(p.x - at.x, p.z - at.z) < Math.hypot(best.x - at.x, best.z - at.z))) best = p;
      // It goes for the player first: the player fighting back is defending itself.
      if (best) b.first.add(best.name);
      return best ? { player: best.name } : null;
    }
    if (t === "culprit") {
      // Whoever started the trouble a police response answers: it struck first, so no grace spares it from fists.
      const who = s.slots.culprit;
      return who && this.cast.settings.hostility >= 1 && players.some((p) => p.name === who) ? { player: who } : null;
    }
    if (typeof t === "object" && "role" in t) {
      const o = s.parts.find((p) => p.role === t.role && p.pid !== undefined && !p.gone);
      return o ? { pid: o.pid! } : null;
    }
    if (t === "place" || (typeof t === "object" && "spot" in t)) return this.target(b, t, players);
    return null;
  }

  /** Goes for a foe: with the gun in its hand when it has rounds and the foe is past its fists' reach, else with fists. */
  private engage(b: Body, foe: { pid: number } | { player: string }, tick: number): boolean {
    const spared = "player" in foe && this.cast.spared(foe.player, tick);
    const held = this.cast.settings.hostility >= 1 && !spared && !b.beast ? this.bodies.gun?.held(b.pid) : null;
    const at = this.bodies.at(b.pid), m = held && this.bodies.gun!.mark(foe);
    // From the saddle it shoots however near: its fists do not reach.
    if (held && m && at && held.loaded + held.carried > 0 && (b.saddled || Math.hypot(m.x - at.x, m.z - at.z) > FIST_M)) {
      if (this.bodies.fighting(b.pid)) this.bodies.calm(b.pid);
      b.gun = gunfire(foe, tick, this.rng, this.world.rate);
      return true;
    }
    // A rider's blow is its animal's, where the animal may go for the foe.
    if (b.saddled) {
      const a = this.byPid.get(b.mount!);
      if (!a || ("player" in foe && !this.bites(a, foe.player, tick))) return false;
    }
    return this.bodies.attack(b.pid, foe);
  }

  /** One of the stage's people was struck, by a survivor (by name) or not: it reacts by its table. A blow that did no
   * harm is harassment to its story; one that killed is remembered against the survivor who struck it. */
  attacked(pid: number, by: string | null, players: readonly StagePlayer[], harm = true, killed = false, from = -1): void {
    const b = this.byPid.get(pid);
    if (!b || !b.story || !b.part) return;
    const tick = this.world.tick();
    const p = (by && players.find((q) => q.name === by)) || null;
    const s = b.story;
    if (p) {
      this.cast.people.met(b.c, p.name, -0.6, `${p.name} attacked me`, tick);
      this.cast.people.remember(b.c, `${p.name} attacked me`, tick, true);
      if (!s.engaged.includes(p.name)) s.engaged.push(p.name);
      s.importance = 1;
      this.cast.engaged(s);
      if (killed) b.killer = p.name;
    }
    const at = this.bodies.at(pid);
    // Hurting someone who did not go for it first makes a menace of it, once a person.
    if (p && harm && at && !b.hurtBy.has(p.name) && !this.defending(b, p.name)) {
      b.hurtBy.add(p.name);
      this.harm(b, p.name, HURT * this.weight(b), at.x, at.z);
    }
    // One already in a gunfight fights on; a blow that did no harm is harassment.
    const who = p ?? { name: "", x: at?.x ?? 0, z: at?.z ?? 0, ...(from >= 0 ? { pid: from } : {}) };
    // A ridden animal struck: its rider answers for both.
    const rider = b.rider !== undefined && !killed ? this.byPid.get(b.rider) : undefined;
    const answers = rider?.story && rider.part ? rider : b, here = answers === b ? at : this.bodies.at(answers.pid);
    if (here && !answers.gun) {
      if (harm || !p) this.respond(answers, harm ? "attacked" : "harassed", who, tick, here, true);
      else this.pestered(answers, p, tick, here);
    }
    // An owner struck: its animals go for whoever did it, as their scene allows, else come to its side.
    const pets = harm && !b.beast ? this.petsOf(b) : [];
    const foe: Foe | null = p ? { player: p.name } : from >= 0 ? { pid: from } : null;
    if (pets.length && !this.command(b, pets, "attack", foe, FIGHT_MOST, tick)) this.command(b, pets, "follow", null, HEEL_S, tick);
    this.signal(s, `${harm ? "attacked" : "harassed"}:${b.part.role}`, p?.name ?? null);
  }

  // --- Animals of creature roles -----------------------------------------------------------------------------------

  /** Whether a body is an animal of a creature role. */
  isBeast(pid: number): boolean {
    return !!this.byPid.get(pid)?.beast;
  }

  /** Whether an animal may go for a survivor: only in a hostile scene, at hostility 2, and never one spared. */
  private bites(b: Body, player: string, tick: number): boolean {
    const sc = b.story ? this.cast.scenes.get(b.story.scene) : undefined;
    return !!sc?.hostile && this.cast.settings.hostility >= 2 && !this.cast.spared(player, tick);
  }

  /** The first body of the role an animal belongs to, in its story; null for none. */
  private ownerOf(b: Body): Body | null {
    const s = b.story, role = b.beast?.owner;
    if (!s || !role) return null;
    for (const p of s.parts) if (p.role === role && p.pid !== undefined && !p.gone) return this.byPid.get(p.pid) ?? null;
    return null;
  }

  /** The animals in a body's story that belong to its role. */
  private petsOf(b: Body): Body[] {
    const s = b.story, role = b.part?.role, out: Body[] = [];
    if (!s || !role) return out;
    for (const p of s.parts) {
      const o = p.pid !== undefined && !p.gone ? this.byPid.get(p.pid) : undefined;
      if (o?.beast?.owner === role) out.push(o);
    }
    return out;
  }

  /** An owner tells its animals what to do for `seconds`: follow it, stay, or go for a foe (as its scene allows). */
  private command(b: Body, pets: readonly Body[], what: Order, foe: Foe | null, seconds: number, tick: number): number {
    let n = 0;
    for (const o of pets) {
      if (what === "attack" && (!foe || "x" in foe || ("player" in foe && !this.bites(o, foe.player, tick)))) continue;
      o.aside = 0;
      o.order = { what, by: b.pid, foe, until: tick + Math.round(seconds * this.world.rate), begun: false };
      n++;
    }
    return n;
  }

  /** Does what its owner told it this turn; false once there is nothing more to do (its foe down, its leader gone). */
  private obey(b: Body, o: NonNullable<Body["order"]>, tick: number): boolean {
    const at = this.bodies.at(b.pid);
    if (!at) return false;
    if (o.what === "stay") {
      if (!o.begun) this.stand(b);
      o.begun = true;
      return true;
    }
    if (o.what === "attack") {
      if (!o.foe || "x" in o.foe) return false;
      if (!o.begun) {
        o.begun = true;
        return this.engage(b, o.foe, tick);
      }
      return this.bodies.fighting(b.pid);
    }
    const lead = this.bodies.alive(o.by) ? this.bodies.at(o.by) : null;
    if (!lead) return false;
    const d = Math.hypot(lead.x - at.x, lead.z - at.z);
    if (d <= HEEL_M + 0.5) {
      if (!o.begun) this.stand(b);
      o.begun = true;
      this.bodies.face(b.pid, lead.x, lead.z);
      return true;
    }
    o.begun = false;
    b.tx = lead.x + ((at.x - lead.x) / d) * HEEL_M;
    b.tz = lead.z + ((at.z - lead.z) / d) * HEEL_M;
    this.walk(b, d > 8 ? PACE.run : PACE.walk);
    this.carry(b, PACE.run);
    return true;
  }

  /**
   * Whom an animal guarding (x, z) should drive off within r metres: a survivor (bitten only as its scene allows, and not
   * one it knows as a friend), one of the stage's people of another story, a wild creature, or with `tames` a survivor's.
   */
  private intruder(b: Body, x: number, z: number, r: number, tames: boolean, tick: number, players: readonly StagePlayer[]): Intruder | null {
    let best: Intruder | null = null, bestD = r;
    for (const p of players) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d >= bestD || (b.c.relations[p.name]?.stance ?? 0) >= FRIEND_STANCE) continue;
      best = { foe: { player: p.name }, x: p.x, z: p.z, bite: this.bites(b, p.name, tick), body: null };
      bestD = d;
    }
    for (const o of this.byPid.values()) {
      if (o === b || o.storyId === b.storyId || o.beast || o.car >= 0 || o.passenger) continue;
      const at = this.bodies.at(o.pid);
      const d = at ? Math.hypot(at.x - x, at.z - z) : Infinity;
      if (d < bestD) (best = { foe: { pid: o.pid }, x: at!.x, z: at!.z, bite: false, body: o }), (bestD = d);
    }
    const w = this.bodies.beast?.near(x, z, bestD, tames) ?? -1;
    const at = w >= 0 ? this.bodies.at(w) : null;
    if (at && !this.byPid.has(w)) best = { foe: { pid: w }, x: at.x, z: at.z, bite: true, body: null };
    return best;
  }

  // --- Riders ------------------------------------------------------------------------------------------------------

  /** A rider off its animal that did not get off of its own wish (knocked out, put off, its animal gone) is thrown. */
  private stillOn(b: Body, tick: number): void {
    const seat = this.bodies.mount;
    if (!seat || !this.bodies.alive(b.mount!)) return this.unmount(b, false, tick);
    const on = seat.on(b.pid) === b.mount;
    if (on) b.saddled = true;
    if (on || seat.boarding(b.pid)) return;
    // Refused while getting on: the mount verb tries again. Off by its own dismount: the verb sees to it.
    if (!b.saddled || b.alighting) return;
    this.unmount(b, false, tick);
  }

  /**
   * A rider is off its animal. Of its own wish (`calm`) the animal goes on with its own steps. Thrown, the animal keeps to
   * its owner role's side, the thrown rider's if it lives, or with nobody of it about, runs: never a free tame for anyone.
   * The rider's step begins again, on foot.
   */
  private unmount(b: Body, calm: boolean, tick: number): void {
    const a = b.mount !== undefined ? this.byPid.get(b.mount) : undefined;
    b.mount = undefined;
    b.saddled = false;
    b.alighting = false;
    b.boarding = false;
    if (!calm) b.begun = false;
    if (!a || a.rider !== b.pid) return;
    a.rider = undefined;
    a.begun = false;
    if (calm || !a.story || !a.part) return;
    a.thrown = true;
    let owner: Body | undefined;
    for (const p of a.story.parts) {
      const o = p.role === a.beast?.owner && p.pid !== undefined && !p.gone ? this.byPid.get(p.pid) : undefined;
      if (o && this.bodies.alive(o.pid)) {
        owner = o;
        break;
      }
    }
    const at = this.bodies.at(a.pid);
    if (owner) {
      a.order = { what: "follow", by: owner.pid, foe: null, until: tick + Math.round(HEEL_S * this.world.rate), begun: false };
    } else if (at) this.run(a, tick, { name: "", x: at.x, z: at.z }, undefined, false);
  }

  /** One of the stage's people takes fright at an animal coming at it, by its table. */
  private scare(o: Body, by: Body, tick: number): void {
    const at = this.bodies.at(o.pid), from = this.bodies.at(by.pid);
    if (!at || !from || !o.story || !o.part || o.fleeing || o.aside > tick) return;
    this.respond(o, "danger", { name: "", x: from.x, z: from.z, pid: by.pid }, tick, at, true);
  }

  /**
   * A survivor fed one of the stage's animals from its hand: it takes to the player, turns to it and calls, and its story
   * hears `fed:<role>`. False for a body that is no animal of the stage's.
   */
  fed(pid: number, player: string): boolean {
    const b = this.byPid.get(pid);
    if (!b?.beast) return false;
    const tick = this.world.tick();
    this.cast.people.met(b.c, player, FED_STANCE, `${player} fed me`, tick);
    const at = this.bodies.at(pid), p = this.world.players().find((q) => q.name === player);
    if (at && p && b.aside <= tick && !b.order) {
      this.stand(b);
      this.bodies.face(pid, p.x, p.z);
      this.bodies.beast?.sound(pid);
      b.aside = tick + 2 * this.world.rate;
    }
    const s = b.story;
    if (s && b.part) {
      if (!s.engaged.includes(player)) s.engaged.push(player);
      s.importance = Math.min(1, s.importance + 0.1);
      this.cast.engaged(s);
      this.signal(s, `fed:${b.part.role}`, player);
    }
    return true;
  }

  /** One of the stage's people killed a survivor: its story hears of it. */
  killedPlayer(pid: number, player: string): void {
    const s = this.byPid.get(pid)?.story;
    if (!s) return;
    s.history.push(`${player} was killed`);
    s.importance = 1;
    this.signal(s, "player_killed", player);
  }

  /**
   * Trouble at a place: a fight, a death, a shot, a blast, or people running and screaming. Everyone of the stage near
   * enough takes it in on its next turn and reacts by its table (runs, cowers, watches from a way off, calls the police,
   * steps in); the street round it goes quiet for a while, and for shots, a death or a blast someone always calls the
   * police, who come.
   */
  incident(x: number, z: number, kind: IncidentKind, by: string | null, story: string | null = null, cry: { n: number } = { n: 0 }, from = -1): void {
    const tick = this.world.tick();
    this.incidents.push({ id: this.nextIncident++, x, z, kind, by, story, from, t: tick, cry });
    this.counts.incidents++;
    if (kind === "panic") return;
    this.cast.alarm(x, z, tick);
    if (kind !== "fight" && kind !== "beast") this.cast.respond(x, z, by, tick);
    // A beast on a beach: someone calls the rescue helicopter.
    if (kind === "beast" && this.world.ground(x, z) === GROUND_CLASS.SAND) this.cast.respond(x, z, null, tick, RESCUE);
  }

  /** Takes in the trouble near it, the first it has not taken in yet. People in the fight, and its own story's, do not
   * take fright at it; one already running only runs harder. */
  private witness(b: Body, tick: number): void {
    if (!this.incidents.length || b.gun || b.down || this.bodies.fighting(b.pid)) return;
    const at = this.bodies.at(b.pid);
    if (!at) return;
    for (const inc of this.incidents) {
      if (b.noticed.has(inc.id)) continue;
      b.noticed.add(inc.id);
      if (inc.story !== null && inc.story === b.storyId) continue;
      // People running past are no trouble to an animal: it answers shots, fights and beasts.
      if (b.beast && inc.kind === "panic") continue;
      if (Math.hypot(at.x - inc.x, at.z - inc.z) > REACH[inc.kind]) continue;
      if (!b.story || !b.part || b.fleeing || b.fleeAfter || b.fled) {
        // Already on its way out: it hurries.
        if (!b.fleeing && !b.passenger && !this.bodies.seated(b.pid)) this.run(b, tick, { name: "", x: inc.x, z: inc.z }, inc.cry);
        return;
      }
      this.respond(b, SEEN_AS[inc.kind], { name: inc.by ?? "", x: inc.x, z: inc.z, ...(inc.from >= 0 ? { pid: inc.from } : {}) }, tick, at, true, inc);
      return;
    }
  }

  /** Leaves toward where no player is; gone from the world once no player can see it. */
  private leave(b: Body, tick: number, players: readonly StagePlayer[], pace?: string): void {
    const at = this.bodies.at(b.pid);
    if (!at) return this.gone(b, tick);
    // A passenger goes where its car goes, and from the world with it once out of sight.
    if (b.passenger) {
      const car = this.bodies.seated(b.pid) ? this.bodies.car(b.car) : null;
      if (car) {
        if (!this.world.seen(car.x, car.z) && !this.world.seen(at.x, at.z)) this.gone(b, tick);
        // Its driver is gone (shot dead): it gets out and goes on foot.
        else if (![...this.byPid.values()].some((o) => o !== b && o.car === b.car && !o.passenger)) this.bodies.alight(b.pid);
        return;
      }
      b.passenger = false;
      b.car = -1;
    }
    // At the wheel, where its car is seen is what counts: a driver goes with its car. Its animal goes with it too, so
    // it walks on until the animal behind it is out of sight as well.
    if (!this.world.seen(at.x, at.z) && !(b.car >= 0 && this.bodies.seated(b.pid)) && !this.mountSeen(b)) return this.gone(b, tick);
    if (tick < (b.retryExit ?? 0)) return;
    const bearing = b.exitTries ? b.exitTries * 2.39996 : undefined;
    const clear = this.guarded() ? (x: number, z: number) => this.exposed(b, { x, z }) === 0 : undefined;
    // Running from trouble: the first stretch straight away from it, then off out of sight like anyone.
    if (b.fleeing) {
      if (this.there(b, 3)) {
        b.fleeing = false;
        b.out = false;
      } else {
        this.carry(b, PACE.run);
        return;
      }
    }
    // Out by car, boat or helicopter where it has one: back to it, in, and away; gone once it is out of every player's
    // sight. It never goes with a survivor aboard: it waits, then gets out and leaves the vehicle.
    const car = b.car >= 0 ? this.bodies.car(b.car) : null;
    if (car) {
      if ((this.bodies.aboard?.(b.car).length ?? 0) > 0) return this.waitAboard(b, tick, players);
      if (!this.world.seen(car.x, car.z) && (this.bodies.seated(b.pid) || !this.world.seen(at.x, at.z)) && !this.ridersSeen(b)) return this.gone(b, tick);
      b.held = undefined;
      if (!b.out) {
        const out = b.craft === "boat" ? this.hiddenSea(car.x, car.z, players, bearing, clear) : b.craft === "air" ? this.hiddenSky(car.x, car.z, players) : this.hidden(car.x, car.z, players, 3, bearing, clear);
        if (!out) {
          b.retryExit = tick + this.world.rate;
          this.bodies.drive(b.car, 0, 0, true);
          return;
        }
        b.tx = out.x;
        b.tz = out.z;
        b.out = true;
        b.drive.reset();
        b.drive.spot = null;
        b.air = null;
      }
      if (b.craft === "air") this.flyTo(b, tick, players, { x: b.tx, z: b.tz }, { mode: "over" }, true);
      else {
        // Off from trouble it ran from: it gets away from whoever made it while that one is about, else it hurries.
        if (b.fled) b.drive.quarry = b.fled.by !== null && this.track(b, b.fled.by, players) ? b.quarry : null;
        this.driveTo(b, tick, players, { x: b.tx, z: b.tz }, "none");
      }
      return;
    }
    if (!b.out) {
      const out = this.hidden(at.x, at.z, players, 0.35, bearing, clear);
      if (!out) {
        b.retryExit = tick + this.world.rate;
        this.stand(b);
        return;
      }
      b.tx = out.x;
      b.tz = out.z;
      b.out = true;
      this.walk(b, pace === "run" || b.screamed ? PACE.run : pace === "stroll" ? PACE.stroll : PACE.walk);
    }
    // Arrived and still seen (a player followed it): it goes on, further out.
    if (this.there(b, 2)) b.out = false;
    else this.carry(b, pace === "run" ? PACE.run : PACE.walk);
  }

  private readonly vehicleRoutes = new WeakMap<Body, { tx: number; tz: number; pass: PassLeg; corridor: PassLeg; x: number; z: number; failures: number }>();

  private vehicleLeg(b: Body, a: CastPoint, c: CastPoint): boolean {
    const worst = this.exposed(b, a, c);
    if (worst === 0) return true;
    const here = this.exposed(b, a);
    return here > 0 && worst <= here + 0.001 && this.exposed(b, c) < here;
  }

  /** Rechecks the next part of a route before the driver acts on it. */
  private vehicleRoute(b: Body, car: CarState, to: { x: number; z: number }, tick: number): boolean {
    if (!this.guarded()) {
      b.drive.pass = undefined;
      this.vehicleRoutes.delete(b);
      return true;
    }
    if (this.exposed(b, to) > 0) return this.stopTrip(b, tick);
    let saved = this.vehicleRoutes.get(b);
    if (!saved || Math.hypot(saved.tx - to.x, saved.tz - to.z) > ROUTE_SAME_M) {
      if (b.drive.pass) {
        b.drive.reset();
        b.seek = null;
        b.drive.pass = undefined;
      }
      const pass: PassLeg = (x, z, tx, tz) => this.vehicleLeg(b, { x, z }, { x: tx, z: tz });
      const room = b.craft === "boat" ? 10 : (car.size ?? COMPACT_SIZE).halfWidth + 6;
      const corridor: PassLeg = (x, z, tx, tz) => {
        if (!pass(x, z, tx, tz)) return false;
        const d = Math.hypot(tx - x, tz - z);
        if (!d) return true;
        const ox = (tz - z) / d * room, oz = (x - tx) / d * room;
        return pass(x + ox, z + oz, tx + ox, tz + oz) && pass(x - ox, z - oz, tx - ox, tz - oz);
      };
      saved = { tx: to.x, tz: to.z, pass, corridor, x: car.x, z: car.z, failures: 0 };
      this.vehicleRoutes.set(b, saved);
    }
    const r = b.drive.route;
    if (!r && !b.drive.pass && (this.exposed(b, car) > 0 || !saved.pass(car.x, car.z, to.x, to.z))) {
      b.drive.pass = saved.corridor;
      b.drive.reset();
      b.seek = null;
      this.diverted(b, tick);
    }
    if (r) {
      let x = car.x, z = car.z;
      for (let i = Math.min(b.drive.next, r.x.length - 1); i < Math.min(r.x.length, b.drive.next + 3); i++) {
        const tx = r.x[i]!, tz = r.z[i]!;
        if ((tx !== x || tz !== z) && !saved.pass(x, z, tx, tz)) return this.replanVehicle(b, car, tick);
        x = tx;
        z = tz;
      }
    }
    return true;
  }

  private stopTrip(b: Body, tick: number): false {
    const stop = this.passengerStops.get(b);
    if (stop) {
      stop.goal = null;
      stop.retry = tick + this.world.rate;
    }
    this.bodies.drive(b.car, 0, 0, true);
    if (b.craft === "air") {
      const st = this.bodies.air?.state(b.car);
      if (st) this.bodies.air?.steer(b.car, { x: st.x, y: st.y, z: st.z, yaw: st.yaw, vx: 0, vz: 0, speed: 0, precise: true });
    }
    this.blockedTrip(b);
    return false;
  }

  private replanVehicle(b: Body, car: CarState, tick: number): false {
    const saved = this.vehicleRoutes.get(b)!;
    if (Math.hypot(saved.x - car.x, saved.z - car.z) > 6) {
      saved.failures = 0;
      saved.x = car.x;
      saved.z = car.z;
    }
    b.drive.reset();
    b.drive.pass = saved.corridor;
    b.drive.backUntil = 0;
    b.seek = null;
    this.bodies.drive(b.car, 0, 0, true);
    if (++saved.failures > 2) return this.stopTrip(b, tick);
    this.diverted(b, tick);
    return false;
  }

  /** Backing up and trying another route do not start a new wait at the same obstacle. */
  private stalled(b: Body, car: CarState, tick: number): boolean {
    let s = b.stall;
    if (!s) s = b.stall = { x: car.x, z: car.z, since: tick, last: tick, effort: 0 };
    else if (tick - s.last > this.world.rate || Math.hypot(car.x - s.x, car.z - s.z) >= STALL_M) {
      s.x = car.x;
      s.z = car.z;
      s.since = tick;
      s.effort = 0;
    }
    s.last = tick;
    if (Math.abs(b.drive.moveZ) > 1 && !b.drive.handbrake) {
      if (!s.effort) s.since = tick;
      s.effort += TURN;
    }
    if (tick - s.since < STALL_S * this.world.rate || s.effort < PEDAL_S * this.world.rate || car.speed > STANDING) return false;
    s.exit = tick;
    this.bodies.drive(b.car, 0, 0, true);
    return true;
  }

  /** Keep the vehicle in sight and let its last keys expire even if its door is blocked. */
  private leaveStalled(b: Body, tick: number): void {
    const s = b.stall!;
    if (tick < s.exit! || this.bodies.boarding?.(b.pid)) return;
    const car = this.bodies.car(b.car);
    if (car && this.bodies.seated(b.pid)) {
      if (!this.world.seen(car.x, car.z) && !this.bodies.aboard?.(b.car).length && !this.ridersSeen(b)) return this.gone(b, tick);
      s.exit = tick + this.world.rate;
      const door = this.bodies.door(b.car);
      if (door && this.exposed(b, door) === 0 && this.vehicleLeg(b, car, door)) this.bodies.alight(b.pid);
      return;
    }
    if (car) this.orphans.set(b.car, tick + 30 * this.world.rate);
    delete b.stall;
    b.car = -1;
    b.errand = null;
    b.out = b.begun = b.boarding = false;
    b.home = true;
    this.quit(b);
    // Head out on the door side, or the driver can keep shoving the parked car on foot.
    const at = this.bodies.at(b.pid);
    if (!car || !at) return;
    const dx = at.x - car.x, dz = at.z - car.z;
    const out = this.hidden(at.x, at.z, [{ name: "", x: car.x, z: car.z }], .35, 0,
      (x, z) => (x - at.x) * dx + (z - at.z) * dz > 0 && !this.exposed(b, { x, z }));
    if (!out) return;
    b.tx = out.x;
    b.tz = out.z;
    b.out = true;
    this.walk(b, PACE.walk);
  }

  /** The physical approach can cut inside a planned corner or back past a safe parking spot. */
  private pressVehicle(b: Body, car: CarState, tick: number, steer: number, gas: number, brake: boolean): boolean {
    const trip = this.vehicleRoutes.get(b);
    if (trip && (car.speed > 0.3 || gas !== 0)) {
      const v = car.along ?? car.speed, sign = Math.sign(Math.abs(v) > 0.3 ? v : gas);
      const d = (1 + car.speed * 0.35 + car.speed * car.speed / 12) * sign;
      const curve = b.craft === "boat" ? 0 : -steer / 127 * (car.size ?? COMPACT_SIZE).maxSteer / (car.size ?? COMPACT_SIZE).wheelbase;
      const yaw = car.yaw + Math.max(-0.6, Math.min(0.6, curve * d / 2));
      const x = car.x + Math.sin(yaw) * d, z = car.z + Math.cos(yaw) * d;
      if (!trip.pass(car.x, car.z, x, z)) return this.replanVehicle(b, car, tick);
    }
    this.bodies.drive(b.car, steer, gas, brake);
    return true;
  }

  /**
   * Drives its car to a point: to the car and in first if it is out of it, then along a route with a driver's keys, out
   * of the car at the end when `alight`. A car stuck (barely moved for two seconds) backs off a moment and finds its way
   * again. With no car it walks. It drives as it means to: in a hurry to a police call, getting away after trouble it
   * ran from, parking where it stops, else cruising; an admin's driver as it was ordered.
   */
  private driveTo(b: Body, tick: number, players: readonly StagePlayer[], t: { x: number; z: number }, then: "alight" | "stay" | "none", fast = false): void {
    const alight = then === "alight";
    const car = b.car >= 0 ? this.bodies.car(b.car) : null;
    if (!car) {
      // No car (none could be made): on foot, running if it is in a hurry.
      if (!b.begun) {
        b.tx = t.x;
        b.tz = t.z;
        this.walk(b, fast ? PACE.run : PACE.walk);
        b.begun = true;
      }
      if (this.there(b, 1.5)) this.advance(b, tick);
      else this.carry(b, fast ? PACE.run : PACE.walk);
      return;
    }
    if (!this.bodies.seated(b.pid)) return this.getIn(b);
    b.boarding = false;
    if (b.craft === "boat") return this.sailTo(b, tick, players, car, t, then, fast);
    let to = t;
    if (this.exposed(b, t) > 0) return void this.stopTrip(b, tick);
    if (b.errand) this.intend(b, b.errand.intent);
    else if (then !== "none" && Math.hypot(t.x - car.x, t.z - car.z) < PARK_M) {
      // Where it stops it parks: a place of its own by its goal (spotBy).
      // Chosen again where the goal has moved (a survivor it picks up walks on).
      const was = b.drive.spot ? spotFor.get(b.drive.spot) : undefined;
      if (!b.drive.spot || !was || Math.hypot(was.x - t.x, was.z - t.z) > SPOT_MOVED_M) {
        b.drive.spot = this.spotBy(b, car, t.x, t.z);
        spotFor.set(b.drive.spot, { x: t.x, z: t.z });
        if (Math.hypot(b.drive.spot.x - t.x, b.drive.spot.z - t.z) > 2) b.drive.reset();
      }
      to = b.drive.spot;
      // In a hurry it pulls up at its place and stops as it comes; else it parks there.
      this.intend(b, fast ? "hurry" : "park");
    } else this.intend(b, fast ? "hurry" : b.fled ? (b.drive.quarry ? "getaway" : "hurry") : "cruise");
    if (!this.vehicleRoute(b, car, to, tick)) return;
    this.driving = b;
    this.drivingPlayers = players;
    const turn = b.drive.turn(this.world, tick, car, to.x, to.z, this.aheadOf);
    if (turn === "done") delete b.stall;
    else if (turn !== "none" && this.stalled(b, car, tick)) return;
    if (turn === "none") {
      if (b.drive.pass) { this.stopTrip(b, tick); return; }
      // No way by road: it gets out and goes on foot.
      const door = this.bodies.door(b.car);
      if (alight && door && !this.vehicleLeg(b, car, door)) return void this.stopTrip(b, tick);
      if (alight && this.bodies.alight(b.pid)) {
        b.drive.spot = null;
        this.advance(b, tick);
      }
      return;
    }
    if (!this.pressVehicle(b, car, tick, b.drive.moveX, b.drive.moveZ, b.drive.handbrake)) return;
    if (turn !== "done" || then === "none") return;
    if (then === "stay") {
      // There, at the wheel: the script goes on from the car (a pick-up).
      this.counts.arrived++;
      b.drive.reset();
      b.drive.spot = null;
      this.advance(b, tick);
      return;
    }
    const door = this.bodies.door(b.car);
    if (door && !this.vehicleLeg(b, car, door)) return void this.stopTrip(b, tick);
    this.counts.arrived++;
    if (this.bodies.alight(b.pid) || !this.bodies.seated(b.pid)) {
      b.drive.reset();
      b.drive.spot = null;
      this.advance(b, tick);
    }
  }

  /** Sails its boat to a point along a sea route with a helm's keys, out onto the quay at the end when it alights; one
   * stuck backs off a moment and finds its way again. Its driver keeps the route and where the boat was. */
  private sailTo(b: Body, tick: number, players: readonly StagePlayer[], boat: CarState, t: { x: number; z: number }, then: "alight" | "stay" | "none", fast: boolean): void {
    const alight = then === "alight", d = b.drive;
    if (!this.vehicleRoute(b, boat, t, tick)) return;
    // Bound for a point on the water that moved off (another vessel under way): a new route to it.
    if (d.route && Math.hypot(d.route.x.at(-1)! - t.x, d.route.z.at(-1)! - t.z) > 12 && navigable(this.world, t.x, t.z)) d.route = null;
    if (!d.route) {
      // The search runs in slices over ticks; a stuck boat keeps backing off while it runs.
      const found = this.findRoute(b, boat, t, tick);
      if (found === "searching") {
        if (tick < d.backUntil) this.pressVehicle(b, boat, tick, 60, -70, false);
        else if (d.pass) this.bodies.drive(b.car, 0, 0, true);
        return;
      }
      d.route = found;
      d.next = 0;
      d.lastX = boat.x;
      d.lastZ = boat.z;
      d.lastT = tick;
      // No way by water: it stays where it is, and goes on.
      if (!d.route) {
        if (d.pass) this.stopTrip(b, tick);
        else this.advance(b, tick);
        return;
      }
    }
    if (tick < d.backUntil) {
      this.pressVehicle(b, boat, tick, 60, -70, false);
      return;
    }
    const k = seaKeys(boat, d.route, d.next, this.ahead(b, boat, players), fast ? SEA_CRUISE * 1.5 : undefined);
    d.next = k.next;
    if (k.done) {
      this.bodies.drive(b.car, 0, 0, true);
      // A boat at sea, with no quay or shore beside it, keeps its skipper at the helm.
      const land = alight ? (this.bodies.boat?.ashore(b.car) ?? null) : null;
      if (land && !this.vehicleLeg(b, boat, land)) { this.stopTrip(b, tick); return; }
      if (then === "stay" || (alight && !land)) {
        this.counts.arrived++;
        d.route = null;
        this.advance(b, tick);
        return;
      }
      if (!alight) return;
      this.counts.arrived++;
      if (this.bodies.alight(b.pid) || !this.bodies.seated(b.pid)) {
        d.route = null;
        // Off a boat it steps onto the quay, wherever the way over the side set it down.
        b.landAt = land;
        this.advance(b, tick);
      }
      return;
    }
    if (!this.pressVehicle(b, boat, tick, k.moveX, k.moveZ, k.handbrake)) return;
    if (tick - d.lastT < 2 * this.world.rate) return;
    if (Math.hypot(boat.x - d.lastX, boat.z - d.lastZ) < 0.6 && k.moveZ > 20) {
      d.backUntil = tick + Math.round(1.2 * this.world.rate);
      d.route = null;
    }
    d.lastX = boat.x;
    d.lastZ = boat.z;
    d.lastT = tick;
  }

  /** Where it stops by its goal: the free place at the kerb nearest it, else the goal as it faces, or in line short of
   * it. Never where a car stands or another of the stage's drivers means to stop. */
  private spotBy(b: Body, car: CarState, x: number, z: number): Spot {
    const taken = (sx: number, sz: number): boolean => this.spotTaken(b, car, sx, sz) || this.exposed(b, { x: sx, z: sz }) > 0;
    const kerb = kerbSpot(this.world, x, z, car, taken);
    if (kerb) return kerb;
    const size = car.size ?? COMPACT_SIZE, gap = 2 * size.halfLength + SPOT_GAP;
    const d = Math.hypot(car.x - x, car.z - z), ux = d > 0 ? (car.x - x) / d : 0, uz = d > 0 ? (car.z - z) / d : 0;
    for (let k = 0; k * gap < d; k++) {
      const sx = x + ux * gap * k, sz = z + uz * gap * k;
      if (!taken(sx, sz) && !this.world.blocked(sx, sz, size.halfWidth)) return { x: sx, z: sz, yaw: k === 0 ? car.yaw : Math.atan2(-ux, -uz), back: false };
    }
    return { x, z, yaw: car.yaw, back: false };
  }

  /** Whether a car stands at (x, z), or another driver has chosen to stop there. */
  private spotTaken(b: Body, car: CarState, x: number, z: number): boolean {
    const hl = (car.size ?? COMPACT_SIZE).halfLength;
    for (const o of this.byPid.values()) if (o !== b && o.drive.spot && Math.hypot(o.drive.spot.x - x, o.drive.spot.z - z) < 2 * hl + SPOT_GAP) return true;
    for (const m of this.world.movers?.(x, z, hl + 6, car.self ?? -1) ?? []) if (m.car && Math.hypot(m.vx, m.vz) < STANDING && Math.hypot(m.x - x, m.z - z) < hl + m.halfLength + SPOT_GAP) return true;
    return false;
  }

  private driverFor(car: number): Driver {
    return car >= 0 && this.roadDriver ? this.roadDriver() : new Driver();
  }

  /** Its driver's style for what it is doing now, made again only when that changes. */
  private intend(b: Body, intent: Intent): void {
    if (b.intent === intent) return;
    b.intent = intent;
    b.drive.style = styleOf(intent, b.c.seed, b.c.traits);
  }

  /** Where the survivor of a name is and how fast it goes, into the body's quarry; false if it is not about. */
  private track(b: Body, name: string, players: readonly StagePlayer[]): boolean {
    const q = b.quarry;
    let p: StagePlayer | null = null;
    for (const o of players) if (o.name === name) p = o;
    if (!p) return (q.seen = false);
    const tick = this.world.tick(), dt = (tick - q.t) / this.world.rate;
    if (q.seen && dt === 0) return true;
    // Its velocity from where it was, smoothed: a car or a survivor on foot alike.
    // A jump no car or body makes (a teleport) is no speed.
    if (q.seen && dt < 1 && Math.hypot(p.x - q.x, p.z - q.z) / dt < QUARRY_MOST) {
      q.vx = 0.5 * q.vx + (0.5 * (p.x - q.x)) / dt;
      q.vz = 0.5 * q.vz + (0.5 * (p.z - q.z)) / dt;
    } else q.vx = q.vz = 0;
    q.x = p.x;
    q.z = p.z;
    q.t = tick;
    q.seen = true;
    return true;
  }

  /** An admin's driver: it chases or runs from whoever ordered it (its driver picks the goals, pursue.ts), parks or
   * drives to a point, while that one is near; then it is let go and leaves as anyone does. */
  private follow(b: Body, tick: number, players: readonly StagePlayer[]): void {
    const o = b.errand!, at = this.bodies.at(b.pid), car = b.car >= 0 ? this.bodies.car(b.car) : null;
    let by: StagePlayer | null = null;
    for (const p of players) if (p.name === o.by) by = p;
    if (!at || !car || !by || Math.hypot(by.x - at.x, by.z - at.z) > ERRAND_M) {
      b.errand = null;
      b.drive.quarry = null;
      b.drive.spot = null;
      b.drive.reset();
      return this.release(b);
    }
    const q = b.quarry, pursues = o.intent === "chase" || o.intent === "getaway";
    b.drive.quarry = pursues && q.seen ? q : null;
    let tx = car.x, tz = car.z;
    if (pursues) {
      tx = q.x;
      tz = q.z;
    } else if (o.spot) {
      tx = o.spot.x;
      tz = o.spot.z;
    } else if (o.to) {
      tx = o.to.x;
      tz = o.to.z;
    }
    this.driveTo(b, tick, players, { x: tx, z: tz }, "none");
  }

  /** Whether its animal, which goes from the world when it does, is where a player can see it. */
  private mountSeen(b: Body): boolean {
    const at = b.mount !== undefined ? this.bodies.at(b.mount) : null;
    return !!at && this.world.seen(at.x, at.z);
  }

  /** Whether someone riding beside it stands where a player can see, across a ring's edge from the car's middle. */
  private ridersSeen(b: Body): boolean {
    for (const o of this.byPid.values()) {
      if (!o.passenger || o.car !== b.car) continue;
      const at = this.bodies.at(o.pid);
      if (at && this.world.seen(at.x, at.z)) return true;
    }
    return false;
  }

  /**
   * Runs a boat's route search to `t` within this tick's budget of cells. Returns the route, null if there is none, or
   * "searching" if the search needs more ticks. A failed search is not started again for ROUTE_AGAIN_S. A car's route is
   * its driver's (drive.ts Driver), a few a tick.
   */
  private findRoute(b: Body, car: CarState, t: { x: number; z: number }, tick: number): Route | null | "searching" {
    const no = b.noRoute;
    if (no && tick < no.until && Math.hypot(no.x - t.x, no.z - t.z) <= ROUTE_SAME_M) return null;
    if (b.seek && Math.hypot(b.seek.x - t.x, b.seek.z - t.z) > ROUTE_SAME_M) b.seek = null;
    if (!b.seek) {
      const search = seaSearch(this.world, car.x, car.z, t.x, t.z, b.drive.pass);
      this.counts.routes++;
      if (!search) return this.noRoute(b, t, tick);
      b.seek = { search, x: t.x, z: t.z };
    }
    if (this.routeTick !== tick) {
      this.routeTick = tick;
      this.routeLooks = ROUTE_LOOKS;
    }
    const search = b.seek.search, cells = search.cells;
    let over = false;
    // The first slice of a tick always runs; more slices only while the tick has time to spare (server/lane.ts).
    const price = b.drive.pass ? 8 : 1;
    while (!over && this.routeLooks >= price && (this.routeLooks === ROUTE_LOOKS || this.cast.may())) {
      const looks = search.looks;
      over = search.run(Math.floor(Math.min(ROUTE_SLICE, this.routeLooks) / price));
      this.routeLooks -= price * Math.max(1, search.looks - looks);
    }
    this.counts.routeCells += search.cells - cells;
    if (!over) return "searching";
    b.seek = null;
    return search.route() ?? this.noRoute(b, t, tick);
  }

  /** Remembers that no route to `t` was found, so the search is not repeated every turn. */
  private noRoute(b: Body, t: { x: number; z: number }, tick: number): null {
    b.noRoute = { x: t.x, z: t.z, until: tick + ROUTE_AGAIN_S * this.world.rate };
    this.counts.noRoute++;
    return null;
  }

  /** Out of its vehicle: to its door and in. A boat is boarded from beside its hull, by the nearer side. Once refused
   * (its way to the door blocked), it tries again. */
  private getIn(b: Body): void {
    if (b.boarding && (this.bodies.boarding?.(b.pid) ?? true)) return;
    b.boarding = false;
    const at = this.bodies.at(b.pid);
    const seat = b.passenger ? "passenger" : "driver";
    let door = this.bodies.door(b.car, seat);
    if (b.craft === "boat" && !b.passenger && at) {
      const other = this.bodies.door(b.car, "passenger"), hull = this.bodies.car(b.car);
      if (other && (!door || Math.hypot(other.x - at.x, other.z - at.z) < Math.hypot(door.x - at.x, door.z - at.z))) door = other;
      if (hull && Math.hypot(hull.x - at.x, hull.z - at.z) < 5) {
        if (this.exposed(b, hull) > 0 || !this.vehicleLeg(b, at, hull)) return this.blockedTrip(b);
        b.boarding = this.bodies.board(b.pid, b.car, seat);
        return;
      }
    }
    if (door && this.exposed(b, door) > 0) return this.blockedTrip(b);
    // The seat takes a body within 2 m of its door (server/urban.ts); nearer than that, so a walk that stops short goes on.
    if (door && at && Math.hypot(door.x - at.x, door.z - at.z) < 1.8) {
      if (!this.vehicleLeg(b, at, door)) return this.blockedTrip(b);
      b.boarding = this.bodies.board(b.pid, b.car, seat);
      return;
    }
    if (door) {
      b.tx = door.x;
      b.tz = door.z;
      this.walk(b, PACE.walk);
      this.carry(b, PACE.walk);
    }
  }

  private readonly passengerStops = new WeakMap<Body, { goal: CastPoint | null; retry: number }>();

  /** Finds a stop outside coverage, trying the direction of travel first. */
  private safeStop(b: Body, car: CarState, players: readonly StagePlayer[]): CastPoint | null {
    const w = this.world, air = b.craft === "air" ? this.bodies.air : undefined;
    for (const r of [8, 20, 40, 80, 160, 320, 640]) {
      for (let k = 0; k < 12; k++) {
        const angle = car.yaw + (b.exitTries ?? 0) * 2.39996 + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 6;
        const x = car.x + Math.sin(angle) * r, z = car.z + Math.cos(angle) * r;
        if (x < 4 || z < 4 || x > w.sizeX - 4 || z > w.sizeZ - 4) continue;
        if (air) {
          const pad = padAt(air.top, (px, pz) => this.padFree(b, px, pz, players), x, z);
          if (pad) return pad;
        } else {
          const free = b.craft === "boat" ? navigable(w, x, z) : w.ground(x, z) >= 0 && w.water(x, z) <= 0.3 && !w.blocked(x, z, (car.size ?? COMPACT_SIZE).halfWidth);
          if (!free || this.exposed(b, { x, z }) > 0) continue;
          const approach = { x: x - 4 * Math.sin(angle), z: z - 4 * Math.cos(angle) };
          if (this.exposed(b, approach) === 0 && this.vehicleLeg(b, car, { x, z })) return { x, z };
        }
      }
    }
    return null;
  }

  /** On its way out with a survivor sitting in its vehicle: down if it flies, then it waits a minute for them to get
   * out, and after that it gets out itself and leaves the vehicle where it is. */
  private waitAboard(b: Body, tick: number, players: readonly StagePlayer[]): void {
    b.held ??= tick;
    const st = b.craft === "air" ? this.bodies.air?.state(b.car) : null;
    const car = this.bodies.car(b.car);
    if (!car) return;
    let stop = this.passengerStops.get(b);
    if (!this.guarded()) {
      this.passengerStops.delete(b);
      stop = undefined;
    } else {
      const at = st ?? car;
      const pad = st && !st.grounded ? { x: b.px, y: this.bodies.air!.top(b.px, b.pz), z: b.pz } : null;
      if ((stop?.goal && this.exposed(b, stop.goal) > 0) || (!stop && (this.exposed(b, at) > 0 || (pad && this.exposed(b, pad) > 0)))) {
        stop = { goal: null, retry: tick };
        this.passengerStops.set(b, stop);
        b.air = null;
        b.drive.reset();
      }
      if (stop && !stop.goal && tick >= stop.retry) {
        stop.goal = this.safeStop(b, car, players);
        stop.retry = tick + 3 * this.world.rate;
      }
      if (stop && !stop.goal) {
        if (st) this.bodies.air!.steer(b.car, { x: st.x, y: st.y, z: st.z, yaw: st.yaw, vx: 0, vz: 0, speed: 0, precise: true });
        else this.bodies.drive(b.car, 0, 0, true);
        return;
      }
      if (!st && stop?.goal && Math.hypot(car.x - stop.goal.x, car.z - stop.goal.z) > 3.5) {
        return this.driveTo(b, tick, players, stop.goal, "none");
      }
    }
    if (st) {
      if (!b.air || b.air.how.mode !== "land") b.air = null;
      this.flyTo(b, tick, players, stop?.goal ?? (st.grounded ? st : { x: b.px, z: b.pz }), { mode: "land", stay: true }, true);
      if (!st.grounded) return;
    } else if (b.craft !== "air") this.bodies.drive(b.car, 0, 0, true);
    if (tick - b.held < 60 * this.world.rate || !this.bodies.seated(b.pid)) return;
    const exit = b.craft === "boat" ? this.bodies.boat?.ashore(b.car) : this.bodies.door(b.car);
    if (!exit || this.exposed(b, exit) > 0 || !this.vehicleLeg(b, car, exit)) return;
    if (!this.bodies.alight(b.pid)) return;
    this.bodies.air?.steer(b.car, null);
    this.orphans.set(b.car, Infinity);
    b.car = -1;
    b.out = false;
    b.held = undefined;
  }

  /**
   * Flies its helicopter to a point: to it and in first, then up, across and over it, and as `how` asks down on clear
   * ground by it (out at the end unless it stays), held over it for a while, or round it first. While anyone stands where
   * it would set down it hovers over the place, and after ten seconds looks for another. With no helicopter it walks.
   */
  private flyTo(b: Body, tick: number, players: readonly StagePlayer[], t: { x: number; z: number }, how: FlyHow, out = false): void {
    const air = this.bodies.air, st = b.car >= 0 && air ? air.state(b.car) : null;
    // With no helicopter, one in a tek suit flies it there and lands; anyone else walks.
    const suit = !st ? this.bodies.suitFly?.(b.pid, t.x, t.z) ?? null : null;
    if (suit === "flying") return;
    if (suit === "landed") {
      this.counts.landed++;
      return this.advance(b, tick);
    }
    if (!air || !st) {
      if (!b.begun) {
        b.tx = t.x;
        b.tz = t.z;
        this.walk(b, PACE.walk);
        b.begun = true;
      }
      if (this.there(b, 1.5)) this.advance(b, tick);
      else this.carry(b, PACE.walk);
      return;
    }
    if (!this.bodies.seated(b.pid)) return this.getIn(b);
    b.boarding = false;
    let fl = b.air;
    if (!fl) fl = b.air = this.flight(b, st, t, how, players);
    const free = (x: number, z: number) => this.padFree(b, x, z, players);
    let mode = how.mode;
    if (mode === "land" && this.exposed(b, { x: fl.tx, y: fl.ty, z: fl.tz }) > 0) {
      const pad = padNear(air.top, free, t.x, t.z);
      if (!pad) return void this.stopTrip(b, tick);
      Object.assign(fl, { tx: pad.x, ty: pad.y, tz: pad.z, waiting: -1 });
      this.diverted(b, tick);
    }
    if (mode === "land" && !free(fl.tx, fl.tz)) {
      // Someone is where it would come down: it holds over the place, and then tries elsewhere near.
      if (fl.waiting < 0) fl.waiting = tick;
      mode = "hover";
      if (tick - fl.waiting > 10 * this.world.rate) {
        const pad = padNear(air.top, free, t.x, t.z);
        if (pad) Object.assign(fl, { tx: pad.x, ty: pad.y, tz: pad.z, waiting: -1 });
      }
    } else fl.waiting = -1;
    if (fl.lap >= 0) {
      // Round the target first, point by point, flying through each.
      const p = lapPoint(t.x, t.z, how.round!, fl.lap, fl.lapFrom);
      fl.tx = p.x;
      fl.tz = p.z;
      airGoal(st, fl, "over");
      if (!this.clearAir(b, st, fl, "over", tick)) return;
      fl.goal.precise = false;
      if (Math.hypot(p.x - st.x, p.z - st.z) < 25) fl.lap++;
      if (fl.lap >= LAP_POINTS) Object.assign(fl, this.flight(b, st, t, { ...how, round: undefined }, players), { lap: -1 });
      air.steer(b.car, fl.goal);
      return;
    }
    const came = airGoal(st, fl, mode);
    if (!this.clearAir(b, st, fl, mode, tick)) return;
    air.steer(b.car, fl.goal);
    if (out) return;
    // Each step makes its own flight; between steps the aircraft holds to the last goal (down, or where it hovers).
    if (came === "down" && how.mode === "land") {
      const door = !how.stay ? this.bodies.door(b.car) : null;
      if (door && (this.exposed(b, door) > 0 || !this.vehicleLeg(b, st, door))) return void this.stopTrip(b, tick);
      this.counts.landed++;
      if (how.stay) {
        b.air = null;
        return this.advance(b, tick);
      }
      if (this.bodies.alight(b.pid) || !this.bodies.seated(b.pid)) {
        air.steer(b.car, null);
        b.air = null;
        this.advance(b, tick);
      }
      return;
    }
    if (came !== "over" || how.mode === "land") return;
    if (how.mode === "hover") {
      if (fl.until < 0) fl.until = tick + Math.round(this.rng.range(how.hover?.[0] ?? 10, how.hover?.[1] ?? 20) * this.world.rate);
      if (tick < fl.until) return;
    }
    this.counts.arrived++;
    b.air = null;
    this.advance(b, tick);
  }

  private clearAir(b: Body, st: AirState, fl: Flight, mode: FlyHow["mode"], tick: number): boolean {
    if (!this.guarded()) return true;
    const alt = fl.alt;
    if (!clearFlight(st, fl, mode, (a, c) => this.vehicleLeg(b, a, c))) return this.stopTrip(b, tick);
    if (alt === fl.alt) return true;
    this.diverted(b, tick);
    this.bodies.air!.steer(b.car, fl.goal);
    return false;
  }

  /** A flight to (x, z) from where the aircraft is: its height over everything on the way, and where it ends. */
  private flight(b: Body, st: AirState, t: { x: number; z: number }, how: FlyHow, players: readonly StagePlayer[]): Flight {
    const air = this.bodies.air!;
    // Down already by the place, it stays where it stands.
    const there = how.mode === "land" && st.grounded && Math.hypot(st.x - t.x, st.z - t.z) < 30 ? { x: st.x, y: st.y, z: st.z } : null;
    const pad = how.mode === "land" ? (there ?? padNear(air.top, (x, z) => this.padFree(b, x, z, players), t.x, t.z)) : null;
    const tx = pad?.x ?? t.x, tz = pad?.z ?? t.z;
    return {
      how, alt: Math.max(st.y + (st.grounded ? 20 : 0), cruiseAlt(air.top, st.x, st.z, tx, tz, how.round ?? 0)), hx: st.x, hz: st.z, risen: false, tx, ty: pad?.y ?? air.top(tx, tz), tz,
      lap: how.round ? 0 : -1, lapFrom: Math.atan2(st.x - t.x, st.z - t.z), until: -1, waiting: -1, heading: Math.atan2(tx - st.x, tz - st.z),
      goal: { x: st.x, y: st.y, z: st.z, yaw: st.yaw, vx: 0, vz: 0, speed: 0, precise: false } satisfies CarrierGoal,
    };
  }

  /** Whether a helicopter may set down at (x, z): dry, and nobody within CLEAR_M, a survivor or anyone else not in it. */
  private padFree(b: Body, x: number, z: number, players: readonly StagePlayer[]): boolean {
    if (this.world.water(x, z) > 0.1) return false;
    if (this.guarded() && this.exposed(b, { x, y: this.bodies.air!.top(x, z), z }) > 0) return false;
    for (const p of players) if (Math.hypot(p.x - x, p.z - z) < CLEAR_M && !this.bodies.aboard?.(b.car).includes(p.name)) return false;
    for (const o of this.byPid.values()) {
      if (o === b || o.car === b.car) continue;
      const at = this.bodies.at(o.pid);
      if (at && Math.hypot(at.x - x, at.z - z) < CLEAR_M) return false;
    }
    return true;
  }

  /** Someone, or another of the stage's bodies, in front of the car within its stopping distance. */
  private ahead(b: Body, car: CarState, players: readonly StagePlayer[]): boolean {
    for (const p of players) if (inCone(car, p.x, p.z)) return true;
    for (const o of this.byPid.values()) {
      if (o === b || (o.car >= 0 && o.car === b.car) || this.bodies.seated(o.pid)) continue;
      const at = this.bodies.at(o.pid);
      if (at && inCone(car, at.x, at.z)) return true;
    }
    return false;
  }

  private guarded(): boolean {
    return !!this.world.exposure && (this.world.defended?.() ?? true);
  }

  private exposed(b: Body, from: CastPoint, to?: CastPoint): number {
    if (!this.guarded()) return 0;
    if (b.partyTick !== this.world.tick()) {
      const party = b.party ??= [];
      party.length = 0;
      party.push(b.pid);
      if (b.mount !== undefined) party.push(b.mount);
      const sc = b.story && this.cast.scenes.get(b.story.scene);
      if (sc?.roles.some((r) => r.creature?.owner && r.creature.owner === b.part?.role)) {
        for (const pet of this.petsOf(b)) party.push(pet.pid);
      }
      b.partyTick = this.world.tick();
    }
    return this.world.exposure!(from, to, b.party);
  }

  /** One speaker describes a diversion to people nearby. */
  private diverted(b: Body, tick: number, stop?: string): void {
    if (b.beast || tick < (b.warnAgain ?? 0)) return;
    const at = this.bodies.at(b.pid);
    if (!at || !this.world.seen(at.x, at.z)) return;
    while (this.warnings.length && this.warnings[0]!.until <= tick) this.warnings.shift();
    if (this.warnings.some((w) => Math.hypot(w.x - at.x, w.z - at.z) < 45)) return;
    const until = tick + 45 * this.world.rate;
    this.bodies.say(b.pid, b.c.name, stop ? `That approach has turrets. Try ${stop}.` : "Turrets that way. Keep clear.");
    this.warnings.push({ x: at.x, z: at.z, until });
    b.warnAgain = until;
    this.counts.said++;
  }

  /** The active verb finishes its turn before the stage releases its story. */
  private blockedTrip(b: Body): void {
    this.declined.add(b);
    this.stand(b);
    if (b.car >= 0 && !b.passenger && this.bodies.seated(b.pid) && b.craft !== "air") this.bodies.drive(b.car, 0, 0, true);
  }

  private turnBack(b: Body, tick: number, changeStop = true): void {
    const step = this.stepOf(b);
    if (changeStop && b.lastStop !== undefined && step && "to" in step && typeof step.to === "object" && "spot" in step.to) {
      (b.passedStops ??= new Set()).add(b.lastStop);
      const at = this.bodies.at(b.pid);
      const next = at && b.story ? this.chooseStop(b, step.to.spot, at) : null;
      if (next) {
        b.tx = next.x;
        b.tz = next.z;
        b.begun = false;
        b.drive.reset();
        b.drive.spot = null;
        b.seek = b.noRoute = null;
        b.air = null;
        this.feet.forget(b.pid);
        this.diverted(b, tick, next.name);
        return;
      }
    }
    this.declined.delete(b);
    this.diverted(b, tick);
    if (b.story) {
      b.story.history.push("The approach was covered by turrets.");
      this.cast.finish(b.story, tick, true);
    }
    b.home = true;
    b.errand = null;
    b.out = false;
    b.fleeing = false;
    b.down = b.fleeAfter = b.watching = b.gun = null;
    b.aside = 0;
    b.held = undefined;
    b.drive.reset();
    b.drive.spot = null;
    b.seek = b.noRoute = null;
    b.air = null;
    b.exitTries = (b.exitTries ?? 0) + 1;
    b.retryExit = tick + this.world.rate;
    this.bodies.calm(b.pid);
    this.stand(b);
  }

  /** A defence can come online around people already standing or travelling. */
  private avoidTurrets(b: Body, tick: number): boolean {
    if (!this.guarded()) {
      b.escape = undefined;
      return false;
    }
    const seated = b.car >= 0 && this.bodies.seated(b.pid);
    if (seated && b.passenger) return false;
    if (!b.escape && tick < (b.checkTurrets ?? 0)) return false;
    const carrier = seated ? (b.craft === "air" ? this.bodies.air?.state(b.car) : this.bodies.car(b.car)) : null;
    const at = carrier ?? this.bodies.at(b.saddled ? b.mount! : b.pid);
    if (!at) return false;
    const risk = this.exposed(b, at);
    if (risk === 0) {
      if (b.escape) {
        this.stand(b);
        b.out = false;
      }
      b.escape = undefined;
      b.checkTurrets = tick + Math.max(1, Math.floor(this.world.rate / 2)) + b.pid % TURN;
      return false;
    }
    if (b.story || b.errand) {
      this.turnBack(b, tick, false);
    }
    if (seated || (!this.world.seen(at.x, at.z) && !this.mountSeen(b))) return false;
    if (tick >= (b.checkTurrets ?? 0) || !b.escape) {
      const e = wayOut(this.world, at, risk, (a, c) => this.exposed(b, a, c), b.saddled || b.beast ? 1.2 : 0.35);
      b.escape = e ?? at;
      b.checkTurrets = tick + (e ? this.world.rate : 2 * this.world.rate) + b.pid % TURN;
      this.bodies.goTo(b.pid, b.escape.x, b.escape.z, e ? PACE.run : PACE.stay);
    }
    if (!this.bodies.awake(b.pid)) this.sleepWalk(b, at, b.escape, PACE.run);
    return true;
  }

  private walkAim(b: Body, to: CastPoint, pace: number): void {
    const last = b.footAim;
    if (last && last.x === to.x && last.z === to.z && last.pace === pace) return;
    this.bodies.goTo(b.pid, to.x, to.z, pace);
    b.footAim = { x: to.x, z: to.z, pace };
  }

  private footGoal(b: Body, at: CastPoint): CastPoint | "wait" | null {
    const goal = { x: b.tx, z: b.tz };
    if (!this.guarded()) return goal;
    const next = this.feet.next(this.world, b.pid, at, goal, this.world.tick(), (a, c) => this.exposed(b, a, c), b.saddled || b.beast ? 1.2 : 0.35);
    if (next === null) this.blockedTrip(b);
    else if (this.feet.detouring(b.pid)) this.diverted(b, this.world.tick());
    return next;
  }

  private walk(b: Body, pace: number): void {
    this.bodies.stopEmote(b.pid);
    b.walking = true;
    if (!this.guarded()) {
      this.feet.forget(b.pid);
      delete b.footAim;
      return this.bodies.goTo(b.pid, b.tx, b.tz, pace);
    }
    const at = this.bodies.at(b.saddled ? b.mount! : b.pid);
    if (!at) return;
    const to = this.footGoal(b, at);
    if (to === "wait") this.walkAim(b, at, PACE.stay);
    else if (to) this.walkAim(b, to, pace);
  }

  private carry(b: Body, pace: number): void {
    if (b.car >= 0 && this.bodies.seated(b.pid) || this.declined.has(b)) return;
    const awake = this.bodies.awake(b.pid), guarded = this.guarded();
    if (awake && (!guarded || !b.walking)) {
      if (!guarded && b.footAim && b.walking) {
        this.feet.forget(b.pid);
        delete b.footAim;
        this.bodies.goTo(b.pid, b.tx, b.tz, pace);
      }
      return;
    }
    const at = this.bodies.at(b.saddled ? b.mount! : b.pid);
    if (!at) return;
    const to = this.footGoal(b, at);
    if (!to) return;
    if (to === "wait") this.walkAim(b, at, PACE.stay);
    else if (!awake) this.sleepWalk(b, at, to, pace);
    else this.walkAim(b, to, pace);
  }

  private sleepWalk(b: Body, at: CastPoint, to: CastPoint, pace: number): void {
    const dx = to.x - at.x, dz = to.z - at.z, d = Math.hypot(dx, dz);
    if (d < 0.5) return;
    const step = Math.min(d, (SPEED[pace] ?? 2.5) * (TURN / this.world.rate));
    this.bodies.place(b.pid, at.x + (dx / d) * step, at.z + (dz / d) * step);
    this.counts.slept++;
  }

  private there(b: Body, r: number): boolean {
    // A rider sits a little off its animal's middle, which is what walks to the goal.
    const at = this.bodies.at(b.saddled ? b.mount! : b.pid);
    return !this.declined.has(b) && !!at && Math.hypot(at.x - b.tx, at.z - b.tz) <= r;
  }

  /** Stands where it is, and stays: no wandering off while it waits, serves or emotes. */
  private stand(b: Body): void {
    b.walking = false;
    delete b.footAim;
    this.feet.forget(b.pid);
    const at = this.bodies.at(b.pid);
    if (at) this.bodies.goTo(b.pid, at.x, at.z, PACE.stay);
  }

  private hold(b: Body, tick: number, seconds: number): void {
    this.stand(b);
    b.until = tick + Math.round(seconds * this.world.rate);
    b.begun = true;
  }

  private queueAt(s: Story): Queue {
    let q = this.queues.get(s.spot);
    if (!q) {
      const spot = this.cast.spots.all[s.spot];
      q = new Queue({ x: spot?.x ?? s.x, z: spot?.z ?? s.z, yaw: spot?.queue?.yaw ?? 0, spacing: spot?.queue?.spacing ?? 0.9 }, 24);
      this.queues.set(s.spot, q);
    }
    return q;
  }

  /** Where a target is for this body: the scene's place (each a little apart), a free slot about it, the nearest of
   * the story's players, another role's first body, a spot of a kind nearby, or the way out. */
  private target(b: Body, t: Target, players: readonly CastPlayer[]): { x: number; z: number } {
    const s = b.story!;
    const k = s.parts.indexOf(b.part!);
    const at = this.bodies.at(b.pid) ?? { x: s.x, z: s.z };
    if (t === "place") return k === 0 ? { x: s.x, z: s.z } : { x: s.x + Math.sin(k * 2.4) * 1.3, z: s.z + Math.cos(k * 2.4) * 1.3 };
    if (t === "slot") {
      const r = 1.6 * Math.sqrt(k + 1);
      return { x: s.x + Math.sin(k * 2.39996) * r, z: s.z + Math.cos(k * 2.39996) * r };
    }
    if (t === "player" || t === "culprit") {
      let best: CastPlayer | null = null;
      for (const p of players) if ((t === "culprit" ? p.name === s.slots.culprit : s.for.includes(p.name) || s.engaged.includes(p.name)) && (!best || Math.hypot(p.x - at.x, p.z - at.z) < Math.hypot(best.x - at.x, best.z - at.z))) best = p;
      if (!best) return { x: s.x, z: s.z };
      const d = Math.hypot(at.x - best.x, at.z - best.z) || 1;
      return { x: best.x + ((at.x - best.x) / d) * 2.5, z: best.z + ((at.z - best.z) / d) * 2.5 };
    }
    if (t === "out") return this.hidden(at.x, at.z, players) ?? at;
    if (t === "wild") {
      const w = this.bodies.beast?.near(at.x, at.z, WILD_M, false) ?? -1;
      return (w >= 0 ? this.bodies.at(w) : null) ?? { x: s.x, z: s.z };
    }
    if ("role" in t) {
      for (const p of s.parts) {
        if (p.role !== t.role || p.pid === undefined) continue;
        const o = this.bodies.at(p.pid);
        if (o) return { x: o.x + 1.2, z: o.z };
      }
      return { x: s.x, z: s.z };
    }
    const stop = this.chooseStop(b, t.spot, at);
    return stop ?? { x: s.x, z: s.z };
  }

  private chooseStop(b: Body, tag: SpotTag, at: CastPoint) {
    if (b.lastStop !== undefined && this.guarded() && !b.passedStops?.has(b.lastStop)) {
      const held = this.cast.spots.all[b.lastStop];
      if (held?.tags.includes(tag) && this.exposed(b, held) === 0) return held;
    }
    const spots = this.cast.spots.tagged(b.story!.region, [tag]);
    let best = -1, bestD = Infinity, nearestDenied = Infinity;
    for (const i of spots) {
      const sp = this.cast.spots.all[i]!, d = Math.hypot(sp.x - at.x, sp.z - at.z);
      if (d <= 8 || d >= bestD) continue;
      if (b.passedStops?.has(i) || this.exposed(b, sp) > 0) {
        nearestDenied = Math.min(nearestDenied, d);
        continue;
      }
      best = i;
      bestD = d;
    }
    if (nearestDenied < Infinity && nearestDenied <= bestD) {
      if (best < 0) this.blockedTrip(b);
      else this.diverted(b, this.world.tick(), this.cast.spots.all[best]!.name);
    }
    if (best >= 0) b.lastStop = best;
    return best >= 0 ? this.cast.spots.all[best]! : null;
  }

  /** Says a line of a kind: the planner's own for this story if it wrote one, else one of the archetype's or the scene's. */
  private speak(b: Body, key: string): boolean {
    const a = this.cast.people.archetype(b.c.archetype)!;
    const sc = b.story ? this.cast.scenes.get(b.story.scene) : undefined;
    const own = b.story?.slots[`line.${key}`];
    const pool = [...(a.lines[key] ?? []), ...(sc?.lines?.[key] ?? [])];
    const text = own ?? pool[this.rng.int(pool.length)];
    if (!text) return false;
    this.bodies.say(b.pid, b.c.name, fill(text, b.story?.slots));
    this.counts.said++;
    return true;
  }

  // --- Reactions ----------------------------------------------------------------------------------------------------

  private react(b: Body, tick: number, players: readonly StagePlayer[]): void {
    if (tick - b.lastReact < REACT_GAP * this.world.rate || b.aside > tick || b.gun) return;
    const at = this.bodies.at(b.pid);
    if (!at) return;
    const firstName = b.c.name.split(" ").at(-1)!.toLowerCase();
    for (const p of players) {
      const d = Math.hypot(p.x - at.x, p.z - at.z);
      let on: Stimulus | null = null;
      const talk = this.heard.find((h) => h.speaker === p.name && (Math.hypot(h.x - at.x, h.z - at.z) <= NOTICE_M || h.text.toLowerCase().includes(firstName)));
      if (talk) on = "talk";
      else if (d > NOTICE_M) {
        b.stareSince.delete(p.name);
        continue;
      } else if (p.emote && WAVES.has(p.emote)) on = "wave";
      else {
        const looking = p.yaw !== undefined && Math.abs(angle(p.yaw - Math.atan2(at.x - p.x, at.z - p.z))) < STARE_RAD;
        if (looking) {
          const since = b.stareSince.get(p.name) ?? tick;
          b.stareSince.set(p.name, since);
          if (tick - since >= STARE_S * this.world.rate) on = "stare";
        } else b.stareSince.delete(p.name);
        // A known menace is near from further off: people step aside sooner.
        if (!on && (d <= NEAR_M || (d <= WARY_NEAR_M && this.menace.known(p.name, at.x, at.z, b.c.relations[p.name]?.stance) >= WARY))) on = "near";
      }
      if (!on) continue;
      const key = `${p.name}:${on}`;
      if (tick - (b.reacted.get(key) ?? -Infinity) < REACT_AGAIN * this.world.rate) continue;
      b.reacted.set(key, tick);
      if (talk) this.heard.splice(this.heard.indexOf(talk), 1);
      const s = b.story!;
      this.respond(b, on, p, tick, at);
      this.poke(s, on, p, tick, b.pid);
      return;
    }
  }

  private respond(b: Body, on: Stimulus, p: StagePlayer, tick: number, at: { x: number; z: number }, urgent = false, inc?: Incident): void {
    if (urgent) b.lastReact = -Infinity;
    const a = this.cast.people.archetype(b.c.archetype)!;
    const tableId = b.beast ? (b.beast.tame ? PET_REACTIONS : WILD_REACTIONS) : a.reactions;
    const table = this.cat.reactions.find((t) => t.id === tableId);
    // Rows for a known menace are read only for a player people here know of; rows for a standing, for one of a side.
    const known = p.name && table?.rows.some((r) => r.menace !== undefined && r.on === on) ? this.menace.known(p.name, at.x, at.z, b.c.relations[p.name]?.stance) : 0;
    const standing = p.name && a.faction && table?.rows.some((r) => r.standing !== undefined && r.on === on) ? this.menace.standing(p.name, a.faction) : 0;
    const row = table?.rows.find((r) => r.on === on && (r.menace === undefined || known >= r.menace) && (r.standing === undefined || (r.standing > 0 ? standing >= r.standing : standing <= r.standing)) && traitsFit(b.c.traits, r.if) && (r.chance === undefined || this.rng.float() < r.chance));
    if (!row) return;
    b.lastReact = tick;
    this.counts.reactions++;
    this.answers[row.do] = (this.answers[row.do] ?? 0) + 1;
    const s = b.story!;
    // Engaging a person makes it someone: featured, and it remembers the player.
    if (on === "talk" || on === "wave" || on === "stare") {
      const warmth = on === "stare" ? -0.02 : 0.05;
      this.cast.people.met(b.c, p.name, warmth, `${p.name} ${on === "talk" ? "spoke to me" : on === "wave" ? "waved" : "stared"}; I ${describe(row.do)}`, tick);
      if (!s.engaged.includes(p.name)) s.engaged.push(p.name);
      s.importance = Math.min(1, s.importance + 0.1);
      this.cast.engaged(s);
    }
    this.act(b, row.do, row.line, p, tick, at, inc, on);
  }

  private act(b: Body, r: Response, line: string | undefined, p: StagePlayer, tick: number, at: { x: number; z: number }, inc?: Incident, on?: Stimulus): void {
    const aside = (s: number) => (b.aside = tick + Math.round(s * this.world.rate));
    // Whatever it does now, it is up off the ground.
    if (b.down && r !== "play_dead") {
      b.down = null;
      this.bodies.stopEmote(b.pid);
    }
    switch (r) {
      case "beg":
        this.stand(b);
        this.bodies.face(b.pid, p.x, p.z);
        this.bodies.emote(b.pid, "kneel");
        aside(6 + this.rng.float() * 3);
        break;
      case "bargain":
        if (!this.bargain(b, p, tick)) return this.act(b, "beg", "beg", p, tick, at, inc, on);
        return;
      case "surrender":
        this.surrender(b, p, tick);
        aside(5 + this.rng.float() * 2);
        break;
      case "play_dead":
        this.stand(b);
        this.bodies.emote(b.pid, "play_dead");
        b.down = { player: p.name, since: tick, away: -1 };
        // It lies until the player goes (lieStill), or ten minutes at most.
        aside(600);
        break;
      case "call_friend":
        this.callFriend(b, p, tick);
        this.stand(b);
        this.bodies.face(b.pid, p.x, p.z);
        this.bodies.emote(b.pid, "phone");
        aside(4);
        break;
      case "film":
        this.film(b, p, tick, at, inc);
        break;
      case "fight_well": {
        // It squares up only if it can fight: its aim with a gun in hand, else its skill. One who cannot backs off.
        const a = this.cast.people.archetype(b.c.archetype)!;
        const armed = !!this.bodies.gun?.held(b.pid);
        if ((armed ? (a.aim ?? 0.2) : (a.skill ?? 0.3)) >= 0.5) return this.act(b, "fight", line, p, tick, at, inc, on);
        const dx = at.x - p.x, dz = at.z - p.z, d = Math.hypot(dx, dz) || 1;
        const step = { x: at.x + (dx / d) * 3, z: at.z + (dz / d) * 3 };
        if (this.exposed(b, at, step) === 0) this.bodies.goTo(b.pid, step.x, step.z, PACE.walk);
        this.bodies.face(b.pid, p.x, p.z);
        aside(3);
        break;
      }
      case "run_to_cop":
        if (!this.runToCop(b, p, tick, at, inc)) return this.act(b, "call_cop", line, p, tick, at, inc, on);
        break;
      case "ignore":
        return;
      case "glance":
        this.stand(b);
        this.bodies.face(b.pid, p.x, p.z);
        aside(1.5);
        break;
      case "wave":
        this.stand(b);
        this.bodies.face(b.pid, p.x, p.z);
        this.bodies.emote(b.pid, "wave");
        aside(2.5);
        break;
      case "say":
        this.stand(b);
        this.bodies.face(b.pid, p.x, p.z);
        aside(2);
        break;
      case "step_aside": {
        const dx = at.x - p.x, dz = at.z - p.z, d = Math.hypot(dx, dz) || 1;
        // Out of the player's way, to its side.
        const step = { x: at.x + (-dz / d) * 1.8 + (dx / d) * 0.6, z: at.z + (dx / d) * 1.8 + (dz / d) * 0.6 };
        if (this.exposed(b, at, step) === 0) this.bodies.goTo(b.pid, step.x, step.z, PACE.walk);
        aside(2);
        break;
      }
      case "cower":
        // Frozen a moment, then it runs (from trouble), or gets up and goes on.
        this.stand(b);
        this.bodies.emote(b.pid, "cower");
        this.counts.cowered++;
        if (inc) b.fleeAfter = { x: inc.x, z: inc.z, cry: inc.cry };
        aside(4 + this.rng.float() * 3);
        break;
      case "watch":
        // An officer keeps an eye on a player where it stands, and goes on with its beat after.
        if (!inc && b.c.archetype === "cast:cop") {
          this.stand(b);
          this.bodies.face(b.pid, p.x, p.z);
          this.bodies.emote(b.pid, "watching_you");
          this.counts.watched++;
          aside(6);
          break;
        }
        this.watch(b, tick, at, inc ? { x: inc.x, z: inc.z } : p, WATCH_M);
        break;
      case "heel": {
        // An animal runs to its owner's side and keeps by it a while; one with no owner about runs, or looks.
        const owner = this.ownerOf(b);
        if (!owner) return this.act(b, b.beast?.tame === false || b.thrown ? "flee" : "glance", line, p, tick, at, inc, on);
        this.bodies.calm(b.pid);
        b.order = { what: "follow", by: owner.pid, foe: null, until: tick + Math.round(HEEL_S * this.world.rate), begun: false };
        break;
      }
      case "sound":
        this.stand(b);
        this.bodies.face(b.pid, p.x, p.z);
        this.bodies.beast?.sound(b.pid);
        aside(2);
        break;
      case "fight": {
        // Goes for the survivor who did it, or the beast or person that did, unless the server wants no fights at all; a
        // fight breaks off as a scene's does. An officer never turns on another.
        const foe = p.name ? { player: p.name } : p.pid !== undefined && !(b.c.archetype === "cast:cop" && this.copPid(p.pid)) ? { pid: p.pid } : null;
        // An animal goes for a survivor only as its scene allows: else it runs to its owner, or away.
        if (b.beast && p.name && !this.bites(b, p.name, tick)) return this.act(b, b.beast.tame && this.ownerOf(b) ? "heel" : "flee", undefined, p, tick, at, inc, on);
        if (this.cast.settings.hostility >= 1 && foe && this.engage(b, foe, tick)) {
          aside(FIGHT_MOST);
          break;
        }
        // Trouble with nobody to go for (a brawl of the world's own): an officer stands over it and clears the area.
        if (inc && b.c.archetype === "cast:cop") {
          this.watch(b, tick, at, inc, 8);
          break;
        }
        this.run(b, tick, p, inc?.cry);
        break;
      }
      case "call_cop": {
        // The nearest officer of the stage's comes for whoever did it, police are called to the place; the caller runs.
        let cop: Body | null = null, best = COP_M;
        for (const o of this.byPid.values()) {
          if (o === b || o.c.archetype !== "cast:cop") continue;
          const oa = this.bodies.at(o.pid);
          const d = oa ? Math.hypot(oa.x - at.x, oa.z - at.z) : Infinity;
          if (d < best) (cop = o), (best = d);
        }
        if (cop && p.name && this.cast.settings.hostility >= 1 && this.engage(cop, { player: p.name }, tick)) {
          cop.aside = tick + Math.round(FIGHT_MOST * this.world.rate);
          this.cast.people.remember(cop.c, `came when ${b.c.name} called about ${p.name}`, tick, true);
        }
        this.counts.calls++;
        // Police called about a pest come to look, not to fight.
        const pest = on === "harassed";
        this.cast.respond(p.x, p.z, pest ? null : p.name || null, tick);
        this.run(b, tick, p, inc?.cry, !pest);
        break;
      }
      case "flee":
        // One that gets away from a pest goes quietly; from harm, it screams.
        this.run(b, tick, p, inc?.cry, on !== "harassed" && on !== "near" && on !== "stare");
        break;
    }
    // A few cries per incident, not a chorus.
    if (line && inc) {
      if (inc.cry.n >= CRIES) return;
      inc.cry.n++;
      this.counts.cries++;
    }
    if (line) this.speak(b, line);
  }

  /**
   * Hands the player something from its bag to be left alone ("Take my jerky and go"), and goes: all it carries of one
   * thing, not what it holds nor its rounds. It is robbery all the same. False when it has nothing to give.
   */
  private bargain(b: Body, p: StagePlayer, tick: number): boolean {
    const bag = this.bodies.bag?.carried(b.pid);
    if (!bag || !p.name) return false;
    const offers = Object.entries(bag.items).filter(([item]) => item !== bag.held && !item.startsWith("core:round"));
    if (!offers.length) return false;
    const [item, have] = offers[this.rng.int(offers.length)]!;
    const n = this.bodies.bag!.hand(b.pid, p.name, item, have);
    if (n <= 0) return false;
    this.robbed(b, p, `${n} ${this.itemName(item)}`, tick);
    this.stand(b);
    this.bodies.face(b.pid, p.x, p.z);
    const text = fill(this.lineFor(b.pid, "bargain") || "Take it. Just go.", { item: this.itemName(item) });
    this.bodies.say(b.pid, b.c.name, text);
    this.counts.said++;
    this.cast.survivors.notice(p.name, `${b.c.name} gives you ${n} ${this.itemName(item)} to be left alone.`);
    // It goes on its way, the player paid off: no call to the police.
    this.quit(b);
    b.aside = tick + Math.round(1.5 * this.world.rate);
    return true;
  }

  /** Hands up: it drops what it holds and what it carries at its feet, and goes once the player lets it. */
  private surrender(b: Body, p: StagePlayer, tick: number): void {
    this.stand(b);
    this.bodies.face(b.pid, p.x, p.z);
    this.bodies.emote(b.pid, "stop");
    const bag = this.bodies.bag?.carried(b.pid);
    const items = bag ? Object.keys(bag.items) : [];
    if (bag?.held) this.bodies.hold(b.pid, null);
    const n = items.length ? this.bodies.bag!.drop(b.pid, items) : 0;
    if (n > 0 && p.name) this.robbed(b, p, "what it had", tick);
    this.quit(b);
  }

  /** It was robbed by a player: its menace rises, the person remembers, and a vendor's takings are an insurance claim. */
  private robbed(b: Body, p: StagePlayer, what: string, tick: number): void {
    this.counts.robbed++;
    const at = this.bodies.at(b.pid) ?? p;
    this.harm(b, p.name, ROB * this.weight(b), at.x, at.z);
    this.cast.people.met(b.c, p.name, -0.4, `${p.name} robbed me of ${what}`, tick);
    this.cast.people.remember(b.c, `${p.name} robbed me`, tick, true);
    if (b.c.archetype === "cast:vendor") this.menace.later(p.name, ADJUSTER, { ...this.menace.slots(b.c.name, "robbed"), what: "food cart" });
    const s = b.story;
    if (s) {
      s.history.push(`${p.name} robbed ${b.c.name}`);
      s.importance = Math.min(1, s.importance + 0.3);
    }
  }

  /** A friend comes to its side: a little story of its own, at it, for the player who is trouble. A gang member's are two. */
  private callFriend(b: Body, p: StagePlayer, tick: number): void {
    if (b.called || !p.name) return;
    b.called = true;
    const at = this.bodies.at(b.pid);
    if (!at) return;
    const s = this.cast.play(BACKUP[b.c.archetype] ?? FRIEND, at, { why: `${b.c.name} called a friend about ${p.name}` });
    if (!s) return;
    s.slots.culprit = p.name;
    s.slots.friend = b.c.name;
    s.lead = p.name;
    if (!s.for.includes(p.name)) s.for.push(p.name);
    this.cast.people.remember(b.c, `called a friend about ${p.name}`, tick);
  }

  /** Films it: its phone out at the player or the trouble, and the story counts for more. What it films is heard of. */
  private film(b: Body, p: StagePlayer, tick: number, at: { x: number; z: number }, inc?: Incident): void {
    const s = b.story;
    if (s) s.importance = Math.min(1, s.importance + 0.2);
    const who = inc?.by ?? p.name;
    if (who) this.menace.feed(who, at.x, at.z, FILMED);
    if (inc) {
      this.watch(b, tick, at, inc, Math.hypot(at.x - inc.x, at.z - inc.z));
      return;
    }
    this.stand(b);
    this.bodies.face(b.pid, p.x, p.z);
    this.bodies.emote(b.pid, "phone");
    b.aside = tick + Math.round((8 + this.rng.float() * 4) * this.world.rate);
  }

  /**
   * Runs to the nearest officer of the stage's, who comes for the player: to fight one who hurt someone, else to watch
   * it. False when no officer is near enough.
   */
  private runToCop(b: Body, p: StagePlayer, tick: number, at: { x: number; z: number }, inc?: Incident): boolean {
    let cop: Body | null = null, best = COP_RUN_M;
    for (const o of this.byPid.values()) {
      if (o === b || o.c.archetype !== "cast:cop") continue;
      const oa = this.bodies.at(o.pid);
      const d = oa ? Math.hypot(oa.x - at.x, oa.z - at.z) : Infinity;
      if (d < best) (cop = o), (best = d);
    }
    const ca = cop && this.bodies.at(cop.pid);
    if (!cop || !ca) return false;
    this.quit(b);
    b.tx = ca.x + 1.5;
    b.tz = ca.z;
    b.begun = false;
    b.out = true;
    b.fleeing = true;
    this.bodies.stopEmote(b.pid);
    this.walk(b, PACE.run);
    this.counts.fled++;
    this.counts.calls++;
    if (!p.name || cop.gun || this.bodies.fighting(cop.pid)) return true;
    const hurt = (inc && inc.kind !== "panic") || this.knownTo(b.pid, p.name) >= FEARED;
    if (hurt && this.cast.settings.hostility >= 1 && this.engage(cop, { player: p.name }, tick)) {
      cop.aside = tick + Math.round(FIGHT_MOST * this.world.rate);
      this.cast.people.remember(cop.c, `${b.c.name} ran to me about ${p.name}`, tick, true);
    } else this.act(cop, "watch", "eye", p, tick, ca);
    return true;
  }

  private copPid(pid: number): boolean {
    return this.byPid.get(pid)?.c.archetype === "cast:cop";
  }

  /** Runs from trouble: a stretch straight away from it, then out of sight; its story is over for it. Running from a
   * fight, a shot or a blast, it screams, and those a few strides off take fright too. */
  private run(b: Body, tick: number, from: StagePlayer, cry?: { n: number }, scream = true): void {
    this.quit(b);
    const at = this.bodies.at(b.pid);
    if (!at) return;
    b.fled = { by: from.name || b.fled?.by || null };
    b.begun = false;
    b.gun = null;
    this.counts.fled++;
    if (b.car >= 0 && !b.passenger && this.bodies.seated(b.pid)) {
      // At its own wheel it drives off, out of sight, rather than running from the car.
      b.out = false;
      b.drive.spot = null;
    } else {
      let dx = at.x - from.x, dz = at.z - from.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5) {
        const a = this.rng.float() * Math.PI * 2;
        dx = Math.sin(a);
        dz = Math.cos(a);
      } else {
        dx /= d;
        dz /= d;
      }
      b.tx = Math.min(this.world.sizeX - 4, Math.max(4, at.x + dx * FLEE_M));
      b.tz = Math.min(this.world.sizeZ - 4, Math.max(4, at.z + dz * FLEE_M));
      b.out = true;
      b.fleeing = true;
      this.bodies.stopEmote(b.pid);
      this.walk(b, PACE.run);
    }
    if (!b.screamed && scream) {
      b.screamed = true;
      this.incident(at.x, at.z, "panic", null, null, cry ?? { n: CRIES });
    }
  }

  /** Keeps back from trouble and watches: to a place `keep` metres off it on its own side, then facing it, its phone out,
   * for a while; then it goes on its way out. */
  private watch(b: Body, tick: number, at: { x: number; z: number }, from: { x: number; z: number }, keep: number): void {
    const dx = at.x - from.x, dz = at.z - from.z, d = Math.hypot(dx, dz) || 1;
    const r = Math.max(keep, d);
    b.tx = from.x + (dx / d) * r;
    b.tz = from.z + (dz / d) * r;
    b.watching = { x: from.x, z: from.z };
    b.begun = false;
    this.bodies.stopEmote(b.pid);
    this.walk(b, PACE.walk);
    b.aside = tick + Math.round((12 + this.rng.float() * 8) * this.world.rate);
    this.counts.watched++;
  }
}


/** A new body for a person in the world, in no story yet: what it keeps for as long as it is in the world. */
function body(pid: number, c: Character, car: number, x: number, z: number, tick: number, rate: number, drive: Driver): Body {
  // Its day is drawn from its seed, so the stage's own rolls go as they did.
  const seed = c.seed >>> 0, share = ((seed >>> 8) % 1000) / 1000;
  return {
    pid, c, story: null, storyId: null, part: null, begun: false, until: 0, tx: 0, tz: 0, outX: 0, outZ: 0, out: false, aside: 0, lastReact: -Infinity, reacted: new Map(),
    stareSince: new Map(), served: false, car, drive, seek: null, noRoute: null, boarding: car >= 0, passenger: false, noticed: new Set(),
    lastIncident: -Infinity, fleeing: false, screamed: false, fleeAfter: null, watching: null, killer: null, first: new Set(), hurtBy: new Set(), down: null, called: false,
    mattered: c.tier === "featured" || c.person !== undefined, shaken: false, home: false, played: 0, most: DAY_STORIES[0] + (seed % (DAY_STORIES[1] - DAY_STORIES[0] + 1)),
    dayEnd: tick + Math.round((DAY_S[0] + share * (DAY_S[1] - DAY_S[0])) * rate), px: x, pz: z,
    fled: null, intent: null, errand: null, quarry: { x: 0, z: 0, vx: 0, vz: 0, seen: false, t: 0 },
  };
}

/** A body begins a part of a story afresh: what it was doing for its last story is let go, what it knows is kept. */
function fresh(b: Body, s: Story, part: Part): void {
  delete b.lastStop;
  delete b.passedStops;
  b.story = s;
  b.storyId = s.id;
  b.part = part;
  b.begun = false;
  b.until = 0;
  b.out = false;
  b.aside = 0;
  b.served = false;
  b.drive.reset();
  b.seek = null;
  b.noRoute = null;
  // How it drove for its last story: its next drive sets its own intent, spot and quarry. An admin's order stays.
  b.drive.spot = null;
  b.drive.quarry = null;
  b.intent = null;
  b.fled = null;
  b.quarry.seen = false;
  b.waiting = false;
  b.hurry = false;
  b.gun = null;
  b.order = null;
  b.stareSince.clear();
  b.px = s.x;
  b.pz = s.z;
}

function stepWords(st: Step | null): string {
  if (!st) return "";
  return verbOf(st)?.words?.(st) ?? st.do;
}

/** Asphalt as a wheel meets it: a road piece's, or the ground's. */
function road(w: CastWorld, x: number, z: number): boolean {
  if (w.water(x, z) > 0) return false;
  return w.surface ? w.surface(x, z).id === "asphalt" : w.ground(x, z) === GROUND_CLASS.ASPHALT;
}

/** Metres of road from (x, z) along (dx, dz), in steps, up to `most`. */
function roadRun(w: CastWorld, x: number, z: number, dx: number, dz: number, step: number, most: number): number {
  let d = 0;
  while (d < most && road(w, x + dx * (d + step), z + dz * (d + step))) d += step;
  return d;
}

/**
 * The free place at the kerb nearest (x, z) that the car fits: on a road, along the way it runs (its longest stretch
 * through the point), by the edge nearer, facing whichever way along it is nearer the car's heading, with nothing built
 * and no car where it would stand. Null if there is none within KERB_M.
 */
export function kerbSpot(w: CastWorld, x: number, z: number, car: CarState, taken?: (x: number, z: number) => boolean): Spot | null {
  const size = car.size ?? COMPACT_SIZE, hw = size.halfWidth, hl = size.halfLength;
  let tried = 0;
  for (let r = 0; r <= KERB_M; r += 2) {
    const n = r === 0 ? 1 : Math.ceil(Math.PI * r);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 2 * Math.PI, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      if (!road(w, px, pz)) continue;
      if (++tried > KERB_TRIES) return null;
      let axis = 0, longest = -1;
      for (let j = 0; j < 8; j++) {
        const ya = (j / 8) * Math.PI, sx = Math.sin(ya), sz = Math.cos(ya);
        const len = roadRun(w, px, pz, sx, sz, 2, ALONG_M) + roadRun(w, px, pz, -sx, -sz, 2, ALONG_M);
        if (len > longest) (axis = ya), (longest = len);
      }
      const fx = Math.sin(axis), fz = Math.cos(axis), nx = fz, nz = -fx;
      const right = roadRun(w, px, pz, nx, nz, 0.25, ACROSS_M), left = roadRun(w, px, pz, -nx, -nz, 0.25, ACROSS_M);
      if (right + left < 2 * (hw + KERB_GAP)) continue;
      const side = right <= left ? 1 : -1, off = Math.min(right, left) - hw - KERB_GAP;
      const sx = px + side * nx * off, sz = pz + side * nz * off;
      let fits = true;
      for (let e = -1; e <= 1 && fits; e++) fits = road(w, sx + fx * hl * e, sz + fz * hl * e) && !w.blocked(sx + fx * (hl - hw) * e, sz + fz * (hl - hw) * e, hw);
      if (!fits) continue;
      for (const m of w.movers?.(sx, sz, hl + 6, car.self ?? -1) ?? []) {
        const along = (m.x - sx) * fx + (m.z - sz) * fz, across = (m.x - sx) * nx + (m.z - sz) * nz;
        if (m.car && Math.abs(along) < hl + m.halfLength + 0.5 && Math.abs(across) < hw + m.r + KERB_GAP) fits = false;
      }
      if (!fits || taken?.(sx, sz)) continue;
      return { x: sx, z: sz, yaw: Math.abs(angle(axis - car.yaw)) <= Math.PI / 2 ? axis : angle(axis + Math.PI), back: false };
    }
  }
  return null;
}

function angle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function describe(r: Response): string {
  return {
    ignore: "ignored them", watch: "watched from a way off", glance: "looked over", wave: "waved back", step_aside: "stepped aside", say: "answered", flee: "ran", cower: "cowered",
    fight: "squared up", call_cop: "called the police", beg: "begged", bargain: "paid them off", surrender: "gave up what I had", play_dead: "played dead", call_friend: "called a friend",
    film: "filmed them", fight_well: "stood up to them", run_to_cop: "ran to the police", heel: "ran to my owner", sound: "called out",
  }[r];
}

/** A line with a story's slots put in for their names in braces; a name it has no slot for stays as it is. */
export function fill(text: string, slots: Readonly<Record<string, string>> | undefined): string {
  return slots && text.includes("{") ? text.replace(/\{([a-z_]+)\}/g, (all, k: string) => slots[k] ?? all) : text;
}
