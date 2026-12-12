// The air radio's place in the first frame: its state, its keys and when it is there. Its drawing, keys and presses
// (air-radio.ts) come with the vehicles' code, as the rest of air support does (dash-load.ts).

import { SESSION_ALIVE, SESSION_CREATING, SESSION_DEAD } from "../../../shared/net/protocol.ts";
import type { AirPose } from "../../../shared/sim/air-support.ts";
import type { CollisionWorld } from "../../../shared/world/collide.ts";
import { HIT_NONE, castWorld, rayHit } from "../../../shared/world/ray.ts";
import { DASH_CODE } from "../dash-load.ts";
import type { Camera } from "../render/camera.ts";
import type { ClientSession, RemoteSample } from "../session.ts";
import { askVehicles } from "../vehicle-load.ts";
import type { UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { grow } from "./screens-load.ts";

export const AIR_BASE = 43100;
export const AIR_RADIO_KEY = AIR_BASE + 1;

export class AirRadio implements Screen {
  readonly name = "air";
  readonly layer = "modal";
  readonly holdsKeys = true;
  readonly focusNav = true;
  readonly bands = [{ from: AIR_BASE, count: 48 }];
  open = false;
  marking = false;
  cab = false;
  readonly spot: AirPose = { x: 0, y: 0, z: 0, yaw: 0 };
  // The late class's own state, kept here: it adds methods alone, so a radio made before it came loses nothing.
  protected turn = 0;
  protected altitude = 0;
  protected pending = 0;
  protected lastAction = -1;
  protected refusal = "";
  protected refusalUntil = 0;

  constructor() {
    this.grown();
  }

  /** Takes the late class's methods once the vehicles' code has come. True from then on. */
  private grown(): boolean {
    const code = DASH_CODE.code;
    if (code) grow(this, code.AirRadio);
    return code !== null;
  }

  update(s: ClientSession, r: RemoteSample, world: CollisionWorld, cam: Camera): void {
    const semi = s.registry.index.get("core:semi");
    this.cab = semi !== undefined && s.driving >= 0 && s.bodyKind === semi;
    if (!this.cab && semi !== undefined && s.own.seat > 0) {
      for (let i = 0; i < r.count; i++) {
        if (r.id[i] === s.own.seat - 1 && r.gen[i] === s.own.seatGen && r.kind[i] === semi) { this.cab = true; break; }
      }
    }
    if (!this.available(s)) this.open = false;
    if (!this.cab || s.airSupport.order || s.airSupport.flight) this.marking = false;
    if (s.airSupport.flight) {
      this.open = false;
      this.altitude = Math.max(0, Math.round(cam.y - world.hf.heightAt(cam.x, cam.z)));
    }
    if (!this.marking) return;
    const cp = Math.cos(cam.pitch);
    const dx = cp * Math.sin(cam.yaw), dy = Math.sin(cam.pitch), dz = cp * Math.cos(cam.yaw);
    const distance = castWorld(world, cam.x, cam.y, cam.z, dx, dy, dz, 25) === HIT_NONE ? 17 : rayHit.t;
    this.spot.x = cam.x + dx * distance;
    this.spot.z = cam.z + dz * distance;
    this.spot.y = world.hf.heightAt(this.spot.x, this.spot.z);
    this.spot.yaw = this.turn * Math.PI / 8;
  }

  isOpen(): boolean {
    return this.open;
  }

  close(): void {
    this.open = this.marking = false;
  }

  /** Death, the creator and a closed connection end any order being made. A radio that is there asks for its code. */
  absorb(c: ScreenCtx): void {
    const s = c.session;
    if (!this.grown() && s && this.available(s)) askVehicles().catch(() => {});
    if (s && (s.sessionState === SESSION_DEAD || s.sessionState === SESSION_CREATING || s.state === "closed")) this.close();
  }

  /** Nothing opens it until its code has come. */
  build(_f: UiFrame, _c: ScreenCtx): void {}

  available(s: ClientSession): boolean {
    return s.state === "active" && s.sessionState === SESSION_ALIVE && !!(this.cab || s.airSupport.pod || s.airSupport.order || s.airSupport.flight);
  }
}
