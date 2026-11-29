import { TURRET_PARK } from "../../content/items/turrets.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { finishTurret } from "./turret-finish.ts";
import { DOCK as C, Castings, disc, panel, type Axis, type Point } from "./turret-castings.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

export const MOUNT_RANGE_MESH = "core:turret_range";

// Heads face +Z and pitch on bone one about the facet's trunnion.
type Family = "auto" | "heavy" | "tek";
interface Turret {
  family: Family;
  /** Height of the turntable over the yaw pivot, in metres. */
  slew: number;
  half: number;
  height: number;
  up: number;
  ahead: number;
}

const TURRETS: readonly Turret[] = [
  { family: "auto", slew: -0.337, half: 0.45, height: 0.45, up: 0.1, ahead: 0.55 },
  { family: "heavy", slew: -0.27, half: 0.6, height: 0.6, up: 0.15, ahead: 0.8 },
  { family: "tek", slew: -0.286, half: 0.5, height: 0.55, up: 0.1, ahead: 0.6 },
];

const radial = (m: Castings): number => [20, 10, 6][m.level]!;
const sidePlate = (
  m: Castings,
  side: number,
  x: number,
  thick: number,
  outline: readonly Point[],
  finish: number,
  edge: number,
  lip: number,
): void => {
  const inside = side * x,
    outside = side * (x + thick);
  m.casting("x", Math.min(inside, outside), Math.max(inside, outside), outline, finish, edge, lip);
};

function bolt(m: Castings, axis: Axis, u: number, v: number, at: number, r: number, direction = 1): void {
  if (m.level !== 0) return;
  const end = at + direction * r * 0.21;
  m.wheel(
    axis,
    u,
    v,
    [
      [Math.min(at, end), r, C.shadow], [Math.max(at, end), r, C.edge],
    ],
    6,
    C.steel,
  );
}

function base(m: Castings, h: Turret): void {
  const wide = h.family === "heavy",
    crown = wide ? 0.78 : 0.59,
    sides = radial(m);
  const bearingTop = (h.height + h.slew) / h.height;
  const shoulder = bearingTop - 0.23;
  if (m.level === 2) {
    m.loft(
      "y",
      [
        [-0.89, panel(-0.83, -0.76, 0.83, 0.76, 0.18), C.shell], [shoulder, panel(-crown, -0.72, crown, 0.72, 0.16), C.blue],
      ],
      C.blue,
    );
    for (const x of [-1, 1])
      for (const z of [-1, 1]) {
        const shoe = (at: number, w: number) => panel(x * at - w, z * at - w, x * at + w, z * at + w, 0);
        m.loft(
          "y",
          [
            [-1, shoe(0.73, 0.24), C.shadow], [-0.87, shoe(0.72, 0.23), C.blue], [-0.38, shoe(0.6, 0.18), C.blue],
          ],
          C.blue,
        );
      }
    m.wheel(
      "y",
      0,
      0,
      [
        [shoulder, crown * 0.86, C.joint], [bearingTop, crown * 0.69, C.steel],
      ],
      6,
      C.steel,
    );
    return;
  }
  const bottom = panel(-0.74, -0.73, 0.74, 0.73, 0.19);
  const top = panel(-crown, -0.73, crown, 0.73, 0.17);
  m.loft(
    "y",
    [
      [-0.91, bottom, C.joint], [-0.78, bottom, C.shell], [shoulder - 0.045, top, C.steel], [shoulder, top, C.blue],
    ],
    C.blue,
  );
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const shoe = (w: number, d: number, at: number): Point[] => panel(-w, -d, w, d, w * 0.22).map(([u, v]) => [x * at + u, z * at + v]);
      m.loft(
        "y",
        [
          [-1, shoe(0.25, 0.27, 0.72), C.joint], [-0.93, shoe(0.27, 0.27, 0.72), C.shadow], [-0.83, shoe(0.24, 0.25, 0.7), C.steel],
          [-0.8, shoe(0.23, 0.24, 0.7), C.blue], [shoulder - 0.12, shoe(0.19, 0.19, 0.55), C.shell],
        ],
        C.shell,
      );
      const badge = panel(-0.135, -0.8, 0.135, -0.59, 0.027).map(([u, v]): Point => [x * 0.72 + u, v]);
      const reach = z * 0.894;
      m.casting("z", Math.min(reach, reach + z * 0.01), Math.max(reach, reach + z * 0.01), badge, C.orange, C.rust, 0.015);
    }
  const sleeve = crown * 0.78;
  m.wheel(
    "y",
    0,
    0,
    [
      [shoulder, crown * 0.96, C.joint], [shoulder + 0.046, crown, C.steel], [shoulder + 0.075, crown * 0.96, C.shadow],
      [bearingTop - 0.094, sleeve, C.joint], [bearingTop - 0.044, sleeve, C.copper], [bearingTop - 0.025, sleeve * 0.91, C.steel],
      [bearingTop, sleeve * 0.91, C.steel],
    ],
    sides,
    C.steel,
  );
  for (const side of [-1, 1]) {
    const face = panel(-0.36, -0.77, 0.36, -0.26, 0.09);
    const at = 0.731 * side;
    m.casting("z", Math.min(at, at + side * 0.019), Math.max(at, at + side * 0.019), face, C.blue, C.steel, 0.022);
    for (const u of [-0.27, 0.27])
      for (const y of [-0.65, -0.38]) {
        if (m.level === 0) bolt(m, "z", u, y, at + side * 0.019, 0.035, side);
      }
    if (m.level === 0) {
      const sign = side * 0.752;
      for (let j = 0; j < 3; j++) {
        const x = -0.11 + 0.1 * j,
          y = -0.64;
        m.casting(
          "z",
          Math.min(sign, sign + side * 0.003),
          Math.max(sign, sign + side * 0.003),
          [
            [x, y], [x + 0.035, y], [x + 0.075, y + 0.12], [x + 0.04, y + 0.12],
          ],
          C.ivory,
          C.ivory,
          0,
        );
      }
      m.chips("z", at + side * 0.021, face, 0.012, 130 + side);
      for (let j = 0; j < 3; j++) {
        const v = -0.58 + j * 0.12,
          x = side * (wide ? 0.75 : 0.7);
        sidePlate(m, side, Math.abs(x), 0.034, panel(-0.24, v, 0.24, v + 0.055, 0.016), C.rubber, C.steel, 0.012);
      }
    }
  }
}

