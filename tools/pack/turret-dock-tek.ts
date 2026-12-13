// The dockside head has two swept castings around a prismatic optical insert.
import { Castings, DOCK as C, panel, type Point } from "./turret-castings.ts";

type Section = readonly [z: number, width: number, bottom: number, top: number, colour: number];
type Corner = readonly [number, number, number];

const crown: readonly Section[] = [
  [-0.371, 0.104, 0.24, 0.333, C.orange],
  [-0.28, 0.192, 0.246, 0.472, C.orange],
  [-0.163, 0.207, 0.275, 0.523, C.blue],
  [-0.025, 0.206, 0.282, 0.526, C.blue],
  [0.406, 0.168, 0.176, 0.288, C.shell],
  [0.581, 0.128, 0.135, 0.205, C.steel],
  [0.645, 0.106, 0.122, 0.166, C.shadow],
];
const chin: readonly Section[] = [
  [-0.325, 0.114, -0.093, 0.002, C.orange],
  [-0.235, 0.19, -0.185, 0.012, C.orange],
  [-0.091, 0.204, -0.196, 0.001, C.blue],
  [0.055, 0.194, -0.143, -0.012, C.shell],
  [0.367, 0.147, -0.111, -0.019, C.blue],
  [0.502, 0.117, -0.078, -0.006, C.steel],
  [0.565, 0.092, -0.048, -0.005, C.shadow],
];

function jaw(m: Castings, sections: readonly Section[]): void {
  m.loft(
    "z",
    sections.map(([z, w, bottom, top, finish]) => [z, panel(-w, bottom, w, top, Math.min((top - bottom) * 0.32, w * 0.24)), finish]),
    C.shadow,
    C.orange,
  );
}

function crystal(m: Castings, parked: boolean, light: boolean): void {
  const rear: Corner[] = [
    [0, 0.242, -0.121],
    [0.123, 0.204, -0.122],
    [0.135, 0.046, -0.105],
    [0, 0.011, -0.106],
    [-0.135, 0.046, -0.105],
    [-0.123, 0.204, -0.122],
  ];
  const waist: Corner[] = [
    [0.014, 0.198, 0.11],
    [0.09, 0.173, 0.087],
    [0.1, 0.064, 0.112],
    [-0.004, 0.046, 0.092],
    [-0.099, 0.064, 0.11],
    [-0.091, 0.173, 0.086],
  ];
  const tip: Corner = [0, 0.1, 0.6];
  for (let k = 0; k < rear.length; k++) {
    const n = (k + 1) % rear.length,
      a = rear[k]!,
      b = rear[n]!,
      c = waist[n]!,
      d = waist[k]!;
    const outward: Corner = [a[0] + b[0], a[1] + b[1] - 0.243, 0.06];
    if (light) {
      // The luminous facets sit above the glass with a narrow dark seam between them.
      const lift = [0.0015, 0.004, 0.008][m.level]! / Math.hypot(...outward);
      const pane = (u: Corner, v: Corner, w: Corner, paint: number): void => {
        const inset = (p: Corner, q: Corner, r: Corner): Corner => [
          p[0] * 0.94 + (q[0] + r[0]) * 0.03 + outward[0] * lift,
          p[1] * 0.94 + (q[1] + r[1]) * 0.03 + outward[1] * lift,
          p[2] * 0.94 + (q[2] + r[2]) * 0.03 + outward[2] * lift,
        ];
        m.patch([inset(u, v, w), inset(v, w, u), inset(w, u, v)], paint, outward);
      };
      pane(a, c, d, k === 0 || k === 5 ? C.cyan : C.jade);
      pane(d, c, tip, k === 2 || k === 3 ? C.jade : C.cyan);
    } else {
      const face = parked ? C.glass : k === 2 || k === 3 ? C.glass : C.jade;
      m.patch([a, b, c], face, outward);
      m.patch([a, c, d], parked ? C.shadow : k === 1 || k === 4 ? C.jade : C.glass, outward);
      m.patch([d, c, tip], parked ? C.glass : k === 0 || k === 4 ? C.cyan : face, outward);
    }
  }
}

