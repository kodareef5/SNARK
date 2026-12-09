// What lies about and is heard: a live grenade's fuse, a flare burning, a smoke or poison cloud's hiss, and eggs laid
// and hatched. All of it is read from the props in the snapshot, so others' are heard as one's own; the nearest few of
// each loop, and the rest are under them.

import type { Registry } from "../../../shared/content/registry.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import type { RemoteSample } from "../session.ts";
import type { Hear } from "./bodies.ts";
import type { OwnedLoop } from "./sounds.ts";

export const PROP_LOOPS = 720000;
/** Of each kind of loop, this many at once: the nearest the ear. */
const NEAREST = 2;
/** Metres past which a fuse, a flare and a cloud's edge are not looped. */
const FUSE_REACH = 30;
const FLARE_REACH = 60;
const CLOUD_REACH = 60;
/** Metres within which an egg is heard laid or hatched. */
const EGG_NEAR = 25;
/** An egg seen this soon after it was laid is new; one that goes this near its hatching has hatched, not been taken. */
const LAID_TICKS = 2 * TICK_RATE;
const HATCH_TICKS = 2 * TICK_RATE;

const FUSE = 1, FLARE = 2, CLOUD = 3, EGG = 4;
const K = { fuse: cueKey("fuse"), flare: cueKey("flare"), smoke: cueKey("smoke"), lay: cueKey("lay"), hatch: cueKey("hatch") };
const LOOPED = [0, K.fuse, K.flare, K.smoke];
const REACH = [0, FUSE_REACH, FLARE_REACH, CLOUD_REACH];

/** An egg in view: where it lies, its species' owner and the tick it hatches (RemoteSample.grown). */
interface Egg {
  owner: number;
  x: number;
  y: number;
  z: number;
  grown: number;
  seen: number;
}

export class PropSounds {
  /** Each prop kind's sort: FUSE, FLARE, CLOUD, EGG, or 0 for one not heard. */
  private readonly sort: Uint8Array;
  private readonly owner: Int32Array;
  private readonly radius: Float32Array;
  private readonly eggs = new Map<number, Egg>();
  private frame = 0;
  private readonly near: number[][] = [[], [], [], []];

  constructor(reg: Registry, ownerOf: (id: string) => number) {
    const n = reg.defs.length;
    this.sort = new Uint8Array(n);
    this.owner = new Int32Array(n).fill(-1);
    this.radius = new Float32Array(n);
    reg.defs.forEach((d, kind) => {
      if (d?.type !== "prop") return;
      const name = d.id.slice(d.id.indexOf(":") + 1);
      const sort = d.class === "cloud" ? CLOUD : d.class === "egg" ? EGG : d.class !== "projectile" ? 0 : name === "flare_live" ? FLARE : /^grenade\w*_live$/.test(name) ? FUSE : 0;
      if (sort === 0) return;
      this.sort[kind] = sort;
      this.radius[kind] = (d as { radius?: number }).radius ?? 0;
      // An egg is heard as its species: `core:egg_raptor` lays and hatches as `core:raptor`.
      this.owner[kind] = ownerOf(sort === EGG ? d.id.replace(/:egg_/, ":") : d.id);
    });
  }

  /** Loops the nearest fuses, flares and clouds of `remote` for the ear at (ex, ey, ez), and hears eggs come and go. */
  update(remote: RemoteSample, ex: number, ey: number, ez: number, hear: Hear, loop: OwnedLoop): void {
    const frame = ++this.frame, first = frame === 1;
    const near = this.near;
    for (const l of near) l.length = 0;
    for (let i = 0; i < remote.count; i++) {
      const kind = remote.kind[i]!, sort = this.sort[kind]!;
      if (sort === 0) continue;
      const x = remote.x[i]!, y = remote.y[i]!, z = remote.z[i]!, d = Math.hypot(x - ex, y - ey, z - ez);
      if (sort === EGG) {
        this.egg(remote, i, kind, x, y, z, d, first, hear);
        continue;
      }
      // A cloud is heard from its edge: inside it, all round.
      const far = sort === CLOUD ? Math.max(0, d - this.radius[kind]!) : d;
      if (far < REACH[sort]!) near[sort]!.push(far, i);
    }
    for (let sort = FUSE; sort <= CLOUD; sort++) {
      const l = near[sort]!;
      const order = Array.from({ length: l.length / 2 }, (_, k) => k).sort((a, b) => l[a * 2]! - l[b * 2]!);
      for (let k = 0; k < NEAREST; k++) {
        const id = PROP_LOOPS + sort * NEAREST + k;
        const at = order[k];
        if (at === undefined) {
          loop(id, -1, LOOPED[sort]!, 0, 0, 0, 0, false, false);
          continue;
        }
        const i = l[at * 2 + 1]!, kind = remote.kind[i]!;
        let x = remote.x[i]!, y = remote.y[i]!, z = remote.z[i]!;
        if (sort === CLOUD) {
          // Moved from its middle toward the ear by its radius, and no farther than the ear.
          const d = Math.hypot(x - ex, y - ey, z - ez), r = Math.min(d, this.radius[kind]!), s = d > 0 ? r / d : 0;
          [x, y, z] = [x + (ex - x) * s, y + (ey - y) * s, z + (ez - z) * s];
        }
        loop(id, this.owner[kind]!, LOOPED[sort]!, x, y, z, 1, true, false);
      }
    }
    // An egg gone near its hatching tick hatched; one gone sooner was taken up, which the hand's own sound says.
    for (const [id, e] of this.eggs) {
      if (e.seen === frame) continue;
      this.eggs.delete(id);
      if (e.grown > 0 && remote.tick >= e.grown - HATCH_TICKS && Math.hypot(e.x - ex, e.y - ey, e.z - ez) < EGG_NEAR) hear(e.owner, K.hatch, -1, e.x, e.y, e.z, 0.2, 1, false);
    }
  }

  private egg(remote: RemoteSample, i: number, kind: number, x: number, y: number, z: number, d: number, first: boolean, hear: Hear): void {
    const id = remote.id[i]!;
    let e = this.eggs.get(id);
    if (!e) {
      e = { owner: this.owner[kind]!, x, y, z, grown: 0, seen: 0 };
      this.eggs.set(id, e);
      // An egg newly laid: its growing began a moment ago. One set down again began long ago.
      const laid = remote.grown[i]! - remote.span[i]!;
      if (!first && remote.span[i]! > 0 && remote.tick - laid < LAID_TICKS && d < EGG_NEAR) hear(e.owner, K.lay, -1, x, y, z, 0, 1, false);
    }
    [e.x, e.y, e.z, e.grown, e.seen] = [x, y, z, remote.grown[i]!, this.frame];
  }
}
