// The flight suit's numbers (planning/workstreams/suit-flight.md). Each is a server setting of the same name
// (server/settings/rows-server.ts, the Flight suit sheet), changed while the server runs and carried to every page in the
// tuning (shared/content/tuning.ts), so the server and the page's prediction step with the same numbers.
//
// To lock tuned values in as the defaults, change `def` here: the setting rows read theirs from this table.

import { TICK_RATE } from "../coords.ts";

/** The raw numbers, in seconds, metres, metres a second and degrees, as the settings hold them. */
export interface SuitTuning {
  readonly hoverSeconds: number;
  readonly boostSeconds: number;
  readonly rechargeSeconds: number;
  readonly haulSeconds: number;
  readonly burstCost: number;
  readonly punchCost: number;
  readonly burstRecovery: number;
  readonly tapSeconds: number;
  readonly climbSpeed: number;
  readonly hoverSpeed: number;
  readonly hoverFastSpeed: number;
  readonly hoverAccel: number;
  readonly liftAccel: number;
  readonly burstSpeed: number;
  readonly boostSpeed: number;
  readonly boostAccel: number;
  readonly boostGrip: number;
  readonly boostClimbLoss: number;
  readonly boostDiveGain: number;
  readonly coastFrom: number;
  readonly coastDrag: number;
  readonly coastSink: number;
  readonly coastStall: number;
  readonly coastControl: number;
  readonly coastPull: number;
  readonly coastDive: number;
  readonly coastPitch: number;
  readonly punchSpeed: number;
  readonly punchTapSpeed: number;
  readonly punchCharge: number;
  readonly punchDamage: number;
  readonly viewWiden: number;
  readonly viewBack: number;
}

export interface SuitRow {
  readonly key: keyof SuitTuning;
  /** The setting's name, under [SnarkSettings]. */
  readonly name: string;
  readonly def: number;
  readonly min: number;
  readonly max: number;
  readonly doc: string;
}