/** Ring geometry dips over the spindle so the outline carries weight above the lower pedestal. */
function bearing(m: Castings, radius: number, bottom: number): void {
  m.wheel(
    "y",
    0,
    0,
    [
      [bottom, radius * 0.85, C.steel], [bottom + 0.018, radius, C.joint], [bottom + 0.065, radius, C.steel],
      [bottom + 0.078, radius * 0.91, C.shell], [bottom + 0.094, radius * 0.84, C.shell],
    ],
    radial(m),
    C.blue,
  );
}

function workLamp(m: Castings, x: number, y: number, z: number, w: number, h: number, light: boolean): void {
  const face = panel(x - w, y - h, x + w, y + h, Math.min(h * 0.52, w * 0.25));
  if (light) m.casting("z", z, z + 0.0015, face, C.lamp, C.lamp, 0);
  else m.casting("z", z - 0.011, z - 0.001, face, C.glass, C.copper, 0.002);
}

function auto(m: Castings, h: Turret, light: boolean, parked: boolean): void {
  const t = h.up,
    z = h.ahead;
  if (light) {
    m.bone = 1;
    workLamp(m, 0, t - 0.086, z - 0.14, 0.057, 0.011, true);
    return;
  }
  bearing(m, 0.224, h.slew);
  const arm: Point[] = [
    [-0.155, -0.255], [0.099, -0.255], [0.092, -0.191], [-0.078, -0.076], [-0.17, 0.07], [-0.128, 0.183], [-0.075, 0.217], [-0.082, 0.259],
    [-0.215, 0.258], [-0.267, 0.199], [-0.267, -0.079], [-0.197, -0.203],
  ];
  for (const s of [-1, 1]) {
    sidePlate(m, s, 0.092, 0.061, arm, C.shell, C.steel, 0.012);
    if (m.level === 0) {
      const hose: Point[] = [
        [0.015, -0.219], [-0.047, -0.17], [-0.145, -0.04], [-0.176, 0.091], [-0.152, 0.157], [-0.142, 0.146], [-0.161, 0.09], [-0.13, -0.034],
        [-0.035, -0.156], [0.026, -0.208],
      ];
      sidePlate(m, s, 0.052, 0.012, hose, C.joint, C.steel, 0.002);
    }
    const cheek: Point[] = [
      [-0.227, 0.01], [-0.198, -0.055], [-0.159, -0.042], [-0.168, 0.153], [-0.197, 0.193], [-0.23, 0.174],
    ];
    sidePlate(m, s, 0.154, 0.006, cheek, C.blue, C.steel, 0.006);
    bolt(m, "x", -0.211, 0.151, s * 0.161, 0.011, s);
    bolt(m, "x", -0.204, 0.015, s * 0.161, 0.011, s);
  }
  m.bone = 1;
  const beam: Point[] = [
    [-0.232, t - 0.047], [-0.183, t - 0.095], [0.26, t - 0.066], [z, t - 0.048], [z, t + 0.046], [0.421, t + 0.082], [-0.121, t + 0.152],
    [-0.213, t + 0.125],
  ];
  m.casting("x", -0.111, 0.111, beam, C.shell, C.blue, 0.012);
  const enamel: Point[] = [
    [-0.125, t + 0.102], [0.399, t + 0.06], [0.491, t + 0.03], [0.454, t - 0.012], [0.015, t + 0.002], [-0.115, t + 0.018],
  ];
  for (const s of [-1, 1]) {
    sidePlate(m, s, 0.112, 0.007, enamel, C.orange, C.rust, 0.006);
    m.chips("x", s * 0.12, enamel, 0.006, 113 + s);
    m.wheel(
      "x",
      -0.112,
      t + 0.034,
      [
        [s * 0.121 - 0.009, 0.045, C.joint], [s * 0.121 + 0.009, 0.045, C.steel],
      ],
      radial(m),
      C.steel,
    );
  }
  if (m.level === 0) {
    const height = (v: number) => t + 0.152 - (v + 0.121) * (0.07 / 0.542) + 0.001;
    const roof: Point[] = [
      [-0.084, -0.084], [0.083, -0.084], [0.081, 0.363], [0.053, 0.39], [-0.058, 0.39], [-0.081, 0.299],
    ];
    m.patch(
      roof.map(([x, v]) => [x, height(v), v]),
      C.orange,
      [0, 1, 0.12],
    );
  }
  const opening = panel(-0.105, t - 0.045, 0.105, t + 0.042, 0.013);
  m.casting("z", z - 0.042, z, opening, C.joint, C.steel, 0.006);
  const glass = panel(-0.073, t - 0.032, 0.073, t + 0.026, 0.007);
  m.casting("z", z, z + 0.0007, glass, C.rubber, C.glass, 0.0002);
  if (parked) {
    m.casting("z", z + 0.0007, z + 0.0014, panel(-0.067, t - 0.018, 0.067, t + 0.022, 0.005), C.shell, C.joint, 0);
  } else {
    for (const x of [-0.034, 0.034]) {
      m.annulus(x, t - 0.001, z + 0.0014, 0.021, 0.014, C.steel, radial(m));
      m.wheel(
        "z",
        x,
        t - 0.001,
        [
          [z + 0.0008, 0.014, C.glass], [z + 0.0014, 0.009, C.glass],
        ],
        radial(m),
        C.glass,
      );
    }
  }
  workLamp(m, 0, t - 0.086, z - 0.14, 0.057, 0.011, false);
  const finder: Point[] = [
    [-0.113, t + 0.14], [0.004, t + 0.128], [-0.006, t + 0.188], [-0.073, t + 0.205], [-0.118, t + 0.18],
  ];
  m.casting("x", -0.072, 0.072, finder, C.shadow, C.steel, 0.007);
  for (const x of [-0.032, 0.032])
    m.wheel(
      "z",
      x,
      t + 0.159,
      [
        [0.002, 0.019, C.steel], [0.011, 0.018, C.glass],
      ],
      10,
      C.glass,
    );
}

