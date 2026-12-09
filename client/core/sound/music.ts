// The music director: which track plays and which of its layers is heard, from what the player is going through. A
// track is two minutes of one piece in layers by intensity (calm, tense, combat, climax: tools/sound/music.py), all
// keeping one set of bars, so the director moves between layers on a bar line and the piece goes on. The track follows
// what the player does (under water, on a ride), the danger, and the place and the hour; the layer follows how near the
// danger is and how the player fares. A track playing stays while it still fits, so a threat raises the piece where it
// can rather than changing it. When nothing threatens, a track plays a pass and the music rests a while, as ARK's does.
// Each situation names its tracks in groups: the first group with a track music.json lists plays, its tracks in turn.
// A stinger plays once over the music, which ducks under it. client/sound plays what this decides, streaming each
// layer and fading as told.

import type { Rng } from "../../../shared/rng.ts";

/** A track as music.json lists it (tools/sound/music_export.py). */
export interface MusicTrack {
  id: string;
  bpm: number;
  seconds: number;
  /** Its layers from calmest to most intense, by name. */
  layers: readonly string[];
  /** Played once and not looped: a death, a theme. */
  once?: boolean;
}

/** How the player travels: driving a car or a boat, flying, skating, or on foot. */
export type Travel = "" | "drive" | "flight" | "skate";

/** What the player is going through, as the producers see it each frame. */
export interface MusicState {
  alive: boolean;
  /** A menu shows with no body in play: the creator, or the screen where a body rises. */
  menu: boolean;
  /** The place the beds were chosen for (world.ts), and whether it is night. */
  place: "beach" | "jungle" | "grass" | "sea" | "under" | "ruins";
  night: boolean;
  /** In a city, as the ambience finds it: a street within 32 m or a building within 60 m. */
  city: boolean;
  travel: Travel;
  /** Tek near: a Tek structure or an orb. */
  tek: boolean;
  /** The player's own tribe's base near. */
  home: boolean;
  /**
   * Threats about, and those coming at the ear: how many. Hunting creatures that move near and run at the ear; others'
   * guns and bows pointed at the player and those fired; turrets holding on the player and those firing. A big hunter
   * (an apex) counts apart.
   */
  hunters: number;
  chasers: number;
  apex: boolean;
  /** Seconds since the player was last hurt or last struck something; Infinity for never. */
  sinceHurt: number;
  sinceFight: number;
  /** Health as a share of its most. */
  health: number;
}

/** What client/sound should play: a track and each of its layers' gain (0 to 1), faded over `fade` seconds. */
export class MusicPlan {
  track = "";
  /** Its layers' names, as their files are named (assets/music/<track>/<layer>.opus), and each one's gain. */
  layers: readonly string[] = [];
  readonly gains: number[] = [];
  fade = 2;
  /** Whether the track loops. */
  loop = true;
  /** The last stinger asked for and its layer, as its file is named; `stings` rises by one as each new one must start. */
  sting = "";
  stingLayer = "";
  stings = 0;
  /** What every layer of the music is multiplied by: low while a stinger plays. */
  duck = 1;
}

/** Danger thresholds of the layers above calm, and how long danger must be gone before the music steps down one. */
const TENSE = 1;
const COMBAT = 2;
const CLIMAX = 3;
const STEP_DOWN_S = 12;
/** Seconds the music rests between calm passes, at random within these. */
const REST: readonly [number, number] = [60, 150];
/** The intensity each layer stands for, by name; a layer named otherwise (a theme, a lament) stands for its place. */
const LEVEL_OF: Readonly<Record<string, number>> = { calm: 0, tense: 1, combat: 2, climax: 3 };
/** The music's share under a stinger, and the seconds after one starts before another may. */
const DUCK = 0.35;
const STING_GAP_S = 5;

