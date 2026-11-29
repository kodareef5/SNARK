import { JACK_HAUL, JACK_WIND, seatMoveOf } from "./reactions.ts";
import { seatMovePhase } from "./seat-move.ts";
import { compile, GRIP_PALM, sampleMove, type ArmKey } from "./strikes.ts";

const hand = (x: number, y: number, z: number, curl: number, bend: number): ArmKey => ({ eye: [x, y, z], curl, bend });
const grip = { l: hand(.115, -.09, .39, .82, 8), r: hand(-.075, -.145, .37, .76, 12) };

// The near hand finds the latch first. The far hand stays low until the opening clears.
const wind = compile("seat/wind", GRIP_PALM, [
  { t: 0, l: hand(.26, -.37, .17, .25, 4), r: hand(-.24, -.38, .16, .22, 0), join: 0 },
  { t: .10, l: hand(.24, -.28, .20, .17, 8) },
  { t: .20, l: hand(.19, -.19, .32, .07, 20), r: hand(-.23, -.34, .19, .25, 3), join: .7 },
  { t: .32, l: hand(.14, -.16, .39, .78, 10), join: 1 },
  { t: .48, l: hand(.245, -.18, .33, .70, 14), r: hand(-.18, -.25, .26, .18, 15) },
  { t: .66, l: hand(.18, -.12, .36, .18, 25), r: hand(-.10, -.17, .33, .08, 22), join: .4 },
  { t: .82, ...grip, join: 1 }, { t: 1, ...grip },
]);

const haul = compile("seat/haul", GRIP_PALM, [
  { t: 0, ...grip, join: 1 },
  { t: 3, l: hand(.14, -.13, .32, .92, 6), r: hand(-.095, -.17, .31, .88, 9) },
  { t: 6, l: hand(.195, -.19, .24, .91, 5), r: hand(-.08, -.22, .26, .87, 6) },
  { t: 9, l: hand(.23, -.18, .28, .16, 23), r: hand(-.14, -.20, .30, .20, 17), join: 0 },
  { t: 12, l: hand(.20, -.16, .31, .18, 26), r: hand(-.16, -.25, .24, .30, 12) },
  { t: 16, l: hand(.16, -.15, .37, .60, 13), r: hand(-.13, -.15, .34, .40, 16) },
  { t: 19, l: hand(.125, -.15, .37, .83, 9), r: hand(-.125, -.15, .37, .80, 9) },
  { t: 21 },
]);

export function seatEyeKeys(word: number, tick: number, openTicks: number, sample: Float64Array) {
  const kind = seatMoveOf(word);
  if (kind !== JACK_WIND && kind !== JACK_HAUL) return null;
  const move = kind === JACK_WIND ? wind : haul, phase = seatMovePhase(word, tick, openTicks);
  sampleMove(move, phase * move.length, sample);
  return move;
}