/** The saddle rests on the slew bearing and cradles the carriage between the two shoulders. */
function heavySaddle(m: Castings): void {
  const foot = -0.202;
  const front: Point[] = m.level === 2
    ? [[-0.18, foot], [0.18, foot], [0.37, -0.095], [0.37, 0.185], [-0.37, 0.185], [-0.37, -0.095]]
    : [[-0.18, foot], [0.18, foot], [0.36, -0.101], [0.39, -0.065], [0.39, 0.165],
      [0.32, 0.208], [0.191, 0.18], [0.148, 0.082], [-0.148, 0.082], [-0.191, 0.18],
      [-0.32, 0.208], [-0.39, 0.165], [-0.39, -0.065], [-0.36, -0.101]];
  m.casting("z", -0.204, 0.175, front, C.shell, C.steel, 0.014);
  if (m.level !== 0) return;
  const cover = panel(-0.123, -0.139, 0.123, -0.032, 0.022);
  m.casting("z", 0.175, 0.183, cover, C.shadow, C.blue, 0.005);
  for (const x of [-0.092, 0.092]) bolt(m, "z", x, -0.083, 0.183, 0.008);
}

function heavy(m: Castings, h: Turret, light: boolean, parked: boolean): void {
  const t = h.up,
    z = h.ahead;
  if (light) {
    workLamp(m, 0.527, 0.144, 0.401, 0.086, 0.013, true);
    m.bone = 1;
    m.annulus(0, t, z + 0.0016, 0.027, 0.021, C.lamp, radial(m));
    return;
  }
  bearing(m, 0.375, h.slew);
  heavySaddle(m);
  const shoulder: Point[] = [
    [-0.351, -0.091], [-0.265, -0.17], [0.233, -0.153], [0.374, -0.068], [0.374, 0.21], [0.242, 0.335], [-0.228, 0.335], [-0.35, 0.209],
  ];
  for (const s of [-1, 1]) {
    sidePlate(m, s, 0.257, 0.534, shoulder, C.blue, C.steel, 0.034);
    const front = panel(s * 0.527 - 0.223, -0.066, s * 0.527 + 0.223, 0.199, 0.033);
    m.casting("z", 0.374, 0.385, front, C.vermilion, C.rust, 0.012);
    if (s === 1) {
      m.casting("z", 0.384, 0.398, panel(0.418, 0.12, 0.636, 0.168, 0.011), C.shadow, C.steel, 0.005);
      workLamp(m, 0.527, 0.144, 0.401, 0.086, 0.013, false);
    }
    const plating: Point[] = [
      [0.019, -0.064], [0.212, -0.073], [0.332, -0.004], [0.332, 0.186], [0.211, 0.287], [-0.034, 0.287], [-0.002, 0.14],
    ];
    sidePlate(m, s, 0.791, 0.012, plating, C.orange, C.rust, 0.01);
    m.chips("x", s * 0.804, plating, 0.007, 349 + s);
    m.chips("z", 0.386, front, 0.006, 230 + s);
    if (m.level === 0) {
      const at = s * 0.527;
      for (let j = 0; j < 3; j++) {
        const x = at - 0.094 + j * 0.032;
        m.patch(
          [
            [x, -0.038, 0.386], [x + 0.011, -0.038, 0.386], [x + 0.03, 0.005, 0.386], [x + 0.019, 0.005, 0.386],
          ],
          C.ivory,
          [0, 0, 1],
        );
      }
      const cap: Point[] = [
        [at - 0.097, 0.224], [at + 0.117, 0.224], [at + 0.135, 0.241], [at + 0.135, 0.262], [at - 0.08, 0.262],
      ];
      m.patch(
        cap.map(([x, y]) => [x, y, 0.375 - (y - 0.21) * (0.132 / 0.125)]),
        C.orange,
        [0, 1, 1],
      );
    }
    for (const x of [-0.191, 0.191]) for (const y of [-0.013, 0.167]) bolt(m, "z", s * 0.527 + x, y, 0.386, 0.009);
    if (m.level === 0)
      for (let i = 0; i < 4; i++) {
        const y = -0.014 + i * 0.041;
        sidePlate(m, s, 0.792, 0.01, panel(-0.29, y, -0.097, y + 0.021, 0.008), C.rubber, C.steel, 0.004);
      }
  }
  const bridge = panel(-0.383, 0.19, 0.383, 0.283, 0.037);
  m.casting("z", -0.223, 0.281, bridge, C.shell, C.steel, 0.015);
  if (m.level === 0) {
    const bar: Point[] = [
      [-0.198, 0.294], [-0.198, 0.364], [-0.174, 0.388], [-0.045, 0.388], [-0.025, 0.367], [-0.025, 0.295], [-0.043, 0.295], [-0.043, 0.355],
      [-0.055, 0.37], [-0.162, 0.37], [-0.178, 0.354], [-0.178, 0.294],
    ];
    for (const side of [-1, 1]) sidePlate(m, side, 0.364, 0.018, bar, C.steel, C.edge, 0.003);
    const hatch = panel(-0.155, -0.135, 0.155, 0.098, 0.042);
    m.casting("y", 0.281, 0.307, hatch, C.blue, C.steel, 0.01);
    for (const x of [-0.11, 0.11]) for (const v of [-0.08, 0.048]) bolt(m, "y", x, v, 0.308, 0.009);
  }
  m.bone = 1;
  const optic = panel(-0.172, t - 0.091, 0.172, t + 0.091, 0.048);
  m.loft(
    "z",
    [
      [-0.244, optic, C.joint], [0.07, optic, C.orange], [0.376, optic, C.blue],
      [0.425, panel(-0.123, t - 0.078, 0.123, t + 0.078, 0.03), C.shell],
      [z - 0.045, panel(-0.102, t - 0.057, 0.102, t + 0.057, 0.021), C.steel], [z, panel(-0.089, t - 0.05, 0.089, t + 0.05, 0.016), C.joint],
    ],
    C.shadow,
  );
  m.casting("z", z, z + 0.0007, panel(-0.063, t - 0.031, 0.063, t + 0.032, 0.009), C.rubber, C.steel, 0.0002);
  if (parked) m.casting("z", z + 0.0007, z + 0.0017, panel(-0.061, t - 0.024, 0.061, t + 0.024, 0.004), C.blue, C.joint, 0);
  else m.annulus(0, t, z + 0.0011, 0.027, 0.019, C.steel, radial(m));
  for (const s of [-1, 1]) {
    const cheek: Point[] = [
      [0.11, t - 0.04], [0.315, t - 0.042], [0.365, t + 0.008], [0.319, t + 0.059], [0.122, t + 0.06],
    ];
    sidePlate(m, s, 0.171, 0.009, cheek, C.orange, C.steel, 0.006);
  }
}
/** The Tek arch splits above its lens, with daylight through each side of the yoke. */
function tek(m: Castings, h: Turret, light: boolean, parked: boolean): void {
  const t = h.up,
    z = h.ahead;
  if (light) {
    m.bone = 1;
    m.annulus(0, t, z - 0.02, 0.158, 0.152, C.cyan, radial(m));
    m.annulus(0, t, z - 0.003, 0.05, 0.041, C.jade, radial(m));
    m.wheel(
      "z",
      0,
      t,
      [
        [z - 0.001, 0.027, C.jade], [z + 0.0005, 0.014, C.cyan],
      ],
      radial(m),
      C.cyan,
    );
    return;
  }
  bearing(m, 0.252, h.slew);
  const joint = panel(-0.156, -0.207, 0.156, 0.028, 0.043);
  m.casting("z", -0.117, 0.094, joint, C.joint, C.copper, 0.012);
  m.bone = 1;
  for (const s of [-1, 1]) {
    const cradle = (x: number, v: number, w: number, d: number): Point[] => panel(x - w, v - d, x + w, v + d, Math.min(w, d) * 0.4);
    const stages =
      s < 0
        ? [
            [-0.192, -0.118, 0.022, 0.084, 0.138], [-0.09, -0.207, 0.185, 0.1, 0.139], [0.132, -0.274, 0.426, 0.1, 0.129],
            [0.367, -0.229, 0.531, 0.101, 0.133], [0.584, -0.07, 0.596, 0.077, 0.115], [0.7, 0.113, 0.567, 0.018, 0.065],
          ]
        : [
            [-0.192, 0.119, -0.104, 0.09, 0.14], [-0.067, 0.212, -0.166, 0.088, 0.152], [0.18, 0.258, -0.128, 0.087, 0.136],
            [0.373, 0.25, -0.014, 0.077, 0.13], [0.536, 0.208, 0.168, 0.068, 0.116], [0.644, 0.146, 0.442, 0.018, 0.072],
          ];
    const section = (r: number[]): Point[] => cradle(r[1]!, r[2]!, r[3]!, r[4]!);
    m.loft(
      "y",
      stages.map((r, i) => [r[0]!, section(r), i === 0 ? C.joint : i === 1 ? C.orange : C.blue]),
      C.steel,
    );
    const rib = stages.slice(1).map((r, i) => {
      const side = r[1]! + s * (r[3]! - 0.008);
      const face = cradle(side, r[2]! + 0.01, Math.max(0.006, r[3]! * 0.2), r[4]! * 0.67);
      return [r[0]! + 0.001, face, i === 0 ? C.rust : C.shell] as const;
    });
    m.loft("y", rib, C.copper);
    if (m.level === 0) {
      const trim = stages
        .slice(2)
        .map((r, i) => [r[0]!, cradle(r[1]!, r[2]! + r[4]! - 0.004, r[3]! * 0.39, 0.009), i === 0 ? C.copper : C.steel] as const);
      m.loft("y", trim, C.edge);
    }
  }
  // The fork carries the rear of the lens with an opening below it.
  const strut: Point[] = [
    [-0.083, 0.29], [-0.015, 0.336], [0.201, 0.341], [0.413, 0.26], [0.446, 0.2], [0.405, 0.158], [0.372, 0.178], [0.327, 0.221],
    [0.198, 0.266], [0.06, 0.273], [-0.036, 0.251],
  ];
  for (const s of [-1, 1]) sidePlate(m, s, 0.087, 0.038, strut, C.joint, C.copper, 0.009);
  const aperture = radial(m);
  m.wheel(
    "z",
    0,
    t,
    [
      [0.285, 0.083, C.shadow], [0.327, 0.148, C.copper], [0.346, 0.172, C.joint], [0.383, 0.177, C.steel], [0.41, 0.167, C.joint],
      [z - 0.061, 0.178, C.blue], [z - 0.041, 0.184, C.copper], [z - 0.03, 0.184, C.joint], [z - 0.025, 0.173, C.steel],
    ],
    aperture,
    C.glass,
  );
  if (parked) {
    const shutter = disc(0, 0, 0.159, aperture);
    for (const s of [-1, 1]) {
      const leaf = shutter.filter(([, y]) => s * y > 0).map(([x, y]): Point => [x, t + y + s * 0.001]);
      m.casting("z", z - 0.026, z - 0.013, leaf, C.blue, C.steel, 0.004);
    }
    return;
  }
  // Facets turn between rings so the glass catches a narrow reflection as the lens pitches.
  const rings = [
    [0.166, -0.024, 0], [0.143, -0.019, 0.043], [0.069, -0.006, 0.116], [0.035, -0.002, 0.083], [0.014, 0, 0],
  ] as const;
  const facets = m.level === 0 ? 14 : 10;
  const at = (ring: number, k: number): readonly [number, number, number] => {
    const [r, depth, offset] = rings[ring]!,
      a = (k * 2 * Math.PI) / facets + offset;
    return [r * Math.cos(a), t + r * Math.sin(a), z + depth];
  };
  for (let ring = 0; ring + 1 < rings.length; ring++)
    for (let k = 0; k < facets; k++) {
      const a = at(ring, k),
        b = at(ring, k + 1),
        c = at(ring + 1, k + 1),
        d = at(ring + 1, k);
      const litSide = k === 2 || k === 3;
      const tint = ring === 0 || (ring === 2 && !litSide) ? C.glass : C.jade;
      m.patch([a, b, c], tint, [0, 0, 1]);
      m.patch([a, c, d], litSide && ring === 1 ? C.cyan : tint, [0, 0, 1]);
    }
  m.patch(
    disc(0, t, 0.014, facets).map(([x, y]) => [x, y, z]),
    C.cyan,
    [0, 0, 1],
  );
  if (m.level === 0)
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      bolt(m, "z", 0.169 * Math.cos(a), t + 0.169 * Math.sin(a), z - 0.024, 0.0038);
    }
}

