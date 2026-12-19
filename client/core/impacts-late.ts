// Shots and blows share material looks and the detail pool. The local player's blows keep room under load.

import type { Registry } from "../../shared/content/registry.ts";
import { MADE_METAL, MADE_STONE, MADE_THATCH, MADE_WOOD, SURFACE_BODY, SURFACE_BUILT, SURFACE_GROUND, SURFACE_VEHICLE } from "../../shared/net/rockets.ts";
import { madeBy } from "../../shared/net/made.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { nodeForms } from "../../shared/world/nodes.ts";
import { tierOf, type Tier } from "./assets/tiers.ts";
import { BURST_SHARE, type Details } from "./details/details.ts";
import { MADE_TINT } from "./render/blasts.ts";
import type { Camera } from "./render/camera.ts";
import { STRIKE_NODE } from "./shots.ts";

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
const DUST = 0, WISPS = 1, SPARKS = 2, SPLINTERS = 3, GRIT = 4, LEAVES = 5, PUFF = 6;
const WOOD = 6, STONE = 7, PLANT = 8, CRUMBLE = 9, STRIP = 10, BUD = 11, PICK = 12, SAWDUST = 13;
export const BLOWS_A_SECOND = 20;
/** Four places stay free for the local player's strikes in a busy clearing. */
const REMOTE_BLOWS = BLOWS_A_SECOND - 4;
export type HarvestAction = "swing" | "pick" | "deplete" | "regrow";
export const STRIKE_EFFECTS = ["core:details/backblast_dust", "core:details/blast_wisps", "core:details/blast_sparks",
  "core:details/splinters", "core:details/stone_chips", "core:details/leaves", "core:details/hit_dust"] as const;
/** A tint word in place of an effect's own colour: the strike's own (`MADE`), or none. */
const MADE = -2, OWN = -1;
const word = (r: number, g: number, b: number): number => (r | (g << 8) | (b << 16) | (255 << 24)) >>> 0;
const BLOOD = word(92, 16, 14);

/** One effect of a look: which, how many, its scale, its tint, and the shares of its speed and life. */
type Part = readonly [effect: number, count: number, scale: number, tint: number, speed: number, life: number, extra?: number];
/** Each look's parts, by LOOK_. The ground's dust takes the ground's own colour; sparks their own. Puffs live 0.8 of a blast's, so thirty a second stay under a hundred particles. */
export const LOOKS: readonly (readonly Part[])[] = [
  [],
  [[DUST, 2, 0.2, OWN, 0.2, 0.8]],
  [[WISPS, 2, 0.25, MADE, 0.25, 0.8]],
  [[WISPS, 1, 0.25, MADE, 0.25, 0.8], [SPARKS, 2, 0.07, OWN, 0.3, 0.4]],
  [[SPARKS, 4, 0.07, OWN, 0.3, 0.4]],
  [[WISPS, 1, 0.18, BLOOD, 0.18, 0.8]],
  [[SPLINTERS, 5, 1, MADE, 1, 1, 3], [PUFF, 2, 0.8, MADE, 1, 1]],
  [[GRIT, 4, 1, MADE, 1, 1, 2], [PUFF, 2, 1, OWN, 1, 1]],
  [[LEAVES, 6, 1, MADE, 1, 1, 4], [PUFF, 1, 0.75, word(195, 182, 113), 0.75, 1]],
  [[GRIT, 10, 1.4, MADE, 1.1, 1, 3], [PUFF, 4, 1.6, OWN, 1.1, 1]],
  [[LEAVES, 12, 1.2, MADE, 1.1, 1, 3], [PUFF, 3, 1.1, MADE, 0.9, 1]],
  [[LEAVES, 3, 0.7, MADE, 0.7, 0.7], [PUFF, 1, 0.6, MADE, 0.6, 0.7]],
  [[LEAVES, 6, 0.85, MADE, 0.8, 0.75, 3], [PUFF, 1, 0.65, MADE, 0.7, 0.8]],
  [[SPLINTERS, 11, .52, word(227, 184, 119), 1.38, .73, 3], [PUFF, 3, .59, MADE, 1.2, .85]],
];

/** What the strikes read of the frame: the details they ask, the view and tier they are judged by, and the world struck. */
export interface StrikeView {
  readonly details: Details;
  readonly cam: Camera;
  readonly tier: Tier;
  readonly world: CollisionWorld;
}

export class Impacts {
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
  private underLoad = false;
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
  private readonly nodeLook: Uint8Array;
  private readonly nodeColour: Uint8Array;
  private readonly saw: number;
  private readonly stonePick: number;
  private readonly metalPick: number;
  private readonly blowTimes = new Float64Array(BLOWS_A_SECOND).fill(-Infinity);
  private readonly remoteTimes = new Float64Array(REMOTE_BLOWS).fill(-Infinity);
  private nextBlow = 0;
  private nextRemote = 0;
  private pickHits = 0;
  blows = 0;

