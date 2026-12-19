// The effects' code (effects-late.ts) comes after the first frame: the shots' pictures and their tracers, blasts, the
// water a hit throws up and what finds it, damage numbers, dust over collapses, the supply drops, the tide eyes, the
// screens on props, and what breaking throws up: dust and chips, pieces falling, trees felled and trees cut.
// The shell asks after the first draw. A shot, blast, hit, break or felled tree asks at once. The first world
// frame never waits for it. Until it comes none of them is drawn: a piece taken away is gone and one changed takes its
// new form at once. The shots, blasts and damage numbers told meanwhile are kept here and played once it lands if they
// are still fresh. The small details' particles come in the same file (details/details.ts).

import { EVENT_BLAST, EVENT_ROCKET, EVENT_SHOT } from "../../shared/net/protocol.ts";
import type { Registry } from "../../shared/content/registry.ts";
import type { PackDetails } from "../../shared/pack/details.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import type { Assets } from "./assets/assets.ts";
import type { Details } from "./details/details.ts";
import type { Blasts } from "./render/blasts.ts";
import { LIFE_MS, type DamageSink } from "./render/damage-kinds.ts";
import type { DamageNumbers } from "./render/damage-numbers.ts";
import type { Draws } from "./render/draws.ts";
import type { DustColumns } from "./render/dust-columns.ts";
import type { Screens } from "./render/passes/screens.ts";
import type { SupplyDrops } from "./render/passes/supply-drops.ts";
import type { TideEyes } from "./render/passes/tide-eyes.ts";
import type { Splashes } from "./render/splashes.ts";
import type { BreakEffects } from "./break-effects.ts";
import type { Rubble } from "./render/passes/rubble.ts";
import type { LooseEntities } from "./render/passes/loose-entities.ts";
import type { Falling } from "./rubble.ts";
import type { Scene } from "./render/scene.ts";
import type { ClientSession, CombatEvent, LocalShot } from "./session.ts";
import type { Shots } from "./shots.ts";
import type { TreeCuts } from "./tree-cut-late.ts";
import type { TreeFalls } from "./tree-fall.ts";
import type { WaterHits } from "./water-bodies.ts";

/** What a scene draws of the effects once their code has come. */
export interface SceneEffects {
  readonly blasts: Blasts;
  readonly splashes: Splashes;
  readonly damage: DamageNumbers;
  readonly readouts: import("./render/tek-readouts.ts").TekReadouts;
  readonly healing: import("./render/healing.ts").Healing;
  readonly sentries: import("./hud/sentries.ts").Sentries;
  readonly generator: import("./render/generator-motes.ts").GeneratorMotes;
  readonly dust: DustColumns;
  readonly supplyDrops: SupplyDrops;
  readonly eyes: TideEyes;
  readonly screens: Screens;
  readonly rubble: Rubble;
  readonly treeFalls: TreeFalls;
  readonly treeCuts: TreeCuts;
}

/** What a scene hands the effects it makes. */
export interface SceneParts {
  readonly scene: Scene;
  readonly reg: Registry;
  readonly assets: Assets;
  readonly put: Draws;
  readonly details: Details;
  readonly palette: Uint8Array;
  readonly hf: Heightfield;
  readonly pictures: PackDetails | undefined;
  readonly loose: LooseEntities;
}

export interface EffectsCode {
  readonly HarvestContact: typeof import("./harvest-contact.ts").HarvestContact;
  readonly HarvestHud: typeof import("./hud/harvest.ts").HarvestHud;
  readonly Shots: typeof Shots;
  readonly WaterHits: typeof WaterHits;
  readonly BreakEffects: typeof BreakEffects;
  readonly Falling: typeof Falling;
  sceneEffects(parts: SceneParts): SceneEffects;
}

/** The effects' code, once it has come. */
export const EFFECTS_CODE: { code: EffectsCode | null } = { code: null };

let asked: Promise<unknown> | null = null;

/** The effects' code, fetched once. A fetch that fails may be asked again. */
export function askEffects(): Promise<unknown> {
  return (asked ??= import("./effects-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

const quiet = (): void => {};

/** Asks for the effects' code where something told wants it. */
export function wantEffects(): void {
  askEffects().catch(quiet);
}

/** Shots, blasts and numbers told this long before the code came are played when it does; older ones are dropped. */
export const FRESH_MS = 1000;
/** Shots and events kept at most while the code comes. */
const KEPT = 64;

/** The shots, rockets and blasts the session told before the shots' code came, each with the scene time it came at. */
export class HeldShots {
  private readonly events: { ev: CombatEvent; at: number }[] = [];
  private readonly fired: { shot: LocalShot; at: number }[] = [];

  get count(): number {
    return this.events.length + this.fired.length;
  }

  /** Takes this frame's shots and their events out of the session, which leaves the rest for Feedback. */
  hold(session: ClientSession, nowMs: number): void {
    const events = session.events;
    let kept = 0;
    for (const ev of events) {
      if (ev.kind === EVENT_SHOT || ev.kind === EVENT_BLAST || ev.kind === EVENT_ROCKET) {
        if (this.events.length >= KEPT) this.events.shift();
        this.events.push({ ev, at: nowMs });
      } else events[kept++] = ev;
    }
    events.length = kept;
    for (const shot of session.fired) {
      if (this.fired.length >= KEPT) this.fired.shift();
      this.fired.push({ shot, at: nowMs });
    }
    session.fired.length = 0;
    if (this.count > 0) wantEffects();
  }

  /** Puts the fresh ones back in the session ahead of this frame's, for the shots to take as if they came now. */
  give(session: ClientSession, nowMs: number): void {
    const events = this.events.filter((e) => nowMs - e.at < FRESH_MS).map((e) => e.ev);
    const fired = this.fired.filter((e) => nowMs - e.at < FRESH_MS).map((e) => e.shot);
    session.events.unshift(...events);
    session.fired.unshift(...fired);
    this.events.length = this.fired.length = 0;
  }
}

/** Hits' numbers struck before the damage numbers' code came, played into them once it does. */
export class HeldHits implements DamageSink {
  private readonly hits: number[][] = [];

  hit(x: number, y: number, z: number, damage: number, kind: number, now: number): void {
    if (this.hits.length >= KEPT) this.hits.shift();
    this.hits.push([x, y, z, damage, kind, now]);
    wantEffects();
  }

  /** Those still alive at `now`, struck into `to` at the times they came. */
  give(to: DamageSink, now: number): void {
    for (const [x, y, z, damage, kind, at] of this.hits) if (now - at! < LIFE_MS) to.hit(x!, y!, z!, damage!, kind!, at!);
    this.hits.length = 0;
  }
}