/** Distant skins retain the opening and the working face where the small fittings disappear. */
function distant(m: Castings, h: Turret, parked: boolean): void {
  const R = h.family === "heavy" ? 0.36 : 0.22,
    t = h.up,
    z = h.ahead;
  m.wheel(
    "y",
    0,
    0,
    [
      [h.slew, R, C.joint], [h.slew + 0.08, R * 0.91, C.steel],
    ],
    6,
    C.steel,
  );
  if (h.family === "auto") {
    const arm: Point[] = [
      [-0.15, -0.26], [0.08, -0.26], [-0.155, 0.012], [-0.13, 0.21], [-0.23, 0.24], [-0.265, 0.16], [-0.254, -0.08],
    ];
    m.casting("x", -0.105, 0.105, arm, C.blue, C.steel, 0);
    m.bone = 1;
    const beam: Point[] = [
      [-0.22, t - 0.052], [0.38, t - 0.055], [z, t - 0.04], [z, t + 0.04], [0.41, t + 0.073], [-0.17, t + 0.142],
    ];
    m.casting("x", -0.108, 0.108, beam, C.orange, C.steel, 0, C.shell);
    m.casting("z", z, z + 0.0007, panel(-0.069, t - 0.03, 0.069, t + 0.028, 0), C.rubber, C.joint, 0);
    return;
  }
  if (h.family === "heavy") {
    heavySaddle(m);
    for (const s of [-1, 1]) {
      const pod: Point[] = [
        [-0.32, -0.103], [-0.23, -0.17], [0.25, -0.151], [0.37, -0.061], [0.37, 0.192], [0.2, 0.323], [-0.25, 0.323], [-0.33, 0.19],
      ];
      sidePlate(m, s, 0.26, 0.534, pod, C.orange, C.blue, 0);
    }
    m.casting("z", -0.2, 0.23, panel(-0.35, 0.185, 0.35, 0.285, 0), C.shell, C.steel, 0);
    m.bone = 1;
    const start = panel(-0.15, t - 0.085, 0.15, t + 0.085, 0);
    m.loft(
      "z",
      [
        [-0.2, start, C.joint], [0.32, start, C.shell], [z, panel(-0.088, t - 0.047, 0.088, t + 0.047, 0), C.steel],
      ],
      C.rubber,
    );
    return;
  }
  m.bone = 1;
  for (const s of [-1, 1]) {
    const strip = (x: number, v: number, w: number, d: number): Point[] => panel(x - w, v - d, x + w, v + d, 0);
    if (s < 0)
      m.loft(
        "y",
        [
          [-0.19, strip(-0.12, 0.02, 0.09, 0.14), C.rust], [-0.05, strip(-0.21, 0.22, 0.1, 0.14), C.blue],
          [0.31, strip(-0.25, 0.52, 0.1, 0.13), C.blue], [0.57, strip(-0.07, 0.59, 0.08, 0.12), C.blue],
          [0.7, strip(0.11, 0.56, 0.018, 0.068), C.steel],
        ],
        C.steel,
      );
    else
      m.loft(
        "y",
        [
          [-0.19, strip(0.12, -0.105, 0.09, 0.14), C.rust], [0.1, strip(0.24, -0.16, 0.09, 0.14), C.shell],
          [0.39, strip(0.25, 0.008, 0.08, 0.13), C.blue], [0.64, strip(0.15, 0.44, 0.018, 0.072), C.steel],
        ],
        C.steel,
      );
  }
  m.wheel(
    "z",
    0,
    t,
    [
      [0.3, 0.083, C.copper], [0.41, 0.177, C.joint], [z, 0.16, C.copper],
    ],
    6,
    parked ? C.shadow : C.jade,
  );
}

