import { type DropDraw, type DropMotion, ease } from "./drop-motion.ts";

const TAU = Math.PI * 2;

export function starbloom(s: DropMotion, draw: DropDraw): number {
  const t = s.landAge, out = s.leave;
  const feet = ease(.04, .94, t) * (1 - ease(.46, 1.46, out));
  const fold = 3.754 - 2.034 * feet;
  // The pointed seed rolls over the tips of its lower leaves until the heels touch down.
  const sole = -.98 * Math.cos(fold) + Math.max(.038 * Math.sin(fold), -.028 * Math.sin(fold));
  const pivot = sole + .195;
  const bloom = ease(.54, 1.72, t) * (1 - ease(.12, 1.04, out));
  const show = ease(.92, 1.88, t) * (1 - ease(.04, .77, out));
  const lift = show * s.open;
  const phase = s.time * 2.15 + s.seed;
  const turn = .95 * Math.min(0, s.time + .85) * (1 - s.legs)
    + ease(.94, 2.45, out) * Math.max(0, out - .94) * 1.45;

  draw.part("starbloom_hub", 0, pivot, 0, turn);
  for (let k = 0; k < 6; k++) {
    const az = turn + k * TAU / 6;
    const x = Math.sin(az), z = Math.cos(az);
    draw.part("starbloom_foot", .604 * x, sole, .604 * z, az, fold);
    if (k % 3) {
      const side = k === 1 || k === 5;
      const spread = side ? bloom : ease(.35, 1.56, t) * (1 - ease(.22, 1.18, out));
      const settle = .035 * Math.sin((t - 1.65) * 13) * (1 - ease(1.69, 2.26, t));
      const angle = spread * ((side ? .715 : .56) + settle + .022 * lift);
      const carriage = .604 + .155 * spread;
      const swing = az + (k <= 2 ? .11 : -.11) * spread;
      draw.part("starbloom_petal", carriage * Math.sin(swing), pivot, carriage * Math.cos(swing), swing, angle);
    } else {
      const tilt = 1.776 * ease(.6, 1.55, t) * (1 - ease(.12, .91, out));
      const nest = ease(.21, .92, t) * (1 - ease(.56, 1.31, out));
      draw.part("starbloom_ramp", .604 * x, pivot, .604 * z, az, tilt);
      if (nest === 1 && s.far > 40) continue;
      // The pointed cap slides inside the tread before the ramp swings down.
      const h = .998 - .905 * nest, r = .081 - .056 * nest;
      const reach = .604 + h * Math.sin(tilt) + r * Math.cos(tilt);
      draw.part("starbloom_cap", reach * x, pivot + h * Math.cos(tilt) - r * Math.sin(tilt),
        reach * z, az, tilt + .708 * nest);
    }
  }

  draw.part("starbloom_lid", 0, pivot + .468 + .029 * show + .145 * lift, 0, turn);
  const heart = pivot + 1.158 + (.36 + .04 * Math.sin(phase)) * show + .12 * lift;
  const spin = turn + phase * .31;
  draw.part("starbloom_prism", 0, heart, 0, spin);
  if (s.far < 85 && show > .005) {
    draw.halo(0, heart, 0, .95, .32 * show);
    draw.halo(0, pivot + .62, 0, .62, show * (.32 + .29 * lift));
    for (let k = 0; k < 3; k++) {
      const a = k * TAU / 3 + spin * 1.5;
      draw.halo(.39 * Math.sin(a) * show, heart + Math.sin(k * 13.2) * .305, .39 * Math.cos(a) * show,
        .22, show * (.33 + .21 * Math.cos(phase + a)));
    }
    const expansion = show * (1 + .22 * lift);
    draw.part("starbloom_shards", 0, heart, 0, spin * 1.5, .11 * Math.sin(phase), 0, expansion);
    draw.part("starbloom_shards", 0, heart - .07, 0, -spin * .91, .22, 0, expansion * .8);
    draw.part("starbloom_thread", 0, pivot + .6, 0, spin * 3, 0, 0,
      show, Math.max(.02, heart - pivot - 1.13), show);
  }
  if (s.thrust > .005 && s.far < 190) {
    const power = s.thrust * (.96 + .04 * Math.sin(phase * 9));
    draw.halo(0, sole + .98 * Math.cos(fold) - .12, 0, 1.28, power);
    draw.part("starbloom_lift", 0, sole + .98 * Math.cos(fold), 0, spin * 4, 0, 0,
      power, power * .96, power);
  }
  return heart + .535;
}
