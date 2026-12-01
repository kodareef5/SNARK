// Foot braking holds the trailing shoe on the road as the board slows; the lead foot follows after it stops.
import { PI } from "../math/scalar.ts";
import { BOARD_BRAKE_TICK, boardFrom, boardFromX, boardFromY, boardFromZ, boardOffTicks } from "../sim/skate-state.ts";
import { type Clip, type Pose } from "./clip.ts";
import { HUMAN } from "./human.ts";
import { sampleBoardOn } from "./skate-board-on.ts";

const unit = (n: number): number => Math.max(0, Math.min(1, n));
const smooth = (n: number): number => { const t = unit(n); return t*t*(3-2*t); };

export function sampleBoardOff(phase: number, word: number, body: Pose, feet?: Float64Array, idle?: Clip | null,
  rest = HUMAN.rest, scale: Float32Array | null = null, facing = 0, switched = false): void {
  const duration = boardOffTicks(word), brake = word >>> 25, tick = phase*duration;
  const lower = Math.min(1, tick/BOARD_BRAKE_TICK), transfer = unit((tick-BOARD_BRAKE_TICK-brake)/18);
  const held = brake ? unit((tick-BOARD_BRAKE_TICK)/brake) : 0;
  const contact = .589;
  const step = tick < BOARD_BRAKE_TICK ? 1-(1-contact)*smooth(lower) : contact*(1-smooth(transfer));
  const x = boardFromX(word), y = boardFromY(word), z = boardFromZ(word);
  const landing = boardFrom(x, y, switched ? -z : z, switched ? PI-facing : facing);
  sampleBoardOn(step, landing, body, feet, idle, rest, scale, switched);
  const landingLoad = smooth(lower)*(1-smooth(transfer/.85));
  body.root[0] += x*.25*landingLoad;
  body.root[1] -= .095*landingLoad;
  if (!feet || !brake) return;
  const pressure = smooth(lower)*smooth(1-transfer*4)*Math.min(1, brake/12);
  feet[6] -= .11*pressure*(1-held);
}
