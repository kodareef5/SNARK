// Cast's engine: keeps a few hundred stories planned about the map (weighted by where players spend their time), wakes
// the ones players come near, casts their roles from the people it keeps or new extras, paces each region, and runs
// stories no one is near by the clock. It never touches a body: the stage (server/cast/stage.ts) does that for the
// stories players can see. Everything here is rules and seeded chance; the planner (server/cast/planner.ts) may change a
// story's choices and fill its slots before it begins, and nothing waits on it.

import { kindsOf, repeatFactor, scriptsOf, stanceOf, startOf, stepsOf, traitsFit, type Capability, type Catalogue, type Role, type RoutineEntry, type Scene, type SceneTag, type Step } from "../../shared/cast/catalogue.ts";
import { inHours, mixFor, type Mix } from "../../shared/cast/mixes.ts";
import { specOf } from "../../shared/cast/verbs.ts";
import { DEFAULT_SETTINGS, type CastSettings, type Casting, type Character, type Pace, type Part, type Region, type Spot, type Story } from "../../shared/cast/state.ts";
import { Rng } from "../../shared/rng.ts";
import { Density, Governor, VIEW_M } from "./density.ts";
import { DUE_MOST, KeptSurvivors, meets, saw, type CastSurvivors, type FollowUp } from "./memory.ts";
import { People } from "./people.ts";
import { PACE_SHARE, Regions } from "./regions.ts";
import { REGION_SIZE, Spots } from "./spots.ts";
import type { CastPlayer, CastTraveler, CastWorld } from "./world.ts";

/** Seconds between the engine's thinking (planning, waking, pacing): cheap, and it is never per tick. */
export const THINK_S = 5;
/** The level range for an animal whose role leaves it open. */
export const CAST_BEAST_LEVEL: readonly [number, number] = [5, 15];
/** Stories planned in one think, at most, so a big map fills over a minute or two and no think is long. */
const PLAN_PER_THINK = 12;
/** Regions each way about a player that are read ahead of need: its own and two more. */
const READ_AHEAD = 2;

/**
 * One piece of a think's work, run on a tick of its own: plan one story in a region, fill one player's view, or place
 * people ahead of one fast player.
 */
type Job = { kind: "plan"; region: number } | { kind: "fill" | "ahead"; name: string };
type PlannedTarget = Extract<CastTraveler, { species: string }>;
/** Metres from a player within which a planned story may wake for it, and beyond which a woken one no longer counts as
 * its (and runs on by the clock). */
export const WAKE_M = 300, AWAY_M = 600;
/** Metres from a player a story made for it on the spot is put: in its sight, but not on top of it. */
const FILL_NEAR = 60, FILL_FAR = 220;
/** Seconds a planned story waits for players before it is let go and planned again elsewhere. */
const PLANNED_S = 3 * 3600;
/** Metres about trouble where no new everyday scene starts, and seconds it stays so; the scene police come in. */
const ALARM_M = 120, ALARM_S = 90;
export const POLICE = "cast:police_response";
/** The scene a beast on a beach calls: a rescue helicopter (a situation of the library). */
export const RESCUE = "vessels:rescue_call";
/** Seconds police take to come, least and most, and metres and seconds within which one response covers new trouble. */
const POLICE_DELAY: [number, number] = [8, 15], POLICE_M = 300, POLICE_S = 180;
/** Seconds over which a crowd's groups come in at most. */
const ENTER_SPREAD_S = 40;
/** Seconds a player is spared hostile scenes after rising. */
export const RISE_GRACE_S = 600;
/** Seconds past its time a follow-up that found no place near its player is let go. */
const FOLLOW_UP_LATE_S = 1800;
/** Stories woken for one view in one think at most, and the share of its heads a view may be short before it is filled
 * or over before its oldest story is ended. */
const FILL_STORIES = 6, FILL_SLACK = 0.05, TRIM_SLACK = 0.3;
/** Heads a story made to fill a view may have past what the view is short of. */
const FILL_OVER = 5;
/** Filling ahead of a moving survivor: the speed it must keep (metres a second), the seconds ahead it looks within the
 * metres least and most (past everyone's ring), the metres about that point its spots may be, and stories a think. */
const AHEAD_SPEED = 6, AHEAD_S = 12, AHEAD_LEAST = 320, AHEAD_MOST = 480, AHEAD_R = 100, AHEAD_STORIES = 4;
/** Walking on: metres about a body whose part ended that its next scene may be, the people besides it a new scene may
 * need at its least (more would bring a crowd in), and the share of its ask a view may be over and still keep it. */
const WALK_ON_M = 90, WALK_ON_LEAST = 2, WALK_ON_SLACK = 0.1;
/** Metres about two who clash that their scene's spot may be. */
const CLASH_M = 30;
/** Points of a view its heads are asked at: a grid every 60 m within VIEW_M. */
const SAMPLES = [-120, -60, 0, 60, 120].flatMap((dz) => [-120, -60, 0, 60, 120].map((dx) => [dx, dz] as const)).filter(([dx, dz]) => Math.hypot(dx, dz) <= VIEW_M);

/** A survivor's view at the last think: what its places ask, who is there and still to come, and its level. */
export interface ViewCount {
  asked: number;
  present: number;
  coming: number;
  walking: number;
  region: number;
  level: number;
  auto: boolean;
  kind: string;
}

/** Where a story is made: near a point, its spot between `from` and `to` metres off it and, `unseen`, out of every
 * survivor's sight; for a player, whose memory and spared time it answers to. */
interface Near {
  x: number;
  z: number;
  player: string;
  from: number;
  to: number;
  unseen?: boolean;
}

/** How well a scene's kind suits a region's pace: calm fills the quiet, tense and crowds make the peaks. */
const FIT: Record<Pace, Partial<Record<SceneTag, number>>> = {
  relax: { calm: 1.5, social: 1.2, tense: 0.2, hostile: 0.1, crowd: 0.5, comic: 0.6, sad: 0.8, busy: 1, vehicle: 1 },
  build: { calm: 1, social: 1, tense: 0.8, hostile: 0.5, crowd: 1, comic: 1, sad: 1, busy: 1, vehicle: 1 },
  peak: { calm: 0.4, social: 0.8, tense: 2, hostile: 1.5, crowd: 2, comic: 1.5, sad: 0.6, busy: 1.2, vehicle: 1.2 },
  fade: { calm: 1.5, social: 1, tense: 0.3, hostile: 0.2, crowd: 0.6, comic: 0.8, sad: 1, busy: 0.8, vehicle: 1 },
};

/** A player as the engine knows it beyond the world's view: when it rose, and whether it is home (near its own base). */
export interface PlayerState {
  rose: number;
  safe: boolean;
  /** Tick a hostile scene may next start for it. */
  hostileAt: number;
  /** Where it was at the last think, and its speed since, metres a second along x and z. */
  lastX?: number;
  lastZ?: number;
  lastT?: number;
  vx?: number;
  vz?: number;
}

export interface Stage {
  /** Its bodies in the world now, walking off from stories already over among them. */
  readonly count: number;
  /** Its cars, boats and helicopters in the world now: each is as heavy as a body, and counts as one. */
  readonly vehicles?: number;
  /** Its bodies within `r` metres of a point. */
  near(x: number, z: number, r: number): number;
  /** Its bodies within `r` metres: all, awake, and walking. */
  census?(x: number, z: number, r: number): { heads: number; awake: number; movers: number };
  /** Its bodies within `r` metres still in a story (not walking off). */
  staying?(x: number, z: number, r: number): number;
  /** Where a body of it is. */
  where?(pid: number): { x: number; z: number } | null;
  /** Whether a person has a body in the world now; and every person who has. */
  has(character: string): boolean;
  people(): Iterable<string>;
  /** People about a story's place who may be taken into one of its roles, `most` at most, none of `not`: nearest first. */
  takers?(sc: Scene, s: Story, role: Role, most: number, not: ReadonlySet<string>): Character[];
  /** Whether a person's body is in a story it may be taken from (idling, or its part over). */
  interruptible?(character: string): boolean;
  /** Whether its prospective cast has an entrance the local defenses allow. */
  admits?(story: Story, parts: Part[], players: readonly CastPlayer[]): boolean;
  /** A story wakes for players: its people should come in from where no one is. */
  enter(story: Story): void;
  /** A story is over or let go: any bodies still in it walk on, or leave with `home`. */
  end(story: Story, home?: boolean): void;
}

