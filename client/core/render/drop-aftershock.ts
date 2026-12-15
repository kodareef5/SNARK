import { type DropMotion, type DropDraw, ease } from "./drop-motion.ts";

export function bootAngle(i: number): number {
  return Math.PI * (i + 0.5) / 2 + (i % 2 ? -0.14 : 0.14);
}

// The boots pivot under the press. Only the body rebounds when they hit the ground.
export function aftershock(s: DropMotion, draw: DropDraw): number {
  const t = s.landAge, out = s.leave;
  const impact = t >= 0 ? Math.sin(16 * t) * Math.exp(-6 * t) * (1 - ease(0, 0.45, out)) : 0;
  const preload = ease(0.95, 1.38, out) - ease(1.38, 1.68, out);
  const y = -0.18 * impact - 0.075 * preload;
  const r = 1.17 + 0.22 * s.legs;
  const foot = 0.08 * (1 - s.legs);
  const rise = 0.50 + y - foot;
  const travel = r - 1.01;
  const tilt = -Math.atan2(travel, rise), length = Math.hypot(rise, travel);
  draw.part("aftershock_base", 0, y, 0);
  for (let i = 0; i < 4; i++) {
    const a = bootAngle(i);
    const x = r * Math.sin(a), z = r * Math.cos(a);
    draw.part("aftershock_boot", x, foot, z, a);
    draw.part("aftershock_shocks", x, foot + 0.16, z, a, tilt, 0, 1, length, 1);
    draw.jet(x, foot + 0.008, z, 1.12);
  }

  // Closing retracts the exposed cases before the crown bears down on the rack.
  const lift = ease(0.17, 1.12, t) * (1 - ease(0.69, 1.36, out));
  const rack = ease(0.57, 1.31, t) * (1 - ease(0.51, 1.03, out));
  const gate = ease(0.68, 1.19, t) * (1 - ease(0.59, 1.01, out));
  const present = ease(1.18, 1.87, t) * (1 - ease(0.32, 0.68, out));
  const open = present * s.open;
  const crown = 0.82 + y + 0.75 * lift;
  const deck = 0.267 + y + 0.405 * rack;
  const depth = 0.08 + 0.43 * present + 0.17 * open;
  const spin = 0.18 * s.time + 0.55 * ease(0.17, 1.12, t) + 1.37 * ease(0.64, 1.45, out);
  draw.part("aftershock_guides", 0, y + 0.76, 0, 0, 0, 0, 1, crown - y - 0.67, 1);
  draw.part("aftershock_crown", 0, crown, 0, spin);
  if (s.far < 44) {
    draw.halo(0, crown - .08, 0, 1.4, .42 * lift);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 + spin;
      draw.halo(1.03 * Math.sin(a), crown - .016, 1.03 * Math.cos(a), .66, .29 + .09 * Math.cos(3 * a + s.time));
    }
    draw.halo(0, deck + .36, depth + .56, .39, present * (.19 + open * .42));
    draw.halo(0, deck + .36, -depth - .56, .39, present * (.19 + open * .42));
  }
  draw.part("aftershock_gate", 0, y + 0.56 - 0.27 * gate, 0);
  if (s.far < 65 || lift > 0) {
    draw.part("aftershock_rack", 0, deck, 0);
    for (let side = -1; side <= 1; side += 2) {
      const yaw = side === 1 ? 0 : Math.PI;
      draw.part("aftershock_drawer", 0, deck, side * depth, yaw);
      draw.part("aftershock_lid", 0, deck + 0.371, side * depth, yaw, -0.84 * open);
    }
  }
  return crown + 0.58;
}
