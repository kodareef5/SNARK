// Where a struck round lands (Shots.onStrike), drawn with the small details a rocket's blast throws (render/blasts.ts):
// dust off the ground; wisps off thatch, wood and a tree, in its colour; a wisp and sparks off stone and a rock; sparks
// off metal and a vehicle; a dark red wisp off a body. Water and a Tek wall draw their own already (water-hits.ts,
// render/tek-impacts.ts), and a field's shell its own, so a strike there adds nothing. So a firefight cannot fill the
// details' pool, a frame draws the nearest few strikes in view and within reach, and a second no more than STRIKES_A_SECOND.
// Fetched once the scene is up (game-app.ts), not with the first frame's script; a strike told before it has come is not
// drawn. It brings the emitter of a vehicle's gun too (vehicle-emitter.ts).

import type { Registry } from "../../shared/content/registry.ts";
import { MADE_METAL, MADE_STONE, SURFACE_BODY, SURFACE_BUILT, SURFACE_GROUND, SURFACE_VEHICLE } from "../../shared/net/rockets.ts";
import { madeBy } from "../../shared/net/made.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { nodeForms } from "../../shared/world/nodes.ts";
import type { Tier } from "./assets/tiers.ts";
import { BURST_SHARE, type Details } from "./details/details.ts";
import { SOURCE_VEHICLE } from "./emitters.ts";
import type { AppFrame } from "./frame.ts";
import { MADE_TINT } from "./render/blasts.ts";
import type { Camera } from "./render/camera.ts";
import { STRIKE_NODE, type Shots } from "./shots.ts";
import { VehicleEmitter, vehicleRounds } from "./vehicle-emitter.ts";

/** Strikes drawn in a frame at the most, and in any second; and the particles one asks for at the most. */
export const STRIKES_A_FRAME = 4;
export const STRIKES_A_SECOND = 30;
export const STRIKE_PARTICLES = 6;
/** The share of what bursts may fill of the screen one strike's effect may take. */
const STRIKE_SHARE = 0.1;
/** Metres about a strike that must be in view for it to be drawn. */
const SEEN = 1;
/** The frame's strikes are drawn once its task is done, when every source has told its own: one promise a frame that has any. */
const SETTLED = Promise.resolve();

/** What a strike throws, by what it met. */
export const LOOK_NONE = 0, LOOK_GROUND = 1, LOOK_WISPS = 2, LOOK_STONE = 3, LOOK_METAL = 4, LOOK_FLESH = 5;
/** The effects strikes ask for, by their names among the details'. */
const DUST = 0, WISPS = 1, SPARKS = 2;
export const STRIKE_EFFECTS = ["core:details/backblast_dust", "core:details/blast_wisps", "core:details/blast_sparks"] as const;
/** A tint word in place of an effect's own colour: the strike's own (`MADE`), or none. */
const MADE = -2, OWN = -1;
const word = (r: number, g: number, b: number): number => (r | (g << 8) | (b << 16) | (255 << 24)) >>> 0;
const BLOOD = word(92, 16, 14);

/** One effect of a look: which, how many, its scale, its tint, and the shares of its speed and life. */
type Part = readonly [effect: number, count: number, scale: number, tint: number, speed: number, life: number];
/** Each look's parts, by LOOK_. The ground's dust takes the ground's own colour; sparks their own. Puffs live 0.8 of a blast's, so thirty a second stay under a hundred particles. */
export const LOOKS: readonly (readonly Part[])[] = [
  [],
  [[DUST, 2, 0.2, OWN, 0.2, 0.8]],
  [[WISPS, 2, 0.25, MADE, 0.25, 0.8]],
  [[WISPS, 1, 0.25, MADE, 0.25, 0.8], [SPARKS, 2, 0.07, OWN, 0.3, 0.4]],
  [[SPARKS, 4, 0.07, OWN, 0.3, 0.4]],
  [[WISPS, 1, 0.18, BLOOD, 0.18, 0.8]],
];

/** What the strikes read of the frame: the details they ask, the view and tier they are judged by, and the world struck. */
export interface StrikeView {
  readonly details: Details;
  readonly cam: Camera;
  readonly tier: Tier;
  readonly world: CollisionWorld;
}