export class Cast {
  readonly world: CastWorld;
  readonly cat: Catalogue;
  readonly scenes: Map<string, Scene>;
  settings: CastSettings;
  readonly people: People;
  readonly regions: Regions;
  readonly spots: Spots;
  /** Each region's level, an admin's or its own, and the governor over every view's heads. */
  readonly density: Density;
  readonly governor = new Governor();
  /** Each survivor's view at the last think, by name. */
  readonly views = new Map<string, ViewCount>();
  readonly stories = new Map<string, Story>();
  readonly players = new Map<string, PlayerState>();
  /** The survivors' own memory of Cast and the outcomes it gives them: on their records in a server (survivors.ts). */
  survivors: CastSurvivors = new KeptSurvivors();
  /** The scenes of the situations library (server/cast/library.ts), beside the catalogue's. */
  private libraryIds = new Set<string>();
  /** What the engine can do now: a scene needing more is never cast. */
  readonly can: Set<Capability>;
  stage: Stage | null = null;
  private readonly heldAtEntry = new WeakSet<Story>();
  /** What an admin chose of who plays what (server/admin/cast.ts). */
  casting: Casting = { looks: {}, roles: {} };
  /** An admin's verdict on each scene auditioned (the console's cast rate): it scales how often the scene plays. */
  ratings: Record<string, Rating> = {};
  /** A named person's name in the people store by its id, or null where the store holds none (the host's). */
  personName: (id: number) => string | null = () => null;
  /** Trouble about the map: where, and the tick it is over. */
  readonly alarms: { x: number; z: number; until: number }[] = [];
  /** Stories a player engaged with since the planner last looked: it takes them first (server/cast/planner.ts). */
  readonly wakes = new Set<string>();
  /** Counts for the admin page and tests. */
  readonly counts = { planned: 0, woken: 0, filled: 0, ahead: 0, done: 0, letGo: 0 };
  /** Whether work that can wait may still run in this server tick (server/lane.ts). Always true without a clock. */
  may: () => boolean = () => true;
  /** The think's jobs still to run, one per tick, in order. */
  private readonly jobs: Job[] = [];
  /** Regions to read ahead of need, the most urgent last; made again at each think. */
  private wanted: number[] = [];
  /** Ticks the first job has waited for a tick with time to spare. */
  private waited = 0;
  /** True while the server reads regions between ticks (readOne). A tick then reads only a region its next job waits for. */
  readsBetweenTicks = false;
  private nextStory = 1;
  private lastThink = -Infinity;
  private readonly rng: Rng;
  private readonly targets = new WeakMap<Scene, { members: PlannedTarget[]; key: string }>();

  constructor(world: CastWorld, cat: Catalogue, seed: number, can: Iterable<Capability>, settings: CastSettings = DEFAULT_SETTINGS) {
    this.world = world;
    this.cat = cat;
    this.scenes = new Map(cat.scenes.map((s) => [s.id, s]));
    this.settings = { ...settings };
    this.people = new People(cat);
    this.regions = new Regions(seed ^ 0x9e3779b9);
    this.spots = new Spots(world);
    this.density = new Density(this.spots);
    this.can = new Set(can);
    this.rng = new Rng(seed);
  }

  /** Called every tick. It thinks once every THINK_S; on the other ticks it runs one job of the think or reads one region. */
  step(): void {
    const tick = this.world.tick();
    if (!this.settings.enabled) {
      this.jobs.length = 0;
      return;
    }
    if (tick - this.lastThink < THINK_S * this.world.rate) return this.work(tick);
    const dt = this.lastThink === -Infinity ? THINK_S : (tick - this.lastThink) / this.world.rate;
    this.lastThink = tick;
    this.think(tick, dt);
  }

  /** How many of the think's jobs are still to run, and how many regions are waiting to be read ahead. */
  get backlog(): { jobs: number; regions: number } {
    return { jobs: this.jobs.length, regions: this.wanted.length };
  }

  /**
   * One tick's share of the think: the first job if its regions are read, else one of those regions is read. With no
   * job left, one region is read ahead of need, unless the server does that between ticks. A tick that is already long
   * is skipped, for a second at most.
   */
  private work(tick: number): void {
    const job = this.jobs[0];
    if (!this.may() && (!job || this.waited++ < this.world.rate)) return;
    this.waited = 0;
    if (!job) return void (this.readsBetweenTicks || this.readOne());
    const unread = this.needs(job).find((r) => !this.spots.ready(r));
    if (unread !== undefined) return void this.spots.in(unread);
    this.jobs.shift();
    if (job.kind === "plan") {
      if (this.stories.size < this.settings.size) this.make(job.region, tick, null);
      return;
    }
    const players = this.world.players();
    const p = players.find((q) => q.name === job.name);
    if (!p) return;
    if (job.kind === "ahead") return this.ahead(p, tick, players);
    for (const s of this.followUps(tick, p)) this.wake(s, tick, players);
    this.fill(p, tick, players);
  }

  /** The regions a job takes spots from. */
  private needs(job: Job): number[] {
    if (job.kind === "plan") return [job.region];
    const p = this.world.players().find((q) => q.name === job.name);
    if (!p) return [];
    if (job.kind === "fill") return this.around(p.x, p.z);
    const at = this.leadOf(p);
    return at ? this.around(at.x, at.z) : [];
  }

  /**
   * Reads one region that will be wanted soon: one the first job waits for, else the next one near a player. False if
   * there is none. The server calls this between ticks when it has time; reading a region changes nothing else.
   */
  readOne(): boolean {
    const job = this.jobs[0];
    const first = job ? this.needs(job).find((r) => !this.spots.ready(r)) : undefined;
    if (first !== undefined) return this.spots.in(first), true;
    while (this.wanted.length) {
      const r = this.wanted.pop()!;
      if (this.spots.ready(r)) continue;
      this.spots.in(r);
      return true;
    }
    return false;
  }

  /** Lists the regions to read ahead: about each player and the point ahead of a fast one first, then those the think
   * plans in, then two regions out from each player. */
  private want(players: readonly CastPlayer[]): void {
    const order: number[] = [];
    for (const p of players) order.push(...this.around(p.x, p.z));
    for (const p of players) {
      const at = this.leadOf(p);
      if (at) order.push(...this.around(at.x, at.z));
    }
    for (const job of this.jobs) if (job.kind === "plan") order.push(job.region);
    for (const p of players) {
      for (let dz = -READ_AHEAD; dz <= READ_AHEAD; dz++) for (let dx = -READ_AHEAD; dx <= READ_AHEAD; dx++) {
        const x = p.x + dx * REGION_SIZE, z = p.z + dz * REGION_SIZE;
        if (x >= 0 && z >= 0 && x < this.world.sizeX && z < this.world.sizeZ) order.push(this.spots.regionAt(x, z));
      }
    }
    this.wanted = [...new Set(order)].filter((r) => !this.spots.ready(r)).reverse();
  }

  /** A player rose (or joined): it is spared hostile scenes for a while. */
  rose(name: string, tick: number): void {
    const p = this.player(name);
    p.rose = tick;
  }

  player(name: string): PlayerState {
    let p = this.players.get(name);
    if (!p) this.players.set(name, (p = { rose: -Infinity, safe: false, hostileAt: 0 }));
    return p;
  }

  /**
   * The situations library's scenes in place of those it had. A story of a scene that went or changed ends (one only
   * planned is let go), so nothing runs a beat its scene no longer has; one whose scene is the same goes on with it.
   */
  library(scenes: readonly Scene[]): void {
    const tick = this.world.tick();
    const next = new Map(scenes.map((s) => [s.id, s]));
    for (const s of [...this.stories.values()]) {
      if (!this.libraryIds.has(s.scene) || JSON.stringify(next.get(s.scene)) === JSON.stringify(this.scenes.get(s.scene))) continue;
      if (s.phase === "planned") this.forget(s);
      else this.finish(s, tick, true);
    }
    for (const id of this.libraryIds) this.scenes.delete(id);
    this.libraryIds = new Set();
    for (const s of scenes) {
      if (this.scenes.has(s.id)) continue;
      this.scenes.set(s.id, s);
      this.libraryIds.add(s.id);
    }
  }

  /** Whether a scene may start for a player now: its cooldown, longer the deeper it took part last time, and its `if`.
   * `m` is the player's memory, where the caller has it already. */
  fits(sc: Scene, name: string, tick: number, m = this.survivors.memory(name)): boolean {
    if (!m) return true;
    const seen = m.seen[sc.id];
    if (seen && seen.t + sc.cooldown * repeatFactor(sc.repeat, seen.depth) * this.world.rate > tick) return false;
    return !sc.if || meets(sc.if, m, tick, this.world.hour(), (item) => this.survivors.count(name, item), () => this.rng.float());
  }

  /** A scene to play for a player `after` seconds on, with the people of `same` roles back in it. */
  followUp(name: string, scene: string, after: number, same?: Record<string, string>, slots?: Record<string, string>): boolean {
    const m = this.survivors.memory(name);
    if (!m || m.due.length >= DUE_MOST || !this.scenes.has(scene)) return false;
    const f: FollowUp = { scene, at: this.world.tick() + Math.round(after * this.world.rate) };
    if (same && Object.keys(same).length) f.same = same;
    if (slots && Object.keys(slots).length) f.slots = slots;
    m.due.push(f);
    this.survivors.changed(name);
    return true;
  }

