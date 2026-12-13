// The Meridian helmet's visor (D1080): held up with the middle button, it magnifies by its glass to VISOR_GLASS times and
// past that makes the picture larger, as far as its optic's most; the wheel steps the zoom and N its view, a row of
// VISOR_ROWS: plain, night, heat (D1081), and SAT while a dish gives signal, which opens the view from the sky
// (sky-view.ts). In heat a body shows as hot as its kind is, the world cold but where the sun has lit it, through no air.
// Night vision amplifies the light by more the darker the hour, so by day it does not white out, as ARK's Tek helmet's
// does not; its grain is heavier in the dark, and a picture made larger past the glass is grainier the further it goes.

import { T_VISOR } from "./touch.ts";
import type { KeyRow } from "./key-row.ts";
import type { OpticFacet } from "../../shared/content/defs.ts";
import { opticMost } from "./optics.ts";
import { OPTIC_HEAT, OPTIC_NIGHT, OPTIC_NONE } from "./render/packet.ts";
import type { Optic } from "./render/post.ts";
import { linkOf } from "./uplink-load.ts";

/** The zoom a visor first comes up at, and how much a step of the wheel takes it. */
export const VISOR_FIRST = 4;
export const VISOR_STEP = 1.25;
/** The most its glass magnifies; past it the picture is made larger, not finer (digital zoom). */
export const VISOR_GLASS = 25;
/** How many times night vision amplifies the light at night (by day, none), and its grain then. */
export const NIGHT_GAIN = 6;
export const NIGHT_GRAIN = 0.03;
/** The grain of a picture made larger, at forty times past the glass. */
export const DIGITAL_GRAIN = 0.05;
/** The heat view's sensor grain. */
export const HEAT_GRAIN = 0.02;

/** What a row of a cycle asks of the moment: whether the wearer has signal from a dish, and the server lets a helmet use it (uplink-load.ts). */
export interface RowWhen {
  readonly signal: boolean;
  readonly helmet: boolean;
}

/** A row of a view's cycle: its name, the optic it draws by (render/packet.ts OPTIC_), its readout's word, and when it is offered. */
export interface ViewRow {
  readonly id: string;
  readonly optic: number;
  readonly label: string;
  readonly when?: (c: RowWhen) => boolean;
}

/** The visor's views. SAT opens the view from the sky (sky-view.ts) while a dish gives the wearer signal and the server lets a helmet look. */
export const VISOR_ROWS: readonly ViewRow[] = [
  { id: "plain", optic: OPTIC_NONE, label: "PLAIN" },
  { id: "night", optic: OPTIC_NIGHT, label: "NIGHT" },
  { id: "heat", optic: OPTIC_HEAT, label: "HEAT" },
  { id: "sat", optic: OPTIC_NONE, label: "SAT", when: (c) => c.signal && c.helmet },
];

/** The index of the row after `at` in `rows` whose `when` passes `c`, round to the first; with no `c` a row with a `when` is passed. */
export function nextRow(rows: readonly ViewRow[], at: number, c?: RowWhen): number {
  for (let k = 1; k <= rows.length; k++) {
    const i = (at + k) % rows.length, when = rows[i]!.when;
    if (!when || (c && when(c))) return i;
  }
  return at;
}

/** The first row of `rows` that draws by `optic`, or the first row. */
export function rowOf(rows: readonly ViewRow[], optic: number): number {
  const i = rows.findIndex((r) => r.optic === optic);
  return i < 0 ? 0 : i;
}

/** What a look does to the picture (post.ts opticFrame): `mode` an OPTIC_, `day` 1 by day and 0 at night, `past` 0 to 1 of a digital zoom's grain. */
export function lookFrame(out: Optic, mode: number, day: number, past = 0): void {
  const night = mode === OPTIC_NIGHT, heat = mode === OPTIC_HEAT;
  out.mode = night ? OPTIC_NIGHT : heat ? OPTIC_HEAT : OPTIC_NONE;
  out.gain = night ? 1 + (NIGHT_GAIN - 1) * (1 - day) : 1;
  out.grain = (night ? NIGHT_GRAIN : heat ? HEAT_GRAIN : 0) + DIGITAL_GRAIN * past;
}

export class Visor {
  /** The middle button, a pad's or the touch button, held. */
  held = false;
  /** Raised this frame. */
  up = false;
  zoom = VISOR_FIRST;
  /** Its row of VISOR_ROWS. */
  row = 0;
  /** Metres to what the middle of the view is on, 0 for nothing found. */
  range = 0;

  /**
   * Raises the visor for this frame where it is held, `optic` is the worn helmet's and `can` says nothing stands in the way
   * (a body on foot, its helmet working, no sight aimed through), and holds its zoom to the optic's. Returns `up`.
   */
  step(optic: OpticFacet | null, can: boolean): boolean {
    this.up = this.held && can && optic !== null;
    if (optic) this.zoom = Math.min(opticMost(optic), Math.max(optic.min, this.zoom));
    return this.up;
  }

  /** `notches` of the wheel, down (positive) to widen and up to narrow, within `optic`'s zoom. */
  wheel(optic: OpticFacet, notches: number): void {
    this.zoom = Math.min(opticMost(optic), Math.max(optic.min, this.zoom * VISOR_STEP ** -notches));
  }

  /** The optic of its row. Set, it takes the first row that draws by it. */
  get mode(): number {
    return VISOR_ROWS[this.row]!.optic;
  }

  set mode(optic: number) {
    this.row = rowOf(VISOR_ROWS, optic);
  }

  /** Its row's name. */
  get id(): string {
    return VISOR_ROWS[this.row]!.id;
  }

  /** N: the next row whose `when` passes `c`: plain, night, heat, SAT with signal, and plain again. */
  cycle(c?: RowWhen): void {
    this.row = nextRow(VISOR_ROWS, this.row, c);
  }

  /** Past its glass, the picture is made larger. */
  get digital(): boolean {
    return this.zoom > VISOR_GLASS;
  }

  /** Writes what the visor does to the picture into `out` (post.ts opticFrame), `day` 1 in daylight and 0 at night (laser.ts daylight). */
  frame(out: Optic, day: number): void {
    const past = this.up && this.digital ? Math.min(1, Math.log(this.zoom / VISOR_GLASS) / Math.log(40)) : 0;
    lookFrame(out, this.up ? this.mode : OPTIC_NONE, day, past);
  }
}

// With a helmet's visor to raise, N held VISOR_HOLD_MS raises it or lowers it again, as ARK's Tek helmet takes a long
// press, for a mouse with no middle button (which holds it up); a tap turns its view while it is up, and is what the
// held weapon has fitted otherwise, sent as it is let go (D1089). The app's frame times the hold and sends the tap.
export const VISOR_KEYS: readonly KeyRow[] = [{
  name: "visor",
  keys: ["KeyN"],
  touch: { KeyN: T_VISOR },
  when: (c) => c.ui.wantsPointerLock && (c.visorOptic !== null || c.visor.held),
  press(c, _code, down, repeat) {
    if (down && !repeat) {
      c.nDownAt = c.nowMs;
      c.nLong = false;
    } else if (!down && c.nDownAt >= 0) {
      if (!c.nLong) {
        if (c.visor.up) c.visor.cycle(linkOf(c.session));
        else c.nPulse = 2;
      }
      c.nDownAt = -1;
    }
    return true;
  },
}];