/** Every number, its setting, its default and the range a setting is clamped to. */
export const SUIT_ROWS: readonly SuitRow[] = [
  { key: "hoverSeconds", name: "SuitHoverSeconds", def: 10, min: 1, max: 120, doc: "Seconds of climbing or hovering on a full reserve." },
  { key: "boostSeconds", name: "SuitBoostSeconds", def: 5, min: 0.5, max: 120, doc: "Seconds of boost (Shift in the air) on a full reserve." },
  { key: "rechargeSeconds", name: "SuitRechargeSeconds", def: 5, min: 0.5, max: 120, doc: "Seconds on the ground to refill an empty reserve in the whole suit; twice that with a piece missing." },
  { key: "haulSeconds", name: "SuitHaulSeconds", def: 30, min: 1, max: 600, doc: "Seconds the greaves walk a survivor carrying more than it can, Sprint held, on a full reserve." },
  { key: "burstCost", name: "SuitBurstCost", def: 0.8, min: 0, max: 10, doc: "Reserve an up-burst (Space twice) takes, in seconds of hovering." },
  { key: "punchCost", name: "SuitPunchCost", def: 0.7, min: 0, max: 10, doc: "Reserve a flying punch takes, in seconds of hovering." },
  { key: "burstRecovery", name: "SuitBurstRecovery", def: 1.1, min: 0.34, max: 2, doc: "Seconds from one up-burst or punch before the next may fire." },
  { key: "tapSeconds", name: "SuitTapSeconds", def: 0.3, min: 0.1, max: 0.5, doc: "Seconds between two presses of Space that make an up-burst." },
  { key: "climbSpeed", name: "SuitClimbSpeed", def: 4, min: 1, max: 20, doc: "Metres a second the suit climbs with Space held." },
  { key: "hoverSpeed", name: "SuitHoverSpeed", def: 6, min: 1, max: 30, doc: "Metres a second over the ground climbing or hovering, in the cuirass alone." },
  { key: "hoverFastSpeed", name: "SuitHoverFastSpeed", def: 10, min: 1, max: 30, doc: "Metres a second over the ground hovering in the greaves." },
  { key: "hoverAccel", name: "SuitHoverAccel", def: 18, min: 2, max: 60, doc: "How sharply climbing and hovering answer the stick, and how hard hovering brakes, in metres a second squared." },
  { key: "liftAccel", name: "SuitLiftAccel", def: 24, min: 2, max: 60, doc: "How sharply the suit takes up its climb or holds level, in metres a second squared." },
  { key: "burstSpeed", name: "SuitBurstSpeed", def: 12, min: 2, max: 30, doc: "Metres a second upward an up-burst gives." },
  { key: "boostSpeed", name: "SuitBoostSpeed", def: 22, min: 8, max: 40, doc: "Metres a second of a level boost." },
  { key: "boostAccel", name: "SuitBoostAccel", def: 30, min: 2, max: 80, doc: "How fast a boost reaches its speed, in metres a second squared." },
  { key: "boostGrip", name: "SuitBoostGrip", def: 2.5, min: 0.2, max: 20, doc: "How fast a boost's path follows the aim: the share of the gap closed each second. Low drifts wide, high turns as the view turns." },
  { key: "boostClimbLoss", name: "SuitBoostClimbLoss", def: 0.7, min: 0, max: 0.9, doc: "Share of a boost's speed lost aimed straight up; the most it aims is 49 degrees." },
  { key: "boostDiveGain", name: "SuitBoostDiveGain", def: 0.25, min: 0, max: 0.5, doc: "Share of a boost's speed gained aimed straight down." },
  { key: "coastFrom", name: "SuitCoastFrom", def: 1.1, min: 1, max: 3, doc: "Times the wearer's own sprint speed above which the suit coasts after thrust ends." },
  { key: "coastDrag", name: "SuitCoastDrag", def: 0.35, min: 0.05, max: 3, doc: "Share of its speed a coast loses each second." },
  { key: "coastSink", name: "SuitCoastSink", def: 3, min: 0.5, max: 20, doc: "Metres a second a coast sinks at boost speed." },
  { key: "coastStall", name: "SuitCoastStall", def: 0.8, min: 0, max: 5, doc: "Metres a second of sink a coast's trim adds for each metre a second it is slower than boost speed: with the drag, where it settles into its steady glide." },
  { key: "coastControl", name: "SuitCoastControl", def: 20, min: 0, max: 60, doc: "How hard A and D bend a coast's way, in metres a second squared across it." },
  { key: "coastPull", name: "SuitCoastPull", def: 55, min: 0, max: 85, doc: "Degrees S pulls a coast's path up at boost speed, trading speed for height; less as it slows, so a slow pull stalls." },
  { key: "coastDive", name: "SuitCoastDive", def: 35, min: 0, max: 80, doc: "Degrees W tips a coast's path down, trading height for speed." },
  { key: "coastPitch", name: "SuitCoastPitch", def: 120, min: 10, max: 720, doc: "Degrees a second a coast's path follows the stick and its trim." },
  { key: "punchSpeed", name: "SuitPunchSpeed", def: 18, min: 2, max: 40, doc: "Metres a second of a flying punch's lunge at full charge." },
  { key: "punchTapSpeed", name: "SuitPunchTapSpeed", def: 9, min: 2, max: 40, doc: "Metres a second of a flying punch's lunge on a tap." },
  { key: "punchCharge", name: "SuitPunchCharge", def: 0.5, min: 0.1, max: 2, doc: "Seconds of holding G in the air to charge a flying punch fully." },
  { key: "punchDamage", name: "SuitPunchDamage", def: 2, min: 1, max: 10, doc: "Times a fist's damage a fully charged flying punch does; a tap does a fist's." },
  { key: "viewWiden", name: "SuitViewWiden", def: 12, min: 0, max: 30, doc: "Degrees the view widens at boost speed." },
  { key: "viewBack", name: "SuitViewBack", def: 1.5, min: 0, max: 6, doc: "Metres the third-person view stands back at boost speed." },
];

export const SUIT_DEFAULT: SuitTuning = Object.fromEntries(SUIT_ROWS.map((r) => [r.key, r.def])) as unknown as SuitTuning;

