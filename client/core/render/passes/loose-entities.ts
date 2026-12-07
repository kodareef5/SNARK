// Loose things: the entities that are one mesh each and no body (a bag, a prop, a thing thrown and come to rest). The
// instances of each mesh are counted, then written together, a draw a mesh. The pieces of a structure falling after a
// removal are drawn by the same counts (rubble.ts), which comes with the effects.

import type { Registry } from "../../../../shared/content/registry.ts";
import { GEAR_COUNT } from "../../../../shared/sim/entities.ts";
import type { Assets } from "../../assets/assets.ts";
import type { RemoteSample } from "../../session.ts";
import type { Camera } from "../camera.ts";
import type { Characters } from "../characters.ts";
import type { Clouds } from "../clouds.ts";
import type { Draws } from "../draws.ts";
import type { Dropped } from "../dropped.ts";
import type { Hiding } from "../hide.ts";
import { DRAW_PLAIN, TRANSIENT_BUFFER, type FramePacket, type InstanceWriter } from "../packet.ts";
import type { Frame, Pass } from "../pass.ts";
import type { PieceLooks } from "../piece-state.ts";
import type { OwnBody } from "../scene.ts";

/** What the pass reads of the scene: its tables by kind, and who draws the kinds it leaves out. */
export interface LooseLooks {
  readonly meshOfKind: Uint16Array;
  readonly colorOfKind: Uint8Array;
  /** Per kind, its regions after the first, five each (Scene.regionsOfKind). */
  readonly regionsOfKind: Uint8Array;
  /** 1 for kinds drawn with their pitch, which the bodies' pass draws on a bone. */
  readonly pitched: Uint8Array;
  readonly characters: Characters;
  readonly clouds: Clouds;
  readonly dropped: Dropped;
}


export class LooseEntities implements Pass {
  /** How built pieces are drawn (the near store's): with it, a piece falling whole leaves from where its row was drawn. */
  pieces: PieceLooks | null = null;
  /** Rigid species keep palette lighting; the static fallback finish belongs to world geometry. */
  private readonly speciesKind: Uint8Array;
  /** Per mesh: its instances counted, and where the next of them is written. */
  readonly counts: Uint32Array;
  readonly cursor: Uint32Array;
  /** Per mesh, the level its entities were last drawn at, or -1: those drawn lit, then those drawn plain. */
  private readonly entityLevel: readonly [Int8Array, Int8Array];
  /** Per mesh counted in `counts`, the square of how far off the nearest instance is, and how far along the view they all lie. */
  private readonly nearest: Float32Array;
  private readonly from: Float32Array;
  private readonly to: Float32Array;
  /** The viewer's own body and the entity left out for it, this frame. */
  private own: OwnBody | null = null;
  private skip = -1;
  readonly packet: FramePacket;
  readonly assets: Assets;
  readonly put: Draws;
  readonly transient: InstanceWriter;
  private readonly hiding: Hiding;
  private readonly radiusOfMesh: Float32Array;
  readonly meshOfKind: Uint16Array;
  readonly colorOfKind: Uint8Array;
  readonly regionsOfKind: Uint8Array;
  private readonly pitched: Uint8Array;
  /** Per kind, the item of a thing too heavy to carry that it is the body of, which its own pass draws (passes/heavy.ts). */
  private readonly heavy: Uint16Array;
  /** The kind of the supply capsule's prop where the pack has its model, which the supply drops' pass draws, or -1. The scene sets it once that pass has come. */
  capsuleKind = -1;
  private readonly characters: Characters;
  private readonly clouds: Clouds;
  private readonly dropped: Dropped;

  constructor(reg: Registry, assets: Assets, packet: FramePacket, put: Draws, transient: InstanceWriter, hiding: Hiding, looks: LooseLooks) {
    const n = assets.table.count;
    this.speciesKind = Uint8Array.from(reg.defs, (d) => (d?.type === "species" ? 1 : 0));
    this.counts = new Uint32Array(n);
    this.cursor = new Uint32Array(n);
    this.entityLevel = [new Int8Array(n).fill(-1), new Int8Array(n).fill(-1)];
    this.nearest = new Float32Array(n);
    this.from = new Float32Array(n);
    this.to = new Float32Array(n);
    this.packet = packet;
    this.assets = assets;
    this.put = put;
    this.transient = transient;
    this.hiding = hiding;
    this.radiusOfMesh = assets.table.radius;
    this.meshOfKind = looks.meshOfKind;
    this.colorOfKind = looks.colorOfKind;
    this.regionsOfKind = looks.regionsOfKind;
    this.pitched = looks.pitched;
    this.heavy = reg.heavyItem;
    this.characters = looks.characters;
    this.clouds = looks.clouds;
    this.dropped = looks.dropped;
  }

  /** The entities, and on a lit tier the species among them apart, which keep their palette's lighting. */
  draw(f: Frame): void {
    const remote = f.remote;
    if (!remote) return;
    this.own = f.own;
    this.skip = f.skip;
    this.entityBatch(f.cam, remote, false);
    if (this.packet.lit) this.entityBatch(f.cam, remote, true);
  }