/** The layer of `t` for intensity `level`: the most intense of its layers not above it, or its first. */
export function layerFor(t: MusicTrack, level: number): number {
  let best = 0;
  t.layers.forEach((name, k) => {
    if ((LEVEL_OF[name] ?? k) <= level) best = k;
  });
  return best;
}

/** Seconds a fight or a wound keeps the music up. */
const FIGHT_S = 8;
/** Seconds two tracks take to cross. */
const CROSS_S = 4;

/** A situation's tracks in groups, tried in turn. */
type Pool = readonly (readonly string[])[];
export const TITLE = "title";
/** The tracks a threat brings. */
const DANGER: ReadonlySet<string> = new Set(["apex", "onslaught", "hunted", "stalk", "dread"]);
const UNDER: Pool = [["abyss", "deep"]];
const TRAVEL: Readonly<Record<Exclude<Travel, "">, Pool>> = { drive: [["drive"]], flight: [["flight"]], skate: [["skate"]] };
const TRAVEL_IDS: ReadonlySet<string> = new Set(["drive", "flight", "skate"]);
const STALKED: Pool = [["stalk", "dread"]];
const CHASED: Pool = [["onslaught", "hunted"], ...STALKED];
const APEX: Pool = [["apex"], ...CHASED];
const WILD: Pool = [["wilds", "primeval"]];
const WILD_NIGHT: Pool = [["nightfall", "wilds"], ["primeval"]];
const SHORE: Pool = [["shoreline"], ...WILD];
const CITY_DAY: Pool = [["city_day", "ruins"], ...WILD];
const CITY_NIGHT: Pool = [["city_night", "nightfall"], ...CITY_DAY];
const CAMP = ["camp", "hearth"];
const TEK = ["tek"];
/** The calm pools by place (WILD, WILD_NIGHT, SHORE, CITY_DAY, CITY_NIGHT), then at the player's own base, then near Tek. */
const PLACES: readonly (readonly (readonly Pool[])[])[] = [WILD, WILD_NIGHT, SHORE, CITY_DAY, CITY_NIGHT].map((p) => [
  [p, [TEK, ...p]],
  [[CAMP, ...p], [CAMP, TEK, ...p]],
]);
/** Which tracks playing a danger pool keeps besides its own: none, any danger track, or that or a place's that has a tense layer. */
const KEEP_NONE = 0;
const KEEP_DANGER = 1;
const KEEP_TENSE = 2;

export class MusicDirector {
  readonly tracks: ReadonlyMap<string, MusicTrack>;
  readonly plan = new MusicPlan();
  private readonly rng: Rng;
  /** The track playing, when it began (ms), its layer now, and the layer the music is moving to. */
  private track: MusicTrack | null = null;
  private startMs = 0;
  private layer = 0;
  private want = 0;
  private calmSinceMs = 0;
  /** While resting, when the music may start again. */
  private restUntilMs = 0;
  private wasAlive = false;
  private greeted = false;
  private travel: Travel = "";
  /** When each track last began, so a pool's tracks take turns. */
  private readonly begun = new Map<string, number>();
  /** Until when the last stinger plays, and when the next may start. */
  private stingUntilMs = -Infinity;
  private stingFreeMs = -Infinity;

  constructor(tracks: readonly MusicTrack[], rng: Rng) {
    this.tracks = new Map(tracks.map((t) => [t.id, t]));
    this.rng = rng;
  }

  /** How intense things are, 0 (calm) to 3 (climax). */
  static intensity(s: MusicState): number {
    const fighting = s.sinceHurt < FIGHT_S || s.sinceFight < FIGHT_S;
    let level = s.hunters > 0 ? TENSE : 0;
    if (s.chasers > 0 || fighting) level = COMBAT;
    if (level === COMBAT && (s.health < 0.3 || (s.apex && s.chasers > 0))) level = CLIMAX;
    return level;
  }

  private has(id: string): string {
    return this.tracks.has(id) ? id : "";
  }

