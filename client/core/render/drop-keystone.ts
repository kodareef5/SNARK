import { type DropDraw, type DropMotion, ease } from "./drop-motion.ts";

const HINGE = 1.44;
const CASE_PIN = 0.245;

export function keystone(s: DropMotion, draw: DropDraw): number {
  const age = Math.max(0, s.time);
  const phase = s.time * 1.9 + s.seed;
  const sink = 0.061 * Math.sin(12 * age) * Math.exp(-5 * age);
  const hub = HINGE - sink + 0.055;
  const spread = 0.795 + 0.205 * s.legs;
  draw.part("keystone_frame", 0, 0.055 - sink, 0);
  draw.part("keystone_boot", spread, 0.055, 0);
  draw.part("keystone_boot", -spread, 0.055, 0, Math.PI);
  draw.jet(0, 0.04 - sink, 0.245, 1.17);
  draw.jet(spread, 0.017, 0);
  draw.jet(-spread, 0.017, 0);

  // Each pair rolls into a successively smaller track inside the arch.
  const rolled = ease(0.16, 1.49, s.landAge) * (1 - ease(0.38, 1.43, s.leave));
  if (rolled < 1) {
    const pocket = 1 - 0.47 * ease(0.83, 1, rolled);
    for (let i = 0; i < 5; i++) {
      const pitch = (Math.PI / 2 + (i - 2) * 0.555) * (1 - rolled);
      const radius = 1.04 - 0.047 * i;
      const panel = i === 2 ? "keystone_belt" : "keystone_shell";
      draw.part(panel, 0, hub, 0, 0, pitch, 0, radius, radius, radius * pocket);
      draw.part(panel, 0, hub, 0, 0, -pitch, 0, radius, radius, radius * pocket);
    }
  }
  const delivered = ease(0.48, 1.93, s.landAge) * (1 - ease(0.2, 0.97, s.leave));
  const yaw = delivered * 0.069 * Math.sin(0.52 * phase);
  const chest = hub - 0.079 - (0.366 + 0.034 * Math.sin(phase)) * delivered;
  const lift = -1.19 * s.open * delivered;
  draw.part("keystone_case", 0, chest, 0, yaw);
  draw.part("keystone_lid", -CASE_PIN * Math.sin(yaw), chest, -CASE_PIN * Math.cos(yaw), yaw, lift);

  if (s.far < 44) {
    draw.halo(0, .54 - sink, 0, .83, rolled * (.48 + .16 * s.open));
    const sweep = 1.96 * (1 - s.time * .39 + Math.floor(s.time * .39));
    for (let side = -1; side <= 1; side += 2) {
      const x = side * Math.sin(sweep) * .96, y = hub + Math.cos(sweep) * .96;
      const power = rolled * .46 * Math.sin(sweep * Math.PI / 1.96);
      draw.halo(x, y, .2, .5, power);
      draw.halo(x, y, -.2, .5, power);
    }
  }
  if (s.far < 55) draw.part("keystone_rotor", 0, 0.45 - sink, 0, s.time * 0.782 + 4.2 * rolled);
  if (s.far < 55 && rolled > 0.18) {
    const power = ease(0.18, 0.87, rolled);
    const base = 0.453 - sink;
    const spin = s.time + s.seed;
    draw.part("keystone_field", 0, base, 0, spin * 1.7, 0, 0, power, chest - 0.26 - base, power);
    draw.part("keystone_dust", 0, chest, 0, -spin * 0.57, 0, 0.15 * Math.sin(phase), power);
  }
  return hub + 1.183;
}