function backbone(m: Castings): void {
  const stem: Point[] = [
    [-0.305, -0.061],
    [-0.164, -0.096],
    [-0.096, -0.013],
    [-0.159, 0.031],
    [-0.179, 0.2],
    [-0.091, 0.28],
    [-0.17, 0.344],
    [-0.312, 0.3],
    [-0.257, 0.19],
    [-0.26, 0.042],
  ];
  m.casting("x", -0.148, 0.148, stem, C.blue, C.steel, 0.012, C.shell);
  if (m.level === 2) return;
  const rim: Point[] = [
    [-0.127, -0.007],
    [-0.075, 0.004],
    [-0.118, 0.027],
    [-0.142, 0.216],
    [-0.099, 0.243],
    [-0.015, 0.25],
    [-0.024, 0.272],
    [-0.129, 0.265],
    [-0.17, 0.228],
    [-0.149, 0.018],
  ];
  for (const side of [-1, 1]) {
    const at = 0.15 * side;
    m.casting("x", Math.min(at, at + side * 0.012), Math.max(at, at + side * 0.012), rim, C.copper, C.rust, 0.003);
  }
}

function fittings(m: Castings): void {
  // A split dorsal hatch follows the falling roof towards the cast nose.
  const roof = (z: number) => 0.526 - (z + 0.025) * (0.238 / 0.431);
  const topPatch = (outline: readonly Point[], offset: number, paint: number): void =>
    m.patch(
      outline.map(([x, z]) => [x, roof(z) + offset, z]),
      paint,
      [0, 1, 0.5],
    );
  topPatch(panel(-0.077, 0.0, 0.077, 0.333, 0.022), 0.001, C.steel);
  topPatch(panel(-0.068, 0.007, 0.068, 0.323, 0.019), 0.0018, C.shadow);
  topPatch(panel(-0.048, 0.016, 0.048, 0.277, 0.018), 0.0022, C.rubber);
  for (const side of [-1, 1]) {
    const x = side * 0.196;
    const aft: Point[] = [
      [-0.263, 0.317],
      [-0.213, 0.309],
      [-0.166, 0.352],
      [-0.168, 0.468],
      [-0.194, 0.474],
      [-0.26, 0.423],
    ];
    m.casting("x", Math.min(x, x + side * 0.007), Math.max(x, x + side * 0.007), aft, C.orange, C.rust, 0.003);
    m.chips("x", x + side * 0.008, aft, 0.0057, side + 19);
    const lower: Point[] = [
      [-0.201, -0.133],
      [-0.119, -0.159],
      [-0.086, -0.11],
      [-0.089, -0.024],
      [-0.192, -0.022],
    ];
    m.casting("x", Math.min(x, x + side * 0.011), Math.max(x, x + side * 0.011), lower, C.orange, C.rust, 0.004);
    m.chips("x", x + side * 0.012, lower, 0.005, side + 73);
    for (const [z, y] of [
      [-0.18, 0.36],
      [-0.195, 0.433],
      [-0.174, -0.05],
      [-0.119, -0.11],
    ]) {
      const at = side * 0.207;
      m.wheel(
        "x",
        z!,
        y!,
        [
          [Math.min(at, at + side * 0.001), 0.005, C.rust],
          [Math.max(at, at + side * 0.001), 0.005, C.steel],
        ],
        6,
        C.joint,
      );
    }
  }
  for (const z of [0.042, 0.074, 0.106, 0.138]) topPatch(panel(-0.044, z, 0.044, z + 0.006, 0.002), 0.0028, C.joint);
}

export function dockTekHead(m: Castings, light: boolean, parked: boolean): void {
  if (!light) {
    const saddles = m.level === 2 ? [0] : [-0.078, 0.078];
    for (const x of saddles) {
      m.casting("z", -0.108, 0.082, panel(x - 0.047, -0.41, x + 0.047, -0.1, 0.009), C.joint, C.steel, 0.005);
    }
  }
  m.bone = 1;
  const start = m.positions.length;
  if (light) crystal(m, false, true);
  else if (m.level === 2) {
    for (const profile of [crown, chin]) {
      const [a, b, c, d] = [profile[0]!, profile[2]!, profile[4]!, profile[6]!];
      m.loft(
        "z",
        [a, b, c, d].map(([z, w, lo, hi, material]) => [z, panel(-w, lo, w, hi, 0), material]),
        C.shadow,
        C.orange,
      );
    }
    m.casting(
      "x",
      -0.115,
      0.115,
      [
        [-0.266, -0.098],
        [-0.18, -0.06],
        [-0.184, 0.308],
        [-0.277, 0.3],
      ],
      C.shell,
      C.blue,
      0,
    );
  } else {
    jaw(m, crown);
    jaw(m, chin);
    backbone(m);
    if (m.level === 0) fittings(m);
  }
  if (!light) crystal(m, parked, false);
  for (let i = start + 1; i < m.positions.length; i += 3) {
    m.positions[i] = 0.1 + (m.positions[i]! - 0.1) * 1.27;
  }
}

