import { cueKey } from "../../../shared/sound/cues.ts";
import type { GeneratorSpot } from "../tek-near.ts";
import type { OwnedLoop } from "./sounds.ts";

const HUM = cueKey("generator/hum");
const MOTOR = 710001, HARMONIC = 710002;

/** A low motor with a rising overtone on each pulse. Private rooms are heard at the ear. */
export function generatorSound(spot: GeneratorSpot | null | undefined, ex: number, ey: number, ez: number, owner: number, loop: OwnedLoop): void {
  const x = spot?.placed ? spot.x : ex, y = spot?.placed ? spot.y : ey, z = spot?.placed ? spot.z : ez;
  const level = spot?.strength ?? 0, beat = spot?.beat ?? 0;
  loop(MOTOR, owner, HUM, x, y, z, level * (0.4 + 0.1 * beat), !!spot, false, 220, 0.67);
  loop(HARMONIC, owner, HUM, x, y, z, level * (0.025 + 0.23 * beat), !!spot, false, 150, 1.47 + 0.24 * beat);
}