  /** Follow-ups due to a player about now: each a story near it, for the caller to wake whatever the pace. */
  private followUps(tick: number, p: CastPlayer): Story[] {
    const made: Story[] = [];
    if (this.world.exposure && this.world.defended?.() !== false) {
      for (const s of this.stories.values()) {
        if (s.phase !== "planned" || s.due === undefined || s.lead !== p.name) continue;
        const sc = this.scenes.get(s.scene)!;
        if (!this.heldAtEntry.has(s) && !this.exposed(sc, s)) continue;
        const spot = this.spotFor(sc, this.spots.regionAt(p.x, p.z), p);
        if (spot < 0) continue;
        const at = this.spots.all[spot]!;
        Object.assign(s, { spot, x: at.x, z: at.z, region: this.spots.regionAt(at.x, at.z) });
        this.heldAtEntry.delete(s);
        made.push(s);
      }
    }
    const m = this.survivors.memory(p.name);
    if (!m?.due.length) return made;
    for (const f of [...m.due]) {
      if (f.at > tick) continue;
      const sc = this.scenes.get(f.scene);
      const spot = sc && !(sc.hostile && this.settings.hostility === 0) ? this.spotFor(sc, this.spots.regionAt(p.x, p.z), p) : -1;
      if (spot < 0 && sc && tick - f.at < FOLLOW_UP_LATE_S * this.world.rate) continue;
      m.due.splice(m.due.indexOf(f), 1);
      this.survivors.changed(p.name);
      if (!sc || spot < 0) continue;
      const at = this.spots.all[spot]!;
      const story: Story = {
        id: `s${this.nextStory++}`, scene: sc.id, spot, x: at.x, z: at.z, region: this.spots.regionAt(at.x, at.z), phase: "planned", parts: [],
        choices: this.choose(sc), slots: { ...f.slots }, for: [], engaged: [], importance: 0.6, made: tick, since: tick, planned: -Infinity,
        history: [`a follow-up for ${p.name}`], due: tick, lead: p.name,
      };
      if (f.same) story.same = f.same;
      this.stories.set(story.id, story);
      this.counts.planned++;
      made.push(story);
    }
    return made;
  }

  /** The scene's choices at random, but for those that set on a player where the server allows no such thing. */
  private choose(sc: Scene): Record<string, string> {
    const choices: Record<string, string> = {};
    for (const [name, opts] of Object.entries(sc.choices ?? {})) {
      const allowed = opts.filter((o) => this.settings.hostility >= 2 || !attacksPlayer(sc, name, o));
      choices[name] = allowed.length ? allowed[this.rng.int(allowed.length)]! : opts[0]!;
    }
    return choices;
  }

  /**
   * Starts a think: the bookkeeping runs now, and the slow parts are queued as jobs for the next ticks, one per tick:
   * each story to plan, then each player's view to fill, then the people to place ahead of each fast player.
   */
  think(tick: number, dt: number): void {
    const players = this.world.players();
    const counts = new Map<number, number>();
    for (const p of players) counts.set(this.spots.regionAt(p.x, p.z), (counts.get(this.spots.regionAt(p.x, p.z)) ?? 0) + 1);
    this.regions.warm(counts, dt, tick);
    this.regions.pace(tick, this.world.rate, this.settings.spikiness);
    this.regions.tidy(tick);
    // Every alarm whose time is up goes, wherever it is in the list (one renewed in place is later than those after it).
    for (let i = this.alarms.length - 1; i >= 0; i--) if (this.alarms[i]!.until <= tick) this.alarms.splice(i, 1);
    this.runTimed(tick, players);
    this.wakeDue(tick, players);
    this.moved(tick, players);
    // An extra nobody met is a seed again once its story is over: a busy city mints thousands an hour.
    this.people.forgetIdleExtras();
    // A job still waiting from the last think is not queued twice.
    const queued = new Set(this.jobs.map((j) => (j.kind === "plan" ? "plan" : `${j.kind}:${j.name}`)));
    if (!queued.has("plan")) this.plan(players);
    for (const p of players) if (!queued.has(`fill:${p.name}`)) this.jobs.push({ kind: "fill", name: p.name });
    for (const p of players) if (!queued.has(`ahead:${p.name}`) && this.leadOf(p)) this.jobs.push({ kind: "ahead", name: p.name });
    this.want(players);
  }

  /** Each player's speed since the last think, from where it was then. */
  private moved(tick: number, players: readonly CastPlayer[]): void {
    for (const p of players) {
      const st = this.player(p.name);
      const dt = st.lastT === undefined ? 0 : (tick - st.lastT) / this.world.rate;
      st.vx = dt > 0 ? (p.x - st.lastX!) / dt : 0;
      st.vz = dt > 0 ? (p.z - st.lastZ!) / dt : 0;
      st.lastX = p.x;
      st.lastZ = p.z;
      st.lastT = tick;
    }
  }

  /** The heads a view about a point asks: each sample's region's level in heads, by its pace, through activity and the
   * governor. A sample off the map asks none. */
  asked(x: number, z: number): number {
    const hour = this.world.hour(), heads = this.settings.levelHeads;
    let sum = 0;
    for (const [dx, dz] of SAMPLES) {
      const px = x + dx, pz = z + dz;
      if (px < 0 || pz < 0 || px >= this.world.sizeX || pz >= this.world.sizeZ) continue;
      const r = this.spots.regionAt(px, pz);
      sum += (heads[this.density.level(r, hour).level] ?? 0) * PACE_SHARE[this.regions.byIndex.get(r)?.pace ?? "build"];
    }
    return (sum / SAMPLES.length) * this.settings.activity * this.governor.factor;
  }

  /** People still to come into a view: those of the stories there with no body yet, or a body not yet in it. */
  private coming(x: number, z: number): number {
    let n = 0;
    for (const s of this.stories.values()) {
      if (s.phase === "planned" || s.phase === "done" || Math.hypot(s.x - x, s.z - z) >= VIEW_M) continue;
      for (const part of s.parts) {
        if (part.gone) continue;
        const at = part.pid === undefined ? null : this.stage?.where?.(part.pid);
        if (!at || Math.hypot(at.x - x, at.z - z) >= VIEW_M) n++;
      }
    }
    return n;
  }

  /** A view about a point: what it asks, who is in it and who is still to come. */
  view(x: number, z: number): ViewCount {
    const seen = this.stage?.census?.(x, z, VIEW_M) ?? { heads: 0, awake: 0, movers: 0 };
    const region = this.spots.regionAt(x, z), lv = this.density.level(region, this.world.hour());
    return { asked: this.asked(x, z), present: seen.heads, coming: this.coming(x, z), walking: seen.movers, region, level: lv.level, auto: lv.auto, kind: lv.kind };
  }

  /**
   * Fills a player's view toward the heads its places ask: planned stories near it first, then stories made at spots in
   * its view from their mixes, a crowd sized to what is short. A view holding far more than it asks (its level fell)
   * ends its oldest everyday story, whose people walk off.
   */
  private fill(p: CastPlayer, tick: number, players: readonly CastPlayer[]): void {
    const v = this.view(p.x, p.z);
    this.views.set(p.name, v);
    let short = v.asked - v.present - v.coming;
    if (short < Math.max(1, v.asked * FILL_SLACK)) {
      const staying = this.stage?.staying?.(p.x, p.z, VIEW_M) ?? v.present;
      if (staying + v.coming > v.asked + Math.max(4, v.asked * TRIM_SLACK)) this.trim(p, tick);
      return;
    }
    const m = this.survivors.memory(p.name);
    for (let n = 0; n < FILL_STORIES && short >= 1 && this.bodies() < this.settings.maxBodies; n++) {
      let best: Story | null = null, bestD = Infinity;
      for (const s of this.stories.values()) {
        if (s.phase !== "planned" || s.due !== undefined) continue;
        const d = Math.hypot(s.x - p.x, s.z - p.z);
        if (d > VIEW_M || d >= bestD || this.alarmed(s.x, s.z)) continue;
        const sc = this.scenes.get(s.scene)!;
        if (least(sc) > short + FILL_OVER || (sc.hostile && !this.hostileFor(p.name, tick)) || (!everyday(sc) && !this.fits(sc, p.name, tick, m))) continue;
        if (!s.asked?.now && this.exposed(sc, s)) {
          this.forget(s);
          this.counts.letGo++;
          continue;
        }
        best = s;
        bestD = d;
      }
      if (!best) {
        // At its size, the oldest planned story makes room (first in, first out).
        if (this.stories.size >= this.settings.size && !this.letOldestGo()) return;
        best = this.make(this.spots.regionAt(p.x, p.z), tick, { x: p.x, z: p.z, player: p.name, from: FILL_NEAR, to: VIEW_M }, short + FILL_OVER);
        if (!best) return;
        this.counts.filled++;
      }
      best.filled = true;
      this.wake(best, tick, players, Math.ceil(short));
      if (!this.stories.has(best.id)) continue;
      if (best.phase === "planned") return;
      short -= best.parts.length;
    }
  }

  /** Lets the oldest planned story go, to make room; false if none is only planned. */
  private letOldestGo(): boolean {
    let oldest: Story | null = null;
    for (const s of this.stories.values()) if (s.phase === "planned" && s.due === undefined && (!oldest || s.made < oldest.made)) oldest = s;
    if (!oldest) return false;
    this.forget(oldest);
    this.counts.letGo++;
    return true;
  }

  /** The oldest story the filler woke in a player's view ends, but for a situation or one a player met. */
  private trim(p: CastPlayer, tick: number): void {
    let oldest: Story | null = null;
    for (const s of this.stories.values()) {
      if ((s.phase !== "entering" && s.phase !== "active") || !s.filled || s.engaged.length || s.importance >= 0.5) continue;
      if (this.scenes.get(s.scene)?.beats || Math.hypot(s.x - p.x, s.z - p.z) >= VIEW_M) continue;
      if (!oldest || (s.began ?? s.made) < (oldest.began ?? oldest.made)) oldest = s;
    }
    if (oldest) {
      oldest.history.push("ended: more people about than the place asks");
      this.finish(oldest, tick);
    }
  }