  /** The calm pool where the player is. */
  private placePool(s: MusicState): Pool {
    const city = s.city || s.place === "ruins";
    const at = city ? (s.night ? 4 : 3) : s.night ? 1 : s.place === "beach" || s.place === "sea" ? 2 : 0;
    return PLACES[at]![s.home ? 1 : 0]![s.tek ? 1 : 0]!;
  }

  /**
   * The track `pool` gives: the one playing if it is in the pool's first group with a track listed, or kept by `keep`;
   * else that group's track begun longest ago; "" where no group has one listed and nothing is kept.
   */
  private pick(pool: Pool, keep: number, place: Pool): string {
    const playing = this.track?.id ?? "";
    const kept = playing !== "" && this.keeps(playing, keep, place);
    for (const group of pool) {
      let best = "";
      let bestAt = Infinity;
      for (const id of group) {
        if (!this.tracks.has(id)) continue;
        if (id === playing) return id;
        const at = this.begun.get(id) ?? -Infinity;
        if (at < bestAt) {
          best = id;
          bestAt = at;
        }
      }
      if (best !== "") return kept ? playing : best;
    }
    return kept ? playing : "";
  }

  private keeps(id: string, keep: number, place: Pool): boolean {
    if (keep === KEEP_NONE) return false;
    if (DANGER.has(id)) return true;
    if (keep !== KEEP_TENSE || !place.some((g) => g.includes(id))) return false;
    const t = this.tracks.get(id)!;
    return (LEVEL_OF[t.layers[layerFor(t, TENSE)]!] ?? 0) >= TENSE;
  }

  /** The track for what the player is going through, or "" for none. */
  choose(s: MusicState, level: number): string {
    if (!s.alive) return s.menu ? this.has(TITLE) : this.has("last_breath");
    let id = "";
    // Under water, and on a ride, the music holds through any danger: their tracks have danger layers of their own.
    if (s.place === "under") id = this.pick(UNDER, KEEP_NONE, UNDER);
    if (id === "" && s.travel !== "") id = this.pick(TRAVEL[s.travel], KEEP_NONE, UNDER);
    if (id !== "") return id;
    const place = this.placePool(s);
    if (level >= TENSE && s.apex) id = this.pick(APEX, KEEP_NONE, place);
    else if (s.chasers > 0) id = this.pick(CHASED, KEEP_DANGER, place);
    else if (s.hunters > 0) id = this.pick(STALKED, KEEP_TENSE, place);
    // A fight with no threat about, as with prey, raises the place's own piece.
    return id || this.pick(place, level >= COMBAT ? KEEP_DANGER : KEEP_NONE, place);
  }

  update(nowMs: number, s: MusicState): MusicPlan {
    const level = MusicDirector.intensity(s);
    this.plan.duck = nowMs < this.stingUntilMs ? DUCK : 1;
    // The theme greets the player once, as they first come to life; a death is mourned once.
    if (s.alive && !this.wasAlive && !this.greeted && this.tracks.has("dawn")) {
      this.greeted = true;
      this.begin("dawn", nowMs, 0);
    } else if (!s.alive && this.wasAlive && this.tracks.has("last_breath")) this.begin("last_breath", nowMs, 0);
    this.wasAlive = s.alive;
    const rode = s.travel !== "" && s.travel !== this.travel;
    this.travel = s.travel;
    let t = this.track;
    const passed = t !== null && nowMs - this.startMs >= t.seconds * 1000;
    if (t?.once) {
      // The greeting gives way to danger; a lament plays to its end.
      if (!passed && !(level > 0 && s.alive)) return this.fill();
      this.rest(nowMs);
      t = null;
    }
    if (!s.alive) return s.menu ? this.menu(nowMs) : this.silence();
    // A menu's piece gives way at once as the body comes into play.
    const left = t?.id === TITLE;
    if (left) t = null;
    const id = this.choose(s, level);
    // A ride begun brings its piece at once.
    const soon = left || (rode && TRAVEL_IDS.has(id));
    if (level > 0 || soon) this.restUntilMs = 0;
    if (id === "") return this.silence();
    if (!t) {
      if (level === 0 && nowMs < this.restUntilMs) return this.silence();
      this.begin(id, nowMs, level);
    } else if (t.id !== id && (level > 0 || passed || soon)) {
      // Danger changes the track at once; calm lets a pass end first.
      if (level === 0 && !soon) {
        this.rest(nowMs);
        return this.silence();
      }
      this.begin(id, nowMs, level);
    } else if (level === 0 && passed && this.want === 0) {
      this.rest(nowMs);
      return this.silence();
    }
    // The layer rises at once to what danger asks and steps down one at a time; either way it changes on a bar line.
    const asked = layerFor(this.track!, level);
    if (asked >= this.want) {
      this.want = asked;
      this.calmSinceMs = nowMs;
    } else if (nowMs - this.calmSinceMs > STEP_DOWN_S * 1000) {
      this.want--;
      this.calmSinceMs = nowMs;
    }
    if (this.want !== this.layer && this.onBar(nowMs)) this.layer = this.want;
    return this.fill();
  }