export class ShotStrikes {
  /** Strikes drawn and the particles they made, since it was made. */
  drawn = 0;
  made = 0;
  private readonly view: StrikeView;
  /** Whether a structure's kind is a Tek wall's, which draws its own. */
  private readonly tek: (kind: number) => boolean;
  /** The MADE_ of each structure's kind and each node's form (the node store holds forms), and the rounds whose own burst is their strike's picture. */
  private readonly madeOf: Uint8Array;
  private readonly formMade: Uint8Array;
  private readonly quiet: Uint8Array;
  private readonly effects = new Int32Array(STRIKE_EFFECTS.length).fill(-1);
  private details: Details | null = null;
  /** The furthest a look reaches as the details are now, by LOOK_. */
  private readonly reach = new Float64Array(LOOKS.length);
  private reachTier: Tier | null = null;
  /** This frame's strikes waiting to be drawn, the nearest STRIKES_A_FRAME of them: where, the way out, which look, its tint, its distance, its moment. */
  private readonly at = new Float64Array(STRIKES_A_FRAME * 6);
  private readonly look = new Int32Array(STRIKES_A_FRAME);
  private readonly tint = new Float64Array(STRIKES_A_FRAME);
  private readonly far = new Float64Array(STRIKES_A_FRAME);
  private readonly when = new Float64Array(STRIKES_A_FRAME);
  private waiting = 0;
  /** Whether the end of this task is to draw them: only one such wait is ever pending, though a caller may draw them first. */
  private settling = false;
  /** When each of the last STRIKES_A_SECOND strikes was drawn, a ring whose next slot is its oldest. */
  private readonly times = new Float64Array(STRIKES_A_SECOND).fill(-Infinity);
  private oldest = 0;
  private tinted = OWN;

  constructor(reg: Registry, view: StrikeView, tek: (kind: number) => boolean = () => false) {
    this.view = view;
    this.tek = tek;
    const madeOf = (this.madeOf = Uint8Array.from(reg.defs, (d) => (d?.type === "structure" || d?.type === "node" ? madeBy(d.material) : 0)));
    this.formMade = Uint8Array.from(nodeForms(reg).kind, (kind) => madeOf[kind]!);
    this.quiet = Uint8Array.from(reg.defs, (d) => (d?.type === "item" && d.ammo?.type === "energy" ? 1 : 0));
  }

  /** Shots.onStrike: a strike is kept for the frame's end if it is in view, within reach, and among the nearest. */
  readonly tell = (x: number, y: number, z: number, nx: number, ny: number, nz: number, surface: number, ref: number, ammo: number, atMs: number): void => {
    if (this.quiet[ammo] === 1) return;
    const look = this.lookOf(surface, ref);
    if (look === LOOK_NONE) return;
    this.prepare();
    const cam = this.view.cam, cx = x - cam.x, cy = y - cam.y, cz = z - cam.z, far = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (far > this.reach[look]! || !cam.boxVisible(cx - SEEN, cy - SEEN, cz - SEEN, cx + SEEN, cy + SEEN, cz + SEEN)) return;
    let k = this.waiting;
    if (k === STRIKES_A_FRAME) {
      // Full: it takes the furthest one's place if it is nearer.
      k = 0;
      for (let j = 1; j < STRIKES_A_FRAME; j++) if (this.far[j]! > this.far[k]!) k = j;
      if (this.far[k]! <= far) return;
    } else if (this.waiting++ === 0 && !this.settling) {
      this.settling = true;
      void SETTLED.then(this.settle);
    }
    const a = this.at, o = k * 6;
    a[o] = x;
    a[o + 1] = y;
    a[o + 2] = z;
    a[o + 3] = nx;
    a[o + 4] = ny;
    a[o + 5] = nz;
    this.look[k] = look;
    this.tint[k] = this.tinted;
    this.far[k] = far;
    this.when[k] = atMs;
  };

  /** The frame's task is done, and every source has told its strikes. */
  private readonly settle = (): void => {
    this.settling = false;
    this.flush();
  };