  constructor(reg: Registry, view: StrikeView, tek: (kind: number) => boolean = () => false) {
    this.view = view;
    this.tek = tek;
    this.saw = reg.index.get("core:tek_chainsaw") ?? -1;
    this.stonePick = reg.index.get("core:pick") ?? -1;
    this.metalPick = reg.index.get("core:pick_metal") ?? -1;
    this.nodeLook = Uint8Array.from(reg.defs, d => d?.type !== "node" ? LOOK_NONE : d.material === "wood" ? WOOD
      : d.material === "stone" ? STONE : d.material === "plant" ? PLANT : LOOK_NONE);
    this.nodeColour = Uint8Array.from(reg.defs, d => d?.type === "node" ? d.color : 0);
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
      const a = this.at, o = k * 6;
      this.draw(this.look[k]!, this.tint[k]!, a[o]!, a[o + 1]!, a[o + 2]!, a[o + 3]!, a[o + 4]!, a[o + 5]!, when);
      this.drawn++;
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
      this.underLoad = tier.details.share < tierOf(tier.name).details.share;
      for (let look = 0; look < LOOKS.length; look++) {
        let most = 0;
        for (const part of LOOKS[look]!) most = Math.max(most, (details.effectAt(this.effects[part[0]]!)?.reach ?? 0) * tier.details.reach);
        this.reach[look] = most;
      }
    }
  }

  blow(kind: number, tool: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, atMs: number, own: boolean, action: HarvestAction = "swing"): boolean {
    const material = this.nodeLook[kind] ?? LOOK_NONE;
    let look = material;
    if (tool === this.saw && action === "swing" && material === WOOD) {
      look = SAWDUST;
      // The chain throws chips down and out of the kerf on the return run.
      const side = nx;
      nx = .64 * nx - .67 * nz;
      ny = -.36;
      nz = .64 * nz + .67 * side;
    }
    if (action === "regrow") look = material === STONE ? LOOK_GROUND : material === PLANT || material === WOOD ? BUD : LOOK_NONE;
    if (action === "pick" && material === PLANT) look = PICK;
    if (action === "deplete") look = material === STONE ? CRUMBLE : material === PLANT ? STRIP : LOOK_NONE;
    if (!this.admit(look, x, y, z, atMs, own)) return false;
    const tint = this.view.details.tint(this.nodeColour[kind]!);
    this.draw(look, tint, x, y, z, nx, ny, nz, atMs);
    if (look === STONE && (tool === this.stonePick || tool === this.metalPick) && ++this.pickHits % 3 === 0) {
      const n = tool === this.metalPick ? 2 + (this.pickHits / 3) % 3 : 1 + (this.pickHits / 3) % 2;
      this.made += this.view.details.burst(this.effects[SPARKS]!, x, y, z, nx, ny, nz, atMs | 0, .08, n, OWN, NaN,
        STRIKE_SHARE * BURST_SHARE * this.view.tier.details.fill, .19, .32);
    }
    return true;
  }

  /**
   * A structure supplies its registry kind. A body uses zero. `weight` is how heavy the blow is against a hand's: a
   * wielded blade's throws more, larger and faster, the way (nx, ny, nz) it travels.
   */
  melee(kind: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, atMs: number, own: boolean, weight = 1): boolean {
    const made = this.madeOf[kind] ?? 0;
    const look = kind === 0 ? LOOK_FLESH : made === MADE_STONE ? STONE : made === MADE_METAL ? LOOK_METAL
      : made === MADE_WOOD || made === MADE_THATCH ? WOOD : LOOK_WISPS;
    if ((kind !== 0 && this.tek(kind)) || !this.admit(look, x, y, z, atMs, own)) return false;
    this.draw(look, MADE_TINT[made]!, x, y, z, nx, ny, nz, atMs, weight);
    return true;
  }

  private admit(look: number, x: number, y: number, z: number, when: number, own: boolean): boolean {
    if (look === LOOK_NONE || when - this.blowTimes[this.nextBlow]! < 1000) return false;
    this.prepare();
    if (!own && (when - this.remoteTimes[this.nextRemote]! < 1000 || this.underLoad)) return false;
    const cam = this.view.cam, dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
    if (Math.hypot(dx, dy, dz) > Math.min(40, this.reach[look]!) || !cam.boxVisible(dx - SEEN, dy - SEEN, dz - SEEN, dx + SEEN, dy + SEEN, dz + SEEN)) return false;
    this.blowTimes[this.nextBlow] = when;
    this.nextBlow = (this.nextBlow + 1) % BLOWS_A_SECOND;
    if (!own) {
      this.remoteTimes[this.nextRemote] = when;
      this.nextRemote = (this.nextRemote + 1) % REMOTE_BLOWS;
    }
    this.blows++;
    return true;
  }

  private draw(look: number, colour: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, when: number, weight = 1): void {
    const most = STRIKE_SHARE * BURST_SHARE * this.view.tier.details.fill * weight;
    // A heavier blow throws as many more as its weight, each larger and faster by its root.
    const larger = Math.sqrt(weight);
    // Seeded by where and when it struck, so two strikes on one spot differ and every number is from them.
    const seed = (Math.imul(Math.round(x * 64), 0x9e3779b1) ^ Math.imul(Math.round(z * 64), 0x85ebca6b) ^ Math.imul(Math.round(y * 64) + Math.round(when), 0xc2b2ae35)) >>> 0;
    const details = this.details!, parts = LOOKS[look]!;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!, e = this.effects[part[0]]!, tint = part[3];
      const count = Math.round((part[1] + (part[6] ? seed % (part[6] + 1) : 0)) * weight);
      if (e >= 0) this.made += details.burst(e, x, y, z, nx, ny, nz, seed, part[2] * larger, count, tint === MADE ? colour : tint, Number.NaN, most, part[4] * larger, part[5]);
    }
  }
}
