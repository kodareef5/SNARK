// What building and the world's nodes are heard doing, from the structure rows and used-up nodes the client is sent
// (ClientSession.onStructure, onNode): a piece placed, struck, mended, destroyed, brought down or taken up; a door
// opening or shutting and a fire lit or put out (each a swap of kinds in the same slot); a tree felled, a rock broken,
// a bush stripped. Lit fires near the ear crackle while they burn, found in the rows as they are now, so a fire lit
// before the player came is heard and one put out while they were away is not. Each piece is heard by its own sounds
// where it has them, else by its material's (the `{tier}` of shared/sound/cues.ts). Pieces that break are heard a cell
// of them at a time (`breaking`, fed by break-effects.ts), so a street falling is a few sounds and not a thousand.
// A street's wreck is heard there too, as metal: a rung taken, and its last. A box opening and shutting, a bed risen at, a
// piece refused, rubble landing and the open station at work are told here by the app and the view.

import type { Registry } from "../../../shared/content/registry.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import { WRECK } from "../../../shared/world/breaking.ts";
import { GONE_BLAST, GONE_DESTROYED, GONE_FELL, GONE_TAKEN } from "../../../shared/world/structures.ts";
import { HEARD_BLOW, HEARD_CRACK, HEARD_GLASS, HEARD_IMPACT, type BreakSounds } from "../break-effects.ts";
import type { Hear } from "./bodies.ts";

const TIERS = ["thatch", "wood", "stone", "metal"];
const by = (f: (t: string) => string): number[] => TIERS.map((t) => cueKey(f(t)));
const PLACE = by((t) => `place/${t}`);
const DESTROY = by((t) => `destroy/${t}`);
const HIT = by((t) => `hit/${t}`);
const DEBRIS = by((t) => `debris/${t}`);
const K = {
  collapse: cueKey("collapse"),
  demolish: cueKey("demolish"),
  repair: cueKey("repair"),
  openWood: cueKey("door/open/wood"),
  openMetal: cueKey("door/open/metal"),
  closeWood: cueKey("door/close/wood"),
  closeMetal: cueKey("door/close/metal"),
  start: cueKey("mount/power/on"),
  stop: cueKey("mount/power/off"),
  light: cueKey("fire/light"),
  out: cueKey("fire/out"),
  burn: cueKey("fire/burn"),
  felled: cueKey("felled"),
  crumble: cueKey("crumble"),
  regrow: cueKey("regrow"),
  picked: cueKey("picked"),
  glass: cueKey("impact/glass"),
  bark: cueKey("struck/wood"),
  stone: cueKey("struck/stone"),
  boxOpen: [cueKey("box/open/wood"), cueKey("box/open/metal")],
  boxClose: [cueKey("box/close/wood"), cueKey("box/close/metal")],
  bed: cueKey("bed/use"),
  refused: cueKey("build/refused"),
  run: cueKey("station/run"),
};
/** How loud a city piece's stage crossing or change of form is heard. Its health is not told within a stage, so a blow's own size is not known. */
const CITY_GAIN = 0.9;
/** Metres within which a lit fire is heard burning, and how many at most; the rows are looked through every few frames. */
const FIRE_REACH = 20;
const FIRES = 3;
const FIRE_FRAMES = 8;
/** Frames and metres within which a blow heard from the player's own hit and one heard from its row are the same blow. */
const SAME_BLOW_FRAMES = 20;
const SAME_BLOW_REACH = 5;
/** Pieces of rubble heard landing in one frame at most, the nearest the ear; and metres past which none is. */
const DEBRIS_A_FRAME = 3;
const DEBRIS_REACH = 90;
/** The loop number of the open station at work, among this file's loops. */
const STATION_LOOP = 10;

/** Fills `out` with x, y, z and kind of each structure within about `r` metres of (x, z) that burns. */
export type Lit = (x: number, z: number, r: number, out: number[]) => void;

export class BuildSounds implements BreakSounds {
  private readonly reg: Registry;
  /** By structure kind: its tier (an index of TIERS), its owner number, and whether it is a door (1) or a fire (2). */
  private readonly tier: Int8Array;
  private readonly owner: Int32Array;
  private readonly role: Uint8Array;
  /** By structure kind: 1 for a static, a piece of the map. */
  private readonly placed: Uint8Array;
  /** By node kind: its owner number and what using it up sounds like. */
  private readonly nodeOwner: Int32Array;
  private readonly nodeKey: Int32Array;
  private readonly queue: (() => void)[] = [];
  /** The lit fires near the ear when last looked for: x, y, z and kind of each. */
  private readonly fires: number[] = [];
  private readonly near: number[] = [];
  private frame = 0;
  /** The last blow heard from the player's own hit, and the last heard from a row: frames left to pair each, and where. */
  private readonly ownBlow = [0, 0, 0, 0];
  private readonly rowBlow = [0, 0, 0, 0];
  /** The structure kind open as a box last frame, 0 for none. */
  private opened = 0;
  /** The open station at work: its kind (0 for none) and where it stands. */
  private readonly running = [0, 0, 0, 0];
  private readonly ear = [0, 0, 0];