  /**
   * Plans stinger `id` once over the music, which ducks under it while it plays: if music.json lists it, the player is
   * alive, and none started within the last few seconds or plays still. Whether it was planned.
   */
  sting(id: string, nowMs: number): boolean {
    const t = this.tracks.get(id);
    if (!t || !this.wasAlive || nowMs < this.stingFreeMs) return false;
    const p = this.plan;
    p.sting = id;
    p.stingLayer = t.layers[0] ?? "";
    p.stings++;
    p.duck = DUCK;
    this.stingUntilMs = nowMs + t.seconds * 1000;
    this.stingFreeMs = Math.max(this.stingUntilMs, nowMs + STING_GAP_S * 1000);
    return true;
  }

  /** The title's piano under a menu, looped: its menu layer, else its first. */
  private menu(nowMs: number): MusicPlan {
    const t = this.tracks.get(TITLE);
    if (!t) return this.silence();
    if (this.track !== t) this.begin(TITLE, nowMs, 0);
    this.layer = this.want = Math.max(0, t.layers.indexOf("menu"));
    return this.fill(true);
  }

  private rest(nowMs: number): void {
    this.restUntilMs = nowMs + this.rng.range(REST[0], REST[1]) * 1000;
  }

  /** Whether `nowMs` is within a frame of a bar line of the track playing. */
  private onBar(nowMs: number): boolean {
    const t = this.track;
    if (!t) return true;
    const bar = (4 * 60) / t.bpm;
    const into = ((nowMs - this.startMs) / 1000) % bar;
    return into < 0.06 || bar - into < 0.01;
  }

  private begin(id: string, nowMs: number, level: number): void {
    const t = this.tracks.get(id) ?? null;
    this.track = t;
    this.startMs = nowMs;
    this.calmSinceMs = nowMs;
    this.layer = this.want = t ? layerFor(t, level) : 0;
    this.begun.set(id, nowMs);
  }

  private fill(loop = !this.track!.once): MusicPlan {
    const plan = this.plan;
    const t = this.track!;
    if (plan.track !== t.id) plan.fade = CROSS_S;
    else plan.fade = (4 * 60) / t.bpm / 2;
    plan.track = t.id;
    plan.layers = t.layers;
    plan.loop = loop;
    plan.gains.length = t.layers.length;
    for (let k = 0; k < t.layers.length; k++) plan.gains[k] = k === this.layer ? 1 : 0;
    return plan;
  }

  private silence(): MusicPlan {
    this.plan.track = "";
    this.plan.layers = [];
    this.plan.gains.length = 0;
    this.plan.fade = CROSS_S;
    this.track = null;
    return this.plan;
  }
}
