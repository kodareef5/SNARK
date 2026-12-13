// What a verb of the stage works with: the body it runs, and the stage's helpers handed to every verb (StageApi). One
// file per verb sits beside this one; index.ts lists them.

import type { Order, Outcome, Scene, Step, Target } from "../../../shared/cast/catalogue.ts";
import type { Queue } from "../../../shared/cast/queue.ts";
import type { Character, Part, Story } from "../../../shared/cast/state.ts";
import type { VerbSpec } from "../../../shared/cast/verbs.ts";
import type { Rng } from "../../../shared/rng.ts";
import type { Driver, Quarry, RouteSearch } from "../drive.ts";
import type { Craft, Flight, FlyHow } from "../fly.ts";
import type { Cast } from "../engine.ts";
import type { Foe, Gunfire } from "../gunfire.ts";
import type { CastBodies, Errand, IncidentKind, StagePlayer } from "../stage.ts";
import type { Intent } from "../style.ts";
import type { CastWorld } from "../world.ts";

/** Paces, as the body systems take them (server/behavior.ts GOAL_), and metres a second a sleeping body is walked at. */
export const PACE = { none: 0, stroll: 1, walk: 2, run: 3, stay: 4 } as const;
export const SPEED = [0, 1.3, 2.5, 5.5];
/** Ticks between a body's turns: each body is looked at every third tick, a third of them each tick. */
export const TURN = 3;
/** Seconds a step may take at most before it is let go (a goal it cannot reach, a partner who never came). */
export const STEP_MOST = 120, SYNC_MOST = 45, QUEUE_MOST = 240;

export interface Body {
  pid: number;
  c: Character;
  story: Story | null;
  /** The story it came in for, kept after it is let go, so its person is freed only once its body is gone. */
  storyId: string | null;
  /** Items its scenes gave it as it came in (a scene's `props`), burned with it. */
  props?: Record<string, number>;
  part: Part | null;
  /** The step's work was begun (its goal given, its emote asked for). */
  begun: boolean;
  /** Tick the current step is done waiting. */
  until: number;
  /** Where the current step goes, once worked out. */
  tx: number;
  tz: number;
  /** Seconds the stage walked it while it slept, carried between turns. */
  outX: number;
  outZ: number;
  out: boolean;
  /** A reaction under way: the step goes on after it. */
  aside: number;
  lastReact: number;
  reacted: Map<string, number>;
  stareSince: Map<string, number>;
  served: boolean;
  /** Its car, while it has one, and its driving. */
  car: number;
  /** Road progress across changes of route, until the driver gets out. */
  stall?: { x: number; z: number; since: number; last: number; effort: number; exit?: number };
  drive: Driver;
  /** A boat's route search still running, with the target it is for. */
  seek: { search: RouteSearch; x: number; z: number } | null;
  /** The target of a boat's last failed route search, and the tick it may search for it again. */
  noRoute: { x: number; z: number; until: number } | null;
  boarding: boolean;
  /** It rides in another's car, beside the driver. */
  passenger: boolean;
  /** What its car is: a car on the roads, a boat on the water, a helicopter in the air. */
  craft?: Craft;
  /** A helicopter's flight under way: made as a fly step (or the way out) begins. */
  air?: Flight | null;
  /** Tick it began to wait on its way out for a survivor sitting in its vehicle to get out. */
  held?: number | undefined;
  /** Getting off a boat: the quay it steps onto once out of its seat. */
  landAt?: { x: number; z: number } | null;
  /** Incidents it has taken in, and when it last made one (a fight it is in). */
  noticed: Set<number>;
  lastIncident: number;
  /** Running from trouble: the first stretch away from it, before it heads out of sight; it screamed (once). */
  fleeing: boolean;
  screamed: boolean;
  /** Cowering, then running from here; watching trouble from a way off, facing this. */
  fleeAfter: { x: number; z: number; cry: { n: number } } | null;
  watching: { x: number; z: number } | null;
  /** The survivor whose blow killed it, told before its death is seen. */
  killer: string | null;
  /** A gunfight it is in (server/cast/gunfire.ts). */
  gun?: Gunfire | null;
  /** Survivors it went for first: one that fights back at it is defending itself. */
  first: Set<string>;
  /** Survivors whose menace hurting it raised already. */
  hurtBy: Set<string>;
  /** Playing dead before a survivor: since when, and since when that survivor last looked away (-1 while it looks). */
  down: { player: string; since: number; away: number } | null;
  /** It called a friend over already. */
  called: boolean;
  /** It was someone as it came in: featured, or a named person. What a player does to it weighs more. */
  mattered: boolean;
  /** Standing at the walker gate: its next walk waits while a survivor's view it is in holds CastWalkersMost walking. */
  waiting?: boolean;
  /** Walking a stroll it began out of every survivor's view, to be there sooner. */
  hurry?: boolean;
  /** Through trouble (it ran, watched it, paid off, gave up, played dead): it goes home and walks on to nothing more. */
  shaken: boolean;
  /** Its routine, the place's heads or its long day sent it home: it leaves. */
  home: boolean;
  /** Its day: the stories it has played, the most it plays, and the world tick it goes home by. */
  played: number;
  most: number;
  dayEnd: number;
  walking?: boolean;
  footAim?: { x: number; z: number; pace: number };
  party?: number[];
  partyTick?: number;
  checkTurrets?: number;
  escape?: { x: number; z: number } | undefined;
  warnAgain?: number;
  exitTries?: number;
  retryExit?: number;
  lastStop?: number;
  passedStops?: Set<number>;
  /** Where its story is, kept once the story is over (a featured person's haunt). */
  px: number;
  pz: number;
  /** What a working verb (follow, carry, harvest, hunt and their like) keeps between turns; made anew as it begins. */
  work?: object | null;
  /** It ran from trouble, and from whom if a survivor made it: it drives off in a hurry, or gets away from that one. */
  fled: { by: string | null } | null;
  /** The intent its driver's style is for. */
  intent: Intent | null;
  /** An admin's errand, and the survivor it chases or runs from as last seen. */
  errand: Errand | null;
  quarry: Quarry & { seen: boolean; t: number };
  /** An animal of a creature role: tame or wild in manner, and the role it belongs to. */
  beast?: { tame: boolean; owner: string | null };
  /** What its owner told it, over its own steps, till the tick `until`: follow the body `by`, stay, or go for `foe`. */
  order?: { what: Order; by: number; foe: Foe | null; until: number; begun: boolean } | null;
  /** The animal it rides, by pid, from when it begins getting on till it is off; it sat on it (`saddled`), and is getting
   * off of its own wish (`alighting`). */
  mount?: number | undefined;
  saddled?: boolean;
  alighting?: boolean;
  /** On an animal: who rides it, over the same time. Its own steps wait while it is ridden. */
  rider?: number | undefined;
  /** On an animal: its rider fell or was put off. It keeps to its owner's side, or with none about, runs. */
  thrown?: boolean;
}