function headLod(h: Turret, level: number, parked: boolean, light: boolean): SourceLod {
  const m = new Castings(level);
  if (level === 2 && !light) distant(m, h, parked);
  else if (h.family === "auto") auto(m, h, light, parked);
  else if (h.family === "heavy") heavy(m, h, light, parked);
  else tek(m, h, light, parked);
  const lod = m.done();
  if (!parked) return lod;
  const { pitch: tilt, retract: slide } = TURRET_PARK[h.family];
  const c = Math.cos(tilt),
    s = Math.sin(tilt);
  for (let v = 0; v < lod.colors.length; v++) {
    if (lod.bones![v] !== 1) continue;
    const i = v * 3,
      y = lod.positions[i + 1]! - h.up,
      z = lod.positions[i + 2]!;
    lod.positions[i + 1] = h.up + y * c + z * s;
    lod.positions[i + 2] = z * c - y * s - slide;
  }
  return lod;
}

/** Placement draws the parked head and foot together in structure space. */
function preview(base: SourceLod, head: SourceLod, pivot: number): SourceLod {
  const offset = base.colors.length,
    count = offset + head.colors.length;
  const positions = new Float32Array(count * 3),
    colors = new Uint8Array(count),
    indices = new Uint32Array(base.indices.length + head.indices.length);
  positions.set(base.positions);
  positions.set(head.positions, offset * 3);
  for (let i = offset * 3 + 1; i < positions.length; i += 3) positions[i]! += pivot;
  colors.set(base.colors);
  colors.set(head.colors, offset);
  indices.set(base.indices);
  indices.set(
    head.indices.map((v) => v + offset),
    base.indices.length,
  );
  return { positions, colors, indices };
}

