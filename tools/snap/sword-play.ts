// Draws sword play as the game poses it, in clay as tools/snap/sword-clips.ts draws the clips: a frame strip of a
// scripted run of buttons.
//
//   bun tools/snap/sword-play.ts                 the string chained in time
//   bun tools/snap/sword-play.ts held toss       these scripts: string, held, toss, guard, sweep
//   --ticks 18-25   these ticks of the run only, every one
//   --every 2       a frame every so many ticks (hit, flight and first ticks are always drawn)
//   --views front,top   the views of a strip, top to bottom
//   --cell 300      a cell's width
//   --out DIR       where the pictures go (var/greatsword-pass2/stage4)
//
// A Rex whose wield has moves (tests/fixtures/sword-moves.ts) is stepped by the script's buttons. Each tick it is posed
// by creaturePose from its act and its wield word, as a server and a client pose it, with its sword from wieldNow. So a
// strip shows the fades between acts, the joins of a chain and the blade's side, which a clip alone does not.
// A cell's label is the run's tick, the act and its cut, the ticks into the act and the side the act began on.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { REX_SWORD } from "../../content/creatures/rex-sword.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { creaturePose, speciesAnim } from "../../shared/anim/creature.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { playing, wieldNow } from "../../shared/anim/wielded.ts";
import type { WieldMoves } from "../../shared/content/defs.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, Body, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { HOLD_WIELD, stepCreature } from "../../shared/sim/creature-actions.ts";
import { heldOf } from "../../shared/sim/heavy.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { POWER_STEP, wieldBits } from "../../shared/sim/wield.ts";
import "../../shared/sim/wield-late.ts";
import { movesRegistry } from "../../tests/fixtures/sword-moves.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";
import { Canvas, FLIGHT, HIT, INK, SMOOTH, VIEWS, View, drawCell, frameFrom, inHit, rig, value, type Frame, type Rgb } from "./sword-clips.ts";

const args = process.argv.slice(2);
const wanted = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const outDir = value("out") ?? "var/greatsword-pass2/stage4";
const every = Number(value("every") ?? 2);
const range = value("ticks")?.split("-").map(Number);
const viewNames = (value("views") ?? "front").split(",");
const CELL = { width: Number(value("cell") ?? 300), height: Math.round(Number(value("cell") ?? 300) * 0.72) }, COLUMNS = 8, PAD = 8, LABEL = 22;

const ACTS: Record<number, string> = { [ACT_NONE]: "rest", [ACT_SWING]: "cut", [ACT_DRAW]: "wind", [ACT_RELOAD]: "sweep", [ACT_EQUIP]: "toss", [ACT_HOLD]: "guard", [ACT_COOL]: "recover" };
/** The buttons down on a tick of each script, from the body before its step. */
const SCRIPTS: Record<string, (b: Body, tick: number, moves: WieldMoves) => number> = {
  // The string chained in time: a press to start, then one in each cut's window.
  string: (b, tick, moves) => (tick === 0 || (b.act === ACT_SWING && b.actTicks === moves.string[(b.creaturePower & POWER_STEP) - 1]?.timing.press?.[0]) ? BTN_PRIMARY : 0),
  // The string with the button held: each cut runs its whole clip.
  held: (b) => (b.act === ACT_SWING && (b.creaturePower & POWER_STEP) === 3 ? 0 : BTN_PRIMARY),
  toss: (_b, tick) => (tick === 0 ? BTN_RELOAD : 0),
  guard: (_b, tick) => (tick < 30 ? BTN_CROUCH : 0),
  // Let go on the first glint.
  sweep: (_b, tick) => (tick < REX_SWORD.sword_wind.frames + REX_SWORD.sword_wound.glints[0] + 2 ? BTN_SECONDARY : 0),
};

const reg = movesRegistry(), kind = reg.index.get("core:rex")!, wield = reg.wield[kind]!, actions = wield.actions;
const anim = speciesAnim(reg, kind, rig), held = heldOf(anim, wield.def)!, tipAt = reg.heavy[wield.item]!.blade!.to;
const pose = new Pose(rig.bones), solved = new Solved(rig.bones), m = new Float64Array(12);

