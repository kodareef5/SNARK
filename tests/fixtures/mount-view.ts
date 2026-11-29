// A client's turrets without the whole app: the turrets' late part (client/core/mounts-late.ts) stepped each frame over
// the client's own world, with a scene of it to hold the heads' pass and the shots, as the app would; or over a bare
// world; and a line of powered turrets before a camera, with the muzzle each head is drawn with.

import "../../client/core/mounts-late.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { MOUNTS_CODE, type MountsApp } from "../../client/core/mounts-load.ts";
import type { MountsLate } from "../../client/core/mounts-late.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { BONE_FLOATS, type FramePacket } from "../../client/core/render/packet.ts";
import { Scene, type RenderWorld } from "../../client/core/render/scene.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { Shots } from "../../client/core/shots.ts";
import { corePack } from "./pack.ts";
import { coreRegistry } from "./world.ts";

export class MountView {
  readonly late: MountsLate;
  readonly scene: Scene;
  readonly shots: Shots;
  readonly remote = new RemoteSample();
  readonly cam = new Camera();
  readonly app: { sounds: null; prompts: { aimed: number } } = { sounds: null, prompts: { aimed: -1 } };
  private readonly s: ClientSession;
  private readonly frame: Record<string, unknown>;

  constructor(s: ClientSession) {
    if (!s.world) throw new Error(`${s.name} has no world yet`);
    this.s = s;
    this.late = MOUNTS_CODE.part!(this.app as MountsApp) as MountsLate;
    this.scene = new Scene(s.world, s.registry, corePack());
    this.shots = new Shots(s.registry);
    this.scene.shots = this.shots;
    this.frame = { session: s, remote: this.remote, world: s.world, scene: this.scene, cam: this.cam, alive: false, bx: 0, by: 0, bz: 0, body: { yaw: 0 }, sceneMs: 0 };
    Object.defineProperty(this.frame, "reg", { get: () => s.registry });
  }

  /** One frame at `now` ms: the remote bodies sampled, then the turrets' turn. */
  step(now: number): void {
    this.s.sampleRemote(this.remote);
    this.frame.sceneMs = now;
    this.late.step(this.frame as unknown as AppFrame);
    this.shots.step(this.s.world!, this.remote, this.s.tickClock, now);
  }
}

/** What the turrets' part reads of a session: the tick shown and the render clock, the own body, its handle and kind. */
export interface MountsSession {
  shown: number;
  renderClock?: number;
  own: { x: number; z: number; mode?: number; stance?: number };
  ownHandle: number;
  bodyKind?: number;
}

/**
 * The turrets' late part over a world alone: no session's world, and a scene of no art unless one is given. A session
 * whose rows are read may be given; else the part is told nothing but what a test calls it with.
 */
export class BareMounts {
  readonly late: MountsLate;
  readonly session: MountsSession;
  /** The frame it is stepped with: a test may make the own body alive at (bx, by, bz) to be fired on. */
  readonly frame: Record<string, unknown>;

  constructor(reg: Registry, world: RenderWorld, shots: Shots | null, scene?: Scene, session?: MountsSession) {
    this.late = MOUNTS_CODE.part!({ sounds: null, prompts: { aimed: -1 } } as MountsApp) as MountsLate;
    this.session = session ?? { shown: 0, renderClock: 0, own: { x: 0, z: 0 }, ownHandle: 0 };
    const bare = { shots, assets: { table: { find: () => -1 }, tier: { name: "high" } }, ghost: { kind: 0 }, characters: null };
    this.frame = { session: this.session, remote: new RemoteSample(), world, scene: scene ?? bare, cam: new Camera(), reg, alive: false, bx: 0, by: 0, bz: 0, body: { yaw: 0 }, sceneMs: 0 };
  }

  step(now: number): void {
    this.frame.sceneMs = now;
    this.late.step(this.frame as unknown as AppFrame);
  }
}

/** Where the first of a line of `n` turrets stands across: the line is centred on x 512. */
export const lineX0 = (n: number): number => 512 - (Math.min(n, 20) - 1) * 0.9;

/** A flat map with rows of `n` powered turrets of `kind` 25 metres ahead of a camera at (512, 3, 485) looking north. */
export function turretLine(kind: number, n: number): { scene: Scene; world: RenderWorld; cam: Camera; structs: StructureStore; refs: number[] } {
  const reg = coreRegistry(), dims = { chunksX: 16, chunksZ: 16 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 64);
  hf.heights.fill(32 * 64);
  const structs = new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const refs: number[] = [];
  for (let k = 0; k < n; k++) refs.push(structs.add(kind, lineX0(n) + (k % 20) * 1.8, 0.45, 510 + Math.floor(k / 20) * 2, 0, 0, 3000));
  for (const ref of refs) structs.setMountOnline(ref, true);
  const world = { dims, hf, structs };
  const scene = new Scene(world, reg, corePack());
  const cam = new Camera();
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch] = [512, 3, 485, 0, -0.08];
  cam.update();
  return { scene, world, cam, structs, refs };
}

/**
 * The muzzle of the `k`th skinned head drawn of `mesh` in `p`, and its barrel's way: its gun bone applied to (0, up,
 * ahead) and to +Z, in the world. Null where no such head is drawn.
 */
export function drawnGun(p: FramePacket, mesh: number, up: number, ahead: number, cam: Camera, k = 0): { tip: number[]; axis: number[] } | null {
  let seen = 0;
  for (let d = 0; d < p.drawCount; d++) {
    if (p.drawMesh[d] !== mesh) continue;
    if (k >= seen + p.drawInstances[d]!) {
      seen += p.drawInstances[d]!;
      continue;
    }
    const bone = new DataView(p.transient.buffer, p.transient.byteOffset).getUint16((p.drawFirst[d]! + k - seen) * INSTANCE_BYTES + 12, true);
    const b = (bone + 1) * BONE_FLOATS, m = p.bones, at = [cam.x, cam.y, cam.z];
    const tip = [0, 1, 2].map((r) => m[b + r * 4 + 1]! * up + m[b + r * 4 + 2]! * ahead + m[b + r * 4 + 3]! + at[r]!);
    return { tip, axis: [0, 1, 2].map((r) => m[b + r * 4 + 2]!) };
  }
  return null;
}