/** Whom a guard drives off: a foe it may go for (`bite`), or one it only warns and charges at. */
export interface Intruder {
  foe: Foe;
  x: number;
  z: number;
  bite: boolean;
  /** One of the stage's own people, who takes fright at it. */
  body: Body | null;
}

/** The stage as a verb sees it: one object, made once, its tick and players set each tick. */
export interface StageApi {
  tick: number;
  players: readonly StagePlayer[];
  readonly rng: Rng;
  readonly world: CastWorld;
  readonly cast: Cast;
  readonly bodies: CastBodies;
  readonly byPid: ReadonlyMap<number, Body>;
  /** Who has reached each sync, by `story:name`. */
  readonly synced: Map<string, Set<string>>;
  /** Where a target is for this body. */
  target(b: Body, t: Target): { x: number; z: number };
  /** Sets off for (tx, tz) at a pace. */
  walk(b: Body, pace: number): void;
  /** Moves a sleeping body a turn's way toward (tx, tz). */
  carry(b: Body, pace: number): void;
  there(b: Body, r: number): boolean;
  stand(b: Body): void;
  /** Stands for some seconds: the step is begun and done waiting then. */
  hold(b: Body, seconds: number): void;
  /** On to the part's next step. */
  advance(b: Body): void;
  /** The index of the part's next step after `from` that its choices allow. */
  next(sc: Scene, s: Story, part: Part, from: number): number;
  speak(b: Body, key: string): boolean;
  queueAt(s: Story): Queue;
  fight(b: Body, t: Target): void;
  /** Whom a target means to fight or shoot at, as `fight` chooses; null for none it may. */
  foe(b: Body, t: Target): Foe | null;
  getIn(b: Body): void;
  /** Drives its car, or sails its boat, to a point. */
  driveTo(b: Body, t: { x: number; z: number }, then: "alight" | "stay" | "none", fast?: boolean): void;
  /** Flies its helicopter to a point: over it, down on it, or held over it. */
  flyTo(b: Body, t: { x: number; z: number }, how: FlyHow): void;
  leave(b: Body, pace?: string): void;
  /** A role's steps in the story's beat now. */
  steps(s: Story, role: string): readonly Step[];
  /** Gives an outcome to the body's story's player, then on to the next step unless the story moved on because of it. */
  outcome(b: Body, o: Outcome): void;
  /** Trouble at a place that everyone near takes in; `from` is the record pid of what caused it. */
  incident(x: number, z: number, kind: IncidentKind, from: number): void;
  /** The nearest within `r` metres of (x, z) an animal guarding there should drive off; null for none. */
  intruder(b: Body, x: number, z: number, r: number, tames: boolean): Intruder | null;
  /** One of the stage's people takes fright at an animal coming at it. */
  scare(o: Body, by: Body): void;
  /** Goes for a foe, with its gun or its fists (or its teeth); whether it did. */
  engage(b: Body, foe: Foe): boolean;
  /** Tells a creature role's animals in the body's story what to do for `seconds`; how many took it. */
  command(b: Body, role: string, what: Order, t: Target | undefined, seconds: number): number;
  /** It is getting on an animal: the two are rider and ridden from now. */
  mounting(b: Body, animal: Body): void;
  /** It is off its animal, of its own wish (`calm`) or not: an animal whose rider fell keeps to its owner or runs. */
  unmount(b: Body, calm: boolean): void;
}

/** One kind of step as the stage runs it. */
export interface Verb<S extends Step = Step> {
  spec: VerbSpec<S>;
  /** Seconds it may run before it is let go; STEP_MOST unless given. */
  most?: number;
  /** Whether it has run its time, in place of `most`. */
  over?(b: Body, api: StageApi): boolean;
  /** It takes the body somewhere (a walk, a drive, the way out), for the census. */
  moves?: boolean;
  /** What the body is doing, for `cast who`; the verb's name unless given. */
  words?(st: S): string;
  run(b: Body, st: S, api: StageApi): void;
}

export const targetWords = (t: Target): string => (typeof t === "string" ? t : "role" in t ? t.role : t.spot);
