import {
  B_FINGERS_L,
  B_FINGERS_R,
  B_FINGERTIPS_L,
  B_FINGERTIPS_R,
  B_HAND_L,
  B_HAND_R,
  B_LOWER_ARM_L,
  B_LOWER_ARM_R,
  B_THUMB_L,
  B_THUMB_R,
} from "../../../shared/anim/human.ts";
import { DIGITS, GRIP_FIRST, GRIP_ROWS, THUMB_TIP, THUMB_WEB, WRIST_BLEND } from "../../../shared/anim/grip.ts";
import { holdsBall, type AnimState } from "../../../shared/anim/pose.ts";
import { ACT_COOL, HOLD_PISTOL, HOLD_RIFLE, HOLD_TOOL } from "../../../shared/sim/weapon.ts";
import { BONE_FLOATS } from "./packet.ts";

const RAD = Math.PI / 180;

/** Rotate about a knuckle in bind space while retaining the posed palm's scale and direction. */
function bend(m: Float32Array, out: number, source: number, x: number, y: number, z: number, angle: number, spread: number): void {
  const c = Math.cos(angle),
    s = Math.sin(angle),
    u = Math.cos(spread),
    v = Math.sin(spread);
  for (let k = 0; k < 12; k += 4) {
    const i = source + k,
      j = out + k;
    const a = m[i]!,
      b = m[i + 1]!,
      d = m[i + 2]!,
      r = a * u - d * v;
    m[j] = c * r + s * b;
    m[j + 1] = c * b - s * r;
    m[j + 2] = a * v + d * u;
    m[j + 3] = m[i + 3]! + (a - m[j]!) * x + (b - m[j + 1]!) * y + (d - m[j + 2]!) * z;
  }
}

function thicken(m: Float32Array, joint: number, x: number, y: number, z: number, gain: number): void {
  for (let i = joint; i < joint + BONE_FLOATS; i += 4) {
    m[i + 3]! -= gain * (m[i]! * x + m[i + 1]! * y + m[i + 2]! * z);
    m[i]! *= 1 + gain;
    m[i + 1]! *= 1 + gain;
    m[i + 2]! *= 1 + gain;
  }
}

function curl(m: Float32Array, a: number, b: number): number {
  let c = 0,
    s = 0;
  for (let i = 0; i < 12; i += 4) {
    c += m[a + i]! * m[b + i]!;
    s += m[a + i + 1]! * m[b + i]!;
  }
  return Math.atan2(s, c);
}

const fan = [8, 2, -4, -11];
// Knuckle angles in degrees and offsets along the shaft in metres, index to little finger.
const wrapAngle = [[76, 82, 80, 77], [74, 80, 78, 75]];
const gather = [[-.006, -.001, .002, .008], [-.005, -.001, .003, .007]];
const stagger = [-.09, -.01, .035, .075];