function family(h: Turret): SourceMesh[] {
  const id = `core:turret_${h.family}`,
    levels = [0, 1, 2];
  const feet = levels.map((level) => {
    const m = new Castings(level, [h.half, h.height, h.half]);
    base(m, h);
    return m.done();
  });
  const ready = levels.map((level) => headLod(h, level, false, false));
  const parked = levels.map((level) => headLod(h, level, true, false));
  return [
    finishTurret({ id: id + "_base", lods: feet }),
    finishTurret({ id: id + "_head", lods: ready }),
    finishTurret({ id: id + "_head_off", lods: parked }),
    { id: id + "_light", lods: levels.map((level) => headLod(h, level, false, true)) },
    { id: id + "/preview", lods: feet.map((foot, k) => preview(foot, parked[k]!, h.height)) },
  ];
}

/** The reach's wire: latitudes' sines, meridians, the half width of a line in radians, and a line's pieces round. */
const WIRE_LATITUDES = [-0.4, 0, 0.42, 0.77, 0.95];
const WIRE_MERIDIANS = 12;
const WIRE_HALF = 0.0045;
const WIRE_STEPS = 96;

/**
 * A turret's reach as a wire on a sphere of radius 1: rings of latitude, the one at the pivot's height twice as wide,
 * and meridians that stop short of the top. Each line is a narrow band on the sphere, both ways round, so it is light
 * drawn from within and without and never a filled tint.
 */