/** The reserve, in units. Each mode's cost a tick is a whole number of them, so both ends count the same integers. */
export const SUIT_RESERVE = 60000;

/** What the step reads: the reserve in whole units a tick, times in ticks, rates a tick. Made once per set of numbers. */
export interface SuitStep {
  readonly raw: SuitTuning;
  readonly hoverCost: number;
  readonly boostCost: number;
  readonly rechargeFull: number;
  readonly rechargePart: number;
  readonly haulCost: number;
  readonly burstCost: number;
  readonly punchCost: number;
  readonly recoveryTicks: number;
  readonly tapTicks: number;
  readonly chargeTicks: number;
  readonly climbSpeed: number;
  readonly hoverSpeed: number;
  readonly hoverFastSpeed: number;
  readonly hoverAccel: number;
  readonly liftAccel: number;
  readonly burstSpeed: number;
  readonly boostSpeed: number;
  readonly boostAccel: number;
  readonly boostGrip: number;
  readonly boostClimbLoss: number;
  readonly boostDiveGain: number;
  readonly coastFrom: number;
  readonly coastDrag: number;
  readonly coastSink: number;
  readonly coastStall: number;
  readonly coastControl: number;
  /** Radians, and radians a second. */
  readonly coastPull: number;
  readonly coastDive: number;
  readonly coastPitch: number;
  readonly punchSpeed: number;
  readonly punchTapSpeed: number;
  readonly punchDamage: number;
}

/** Each number held to its row's range; one missing or not a number takes its default. */
export function suitTuning(given: Readonly<Partial<Record<keyof SuitTuning, unknown>>> | undefined): SuitTuning {
  const out: Record<string, number> = {};
  for (const r of SUIT_ROWS) {
    const v = given?.[r.key];
    out[r.key] = typeof v === "number" && Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : r.def;
  }
  return out as unknown as SuitTuning;
}

export function suitStep(t: SuitTuning): SuitStep {
  const perTick = (seconds: number) => Math.max(1, Math.round(SUIT_RESERVE / (seconds * TICK_RATE)));
  const hoverCost = perTick(t.hoverSeconds);
  const rechargeFull = perTick(t.rechargeSeconds);
  return {
    raw: t,
    hoverCost,
    boostCost: perTick(t.boostSeconds),
    rechargeFull,
    rechargePart: Math.max(1, Math.round(rechargeFull / 2)),
    haulCost: perTick(t.haulSeconds),
    burstCost: Math.round(t.burstCost * TICK_RATE * hoverCost),
    punchCost: Math.round(t.punchCost * TICK_RATE * hoverCost),
    recoveryTicks: Math.max(1, Math.round(t.burstRecovery * TICK_RATE)),
    tapTicks: Math.max(1, Math.round(t.tapSeconds * TICK_RATE)),
    chargeTicks: Math.max(1, Math.round(t.punchCharge * TICK_RATE)),
    climbSpeed: t.climbSpeed,
    hoverSpeed: t.hoverSpeed,
    hoverFastSpeed: t.hoverFastSpeed,
    hoverAccel: t.hoverAccel,
    liftAccel: t.liftAccel,
    burstSpeed: t.burstSpeed,
    boostSpeed: t.boostSpeed,
    boostAccel: t.boostAccel,
    boostGrip: t.boostGrip,
    boostClimbLoss: t.boostClimbLoss,
    boostDiveGain: t.boostDiveGain,
    coastFrom: t.coastFrom,
    coastDrag: t.coastDrag,
    coastSink: t.coastSink,
    coastStall: t.coastStall,
    coastControl: t.coastControl,
    coastPull: (t.coastPull * Math.PI) / 180,
    coastDive: (t.coastDive * Math.PI) / 180,
    coastPitch: (t.coastPitch * Math.PI) / 180,
    punchSpeed: t.punchSpeed,
    punchTapSpeed: t.punchTapSpeed,
    punchDamage: t.punchDamage,
  };
}

export const SUIT_STEP_DEFAULT = suitStep(SUIT_DEFAULT);
