import { detCos, PI } from "../math/scalar.ts";
import { TICK_RATE } from "../coords.ts";

export const BREACH_ROWS = [
  { key: "surgeSpeed", name: "BreachSurgeSpeed", def: 16, min: 6, max: 24, doc: "Top speed of the surge in metres per second." },
  { key: "surgeAccel", name: "BreachSurgeAccel", def: 16, min: 6, max: 40, doc: "Surge acceleration in metres per second squared." },
  { key: "surgeGrip", name: "BreachSurgeGrip", def: 4, min: 0.5, max: 12, doc: "Share of the gap from travel to aim closed each second." },
  { key: "surgeStamina", name: "BreachSurgeStamina", def: 60, min: 0, max: 200, doc: "Stamina spent per second of surge." },
  { key: "launchSpeed", name: "BreachLaunchSpeed", def: 5, min: 2, max: 15, doc: "Minimum upward speed at the surface for a breach." },
  { key: "launchStamina", name: "BreachLaunchStamina", def: 140, min: 0, max: 250, doc: "Maximum takeoff cost. Slower ascents spend less." },
  { key: "regenWait", name: "BreachRegenWait", def: 3, min: 0, max: 30, doc: "Seconds after re-entry before stamina returns." },
  { key: "gravity", name: "BreachGravity", def: 16, min: 8, max: 30, doc: "Acceleration down in the air in metres per second squared." },
  { key: "airTurn", name: "BreachAirTurn", def: 150, min: 30, max: 360, doc: "Degrees the shark turns in a second in the air." },
  { key: "cleanAngle", name: "BreachCleanAngle", def: 30, min: 5, max: 90, doc: "Largest angle in degrees from nose to velocity for a clean entry." },
  { key: "cleanKeep", name: "BreachCleanKeep", def: 0.8, min: 0, max: 1, doc: "Share of velocity kept on a clean entry." },
  { key: "flopKeep", name: "BreachFlopKeep", def: 0.3, min: 0, max: 1, doc: "Share of velocity kept on a broadside entry." },
  { key: "cleanWait", name: "BreachCleanWait", def: 0.5, min: 0, max: 30, doc: "Seconds after a clean entry before another surge." },
  { key: "flopWait", name: "BreachFlopWait", def: 2, min: 0, max: 30, doc: "Seconds after a flop before another surge." },
  { key: "hitSpeed", name: "BreachHitSpeed", def: 3, min: 1, max: 15, doc: "Minimum closing speed for a tumble." },
  { key: "hitKeep", name: "BreachHitKeep", def: 0.2, min: 0, max: 1, doc: "Share of sideways speed left after a hit." },
  { key: "tumbleSeconds", name: "BreachTumbleSeconds", def: 2, min: 0.5, max: 10, doc: "Seconds a struck shark loses control." },
  { key: "hitSafe", name: "BreachHitSafe", def: 6, min: 0, max: 30, doc: "Closing speed in metres per second a shark can strike unharmed." },
  { key: "hitDamage", name: "BreachHitDamage", def: 12, min: 0, max: 60, doc: "Health lost per metre per second over the safe speed." },
  { key: "hopSpeed", name: "BreachHopSpeed", def: 4.6, min: 0, max: 6, doc: "Forward speed of a beached hop in metres per second." },
  { key: "hopUp", name: "BreachHopUp", def: 3, min: 0, max: 6, doc: "Upward speed of a beached hop in metres per second." },
  { key: "hopStamina", name: "BreachHopStamina", def: 8, min: 0, max: 50, doc: "Stamina spent on a beached hop." },
  { key: "hopSeconds", name: "BreachHopSeconds", def: 0.8, min: 0.3, max: 5, doc: "Seconds between beached hops." },
  { key: "beachStop", name: "BreachBeachStop", def: 12, min: 1, max: 60, doc: "Braking acceleration on a beach in metres per second squared." },
  { key: "surgeViewWiden", name: "BreachSurgeViewWiden", def: 6, min: 0, max: 20, doc: "Degrees the rider's view widens at surge speed." },
  { key: "surgeViewBack", name: "BreachSurgeViewBack", def: 1, min: 0, max: 4, doc: "Metres the rider's view moves back at surge speed." },
  { key: "viewBack", name: "BreachViewBack", def: 2.5, min: 0, max: 6, doc: "Metres the rider's view moves back in the air." },
  { key: "viewUp", name: "BreachViewUp", def: 0.8, min: 0, max: 3, doc: "Metres the rider's view rises in the air." },
  { key: "viewShake", name: "BreachViewShake", def: 0.6, min: 0, max: 1, doc: "Strength of the camera shake on a flop." },
] as const;

export type BreachTuning = Record<typeof BREACH_ROWS[number]["key"], number>;

export function breachStep(given: Partial<BreachTuning>) {
  const raw = {} as BreachTuning;
  for (const row of BREACH_ROWS) {
    const value = given[row.key];
    raw[row.key] = typeof value === "number" && Number.isFinite(value)
      ? Math.max(row.min, Math.min(row.max, value)) : row.def;
  }
  return {
    raw,
    surgeCost: Math.round(raw.surgeStamina * 1000 / TICK_RATE),
    launchCost: Math.round(raw.launchStamina * 1000),
    hopCost: Math.round(raw.hopStamina * 1000),
    turn: Math.round(raw.airTurn * 65536 / (360 * TICK_RATE)),
    cleanDot: detCos(raw.cleanAngle * PI / 180),
    regenTicks: Math.round(raw.regenWait * TICK_RATE),
    cleanTicks: Math.round(raw.cleanWait * TICK_RATE),
    flopTicks: Math.round(raw.flopWait * TICK_RATE),
    tumbleTicks: Math.round(raw.tumbleSeconds * TICK_RATE),
    hopTicks: Math.round(raw.hopSeconds * TICK_RATE),
  };
}

export type BreachStep = ReturnType<typeof breachStep>;

export interface BreachShape {
  readonly pivot: readonly [up: number, ahead: number];
  /** Nose and tail come first, followed by the spheres between them. */
  readonly spheres: readonly (readonly [up: number, ahead: number, radius: number])[];
}

/** Takeoff spends stamina in proportion to the height the upward speed can buy. */
export function breachLaunchCost(breach: BreachStep, rise: number): number {
  const share = rise / (.8 * breach.raw.surgeSpeed);
  return Math.round(breach.launchCost * Math.max(.25, Math.min(1, share * share)));
}