function wireSphere(color: number): SourceLod {
  const positions: number[] = [], indices: number[] = [];
  const at = (lat: number, lon: number): number => {
    positions.push(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
    return positions.length / 3 - 1;
  };
  const band = (a0: number, a1: number, b0: number, b1: number): void => {
    indices.push(a0, b0, a1, a1, b0, b1, a0, a1, b0, a1, b1, b0);
  };
  for (const sine of WIRE_LATITUDES) {
    const lat = Math.asin(sine), half = sine === 0 ? 2 * WIRE_HALF : WIRE_HALF;
    let lo = -1, hi = -1;
    for (let k = 0; k <= WIRE_STEPS; k++) {
      const lon = (2 * Math.PI * k) / WIRE_STEPS, l = at(lat - half, lon), h = at(lat + half, lon);
      if (k > 0) band(lo, l, hi, h);
      [lo, hi] = [l, h];
    }
  }
  const from = Math.asin(WIRE_LATITUDES[0]!), to = Math.asin(0.97), steps = WIRE_STEPS / 4;
  for (let m = 0; m < WIRE_MERIDIANS; m++) {
    const lon = (2 * Math.PI * m) / WIRE_MERIDIANS;
    let left = -1, right = -1;
    for (let k = 0; k <= steps; k++) {
      const lat = from + ((to - from) * k) / steps, half = WIRE_HALF / Math.cos(lat), l = at(lat, lon - half), r = at(lat, lon + half);
      if (k > 0) band(left, l, right, r);
      [left, right] = [l, r];
    }
  }
  const count = positions.length / 3;
  return { positions: Float32Array.from(positions), colors: new Uint8Array(count).fill(color), indices: Uint32Array.from(indices), bones: new Uint8Array(count) };
}

export function turretMeshes(): SourceMesh[] {
  return [...TURRETS.flatMap(family), { id: MOUNT_RANGE_MESH, lods: [wireSphere(nearestColour(defaultPalette(), 190, 245, 255))] }];
}