/** Runs `script` until the Rex has rested six ticks, and draws its strip. */
function strip(script: string): void {
  const keys = SCRIPTS[script];
  if (!keys) throw new Error(`there is no script ${script}: ${Object.keys(SCRIPTS).join(", ")}`);
  const world = flatWorld(), b = new Body(), st = new AnimState(), start = 1000;
  const frames: Frame[] = [], marks: (Rgb | null)[] = [], labels: string[] = [], tips: number[][] = [];
  b.x = b.z = 64;
  b.grounded = st.grounded = true;
  b.staminaMax = 400;
  b.stamina = 400 * STAMINA_UNITS;
  let before = 0, acted = false, rested = 0;
  for (let tick = 0; tick < 400 && rested < 6; tick++) {
    const buttons = acted && b.act === ACT_NONE ? 0 : keys(b, tick, actions.wield!);
    stepCreature(world, b, 0, 0, 0, 0, buttons, buttons & ~before, reg.tamedMove[kind]!, actions, TICK_DT);
    before = buttons;
    acted ||= b.act !== ACT_NONE;
    if (acted && b.act === ACT_NONE) rested++;
    // The pose state a server packs for it: its act, the tick that began, and its wield word in the look bits.
    st.setAction(b.act, HOLD_WIELD, start + tick - b.actTicks);
    st.pitch = wieldBits(b.creatureSide, b.creaturePower);
    creaturePose(anim, st, start + tick, pose);
    solve(rig, pose, solved);
    wieldNow(anim, st, start + tick, solved, held, m);
    tips.push([m[0]! + m[9]! * tipAt, m[1]! + m[10]! * tipAt, m[2]! + m[11]! * tipAt]);
    const p = playing(anim, st, start + tick), t = p.move && "timing" in p.move ? p.move.timing : null;
    const hit = !!t && b.act !== ACT_DRAW && inHit(t, p.frame), air = !!p.flight && p.s > p.flight.from && p.s < p.flight.to;
    if (range ? tick < range[0]! || tick > (range[1] ?? range[0]!) : !(tick % every === 0 || hit || air || b.actTicks === 0)) continue;
    frames.push(frameFrom(solved, m, tick));
    marks.push(hit ? HIT : air ? FLIGHT : null);
    labels.push(`${tick} ${ACTS[b.act]}${b.act === ACT_SWING ? b.creaturePower & POWER_STEP : ""} ${b.actTicks}${b.creatureSide ? "r" : "l"}`);
  }
  const views = viewNames.map((n) => new View(VIEWS[n]!.around, VIEWS[n]!.above)), rows = Math.ceil(frames.length / COLUMNS);
  for (const view of views) view.fit(frames, CELL.width * SMOOTH, CELL.height * SMOOTH);
  const sheet = new Canvas(PAD * 2 + COLUMNS * (CELL.width + PAD) - PAD, PAD * 2 + LABEL * 2 + rows * views.length * (CELL.height + PAD));
  sheet.text(`${script}, as the game poses it: tick, act and cut, ticks into the act, the blade's side. Red: its blow lands. Blue: the sword is out of the jaws.`, PAD, PAD, INK, 2);
  frames.forEach((f, i) => {
    // The tip's path over the blow so far.
    const trail = marks[i] === HIT ? tips.slice(Math.max(0, f.tick - 6), f.tick + 1) : [];
    views.forEach((view, k) => {
      const x = PAD + (i % COLUMNS) * (CELL.width + PAD), y = PAD + LABEL * 2 + (Math.floor(i / COLUMNS) * views.length + k) * (CELL.height + PAD);
      sheet.shrink(drawCell(f, view, CELL.width * SMOOTH, CELL.height * SMOOTH, trail), x, y);
      if (marks[i]) sheet.frame(x, y, CELL.width, CELL.height, marks[i]!, 3);
      if (k === 0) sheet.text(labels[i]!, x + 6, y + 6, marks[i] ?? INK, 2);
    });
  });
  const file = join(outDir, `play_${script}${range ? `_${range.join("-")}` : ""}.png`);
  sheet.save(file);
  console.log(file);
}

mkdirSync(outDir, { recursive: true });
for (const script of wanted.length > 0 ? wanted : ["string"]) strip(script);