  /**
   * Ahead of a player moving fast (a driver), where it will be in some seconds, past everyone's ring: places there short
   * of their heads get people stood in place already, mid-activity, so the street is alive as it arrives.
   */
  private ahead(p: CastPlayer, tick: number, players: readonly CastPlayer[]): void {
    const at = this.leadOf(p);
    if (!at) return;
    const { x, z } = at;
    const v = this.view(x, z);
    let short = v.asked - v.present - v.coming;
    if (short < Math.max(1, v.asked * FILL_SLACK)) return;
    for (let n = 0; n < AHEAD_STORIES && short >= 1 && this.bodies() < this.settings.maxBodies; n++) {
      if (this.stories.size >= this.settings.size && !this.letOldestGo()) return;
      const s = this.make(this.spots.regionAt(x, z), tick, { x, z, player: p.name, from: 0, to: AHEAD_R, unseen: true }, short + FILL_OVER);
      if (!s) return;
      s.asked = { ahead: true };
      s.filled = true;
      s.history.push(`stood ahead of ${p.name}`);
      this.counts.ahead++;
      this.wake(s, tick, players, Math.ceil(short));
      if (!this.stories.has(s.id)) continue;
      if (s.phase === "planned") return;
      short -= s.parts.length;
    }
  }

  /** The point ahead of a player moving fast, by its speed at the last think; null if it is slow or the point is off the map. */
  private leadOf(p: CastPlayer): { x: number; z: number } | null {
    const st = this.player(p.name), speed = Math.hypot(st.vx ?? 0, st.vz ?? 0);
    if (speed < AHEAD_SPEED) return null;
    const lead = Math.min(AHEAD_MOST, Math.max(AHEAD_LEAST, speed * AHEAD_S));
    const x = p.x + (st.vx! / speed) * lead, z = p.z + (st.vz! / speed) * lead;
    return x < 0 || z < 0 || x >= this.world.sizeX || z >= this.world.sizeZ ? null : { x, z };
  }

  /** Bodies in the world (the stage's, those walking off from stories already over among them) and those stories are
   * still to bring in. */
  bodies(): number {
    let n = this.stage ? this.stage.count + (this.stage.vehicles ?? 0) : 0;
    for (const s of this.stories.values()) {
      if (s.phase !== "entering" && s.phase !== "active" && s.phase !== "leaving") continue;
      for (const p of s.parts) if (!p.gone && (!this.stage || p.pid === undefined)) n++;
    }
    return n;
  }

  /** A player who must not be set on: just risen, or at home. Hostile scenes start for another never go for it. */
  spared(name: string, tick: number): boolean {
    const p = this.player(name);
    return tick - p.rose < RISE_GRACE_S * this.world.rate || p.safe;
  }

  /** The woken stories that count as a player's: made for it and still near it. */
  storiesFor(p: CastPlayer): Story[] {
    const out: Story[] = [];
    for (const s of this.stories.values()) {
      if (s.phase === "planned" || s.phase === "done") continue;
      if (Math.hypot(s.x - p.x, s.z - p.z) < AWAY_M && s.for.includes(p.name)) out.push(s);
    }
    return out;
  }