  /**
   * The frame's strikes are drawn, nearest first, as many as the second has left. A caller whose frames are not tasks of
   * their own, a bench or a test, calls this at each frame's end.
   */
  readonly flush = (): void => {
    const n = this.waiting;
    this.waiting = 0;
    for (let drawn = 0; drawn < n; drawn++) {
      let k = -1;
      for (let j = 0; j < n; j++) if (this.look[j] !== LOOK_NONE && (k < 0 || this.far[j]! < this.far[k]!)) k = j;
      if (k < 0) break;
      const when = this.when[k]!;
      if (when - this.times[this.oldest]! < 1000) break;
      this.times[this.oldest] = when;
      this.oldest = (this.oldest + 1) % STRIKES_A_SECOND;
      this.draw(k);
      this.look[k] = LOOK_NONE;
    }
  };

  /** What a strike on `surface`, `ref`, throws, its tint left in `tinted`. */
  private lookOf(surface: number, ref: number): number {
    this.tinted = OWN;
    if (surface === SURFACE_GROUND) return LOOK_GROUND;
    if (surface === SURFACE_VEHICLE) return LOOK_METAL;
    if (surface === SURFACE_BODY) return LOOK_FLESH;
    if (surface !== SURFACE_BUILT && surface !== STRIKE_NODE) return LOOK_NONE;
    const built = surface === SURFACE_BUILT, store = built ? this.view.world.structs : this.view.world.nodes;
    const kind = store?.chunks[ref >>> 16]?.kind[ref & 65535] ?? 0;
    if (built && this.tek(kind)) return LOOK_NONE;
    const made = (built ? this.madeOf[kind] : this.formMade[kind]) ?? 0;
    this.tinted = MADE_TINT[made] ?? MADE_TINT[0]!;
    return made === MADE_METAL ? LOOK_METAL : made === MADE_STONE ? LOOK_STONE : LOOK_WISPS;
  }

  /** The details' effects, found once for each details, and how far each look reaches, once for each tier. */
  private prepare(): void {
    const details = this.view.details, tier = this.view.tier;
    if (details !== this.details) {
      this.details = details;
      this.reachTier = null;
      STRIKE_EFFECTS.forEach((id, k) => (this.effects[k] = details.effectOf(id)));
    }
    if (tier !== this.reachTier) {
      this.reachTier = tier;
      for (let look = 0; look < LOOKS.length; look++) {
        let most = 0;
        for (const part of LOOKS[look]!) most = Math.max(most, (details.effectAt(this.effects[part[0]]!)?.reach ?? 0) * tier.details.reach);
        this.reach[look] = most;
      }
    }
  }

  private draw(k: number): void {
    const a = this.at, o = k * 6, x = a[o]!, y = a[o + 1]!, z = a[o + 2]!, when = this.when[k]!;
    const most = STRIKE_SHARE * BURST_SHARE * this.view.tier.details.fill;
    // Seeded by where and when it struck, so two strikes on one spot differ and every number is from them.
    const seed = (Math.imul(Math.round(x * 64), 0x9e3779b1) ^ Math.imul(Math.round(z * 64), 0x85ebca6b) ^ Math.imul(Math.round(y * 64) + Math.round(when), 0xc2b2ae35)) >>> 0;
    const details = this.details!, parts = LOOKS[this.look[k]!]!;
    this.drawn++;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!, e = this.effects[part[0]]!, tint = part[3];
      if (e >= 0) this.made += details.burst(e, x, y, z, a[o + 3]!, a[o + 4]!, a[o + 5]!, seed, part[2], part[1], tint === MADE ? this.tint[k]! : tint, Number.NaN, most, part[4], part[5]);
    }
  }
}

/** From now on the strikes of `shots` are drawn among the scene's details, and a vehicle's gun is placed as it is drawn. */
export function strikes(f: AppFrame, shots: Shots): ShotStrikes {
  const view: StrikeView = {
    get details() { return f.scene.details; },
    get tier() { return f.scene.assets.tier; },
    get world() { return f.world; },
    cam: f.cam,
  };
  const drawn = new ShotStrikes(shots.reg, view, (kind) => shots.tekImpacts.accepts(kind));
  shots.onStrike = drawn.tell;
  shots.emitFrom(SOURCE_VEHICLE, new VehicleEmitter(f), vehicleRounds(shots.reg));
  return drawn;
}