  constructor(reg: Registry, ownerOf: (id: string) => number) {
    this.reg = reg;
    const n = reg.defs.length;
    this.tier = new Int8Array(n).fill(2);
    this.owner = new Int32Array(n).fill(-1);
    this.role = new Uint8Array(n);
    this.placed = new Uint8Array(n);
    this.nodeOwner = new Int32Array(n).fill(-1);
    this.nodeKey = new Int32Array(n).fill(-1);
    reg.defs.forEach((d, kind) => {
      if (!d) return;
      if (d.type === "structure") {
        const m = (d as { material?: string }).material;
        const t = m ? TIERS.indexOf(m.slice(m.lastIndexOf(":") + 1).replace(/^mat_/, "")) : -1;
        this.tier[kind] = t >= 0 ? t : 2;
        this.owner[kind] = ownerOf(d.id);
        this.role[kind] = reg.opens[kind] !== 0 ? 1 : reg.lights[kind] !== 0 ? 2 : 0;
        if ((d as { class?: string }).class === "static") this.placed[kind] = 1;
      } else if (d.type === "node") {
        const m = (d as { material?: string }).material;
        this.nodeOwner[kind] = ownerOf(d.id);
        this.nodeKey[kind] = m === "wood" ? K.felled : m === "stone" ? K.crumble : K.picked;
      }
    });
  }

  /** A structure row changed (ClientSession.onStructure). Heard on the next frame. */
  structure(was: number, kind: number, x: number, y: number, z: number, hpWas: number, hp: number, cause: number): void {
    this.queue.push(() => this.heardStructure(was, kind, x, y, z, hpWas, hp, cause));
  }

  /**
   * The player's own blow of `damage` landed on a built piece of `kind` (EVENT_HIT). An owned piece's row comes only when
   * the blow takes it out of its stage of health, so the blow is heard from the hit, and its row, if one comes, is not.
   */
  struck(kind: number, x: number, y: number, z: number, damage: number): void {
    if (this.reg.defs[kind]?.type !== "structure" || this.placed[kind] === 1) return;
    if (this.paired(this.rowBlow, x, y, z)) return;
    this.ownBlow[0] = SAME_BLOW_FRAMES;
    this.ownBlow[1] = x;
    this.ownBlow[2] = y;
    this.ownBlow[3] = z;
    const level = Math.min(1, 0.5 + (damage / Math.max(1, this.reg.maxHp[kind]!)) * 4);
    this.queue.push(() => this.hear!(this.owner[kind]!, HIT[this.tier[kind]!]!, -1, x, y, z, 0.5, level, false));
  }

  /** Whether `blow` is waiting within reach of (x, y, z). It is then spent. */
  private paired(blow: number[], x: number, y: number, z: number): boolean {
    if (blow[0]! <= 0 || Math.hypot(x - blow[1]!, y - blow[2]!, z - blow[3]!) > SAME_BLOW_REACH) return false;
    blow[0] = 0;
    return true;
  }

  /**
   * Whether a row's change is heard through `breaking` and so not by its row: a piece destroyed, fallen or blown apart,
   * a wreck cut up and taken, and a city piece taking a form or losing health.
   */
  merged(was: number, kind: number, cause: number): boolean {
    if (kind === 0) return cause === GONE_DESTROYED || cause === GONE_FELL || cause === GONE_BLAST || (cause === GONE_TAKEN && this.reg.breakFamily[was] === WRECK);
    return was !== 0 && this.reg.breakSet[was] !== 0 && (was === kind || this.reg.breakSet[kind] === this.reg.breakSet[was]);
  }

  /**
   * One sound for a cell of pieces breaking at a place: `what` a HEARD_, `kind` one of the pieces, whose own sounds or
   * material's are heard, `level` 0 to 1. Every city material is heard as stone until the tiers know them; a wreck's is
   * metal, which they know.
   */
  breaking(what: number, kind: number, x: number, y: number, z: number, level: number): void {
    this.queue.push(() => {
      const o = this.owner[kind] ?? -1, t = this.tier[kind] ?? 2;
      this.hear!(o, what === HEARD_IMPACT ? DESTROY[t]! : what === HEARD_CRACK || what === HEARD_BLOW ? HIT[t]! : what === HEARD_GLASS ? K.glass : K.collapse, -1, x, y, z, 0.5, level, false);
    });
  }

