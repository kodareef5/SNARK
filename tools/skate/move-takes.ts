// The capture takes use the same direction and trick names as the controls guide.
import { DIR_NONE, FAM_FLIP, FAM_GRAB, FAM_GRIND, FAM_MANUAL, FAM_SLIDE, FAM_SPECIAL,
  SKATE_TRICKS, T_KICKFLIP, T_OLLIE, T_REVERT, T_SPIN, type SkateTrick } from "../../shared/sim/skate-tricks.ts";
import { BAIL, FLIP, GRAB, GRIND, MANUAL, OLLIE, REVERT, SLIDE, SPECIAL } from "../../shared/sim/skate-state.ts";

export interface MoveTake { id: string; title: string; control: string; move: number; trick: number; keys: string[] }
export interface MoveFamily { id: string; title: string; takes: MoveTake[] }
const directions = ["", "W", "S", "A", "D", "WA", "WD", "SA", "SD"];
function fromTrick(t: SkateTrick, move: number, button: string): MoveTake {
  const keys = [...directions[t.dirs.includes(DIR_NONE) ? 0 : t.dirs[0] ?? 0]!].map(k => "Key" + k);
  const chord = [...keys.map(k => k.slice(3)), button].join(" + ");
  return { id: t.name.toLowerCase().replaceAll(" ", "-"), title: t.name, control: chord, move, trick: t.id, keys };
}
const group = (family: number, move: number, button: string) => SKATE_TRICKS.filter(t => t.family === family).map(t => fromTrick(t, move, button));
const flips = group(FAM_FLIP, FLIP, "R");
export const FAMILIES: MoveFamily[] = [
  { id: "03-ollie-and-landing", title: "Ollie and landing", takes: [
    { id: "ollie", title: "Charged ollie", control: "Hold Space, release to pop", move: OLLIE, trick: T_OLLIE, keys: [] },
    { id: "180", title: "180 to switch", control: "Space, then A in the air", move: OLLIE, trick: T_SPIN, keys: [] },
  ] },
  { id: "04-step-off", title: "Step off", takes: [
    { id: "step-off", title: "Step off", control: "E while riding", move: -1, trick: 0, keys: [] },
    { id: "pick-up", title: "Step off and pick up", control: "F at a stop", move: -1, trick: 0, keys: [] },
    { id: "rolling-step-off", title: "Rolling step off", control: "E while coasting", move: -1, trick: 0, keys: [] },
  ] },
  { id: "05-kickflip", title: "Kickflip", takes: flips.filter(t => t.trick === T_KICKFLIP) },
  { id: "06-flip-variations", title: "Flip variations", takes: flips.filter(t => t.trick !== T_KICKFLIP) },
  { id: "07-grabs", title: "Grabs", takes: group(FAM_GRAB, GRAB, "C") },
  { id: "08-grinds-and-slides", title: "Grinds and slides", takes: [...group(FAM_GRIND, GRIND, "Shift"), ...group(FAM_SLIDE, SLIDE, "Shift")] },
  { id: "09-manuals", title: "Manuals", takes: group(FAM_MANUAL, MANUAL, "X") },
  { id: "10-revert", title: "Revert", takes: [
    { id: "revert", title: "Revert to switch", control: "Q after landing", move: REVERT, trick: T_REVERT, keys: [] },
    { id: "backside-revert", title: "Opposite revert", control: "D + Q after landing", move: REVERT, trick: T_REVERT, keys: ["KeyD"] },
  ] },
  { id: "11-specials", title: "Specials", takes: group(FAM_SPECIAL, SPECIAL, "G") },
  { id: "12-bail", title: "Bail", takes: [
    { id: "soft-bail", title: "Off-axis landing", control: "D late in the air", move: BAIL, trick: 0, keys: [] },
    { id: "collision-bail", title: "Collision at speed", control: "Hold W toward the barrier", move: BAIL, trick: 0, keys: [] },
  ] },
];
export const moveFrames = (t: MoveTake): number => t.move === BAIL ? 100 : 72;