/** The low cast plinth has splayed shoes and a bolted hatch on each open face. */
export function dockTekBase(m: Castings, top: number): void {
  const oct = (w: number, c: number) => panel(-w, -w, w, w, c);
  const rim = top - 0.22;
  if (m.level === 2)
    m.loft(
      "y",
      [
        [-0.9, oct(0.75, 0.16), C.shell],
        [rim, oct(0.53, 0.1), C.blue],
      ],
      C.blue,
    );
  else
    m.loft(
      "y",
      [
        [-0.92, oct(0.73, 0.16), C.joint],
        [-0.84, oct(0.76, 0.16), C.shell],
        [rim - 0.035, oct(0.53, 0.1), C.steel],
        [rim, oct(0.53, 0.1), C.blue],
      ],
      C.shell,
    );
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const shoe = (at: number, w: number, cut: number) => panel(-w, -w, w, w, cut).map(([x, z]): Point => [sx * at + x, sz * at + z]);
      if (m.level === 2) {
        m.loft(
          "y",
          [
            [-1, shoe(0.74, 0.24, 0), C.shadow],
            [-0.84, shoe(0.74, 0.24, 0), C.shell],
            [rim, shoe(0.45, 0.15, 0), C.blue],
          ],
          C.blue,
        );
        continue;
      }
      m.loft(
        "y",
        [
          [-1, shoe(0.75, 0.23, 0.05), C.joint],
          [-0.935, shoe(0.75, 0.25, 0.054), C.steel],
          [-0.82, shoe(0.73, 0.22, 0.044), C.shadow],
          [-0.78, shoe(0.71, 0.2, 0.044), C.orange],
          [-0.55, shoe(0.655, 0.18, 0.04), C.blue],
          [rim, shoe(0.45, 0.14, 0.031), C.steel],
        ],
        C.blue,
      );
    }
  if (m.level === 2) {
    m.wheel(
      "y",
      0,
      0,
      [
        [rim, 0.55, C.joint],
        [top, 0.46, C.steel],
      ],
      6,
      C.steel,
    );
    return;
  }
  m.wheel(
    "y",
    0,
    0,
    [
      [rim, 0.55, C.steel],
      [rim + 0.033, 0.56, C.shadow],
      [top - 0.123, 0.48, C.joint],
      [top - 0.082, 0.48, C.copper],
      [top - 0.069, 0.5, C.steel],
      [top - 0.027, 0.5, C.joint],
      [top, 0.46, C.steel],
    ],
    m.level === 0 ? 24 : 12,
    C.steel,
  );
  for (const side of [-1, 1])
    for (const front of [false, true]) {
      const point = (u: number, y: number, lift: number): Corner => {
        const d = side * (0.76 + ((0.53 - 0.76) * (y + 0.84)) / (rim + 0.805) + lift);
        return front ? [u, y, d] : [d, y, u];
      };
      const outside: Corner = front ? [0, 0.25, side] : [side, 0.25, 0];
      const face = (outline: readonly Point[], lift: number, colour: number) =>
        m.patch(
          outline.map(([u, y]) => point(u, y, lift)),
          colour,
          outside,
        );
      for (const s of [-1, 1]) {
        const chevron: Point[] = [
          [s * 0.24, -0.83],
          [s * 0.51, -0.83],
          [s * 0.47, -0.51],
          [s * 0.3, -0.51],
        ];
        face(chevron, 0.008, C.orange);
      }
      if (front) {
        for (let k = 0; k < 3; k++) face(panel(-0.18, -0.54 + k * 0.088, 0.18, -0.501 + k * 0.088, 0.009), 0.009, C.rubber);
        continue;
      }
      const plate = panel(-0.273, -0.705, 0.273, rim - 0.067, 0.057);
      face(plate, 0.012, C.joint);
      face(panel(-0.26, -0.692, 0.26, rim - 0.078, 0.049), 0.017, C.edge);
      face(panel(-0.247, -0.68, 0.247, rim - 0.088, 0.043), 0.02, C.blue);
      if (m.level === 0)
        for (const u of [-0.197, 0.197])
          for (const v of [-0.621, rim - 0.144]) {
            face(panel(u - 0.016, v - 0.022, u + 0.016, v + 0.022, 0.007), 0.024, C.shadow);
            face(panel(u - 0.009, v - 0.012, u + 0.009, v + 0.012, 0.005), 0.025, C.edge);
          }
    }
}