  /** Keeps up to `size` stories planned about the map, a few more each think, where players have been most: queues one
   * job per story to plan, each with its region. */
  private plan(players: readonly CastPlayer[]): void {
    const room = Math.min(PLAN_PER_THINK, this.settings.size - this.stories.size);
    if (room <= 0) return;
    // Regions to plan in: hot ones by their heat, the ones about each player, and now and then one at random, so the
    // whole map has something waiting and the busy parts most.
    const weights: [number, number][] = [];
    for (const [i, r] of this.regions.byIndex) weights.push([i, 0.2 + r.heat]);
    for (const p of players) {
      const c = this.spots.regionAt(p.x, p.z);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const i = c + dz * this.spots.cols + dx;
        if (i >= 0 && i < this.spots.cols * this.spots.rows) weights.push([i, 1]);
      }
    }
    // The regions are drawn now, so they can be read before their jobs run.
    for (let n = 0; n < room; n++) {
      const region = weights.length && this.rng.float() < 0.85 ? weighted(this.rng, weights) : this.rng.int(this.spots.cols * this.spots.rows);
      this.jobs.push({ kind: "plan", region });
    }
  }

  /**
   * A planned story in a region (or near a point): a free spot first, then a scene from that spot's mix at this hour
   * that fits its place and the region's pace, with the mix's choices held; a spot with no mix draws from every scene.
   * No scene of more than `most` people at its least.
   */
  private make(region: number, tick: number, near: Near | null, most = Infinity): Story | null {
    const r = this.regions.get(region, tick);
    const hour = this.world.hour();
    const m = near ? this.survivors.memory(near.player) : null;
    const mixes = this.cat.mixes ?? [];
    const usable = (sc: Scene, mixed: boolean): boolean => {
      if (this.rated(sc) === 0 || this.toneOff(sc)) return false;
      if (sc.weight <= 0 || sc.placeholder || !sc.needs.every((n) => this.can.has(n)) || least(sc) > most) return false;
      // A mix's hours stand for its scenes' own.
      if (!mixed && !inHours(sc.hours, hour)) return false;
      if ((!everyday(sc) && (r.cooldowns[sc.id] ?? 0) > tick) || (sc.hostile && this.settings.hostility === 0)) return false;
      return !near || ((everyday(sc) || this.fits(sc, near.player, tick, m)) && (!sc.hostile || this.hostileFor(near.player, tick)));
    };
    const fit = (sc: Scene) => sc.tags.reduce((a, t) => a + (FIT[r.pace][t] ?? 1), 0) / sc.tags.length;
    const spots = this.openSpots(near ? this.around(near.x, near.z) : [region], near);
    // A kind of spot that had nothing to play is not tried again.
    const failed = new Set<string>();
    for (let tries = 0; tries < 8 && spots.length; tries++) {
      const spot = spots.splice(this.rng.int(spots.length), 1)[0]!;
      const at = this.spots.all[spot]!;
      const mix: Mix | null = mixFor(mixes, at.tags, hour);
      const kind = mix?.id ?? at.tags.join(",");
      if (failed.has(kind)) {
        tries--;
        continue;
      }
      const options: [Scene, number, Record<string, string> | undefined][] = [];
      const checked = this.world.exposure && this.world.defended?.() !== false ? new Map<string, boolean>() : null;
      let guarded = false;
      const safe = (sc: Scene): boolean => {
        if (!checked || !this.exposed(sc, at, checked)) return true;
        guarded = true;
        return false;
      };
      for (const e of mix?.scenes ?? []) {
        const sc = this.scenes.get(e.scene);
        if (sc && usable(sc, true) && this.suits(sc, at, region) && safe(sc)) options.push([sc, e.w * fit(sc) * this.rated(sc), e.choices]);
      }
      // A mix with nothing it can play here (a road's, with no driving) leaves the spot to every scene.
      const mixed = options.length > 0;
      if (!mixed) for (const sc of this.scenes.values()) if (usable(sc, false) && this.suits(sc, at, region) && safe(sc)) options.push([sc, sc.weight * fit(sc) * this.rated(sc), undefined]);
      if (!options.length) {
        if (!guarded) failed.add(kind);
        continue;
      }
      // Any that fits, by its weight: a rare one comes up now and then, and never always the same thing.
      const [sc, , held] = options[weightedIndex(this.rng, options.map((o) => o[1]))]!;
      const story: Story = {
        id: `s${this.nextStory++}`, scene: sc.id, spot, x: at.x, z: at.z, region: this.spots.regionAt(at.x, at.z), phase: "planned", parts: [],
        choices: { ...this.choose(sc), ...held }, slots: {}, for: [], engaged: [], importance: 0, made: tick, since: tick, planned: -Infinity,
        history: mixed ? [`from the ${mix!.name.toLowerCase()} mix`] : [],
      };
      this.stories.set(story.id, story);
      this.counts.planned++;
      return story;
    }
    return null;
  }

  /** How a judged scene's weight is scaled: cut never plays, keep as written, funny three times as often. */
  rated(sc: Scene): number {
    const v = this.ratings[sc.id]?.verdict;
    return v === "cut" ? 0 : v === "funny" ? 3 : 1;
  }

  /** Whether a scene has a kind of humour this world switched off. */
  toneOff(sc: Scene): boolean {
    return !!sc.tone?.some((t) => this.settings.tonesOff.includes(t));
  }

  /** Scenes with the same kinds of people share one check at this spot. */
  exposed(sc: Scene, at: { x: number; z: number }, checked?: Map<string, boolean>): boolean {
    if (!this.world.exposure || this.world.defended?.() === false) return false;
    let party = this.targets.get(sc);
    if (!party) {
      const kinds = new Map<string, PlannedTarget>();
      for (const role of sc.roles) {
        if (role.creature) {
          const levels = role.creature.level ?? CAST_BEAST_LEVEL;
          for (const species of role.creature.species) kinds.set(`${species}/${levels.join("-")}`, { species, levels });
        } else {
          for (const id of role.archetypes) {
            const species = this.people.archetype(id)?.species;
            if (species) kinds.set(species, { species, level: 1 });
          }
        }
      }
      this.targets.set(sc, (party = { members: [...kinds.values()], key: [...kinds.keys()].sort().join(",") }));
    }
    const known = checked?.get(party.key);
    if (known !== undefined) return known;
    const exposed = this.world.exposure(at, undefined, party.members) > 0;
    checked?.set(party.key, exposed);
    return exposed;
  }

  /** Whether a scene plays at a spot: one of its place's tags (but quiet and busy, which only say when) is the spot's,
   * and a quiet one is not where players have been much. */
  private suits(sc: Scene, at: Spot, region: number): boolean {
    const tags = sc.place.tags.filter((t) => t !== "quiet" && t !== "busy");
    if (sc.place.tags.includes("quiet") && this.regions.get(region, this.world.tick()).heat > 1.5) return false;
    return (tags.length ? tags : sc.place.tags).some((t) => at.tags.includes(t));
  }

  /** The spots of some regions a new story may have: none a story has, nor near trouble; near a point, within its
   * metres and, if asked, out of everyone's sight. */
  private openSpots(regions: readonly number[], near: Near | null): number[] {
    const taken = new Set<number>();
    for (const s of this.stories.values()) if (s.phase !== "done") taken.add(s.spot);
    const out: number[] = [];
    for (const r of regions) {
      for (const i of this.spots.in(r)) {
        if (taken.has(i)) continue;
        const s = this.spots.all[i]!;
        if (near) {
          const d = Math.hypot(s.x - near.x, s.z - near.z);
          if (d < near.from || d > near.to || (near.unseen && this.world.seen(s.x, s.z))) continue;
        }
        if (!this.alarmed(s.x, s.z)) out.push(i);
      }
    }
    return out;
  }

  /** A spot of the scene's tags in the region; near a player, one in its sight but not on top of it. */
  private spotFor(sc: Scene, region: number, near: { x: number; z: number } | null): number {
    const regions = near ? this.around(near.x, near.z) : [region];
    const heat = this.regions.get(region, this.world.tick()).heat;
    const tags = sc.place.tags.filter((t) => t !== "quiet" && t !== "busy");
    if (sc.place.tags.includes("quiet") && heat > 1.5) return -1;
    let found: number[] = [];
    for (const r of regions) {
      for (const i of this.spots.tagged(r, tags.length ? tags : sc.place.tags)) {
        const s = this.spots.all[i]!;
        if (near) {
          const d = Math.hypot(s.x - near.x, s.z - near.z);
          if (d < FILL_NEAR || d > FILL_FAR) continue;
        }
        if (this.alarmed(s.x, s.z)) continue;
        found.push(i);
      }
    }
    // A spot one story already has is not taken again while it runs.
    if (found.length) {
      const taken = new Set<number>();
      for (const s of this.stories.values()) if (s.phase !== "done") taken.add(s.spot);
      found = found.filter((i) => !taken.has(i));
    }
    while (found.length) {
      const k = this.rng.int(found.length), i = found[k]!;
      if (!this.exposed(sc, this.spots.all[i]!)) return i;
      found[k] = found[found.length - 1]!;
      found.pop();
    }
    return -1;
  }

  private around(x: number, z: number): number[] {
    const out: number[] = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const px = x + dx * REGION_SIZE, pz = z + dz * REGION_SIZE;
      if (px < 0 || pz < 0 || px >= this.world.sizeX || pz >= this.world.sizeZ) continue;
      out.push(this.spots.regionAt(px, pz));
    }
    return [...new Set(out)];
  }

  /** Whether a hostile scene may start for a player now: allowed, its cooldown over, not just risen, not at home. */
  hostileFor(name: string, tick: number): boolean {
    if (this.settings.hostility < 1) return false;
    const p = this.player(name);
    return tick >= p.hostileAt && tick - p.rose >= RISE_GRACE_S * this.world.rate && !p.safe;
  }

  /** A story wakes: its roles are cast, it is the players' near it, and the stage brings its people in. A crowd is
   * `want` people where a view is filled, within the server's bodies; `own` is a person in the world who plays a role
   * of it first (one walking on to it). */
  wake(s: Story, tick: number, players: readonly CastPlayer[], want?: number, own?: { role: string; c: Character }): void {
    const sc = this.scenes.get(s.scene)!;
    if (!s.asked?.now && this.exposed(sc, s)) return;
    const near = players.filter((p) => Math.hypot(p.x - s.x, p.z - s.z) < AWAY_M).map((p) => p.name);
    const room = Math.max(0, this.settings.maxBodies - this.bodies());
    const parts = this.castRoles(sc, s, tick, room, near, players, want, own);
    if (parts === null) {
      if (s.due !== undefined) this.heldAtEntry.add(s);
      else {
        this.forget(s);
        this.counts.letGo++;
      }
      return;
    }
    if (!parts.length) return;
    s.parts = parts;
    s.for = near;
    s.phase = "entering";
    s.since = tick;
    s.began = tick;
    if (sc.beats) {
      s.beat = startOf(sc);
      s.beatAt = tick;
    }
    this.counts.woken++;
    const r = this.regions.get(s.region, tick);
    r.cooldowns[sc.id] = tick + sc.cooldown * this.world.rate;
    for (const name of s.for) {
      const m = this.survivors.memory(name);
      if (m) {
        saw(m, sc.id, tick);
        this.survivors.changed(name);
      }
      if (sc.hostile) this.player(name).hostileAt = tick + this.settings.hostileCooldown * this.world.rate;
    }
    s.history.push(`began at tick ${tick} for ${s.for.join(", ") || "nobody"}`);
    if (this.stage) this.stage.enter(s);
    else s.phase = "active";
  }

  /**
   * Whether a place holds more than the views about it ask, by the last think: true where any survivor's view about it
   * is over (one there should go), false where every view about it has room, null where it is in no survivor's view.
   */
  crowded(x: number, z: number): boolean | null {
    let seen = false;
    for (const p of this.world.players()) {
      if (Math.hypot(p.x - x, p.z - z) >= VIEW_M) continue;
      seen = true;
      const v = this.views.get(p.name);
      if (v && v.present + v.coming > Math.ceil(v.asked * (1 + WALK_ON_SLACK))) return true;
    }
    return seen ? false : null;
  }

  /**
   * What a person in the world does now its part is over, by its archetype's routine and the hour: it joins a story near
   * of a scene that passes time (people idling at a corner), or a new story is made for it at a spot near (its haunts
   * first, for a featured one), with as few others as the scene allows, taken from the people about where they may be.
   * The story and its part for the person, or null when it goes home (or nothing near suits): it leaves.
   */
  walkOn(c: Character, x: number, z: number, tick: number, players: readonly CastPlayer[]): { story: Story; part: Part } | null {
    const a = this.people.archetype(c.archetype);
    if (!this.settings.enabled || !a?.routine?.length || c.dead || c.person !== undefined) return null;
    const hour = this.world.hour();
    const entries = a.routine.filter((e) => e.w > 0 && inSpan(e.hours, hour));
    // Tried in an order drawn by weight, until one works; home, and it goes.
    while (entries.length) {
      const e = entries.splice(weightedIndex(this.rng, entries.map((x) => x.w)), 1)[0]!;
      if (e.scene === undefined && !e.tags?.length) return null;
      const got = this.join(c, a.id, e, x, z, tick) ?? this.begin(c, a.id, e, x, z, tick, players);
      if (got) return got;
    }
    return null;
  }

  /** A role a person of an archetype may play in a scene: the first that lists it. */
  private roleFor(sc: Scene, archetype: string): Role | null {
    return sc.roles.find((r) => r.archetypes.includes(archetype)) ?? null;
  }

  /** Whether a new story of a scene may be made for one walking on: castable, no situation, condition or hostility, a
   * role it may play, and few others at its least (a crowd is joined, never begun so). */
  private walkable(sc: Scene | undefined, archetype: string): sc is Scene {
    if (!sc || sc.placeholder || !sc.needs.every((n) => this.can.has(n)) || !everyday(sc) || this.rated(sc) === 0 || this.toneOff(sc)) return false;
    return !!this.roleFor(sc, archetype) && least(sc) <= 1 + WALK_ON_LEAST;
  }

  /** Joins a running story near of a scene that passes time, with room in the role and none of a hostile side in it. */
  private join(c: Character, archetype: string, e: RoutineEntry, x: number, z: number, tick: number): { story: Story; part: Part } | null {
    const faction = this.people.archetype(archetype)?.faction;
    let best: Story | null = null, bestD = WALK_ON_M;
    for (const s of this.stories.values()) {
      if (s.phase !== "active" || s.asked?.now || s.id === c.story) continue;
      const sc = this.scenes.get(s.scene);
      if (!sc?.idle || this.rated(sc) === 0 || (e.scene !== undefined && e.scene !== sc.id) || (e.tags && !sc.place.tags.some((t) => e.tags!.includes(t)))) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d >= bestD || this.exposed(sc, s)) continue;
      const role = this.roleFor(sc, archetype);
      if (!role || s.parts.filter((p) => p.role === role.role && !p.gone).length >= role.count[1]) continue;
      if (faction && s.parts.some((p) => !p.gone && stanceOf(this.cat, faction, this.people.archetype(this.people.byId.get(p.character)?.archetype ?? "")?.faction) === "hostile")) continue;
      best = s;
      bestD = d;
    }
    if (!best) return null;
    const sc = this.scenes.get(best.scene)!, role = this.roleFor(sc, archetype)!;
    const part: Part = { character: c.id, role: role.role, step: 0, since: tick };
    best.parts.push(part);
    this.dress(sc, best, [part], tick);
    delete part.enterAt;
    c.story = best.id;
    best.history.push(`${c.name} joined`);
    if (best.history.length > 24) best.history.splice(1, 1);
    return { story: best, part };
  }

  /** A new story for a person at a spot near: of the entry's scene, or one from the mix of a spot with its tags. */
  private begin(c: Character, archetype: string, e: RoutineEntry, x: number, z: number, tick: number, players: readonly CastPlayer[]): { story: Story; part: Part } | null {
    const hour = this.world.hour();
    const named = e.scene !== undefined ? this.scenes.get(e.scene) : undefined;
    if (e.scene !== undefined && !this.walkable(named, archetype)) return null;
    const haunts = c.haunts ?? [];
    let best: [number, Scene, Record<string, string> | undefined] | null = null, bestScore = Infinity;
    for (const i of this.openSpots(this.around(x, z), { x, z, player: "", from: 0, to: WALK_ON_M })) {
      const at = this.spots.all[i]!;
      if (e.tags && !e.tags.some((t) => at.tags.includes(t))) continue;
      let sc: Scene | undefined = named, held: Record<string, string> | undefined;
      if (sc) {
        if (!this.suits(sc, at, this.spots.regionAt(at.x, at.z)) || this.exposed(sc, at)) continue;
      } else {
        const mix = mixFor(this.cat.mixes ?? [], at.tags, hour);
        const checked = new Map<string, boolean>();
        const options = (mix?.scenes ?? []).filter((m) => {
          const scene = this.scenes.get(m.scene);
          return m.w > 0 && this.walkable(scene, archetype) && !this.exposed(scene, at, checked);
        });
        if (!options.length) continue;
        const m = options[weightedIndex(this.rng, options.map((o) => o.w))]!;
        sc = this.scenes.get(m.scene)!;
        held = m.choices;
      }
      // Near, and nearer still to a haunt: a regular keeps to its blocks.
      let score = Math.hypot(at.x - x, at.z - z) + this.rng.float() * 20;
      for (const h of haunts) if (Math.hypot(at.x - h.x, at.z - h.z) < 40) score -= 60;
      if (score < bestScore) (best = [i, sc, held]), (bestScore = score);
    }
    // At its size, the oldest planned story makes room, once a spot is found.
    if (!best || (this.stories.size >= this.settings.size && !this.letOldestGo())) return null;
    const [spot, sc, held] = best, at = this.spots.all[spot]!;
    const story: Story = {
      id: `s${this.nextStory++}`, scene: sc.id, spot, x: at.x, z: at.z, region: this.spots.regionAt(at.x, at.z), phase: "planned", parts: [],
      choices: { ...this.choose(sc), ...held }, slots: {}, for: [], engaged: [], importance: 0, made: tick, since: tick, planned: -Infinity,
      history: [`${c.name} walked on to it`], filled: true,
    };
    this.stories.set(story.id, story);
    this.counts.planned++;
    this.wake(story, tick, players, undefined, { role: this.roleFor(sc, archetype)!.role, c });
    const part = story.parts.find((p) => p.character === c.id);
    if (story.phase === "planned" || !part) {
      this.forget(story);
      return null;
    }
    return { story, part };
  }

  /**
   * Two of hostile sides met at (x, z): the clash scene of one of them plays there, its roles taken from the people
   * about as they may be, if the server's hostility, the region's cooldown and every survivor near allow it. The story,
   * or null.
   */
  clash(scene: string, x: number, z: number, tick: number, players: readonly CastPlayer[]): Story | null {
    const sc = this.scenes.get(scene);
    if (!sc || sc.placeholder || !sc.needs.every((n) => this.can.has(n)) || (sc.hostile && this.settings.hostility === 0) || this.rated(sc) === 0 || this.toneOff(sc)) return null;
    const region = this.spots.regionAt(x, z);
    if ((this.regions.get(region, tick).cooldowns[sc.id] ?? 0) > tick || this.alarmed(x, z)) return null;
    if (sc.hostile && players.some((p) => Math.hypot(p.x - x, p.z - z) < AWAY_M && !this.hostileFor(p.name, tick))) return null;
    let spot = -1, bestD = CLASH_M;
    for (const i of this.openSpots(this.around(x, z), { x, z, player: "", from: 0, to: CLASH_M })) {
      const at = this.spots.all[i]!, d = Math.hypot(at.x - x, at.z - z);
      if (d < bestD && this.suits(sc, at, region) && !this.exposed(sc, at)) (spot = i), (bestD = d);
    }
    if (spot < 0 && this.exposed(sc, { x, z })) return null;
    if (this.stories.size >= this.settings.size && !this.letOldestGo()) return null;
    if (spot < 0) spot = this.spots.add({ x, z, tags: sc.place.tags, cap: 12 });
    const at = this.spots.all[spot]!;
    const story: Story = {
      id: `s${this.nextStory++}`, scene: sc.id, spot, x: at.x, z: at.z, region, phase: "planned", parts: [], choices: this.choose(sc), slots: {},
      for: [], engaged: [], importance: 0.4, made: tick, since: tick, planned: -Infinity, history: ["rivals met here"],
    };
    this.stories.set(story.id, story);
    this.counts.planned++;
    this.wake(story, tick, players);
    if (story.phase !== "planned") return story;
    this.forget(story);
    return null;
  }

  /**
   * Who plays each role, all of them or none: a person walking on to it first, then people about the place idling or
   * done with their part (the stage's takers), then featured people free near the region (regulars come back, those who
   * know a player near before others, those whose haunts are here; a featured one of an everyday kind, met once, comes
   * back now and then), else new people. A crowd's size follows activity and the region's heat, within the crowd and
   * body caps; people taken from about need no room. Nobody is cast twice, and a cast that cannot be filled takes nobody
   * and leaves no one new behind.
   */
  private castRoles(sc: Scene, s: Story, tick: number, room: number, players: readonly string[], nearby: readonly CastPlayer[], want?: number, own?: { role: string; c: Character }): Part[] | null {
    const parts: Part[] = [];
    const chosen = new Set<string>(), minted: string[] = [];
    // Nobody already in the world in another body, nor cast twice here (chosen ones join it as they are cast). People
    // about who may be taken from what they do come in as takers, not through here.
    const busy = new Set<string>(this.stage ? this.stage.people() : []);
    const heat = this.regions.get(s.region, tick).heat;
    const cols = this.spots.cols;
    const near = (h: number) => Math.abs((h % cols) - (s.region % cols)) <= 2 && Math.abs(Math.floor(h / cols) - Math.floor(s.region / cols)) <= 2;
    const here = { x: s.x, z: s.z, hour: this.world.hour(), tick, rate: this.world.rate };
    const undo = (): Part[] => {
      for (const id of minted) this.people.byId.delete(id);
      return [];
    };
    const take = (c: Character, role: Role) => {
      chosen.add(c.id);
      busy.add(c.id);
      parts.push({ character: c.id, role: role.role, step: 0, since: tick });
    };
    let made = 0;
    // An admin's head count goes to the scene's biggest role.
    const counted = s.asked?.count === undefined ? null : sc.roles.reduce((a, r) => (r.count[1] > a.count[1] ? r : a));
    for (const role of sc.roles) {
      const named = this.casting.roles[`${sc.id}/${role.role}`] ?? role.person;
      const [lo, hi] = role.count;
      let n = lo + this.rng.int(hi - lo + 1);
      // A crowd filling a view is as many as it is short of, the other roles taken first; else by heat and activity.
      const others = sc.roles.reduce((a, o) => (o === role ? a : a + o.count[0]), 0);
      if (sc.tags.includes("crowd")) n = want !== undefined ? Math.max(lo, Math.min(hi, want - others)) : Math.round(lo + (hi - lo) * Math.min(1, (0.3 + heat * 0.25) * this.settings.activity * (0.6 + this.rng.float() * 0.4)));
      if (role === counted) n = Math.max(lo, s.asked!.count!);
      // One walking on to a scene plays its role with as few others in it as the role allows.
      const mine = own?.role === role.role ? own.c : null;
      if (mine) n = Math.max(1, lo);
      n = Math.min(n, sc.tags.includes("crowd") ? this.settings.crowdMax : n);
      // People about first: those who come in by car or ride, an admin's people there at once and those stood in place
      // ahead of a survivor are not taken from what they do.
      const first = stepsOf(sc, startOf(sc), role.role)[0]?.do;
      // An animal is always a new one of its role's species, by the role's name for it.
      const beast = role.creature;
      const about = !beast && this.stage?.takers && !s.asked?.now && !s.asked?.ahead && first !== "drive" && first !== "ride" ? this.stage.takers(sc, s, role, n - (mine ? 1 : 0), mine ? new Set([...chosen, mine.id]) : chosen) : [];
      n = Math.min(n, (mine ? 1 : 0) + about.length + Math.max(0, room - made));
      if (n < lo) return undo();
      let k = 0;
      if (mine) (take(mine, role), k++);
      // A follow-up's person comes back to the role it played, if alive and free (or idling about); else a stranger.
      const back = s.same?.[role.role] ? this.people.byId.get(s.same[role.role]!) : undefined;
      const idling = !!back && !!this.stage?.interruptible?.(back.id);
      if (k < n && back && !back.dead && !chosen.has(back.id) && ((!back.story && !busy.has(back.id)) || idling)) {
        if (!idling) made++;
        take(back, role);
        k++;
      } else if (k === 0 && named !== undefined && !beast) {
        const person = this.named(named, role.archetypes[0]!, s.region, busy, tick, minted);
        if (person) {
          made++;
          take(person, role);
          k++;
        }
      }
      for (const c of about) {
        if (k >= n) break;
        if (chosen.has(c.id)) continue;
        take(c, role);
        k++;
      }
      const kinds = kindsOf(role);
      for (; k < n; k++) {
        const kind = kinds[this.rng.int(kinds.length)]!;
        const a = this.people.archetype(kind);
        if (!a) return undo();
        // A featured kind always looks for its regulars; an everyday kind's featured ones (met by a player) half the time.
        const look = !beast && (a.tier === "featured" || this.rng.float() < 0.5);
        let c = look ? this.people.free(role.archetypes, s.region, near, busy, players, here) : null;
        if (!c) {
          c = this.people.mint(kind, s.region, this.rng.u32(), tick);
          if (beast?.name) c.name = beast.name;
          minted.push(c.id);
        }
        made++;
        take(c, role);
      }
    }
    this.dress(sc, s, parts, tick);
    if (!s.asked?.now && this.stage?.admits?.(s, parts, nearby) === false) {
      undo();
      return null;
    }
    for (const id of chosen) this.people.byId.get(id)!.story = s.id;
    return parts;
  }

  /** Each part's own options of the scene's `each` choices (but for those an admin held), and when a crowd's groups of
   * three come in: over half a minute or so, not all at once. */
  private dress(sc: Scene, s: Story, parts: Part[], tick: number): void {
    const fixed = new Set(s.asked?.fixed ?? []);
    const seen = new Map<string, number>();
    for (const part of parts) {
      const c = this.people.byId.get(part.character)!;
      for (const [name, opts] of Object.entries(sc.each ?? {})) {
        if (fixed.has(name)) continue;
        const fit = opts.filter((o) => traitsFit(c.traits, o.if));
        if (!fit.length) continue;
        (part.choices ??= {})[name] = fit[weightedIndex(this.rng, fit.map((o) => o.w ?? 1))]!.option;
      }
      const k = seen.get(part.role) ?? 0;
      seen.set(part.role, k + 1);
      const group = Math.floor(k / 3);
      if (group > 0 && !s.asked?.now) part.enterAt = tick + Math.round(Math.min(ENTER_SPREAD_S, group * this.rng.range(1.5, 4)) * this.world.rate);
    }
  }

  /**
   * A scene played now where an admin asks (the console's `cast play`, the admin page): at a spot of its kind near the
   * point or the point itself, with any choices held for everyone, a head count, and people there at once (`now`)
   * rather than walking in from out of sight. Skips the weight, hours and cooldowns, but not the body caps. The story,
   * planned still if there is no room yet; null for an unknown scene or one Cast cannot play.
   */
  play(scene: string, at: { x: number; z: number }, opts: { count?: number; choices?: Record<string, string>; now?: boolean; why?: string } = {}): Story | null {
    const sc = this.scenes.get(scene);
    if (!sc || !sc.needs.every((n) => this.can.has(n))) return null;
    const tick = this.world.tick();
    const region = this.spots.regionAt(at.x, at.z);
    let spot = -1, best = Infinity;
    for (const i of this.around(at.x, at.z).flatMap((r) => [...this.spots.tagged(r, sc.place.tags)])) {
      const p = this.spots.all[i]!, d = Math.hypot(p.x - at.x, p.z - at.z);
      if (d < 25 && d < best && (opts.now || !this.exposed(sc, p))) (spot = i), (best = d);
    }
    if (spot < 0 && !opts.now && this.exposed(sc, at)) return null;
    if (spot < 0) spot = this.spots.add({ x: at.x, z: at.z, tags: sc.place.tags, cap: 60 });
    const where = this.spots.all[spot]!;
    const choices: Record<string, string> = {};
    for (const [name, os] of Object.entries(sc.choices ?? {})) choices[name] = opts.choices?.[name] ?? os[this.rng.int(os.length)]!;
    const asked: NonNullable<Story["asked"]> = {};
    if (opts.choices && Object.keys(opts.choices).length) asked.fixed = Object.keys(opts.choices);
    if (opts.count !== undefined) asked.count = opts.count;
    if (opts.now) asked.now = true;
    const story: Story = {
      id: `s${this.nextStory++}`, scene: sc.id, spot, x: where.x, z: where.z, region, phase: "planned", parts: [], choices, slots: {},
      for: [], engaged: [], importance: 0.5, made: tick, since: tick, planned: -Infinity, history: [opts.why ?? "asked for by an admin"], asked,
    };
    this.stories.set(story.id, story);
    this.counts.planned++;
    this.wake(story, tick, this.world.players());
    return this.stories.has(story.id) ? story : null;
  }

  /**
   * A mix played where an admin asks, `count` people in all: scenes drawn from it by weight, a crowd taking what is left
   * and smaller scenes their own, each as `play` plays it. The stories, none for an unknown mix or nothing it can play.
   */
  playMix(id: string, at: { x: number; z: number }, count: number, now = false): Story[] {
    const mix = this.cat.mixes?.find((m) => m.id === id);
    const out: Story[] = [];
    if (!mix) return out;
    let left = count;
    const declined = new Set<string>();
    for (let k = 0; left > 0 && k < 12; k++) {
      const options = mix.scenes.flatMap((e) => {
        const sc = this.scenes.get(e.scene);
        if (!sc || declined.has(sc.id) || e.w <= 0 || sc.placeholder || !sc.needs.every((n) => this.can.has(n)) || (sc.hostile && this.settings.hostility === 0) || least(sc) > left) return [];
        return [{ sc, e, w: e.w * (sc.tags.includes("crowd") && left >= 10 ? 4 : 1) }];
      });
      if (!options.length) break;
      const { sc, e } = options[weightedIndex(this.rng, options.map((o) => o.w))]!;
      const s = this.play(sc.id, at, { ...(sc.tags.includes("crowd") ? { count: left } : {}), ...(e.choices ? { choices: e.choices } : {}), now, why: `the ${mix.name.toLowerCase()} mix, asked for by an admin` });
      if (!s) {
        declined.add(sc.id);
        continue;
      }
      out.push(s);
      if (s.phase === "planned") break;
      left -= s.parts.length;
    }
    return out;
  }

  /**
   * The character who plays named person `id` of the people store, made the first time it is cast; null where the store
   * has no such person, or its character is in a story or busy. One killed stays dead, and the person comes back as another.
   */
  private named(id: number, archetype: string, region: number, busy: ReadonlySet<string>, tick: number, minted: string[]): Character | null {
    const name = this.personName(id);
    if (name === null) return null;
    let c: Character | undefined;
    for (const x of this.people.byId.values()) if (x.person === id && !x.dead) c = x;
    if (c && (c.story || busy.has(c.id))) return null;
    if (!c) {
      c = this.people.mintNamed(archetype, region, id, name, tick);
      minted.push(c.id);
    }
    // It goes by its record's name now, edited or not, and plays this role as its archetype.
    c.name = name;
    this.people.castAs(c, archetype);
    return c;
  }

  /** Stories no player is near run by the clock: a woken one with nobody left about it ends after its length; one
   * planned too long is let go; a done one is cleared. */
  private runTimed(tick: number, players: readonly CastPlayer[]): void {
    for (const s of [...this.stories.values()]) {
      const sc = this.scenes.get(s.scene)!;
      const age = (tick - s.since) / this.world.rate;
      if (s.phase === "planned") {
        if (age > PLANNED_S) (this.forget(s), this.counts.letGo++);
        continue;
      }
      if (s.phase === "done") {
        this.forget(s);
        continue;
      }
      const watched = players.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < AWAY_M);
      // With no stage, or nobody near any longer, the clock runs it: it ends after its length.
      if ((!this.stage || !watched) && age > Math.min(sc.most, timedLength(sc))) this.finish(s, tick);
      else if (age > sc.most) this.finish(s, tick);
      // A situation's beats each begin anew, so its most counts from when it woke.
      else if (sc.beats && s.began !== undefined && (tick - s.began) / this.world.rate > sc.most) this.finish(s, tick);
    }
  }

  /** Whether trouble near a point is still fresh: the street there stays quiet a while. */
  alarmed(x: number, z: number): boolean {
    const tick = this.world.tick();
    return this.alarms.some((a) => a.until > tick && Math.hypot(a.x - x, a.z - z) < ALARM_M);
  }

  /** Trouble at a point: no new everyday scene starts near it for a while, and its region's pace falls to fading. */
  alarm(x: number, z: number, tick: number): void {
    const until = tick + ALARM_S * this.world.rate;
    const near = this.alarms.find((a) => Math.hypot(a.x - x, a.z - z) < 20);
    if (near) near.until = until;
    else this.alarms.push({ x, z, until });
    const r = this.regions.get(this.spots.regionAt(x, z), tick);
    r.pace = "fade";
    r.next = tick + 2 * ALARM_S * this.world.rate;
  }

  /**
   * Police come to trouble: a response planned at the place, dispatched in 8 to 15 seconds (they drive in from out of
   * sight, so they are at the scene some 30 seconds later on open ground), unless one is already coming
   * or came near lately. It goes after whoever started it when there is a survivor to go for and the server allows
   * fighting back; otherwise it secures the place. Returns the story, or null.
   */
  respond(x: number, z: number, culprit: string | null, tick: number, scene = POLICE): Story | null {
    const sc = this.scenes.get(scene);
    if (!sc || !sc.needs.every((n) => this.can.has(n)) || this.rated(sc) === 0) return null;
    if (this.exposed(sc, { x, z })) return null;
    for (const s of this.stories.values()) if (s.scene === scene && Math.hypot(s.x - x, s.z - z) < POLICE_M && tick - s.made < POLICE_S * this.world.rate) return null;
    const spot = this.spots.add({ x, z, tags: ["plaza"], cap: 12 });
    const pursue = !!culprit && this.settings.hostility >= 1;
    const story: Story = {
      id: `s${this.nextStory++}`, scene, spot, x, z, region: this.spots.regionAt(x, z), phase: "planned", parts: [],
      choices: sc.choices?.mood ? { mood: pursue ? "pursue" : "secure" } : this.choose(sc), slots: culprit ? { culprit } : {}, for: [], engaged: [], importance: 0.8,
      made: tick, since: tick, planned: -Infinity, history: [`called to trouble${culprit ? ` ${culprit} started` : ""}`],
      due: tick + Math.round(this.rng.range(POLICE_DELAY[0], POLICE_DELAY[1]) * this.world.rate),
    };
    this.stories.set(story.id, story);
    return story;
  }

  /** Stories due now wake whatever the pace, within the body caps; one that cannot in two minutes is let go. */
  private wakeDue(tick: number, players: readonly CastPlayer[]): void {
    for (const s of [...this.stories.values()]) {
      if (s.phase !== "planned" || s.due === undefined || s.due > tick) continue;
      this.wake(s, tick, players);
      if (s.phase === "planned" && tick - s.due > 120 * this.world.rate) (this.forget(s), this.counts.letGo++);
    }
  }

  /** A player engaged with one of a story's people. */
  engaged(s: Story): void {
    this.wakes.add(s.id);
  }

  /** A story is over: its people are free again, and walk on to what they do next, or with `home` (an admin ended it)
   * the stage sends any still about away. */
  finish(s: Story, tick: number, home = false): void {
    if (s.phase === "done") return;
    s.phase = "done";
    s.since = tick;
    s.history.push(`ended at tick ${tick}`);
    this.counts.done++;
    this.stage?.end(s, home);
    // Its people are free again, but for those whose bodies are still walking off: the stage frees them once gone.
    for (const part of s.parts) {
      const c = this.people.byId.get(part.character);
      if (c && c.story === s.id && !(this.stage && this.stage.has(c.id))) delete c.story;
    }
  }

  save(): string {
    const data: CastSave = {
      v: 1,
      // An extra nobody met is a seed and is made again when wanted; the rest is kept.
      people: [...this.people.byId.values()].filter((c) => c.tier === "featured" || c.facts.length || Object.keys(c.relations).length),
      // A story keeps its place by where and what it is: a spot's number means nothing to the next run.
      stories: [...this.stories.values()].filter((s) => s.phase === "planned").map((s) => ({ ...s, at: this.spots.all[s.spot] })),
      regions: [...this.regions.byIndex.entries()],
      players: [...this.players.entries()].map(([n, p]) => [n, { hostileAt: p.hostileAt }]),
      next: this.nextStory,
      casting: this.casting,
      levels: [...this.density.set.entries()],
      ratings: this.ratings,
    };
    return JSON.stringify(data);
  }

  /** Restores a save; a world tick before it (a fresh world) moves its ticks so cooldowns and ages hold. */
  load(text: string | null): void {
    if (!text) return;
    let data: CastSave;
    try {
      data = JSON.parse(text) as CastSave;
    } catch {
      return;
    }
    if (data.v !== 1) return;
    for (const c of data.people) delete c.story;
    this.people.load(data.people);
    for (const saved of data.stories) {
      const { at, ...s } = saved;
      if (!at || !this.scenes.has(s.scene)) continue;
      s.spot = this.spots.add(at);
      // JSON has no -Infinity: a story the planner never looked at comes back as one it never looked at.
      if (typeof s.planned !== "number") s.planned = -Infinity;
      s.parts = [];
      this.stories.set(s.id, s);
    }
    for (const [i, r] of data.regions) this.regions.byIndex.set(i, r);
    for (const [n, p] of data.players) this.player(n).hostileAt = p.hostileAt;
    this.nextStory = Math.max(this.nextStory, data.next);
    this.casting = castingOf(data.casting);
    const regions = this.spots.cols * this.spots.rows;
    this.ratings = ratingsOf(data.ratings);
    for (const [i, level] of Array.isArray(data.levels) ? data.levels : []) if (Number.isInteger(i) && i >= 0 && i < regions && Number.isInteger(level) && level >= 0 && level <= 4) this.density.set.set(i, level);
  }

  private forget(s: Story): void {
    // A person whose body is still walking off stays its story's until the stage lets it go.
    for (const part of s.parts) {
      const c = this.people.byId.get(part.character);
      if (c && c.story === s.id && !(this.stage && this.stage.has(c.id))) delete c.story;
    }
    this.stories.delete(s.id);
  }
}

