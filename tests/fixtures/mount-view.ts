// A client's turrets without the whole app: the turrets' late part (client/core/mounts-late.ts) stepped each frame over
// the client's own world, with a scene of it to hold the heads' pass and the shots, as the app would.

import "../../client/core/mounts-late.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { MOUNTS_CODE, type MountsApp } from "../../client/core/mounts-load.ts";
import type { MountsLate } from "../../client/core/mounts-late.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { Scene } from "../../client/core/render/scene.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { Shots } from "../../client/core/shots.ts";
import { corePack } from "./pack.ts";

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