  /** A prop and a species can share a mesh, so the lit palette policy groups instances by kind as well as mesh. */
  private entityBatch(cam: Camera, remote: RemoteSample, plain: boolean): void {
    const p = this.packet;
    this.counts.fill(0);
    let visible = 0;
    const bodies = this.characters;
    for (let i = 0; i < remote.count; i++) {
      if (p.lit && this.speciesKind[remote.kind[i]!] !== Number(plain)) continue;
      // A cloud has no mesh of its own: it is puffs among the details (clouds.ts).
      if (bodies.has(remote.kind[i]!) || this.pitched[remote.kind[i]!] !== 0 || this.heavy[remote.kind[i]!] !== 0 || this.clouds.kinds[remote.kind[i]!] !== 0 || remote.kind[i] === this.capsuleKind || this.dropped.flying(remote.kind[i]!, remote.anim[i]!)) continue;
      // A bag of one stack is drawn as its item, where the item has a lying mesh.
      const lies = this.dropped.item(remote.kind[i]!, remote.gear, i * GEAR_COUNT);
      const mesh = lies !== 0 ? this.dropped.mesh(lies) : this.meshOfKind[remote.kind[i]!]!;
      const r = this.radiusOfMesh[mesh]!;
      // The mount the viewer rides is where its prediction has it, as its rider is drawn on it (bodies()).
      const mine = this.own !== null && remote.id[i] === this.skip;
      const x = (mine ? this.own!.x : remote.x[i]!) - cam.x;
      const y = (mine ? this.own!.y : remote.y[i]!) - cam.y;
      const z = (mine ? this.own!.z : remote.z[i]!) - cam.z;
      // Culled entries are left out of the counts. The second pass repeats the test.
      if (!cam.boxVisible(x - r, y - r, z - r, x + r, y + r, z + r) || this.hiding.hidesOver(x - r, y - r, z - r, x + r, y + r, z + r)) continue;
      this.tally(cam, mesh, x, y, z);
      visible++;
    }
    if (visible === 0) return;
    const total = this.drawTallied(cam, p.transientCount, plain ? DRAW_PLAIN : 0, this.entityLevel[Number(plain)]!, null, true);
    for (let i = 0; i < remote.count; i++) {
      const kind = remote.kind[i]!;
      if (p.lit && this.speciesKind[kind] !== Number(plain)) continue;
      // A supply capsule is drawn from its drop, in pieces (supply-drops.ts), where the pack has its model.
      if (bodies.has(kind) || this.pitched[kind] !== 0 || this.heavy[kind] !== 0 || this.clouds.kinds[kind] !== 0 || kind === this.capsuleKind || this.dropped.flying(kind, remote.anim[i]!)) continue;
      const lies = this.dropped.item(kind, remote.gear, i * GEAR_COUNT);
      const mesh = lies !== 0 ? this.dropped.mesh(lies) : this.meshOfKind[kind]!;
      const r = this.radiusOfMesh[mesh]!;
      const mine = this.own !== null && remote.id[i] === this.skip;
      const x = (mine ? this.own!.x : remote.x[i]!) - cam.x;
      const y = (mine ? this.own!.y : remote.y[i]!) - cam.y;
      const z = (mine ? this.own!.z : remote.z[i]!) - cam.z;
      if (!cam.boxVisible(x - r, y - r, z - r, x + r, y + r, z + r) || this.hiding.hidesOver(x - r, y - r, z - r, x + r, y + r, z + r)) continue;
      const at = this.cursor[mesh]!++;
      const yaw = Math.round(((mine ? this.own!.yaw : remote.yaw[i]!) / (2 * Math.PI)) * 65536) & 0xffff;
      if (lies !== 0) this.transient.set(at, x, y, z, this.dropped.yaw(remote.id[i]!, yaw), this.dropped.colorOf(lies));
      else this.transient.set(at, x, y, z, yaw, this.colorOfKind[kind]!);
      this.transient.regions(at, remote.colors, i * 6);
      p.transientIds[at] = remote.id[i]!;
    }
    p.transientCount = total;
  }

  /** Counts an instance of `mesh` that is (x, y, z) from the camera, and keeps how near the nearest of them is and how far along the view they lie. */
  tally(cam: Camera, mesh: number, x: number, y: number, z: number): void {
    const far = x * x + y * y + z * z;
    const along = cam.depth(x, y, z);
    const r = this.radiusOfMesh[mesh]!;
    if (this.counts[mesh] === 0) { this.nearest[mesh] = far; this.from[mesh] = along - r; this.to[mesh] = along + r; }
    else {
      if (far < this.nearest[mesh]!) this.nearest[mesh] = far;
      if (along - r < this.from[mesh]!) this.from[mesh] = along - r;
      if (along + r > this.to[mesh]!) this.to[mesh] = along + r;
    }
    this.counts[mesh]!++;
  }

  /**
   * Draws what was tallied, the instances of each mesh together, from transient instance `total` on. Returns where
   * they end. Each mesh's are drawn at the level the nearest point of the nearest asks for, which `levels` keeps.
   * `pieces` gives a mesh's draw its DRAW_PIECE flag. With `centred`, its materials are as wide as the middle of the
   * nearest shows them, as a body's are, and not as its nearest point does.
   */
  drawTallied(cam: Camera, total: number, flags: number, levels: Int8Array, pieces: Uint32Array | null = null, centred = false): number {
    const counts = this.counts;
    for (let m = 0; m < counts.length; m++) {
      this.cursor[m] = total;
      if (counts[m]! > 0) {
        const middle = Math.sqrt(this.nearest[m]!), edge = Math.max(0, middle - this.radiusOfMesh[m]!);
        const near = centred ? middle : edge;
        const level = (levels[m] = this.assets.choose(this.assets.table.error[m]!, edge, levels[m]!));
        this.assets.wantTextured(m, level, near);
        this.put.nearAt = near;
        this.put.draw(m, level, TRANSIENT_BUFFER, total, counts[m]!, 0, 0, 0, pieces ? flags | pieces[m]! : flags, cam.passesOf(this.from[m]!, this.to[m]!));
      }
      total += counts[m]!;
    }
    this.put.nearAt = 0;
    return total;
  }
}