/** What of Cast is saved: its people, the stories still only planned (bodies are never saved: a start sweeps them, and a
 * story under way ends), the regions' heat and cooldowns, players' hostile cooldowns, and its counters. */
export interface CastSave {
  v: 1;
  people: Character[];
  stories: (Story & { at?: Spot })[];
  regions: [number, Region][];
  players: [string, { hostileAt: number }][];
  next: number;
  casting: Casting;
  /** An admin's level for each region it set, by region index. */
  levels?: [number, number][];
  ratings?: Record<string, Rating>;
}

/** An admin's verdict on a scene: as written, funnier than most, or never again; with a note and who and when. */
export interface Rating {
  verdict: "keep" | "funny" | "cut";
  note?: string;
  by: string;
  t: number;
}

/** Saved verdicts as kept: only those of a known shape. */
export function ratingsOf(saved: unknown): Record<string, Rating> {
  const out: Record<string, Rating> = {};
  for (const [id, v] of Object.entries(saved && typeof saved === "object" ? saved : {})) {
    const r = (v ?? {}) as Partial<Rating>;
    if ((r.verdict === "keep" || r.verdict === "funny" || r.verdict === "cut") && typeof r.by === "string" && typeof r.t === "number") out[id] = { verdict: r.verdict, by: r.by, t: r.t, ...(typeof r.note === "string" && r.note ? { note: r.note } : {}) };
  }
  return out;
}