/** The hand mesh owns the moving thumb. The adjoining sleeve only follows the wrist. */
export function closeGrip(m: Float32Array, first: number, start: number, rest: Float32Array, st: AnimState, support = false): void {
  const hold = st.action >>> 3, gun = hold === HOLD_RIFLE || hold === HOLD_PISTOL;
  const ball = holdsBall(st);
  const small = Math.abs(rest[3 * B_FINGERS_R]! - rest[3 * B_HAND_R]!) < .097;
  const axes = DIGITS[small ? 1 : 0];
  for (let side = -1; side <= 1; side += 2) {
    const hand = side < 0 ? B_HAND_R : B_HAND_L;
    const h = (first + hand) * BONE_FLOATS;
    const f = (first + (side < 0 ? B_FINGERS_R : B_FINGERS_L)) * BONE_FLOATS;
    const t = (first + (side < 0 ? B_FINGERTIPS_R : B_FINGERTIPS_L)) * BONE_FLOATS;
    const lower = (first + (side < 0 ? B_LOWER_ARM_R : B_LOWER_ARM_L)) * BONE_FLOATS;
    const thumb = (first + (side < 0 ? B_THUMB_R : B_THUMB_L)) * BONE_FLOATS;
    const palm = (start + (side < 0 ? 0 : GRIP_ROWS)) * BONE_FLOATS;
    const knuckle = curl(m, h, f), middle = curl(m, f, t);
    const load = Math.min(1, Math.abs(knuckle) / (ball ? .74 : 1.05));
    const power = hold === HOLD_TOOL && (side < 0 || st.pick || support);
    const strength = power ? Math.min(1, Math.abs(knuckle) / .96) : 0;
    const spread = 1 - (ball ? .61 : .97) * load;
    const x = rest[hand * 3]!, y = rest[hand * 3 + 1]!, z = rest[hand * 3 + 2]!;
    // Seat both palms against the same shaft without shifting the cutting edge or the guide hand's target.
    if (power) {
      const along = side * (small ? .008 : -.009) * strength, depth = (small ? .004 : .007) * strength;
      for (let k = 0; k < 12; k += 4) m[h + k + 3]! += along * m[h + k]! + depth * m[h + k + 1]!;
    }
    m.copyWithin(palm, h, h + BONE_FLOATS);
    m.copyWithin(palm + 2 * BONE_FLOATS, lower, lower + BONE_FLOATS);

    // The torso and the weighted hand must meet along the same ring of vertices.
    for (let k = 0; k < 12; k++) m[h + k] = WRIST_BLEND * m[h + k]! + (1 - WRIST_BLEND) * m[lower + k]!;

    // Oppose the thumb from its saddle joint, then fold the last pad around the held surface.
    const root = palm + BONE_FLOATS;
    const web = palm + THUMB_WEB * BONE_FLOATS;
    const heel = power && side > 0 ? h : lower;
    m.copyWithin(web, heel, heel + BONE_FLOATS);
    const tip = palm + THUMB_TIP * BONE_FLOATS;
    const opposition = power ? strength : (ball ? 33 : gun ? 26 : 40) * RAD * load;
    const flex = power ? .45 * strength : load * (ball ? .35 : gun ? -.15 : .21);
    bend(m, root, palm, x + side * (small ? .009 : .032), y - (small ? .021 : .032),
      z + (small ? .041 : .048), -side * flex, side * opposition);
    bend(m, tip, root, x + side * (small ? .028 : .054), y - (small ? .032 : .046),
      z + (small ? .061 : .068), side * (power ? .15 * strength : .16 * load),
      side * (power ? (small ? .4 : .56) * strength : (gun ? .20 : .52) * load));

    // Restore the short thumb's volume where its two skin weights meet at full flexion.
    if (small && power) {
      thicken(m, root, x + side * .028, y - .032, z + .061, .24 * strength);
      thicken(m, tip, x + side * .028, y - .032, z + .061, .24 * strength);
    }

    // Carry the base of the thumb across the palm until its pad overlaps the curled index finger.
    if (small || power) {
      const reach = small ? .024 + .003 * strength : .017 * strength;
      const depth = small ? .005 - .002 * strength : 0;
      const across = (small ? .007 : 0) + (small ? .008 : .010) * strength;
      for (let k = 0; k < 12; k += 4) {
        const shift = side * reach * m[palm + k]! - depth * m[palm + k + 1]! - across * m[palm + k + 2]!;
        if (small) m[web + k + 3]! += side * .007 * m[lower + k]! - .002 * m[lower + k + 1]! - .001 * m[lower + k + 2]!;
        m[root + k + 3]! += shift;
        m[tip + k + 3]! += shift;
      }
    }
    m.copyWithin(thumb, web, web + BONE_FLOATS);

    for (let d = 0; d < 4; d++) {
      const [base, mid, end, lateral] = axes[d]!;
      const offset = palm + (GRIP_FIRST + 3 * d) * BONE_FLOATS;
      const height = y - (small ? .009 : .013);
      if (power) {
        const flex = -side * strength * RAD;
        const shift = gather[small ? 1 : 0]![d]! * strength;
        bend(m, offset, palm, x + side * base, height, z + lateral, wrapAngle[small ? 1 : 0]![d]! * flex, 0);
        for (let k = 0; k < 12; k += 4) m[offset + k + 3]! += m[palm + k + 2]! * shift;
        bend(m, offset + BONE_FLOATS, offset, x + side * mid, height, z + lateral, (d === 1 ? 80 : 78) * flex, 0);
        bend(m, offset + 2 * BONE_FLOATS, offset + BONE_FLOATS, x + side * end, height - .002, z + lateral, 51 * flex, 0);
        continue;
      }
      const trigger = gun && side < 0 && d === 0;
      const squeeze = trigger ? ((st.action & 7) === ACT_COOL ? 1 : .87) : 1 + stagger[d]!;
      const wrap = ball ? 1 + .20 * load : 1 + .06 * load;
      const arc = middle * squeeze * wrap;
      const distal = ball ? .42 : .34;
      bend(m, offset, palm, x + side * base, height, z + lateral, knuckle * squeeze * wrap, -side * fan[d]! * RAD * spread);
      bend(m, offset + BONE_FLOATS, offset, x + side * mid, height, z + lateral, arc * (1 - distal), 0);
      bend(m, offset + 2 * BONE_FLOATS, offset + BONE_FLOATS, x + side * end, height - .002, z + lateral, arc * distal, 0);
    }
  }
}