  /**
   * What is open this frame, by its record's kind (0 for none): a box's lid is heard as it opens and as it shuts, at the
   * ear. A station, a creature or a body opened has no lid.
   */
  open(kind: number): void {
    const was = this.opened;
    if (kind === was) return;
    this.opened = kind;
    const box = (k: number): boolean => k !== 0 && (this.reg.defs[k] as { type?: string; class?: string } | null)?.class === "container" && this.reg.defs[k]?.type === "structure";
    // Going from one box straight to another is one sound: the new lid.
    const k = box(kind) ? kind : box(was) ? was : 0;
    if (k === 0) return;
    const keys = box(kind) ? K.boxOpen : K.boxClose;
    this.queue.push(() => this.hear!(this.owner[k]!, keys[this.tier[k] === 3 ? 1 : 0]!, -1, 0, 0, 0, 0, 1, true));
  }

  /** The player rose at a bed of `kind`. */
  bed(kind: number): void {
    if (this.reg.defs[kind]?.type === "structure") this.queue.push(() => this.hear!(this.owner[kind]!, K.bed, -1, 0, 0, 0, 0, 1, true));
  }

  /** A piece of `kind` set down at (x, y, z) was refused. */
  refused(kind: number, x: number, y: number, z: number): void {
    this.queue.push(() => this.hear!(this.owner[kind] ?? -1, K.refused, -1, x, y, z, 0, 0.8, false));
  }

  /**
   * Rubble that met the ground since the last frame, four numbers a piece (kind, x, y, z): the nearest few to the ear
   * are heard by their tier, the rest are under them. The list is emptied.
   */
  debris(landed: number[]): void {
    if (landed.length === 0) return;
    const [ex, ey, ez] = this.ear as [number, number, number];
    const d = (i: number): number => Math.hypot(landed[i + 1]! - ex, landed[i + 2]! - ey, landed[i + 3]! - ez);
    const near: number[] = [];
    for (let i = 0; i < landed.length; i += 4) if (d(i) < DEBRIS_REACH) near.push(i);
    near.sort((a, b) => d(a) - d(b));
    for (const i of near.slice(0, DEBRIS_A_FRAME)) {
      const kind = landed[i]!, x = landed[i + 1]!, y = landed[i + 2]!, z = landed[i + 3]!;
      this.queue.push(() => this.hear!(this.owner[kind] ?? -1, DEBRIS[this.tier[kind] ?? 2]!, -1, x, y, z, 0.2, 0.8, false));
    }
    landed.length = 0;
  }

  /** The station open this frame, of `kind` at (x, y, z), and whether it makes a unit now; `kind` 0 for none. */
  station(kind: number, x: number, y: number, z: number, at: boolean): void {
    const r = this.running;
    r[0] = at ? kind : 0;
    r[1] = x;
    r[2] = y;
    r[3] = z;
  }

  /** The blow itself sounds at the surface the tool met. */
  nodeStrike(kind: number, x: number, y: number, z: number): void {
    const node = this.reg.defs[kind];
    if (node?.type !== "node" || !node.material) return;
    const key = node.material === "wood" ? K.bark : node.material === "stone" ? K.stone : K.picked;
    this.queue.push(() => this.hear!(this.nodeOwner[kind]!, key, -1, x, y, z, 0.15, 0.85, false));
  }

  /** A node used up (ClientSession.onNode), of `kind` at (x, y, z). */
  node(kind: number, x: number, y: number, z: number, regrew = false): void {
    if (regrew) this.queue.push(() => this.hear!(this.nodeOwner[kind]!, K.regrow, -1, x, y, z, .15, .4, false));
    else this.queue.push(() => this.heardNode(kind, x, y, z));
  }

  /** A nearby physical tree break layers a short hull thud under its existing wood crack. */
  treeImpact(kind: number, x: number, y: number, z: number): void {
    this.queue.push(() => { this.heardNode(kind, x, y, z); this.hear!(this.nodeOwner[kind] ?? -1, HIT[3]!, -1, x, y, z, .3, .7, false); });
  }

  private hear: Hear | null = null;