const storeId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;

/** A saved casting as kept: only store ids where they belong, the rest left out. */
export function castingOf(saved: unknown): Casting {
  const out: Casting = { looks: {}, roles: {} };
  const o = (saved ?? {}) as { looks?: unknown; roles?: unknown };
  for (const [id, v] of Object.entries(o.looks && typeof o.looks === "object" ? o.looks : {})) {
    const l = (v ?? {}) as { population?: unknown; outfit?: unknown }, one: Casting["looks"][string] = {};
    if (storeId(l.population)) one.population = l.population;
    if (storeId(l.outfit)) one.outfit = l.outfit;
    if (one.population !== undefined || one.outfit !== undefined) out.looks[id] = one;
  }
  for (const [key, v] of Object.entries(o.roles && typeof o.roles === "object" ? o.roles : {})) if (storeId(v)) out.roles[key] = v;
  return out;
}

/** Whether a choice's option makes a role attack the player (allowed only at hostility 2). */
export function attacksPlayer(sc: Scene, choice: string, option: string): boolean {
  return scriptsOf(sc).some((script) => Object.values(script).some((steps) => steps.some((st) => (st.do === "attack" || st.do === "shoot") && st.target === "player" && st.when?.[choice] === option)));
}

/** About how long a scene runs unseen: its waits and emotes at their middle, a minute of walking, capped by its most. A
 * situation's is its longest beat's, as if it went no further. */
