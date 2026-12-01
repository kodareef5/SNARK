// The survivor runs out a missed landing: one boot catches the fall, then the other steps past it.
import { clamp, detSin, PI } from "../math/scalar.ts";
import { type Clip } from "./clip.ts";
import { B_CHEST, B_HEAD, B_HIPS, B_NECK, B_SPINE } from "./human.ts";
import { fist, foot, hand } from "./limb-pose.ts";
import { clip } from "./pose-builder.ts";

let regular: Clip | undefined, reversed: Clip | undefined;
const smooth = (n: number): number => { const t = clamp(n, 0, 1); return t*t*(3-2*t); };

export function skateRecovery(switched: boolean): Clip {
  const saved = switched ? reversed : regular;
  if (saved) return saved;
  const side = switched ? -1 : 1;
  const motion = clip("human/skate/runout", 15, false, (b, t) => {
    const first = smooth(t/.38), next = smooth((t-.36)/.52);
    const load = detSin(PI*first), step = detSin(PI*next), rise = smooth((t-.54)/.46);
    b.hips(side*(.01+.07*load-.05*step), .71-.09*load+.15*rise, .08+.045*load)
      .turn(B_HIPS, 16-11*rise, side*(-60+54*first+14*step))
      .turn(B_SPINE, 17+12*load-15*rise, side*(25-18*first))
      .turn(B_CHEST, 14+9*load-13*rise, side*(15-16*step))
      .turn(B_NECK, -12-9*load+7*rise).turn(B_HEAD,-9-5*load+5*rise);
    foot(b, side, [.09, .14+.11*(1-first), .12+.20*first-.23*next], [.28,.07,1]);
    foot(b, side === 1 ? -1 : 1, [.16, .14+.19*step, -.19-.10*first+.51*next], [.28,.05,1]);
    hand(b, side, [.43-.16*rise, 1.11+.13*load-.15*rise, .30+.12*load-.16*step], [.85,-.5,.2]);
    hand(b, side === 1 ? -1 : 1, [.39-.12*rise, 1.19-.17*first+.08*step, -.16+.49*first-.15*rise], [.75,-.5,.22]);
    fist(b, 1, .12); fist(b, -1, .12);
  });
  if (switched) reversed = motion; else regular = motion;
  return motion;
}