  /** One frame: what changed since the last, heard; and the fires `lit` finds near (ex, ey, ez) held burning through `burn`. */
  update(ex: number, ey: number, ez: number, hear: Hear, burn: (id: number, owner: number, key: number, x: number, y: number, z: number, on: boolean) => void, lit: Lit | null = null): void {
    this.hear = hear;
    this.ear[0] = ex;
    this.ear[1] = ey;
    this.ear[2] = ez;
    for (const f of this.queue) f();
    this.queue.length = 0;
    if (this.ownBlow[0]! > 0) this.ownBlow[0]!--;
    if (this.rowBlow[0]! > 0) this.rowBlow[0]!--;
    const fires = this.fires;
    if (this.frame++ % FIRE_FRAMES === 0) {
      fires.length = 0;
      lit?.(ex, ez, FIRE_REACH, fires);
    }
    // The nearest few, as indices into `fires`.
    const near = this.near;
    near.length = 0;
    for (let f = 0; f < fires.length; f += 4) if (Math.hypot(fires[f]! - ex, fires[f + 1]! - ey, fires[f + 2]! - ez) < FIRE_REACH) near.push(f);
    const d = (f: number): number => Math.hypot(fires[f]! - ex, fires[f + 1]! - ey, fires[f + 2]! - ez);
    near.sort((a, b) => d(a) - d(b));
    for (let i = 0; i < FIRES; i++) {
      const f = near[i];
      burn(i, f === undefined ? -1 : this.owner[fires[f + 3]!]!, K.burn, f === undefined ? 0 : fires[f]!, f === undefined ? 0 : fires[f + 1]!, f === undefined ? 0 : fires[f + 2]!, f !== undefined);
    }
    const r = this.running;
    burn(STATION_LOOP, r[0] !== 0 ? this.owner[r[0]!]! : -1, K.run, r[1]!, r[2]! + 0.5, r[3]!, r[0] !== 0);
  }

  private heardStructure(was: number, kind: number, x: number, y: number, z: number, hpWas: number, hp: number, cause: number): void {
    const hear = this.hear!;
    const reg = this.reg;
    if (kind === 0) {
      const o = this.owner[was]!;
      const t = this.tier[was]!;
      if (cause === GONE_DESTROYED || cause === GONE_BLAST) hear(o, DESTROY[t]!, -1, x, y, z, 0.5, 1, false);
      else if (cause === GONE_FELL) hear(o, K.collapse, -1, x, y, z, 0.5, 0.7, false);
      else if (cause === GONE_TAKEN) hear(o, K.demolish, -1, x, y, z, 0.5, 0.9, false);
      return;
    }
    const o = this.owner[kind]!;
    const t = this.tier[kind]!;
    if (was === 0) {
      hear(o, PLACE[t]!, -1, x, y, z, 0.3, 1, false);
      return;
    }
    if (was !== kind) {
      // A swap in place: a door or a fire.
      if (reg.opens[was] === kind || reg.opens[kind] === was) {
        const metal = t === 3;
        // The shut door is the one its item places; the other is the door standing open.
        const opening = kind !== reg.places[reg.pieceItem[kind]!]?.[0];
        hear(o, opening ? (metal ? K.openMetal : K.openWood) : metal ? K.closeMetal : K.closeWood, -1, x, y + 1, z, 0, 1, false);
      } else if (reg.lights[was] === kind) {
        const lit = reg.burning[kind] === 1;
        const generator = (lit ? kind : was) === reg.index.get("core:tek_generator_lit");
        const cue = generator ? (lit ? K.start : K.stop) : (lit ? K.light : K.out);
        hear(o, cue, -1, x, y, z, 0.2, 1, false);
      } else if (reg.breakSet[kind] !== 0 && reg.breakSet[kind] === reg.breakSet[was]) {
        // A city piece took a broken form.
        hear(o, HIT[t]!, -1, x, y, z, 0.5, CITY_GAIN, false);
      }
      return;
    }
    if (hp < hpWas) {
      // The player's own blow was heard from its hit.
      if (this.placed[kind] !== 1 && this.paired(this.ownBlow, x, y, z)) return;
      if (this.placed[kind] !== 1) {
        this.rowBlow[0] = SAME_BLOW_FRAMES;
        this.rowBlow[1] = x;
        this.rowBlow[2] = y;
        this.rowBlow[3] = z;
      }
      hear(o, HIT[t]!, -1, x, y, z, 0.5, this.placed[kind] === 1 ? CITY_GAIN : Math.min(1, 0.5 + (hpWas - hp) / Math.max(1, reg.maxHp[kind]!) * 4), false);
    } else if (hp > hpWas) hear(o, K.repair, -1, x, y, z, 0.5, 0.8, false);
  }

  private heardNode(kind: number, x: number, y: number, z: number): void {
    const key = this.nodeKey[kind]!;
    if (key >= 0) this.hear!(this.nodeOwner[kind]!, key, -1, x, y, z, 0.5, 1, false);
  }
}