export function timedLength(sc: Scene): number {
  let longest = 0;
  for (const steps of scriptsOf(sc).flatMap((script) => Object.values(script))) {
    const own: number[] = [];
    for (const [i, st] of (steps as Step[]).entries()) own.push(specOf(st)?.seconds?.(st, own, i) ?? 0);
    longest = Math.max(longest, 60 + own.reduce((a, b) => a + b, 0));
  }
  return Math.min(sc.most, longest);
}

/** An everyday scene, which a place may play again and again to keep its people: no situation, condition, repeat rule or
 * hostility, each of which keeps its cooldowns. */
export function everyday(sc: Scene): boolean {
  return !sc.beats && !sc.if && !sc.repeat && !sc.hostile;
}

/** The fewest people a scene plays with. */
export function least(sc: Scene): number {
  return sc.roles.reduce((a, r) => a + r.count[0], 0);
}

/** Whether an hour is in [from, to) of the day; from above to wraps past midnight. */
function inSpan([a, b]: readonly [number, number], hour: number): boolean {
  return a <= b ? hour >= a && hour < b : hour >= a || hour < b;
}

function weightedIndex(rng: Rng, ws: readonly number[]): number {
  let total = 0;
  for (const w of ws) total += Math.max(0, w);
  let x = rng.float() * total;
  for (let i = 0; i < ws.length; i++) if ((x -= Math.max(0, ws[i]!)) < 0) return i;
  return ws.length - 1;
}

function weighted(rng: Rng, items: readonly [number, number][]): number {
  return items[weightedIndex(rng, items.map((i) => i[1]))]![0];
}
