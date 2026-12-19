// A short, renewable swim command using the player's ordinary forward input and pitch.
import { JET_HELMET, MODE_SWIM, BTN_JUMP } from "../shared/sim/character.ts";
import { TICK_RATE } from "../shared/coords.ts";
import type { LedKeys } from "./game.ts";
import type { ServerWorld } from "./world.ts";

export class LedDive {
  readonly until: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  constructor(tick: number, x: number, y: number, z: number) {
    this.x = x; this.y = y; this.z = z;
    this.until = tick + Math.ceil(TICK_RATE / 3);
  }
  /** Metres from the body `e` to its mark. */
  left({ ents }: ServerWorld, e: number): number {
    return Math.hypot(this.x - ents.x[e]!, this.y - ents.y[e]!, this.z - ents.z[e]!);
  }
  steer(w: ServerWorld, e: number, keys: LedKeys): boolean {
    const { ents } = w;
    if (w.tick > this.until || ents.mode[e] !== MODE_SWIM) return false;
    keys.moveX = keys.buttons = 0;
    if (!(ents.jetGear[e]! & JET_HELMET)) {
      keys.buttons = BTN_JUMP;
      keys.moveZ = 0;
      return true;
    }
    const x = this.x - ents.x[e]!, z = this.z - ents.z[e]!, dy = this.y - ents.y[e]!;
    const d = Math.hypot(x, z), radians = 32768 / Math.PI;
    keys.yaw = Math.round(Math.atan2(x, z) * radians) & 65535;
    keys.pitch = Math.round(Math.atan2(dy, d) * radians);
    keys.moveZ = Math.hypot(d, dy) > 1.8 ? 120 : 52;
    return true;
  }
}
