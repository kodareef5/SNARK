// Armoured Transit borrows its canted glazing, belt mouldings and enamel from rail cars.
import { TURRET_PARK } from "../../content/items/turrets.ts";
import type { Vec } from "./pieces/kit.ts";
import { Castings, panel, type Axis, type Point } from "./turret-castings.ts";
import { finishTransit, TRANSIT as C } from "./turret-transit-finish.ts";
import { parkTurretHead, turretPreview } from "./turret-pose.ts";
import type { SourceLod, SourceMesh } from "./write.ts";
export { transitMaterial, transitTextures } from "./turret-transit-finish.ts";

type Tier = keyof typeof TURRET_PARK;
const dimensions = {
  auto: { half: 0.45, up: 0.1, bearing: -0.674 },
  heavy: { half: 0.6, up: 0.15, bearing: -0.775 },
  tek: { half: 0.55, up: 0.1, bearing: -0.873 },
} as const;
const centred = (x: number, z: number, cut: number): Point[] => panel(-x, -z, x, z, cut);
const radial = (m: Castings): number => [24, 12, 8][m.level]!;
const raised = (shape: readonly Point[], at: number, side: number): Vec[] => shape.map(([z, y]) => [at * side, y, z]);

function strip(m: Castings, axis: Axis, at: number, corners: readonly Point[], paint: number, side = 1): void {
  const section: Vec[] = corners.map(([u, v]) => (axis === "x" ? [at, v, u] : axis === "y" ? [u, at, v] : [u, v, at]));
  m.patch(section, paint, axis === "x" ? [side, 0, 0] : axis === "y" ? [0, side, 0] : [0, 0, side]);
}

function bolt(m: Castings, axis: Axis, u: number, v: number, at: number, size: number, side = 1): void {
  if (m.level !== 0) return;
  const outer = at + side * size * 0.19;
  m.wheel(
    axis,
    u,
    v,
    [
      [Math.min(at, outer), size, C.black],
      [Math.max(at, outer), size, C.black],
    ],
    8,
    C.darkMetal,
  );
  const slot = panel(u - size * 0.59, v - size * 0.095, u + size * 0.59, v + size * 0.095, 0);
  strip(m, axis, outer + side * 0.0003, slot, C.felt, side);
}

function autoFoot(m: Castings): void {
  const lo = -0.45,
    top = 0.45 + dimensions.auto.bearing;
  const rim = centred(0.354, 0.361, 0.105),
    body = centred(0.331, 0.344, 0.098),
    cap = centred(0.286, 0.291, 0.087);
  if (m.level === 2) {
    m.loft(
      "y",
      [
        [lo, rim, C.black],
        [lo + 0.045, rim, C.champagne],
        [lo + 0.063, body, C.oxblood],
        [top - 0.026, cap, C.lacquer],
      ],
      C.lacquer,
    );
  } else {
    m.loft(
      "y",
      [
        [lo, rim, C.felt],
        [lo + 0.018, rim, C.champagne],
        [lo + 0.07, body, C.bronze],
        [lo + 0.075, body, C.black],
        [top - 0.048, cap, C.crest],
        [top - 0.036, cap, C.oxblood],
      ],
      C.lacquer,
    );
    for (const side of [-1, 1]) {
      const z = side * 0.355;
      for (const x of [-0.176, 0, 0.176]) bolt(m, "z", x, lo + 0.035, z, 0.009, side);
    }
  }
  m.wheel(
    "y",
    0,
    0,
    [
      [top - 0.05, 0.21, C.black],
      [top, 0.195, C.darkMetal],
    ],
    radial(m),
    C.darkMetal,
  );
}

function heavyFoot(m: Castings): void {
  const lo = -0.6,
    top = 0.6 + dimensions.heavy.bearing;
  const plinth = centred(1.074, 0.593, 0.207),
    edge = centred(1.083, 0.601, 0.212);
  if (m.level === 2) {
    m.loft(
      "y",
      [
        [lo, plinth, C.bronze],
        [lo + 0.06, plinth, C.black],
        [top - 0.024, plinth, C.black],
      ],
      C.basalt,
    );
  } else {
    m.loft(
      "y",
      [
        [lo, plinth, C.felt],
        [lo + 0.015, edge, C.champagne],
        [lo + 0.079, edge, C.darkMetal],
        [lo + 0.093, plinth, C.black],
        [top - 0.06, plinth, C.basalt],
        [top - 0.037, centred(1.051, 0.575, 0.202), C.black],
      ],
      C.black,
    );
    for (const side of [-1, 1]) {
      for (const x of [-0.803, 0.803]) {
        const flange = panel(x - 0.052, lo + 0.008, x + 0.052, top - 0.047, 0.013);
        const z = side * 0.603;
        m.casting("z", Math.min(z, z - side * 0.014), Math.max(z, z - side * 0.014), flange, C.basalt, C.pewter, 0.007, C.black);
        for (const y of [lo + 0.061, top - 0.103]) bolt(m, "z", x, y, z, 0.017, side);
      }
      if (m.level === 0) {
        const labelZ = side * 0.595;
        strip(m, "z", labelZ, panel(-0.36, lo + 0.187, -0.28, lo + 0.213, 0), C.darkMetal, side);
        for (const x of [-0.348, -0.329, -0.31])
          strip(m, "z", labelZ + side * 0.0005, panel(x, lo + 0.195, x + 0.009, lo + 0.204, 0), C.stencil, side);
      }
    }
  }
  m.wheel(
    "y",
    0,
    0,
    [
      [top - 0.061, 0.49, C.black],
      [top, 0.474, C.darkMetal],
    ],
    radial(m),
    C.darkMetal,
  );
}

function tekFoot(m: Castings): void {
  const lo = -0.55,
    top = 0.55 + dimensions.tek.bearing;
  const n = radial(m);
  if (m.level === 2) {
    m.wheel(
      "y",
      0,
      0,
      [
        [lo, 0.653, C.bronze],
        [lo + 0.044, 0.648, C.black],
        [top - 0.036, 0.58, C.black],
        [top, 0.49, C.darkMetal],
      ],
      n,
      C.black,
    );
  } else {
    m.wheel(
      "y",
      0,
      0,
      [
        [lo, 0.65, C.felt],
        [lo + 0.016, 0.664, C.champagne],
        [lo + 0.055, 0.652, C.bronze],
        [lo + 0.063, 0.641, C.black],
        [top - 0.056, 0.584, C.darkMetal],
        [top - 0.05, 0.575, C.champagne],
        [top - 0.033, 0.564, C.felt],
        [top, 0.512, C.darkMetal],
      ],
      n,
      C.black,
    );
    if (m.level === 0)
      for (let i = 0; i < 12; i++) {
        const angle = ((i + 0.5) * Math.PI) / 6;
        bolt(m, "y", 0.536 * Math.sin(angle), 0.536 * Math.cos(angle), top - 0.026, 0.009);
      }
  }
}

function coachBody(m: Castings): void {
  const stations: readonly (readonly [number, number, number, number, number, number, number])[] = [
    [-0.55, 0.261, 0.014, 0.095, 0.166, 0.214, 0.248],
    [-0.36, 0.346, -0.052, 0.069, 0.12, 0.204, 0.287],
    [0.088, 0.346, -0.052, 0.069, 0.115, 0.203, 0.253],
    [0.304, 0.29, -0.033, 0.058, 0.092, 0.155, 0.214],
    [0.541, 0.209, 0.018, 0.044, 0.061, 0.141, 0.18],
  ];
  const coats = [C.black, C.oxblood, C.black, C.champagne, C.lacquer, C.crest, C.lacquer, C.crest, C.lacquer, C.champagne, C.black, C.oxblood];
  const dirs: Vec[] = [
    [0, -1, 0],
    [1, -1, 0],
    [1, 0, 0],
    [1, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [-1, 1, 0],
    [-1, 0, 0],
    [-1, 0, 0],
    [-1, 0, 0],
    [-1, -1, 0],
  ];
  const rings = stations.map(([z, w, bottom, belt, topBelt, shoulder, top]) => {
    const profile: Point[] = [
      [-w * 0.71, bottom],
      [w * 0.71, bottom],
      [w, bottom + 0.037],
      [w, belt],
      [w, topBelt],
      [w, shoulder],
      [w * 0.71, top],
      [-w * 0.71, top],
      [-w, shoulder],
      [-w, topBelt],
      [-w, belt],
      [-w, bottom + 0.037],
    ];
    return profile.map(([x, y]): Vec => [x, y, z]);
  });
  for (let k = 1; k < rings.length; k++)
    for (let i = 0; i < coats.length; i++) {
      const j = (i + 1) % coats.length,
        a = rings[k - 1]!,
        b = rings[k]!;
      m.patch([a[i]!, a[j]!, b[j]!, b[i]!], coats[i]!, dirs[i]!);
    }
  m.patch(rings[0]!, C.oxblood, [0, 0, -1]);
  m.patch(rings.at(-1)!, C.oxblood, [0, 0, 1]);
}

function auto(m: Castings, off: boolean, light: boolean): void {
  const far = m.level === 2;
  if (!light) {
    const tube: Point[] = [
      [-0.191, -0.67],
      [0.146, -0.67],
      [-0.014, -0.101],
      [0.072, 0.087],
      [-0.308, 0.128],
      [-0.327, -0.054],
    ];
    m.casting("x", -0.104, 0.104, tube, C.oxblood, C.darkMetal, far ? 0 : 0.022, C.black);
    if (!far) {
      for (const side of [-1, 1]) {
        const inlay: Point[] = [
          [-0.163, -0.62],
          [0.091, -0.62],
          [-0.058, -0.12],
          [-0.083, -0.081],
          [-0.261, -0.081],
        ];
        m.patch(raised(inlay, 0.1045, side), C.lacquer, [side, 0, 0]);
        m.patch(
          raised(
            [
              [-0.169, -0.614],
              [-0.15, -0.614],
              [-0.249, -0.109],
              [-0.266, -0.112],
            ],
            0.105,
            side,
          ),
          C.bronze,
          [side, 0, 0],
        );
      }
    }
    m.wheel(
      "y",
      0,
      0,
      [
        [dimensions.auto.bearing, 0.181, C.black],
        [-0.64, 0.165, C.darkMetal],
      ],
      far ? 6 : radial(m),
      C.oxblood,
    );
  }
  m.bone = 1;
  const y = 0.1,
    z = 0.55;
  if (light) {
    strip(m, "z", z + 0.001, panel(-0.014, y - 0.018, 0.008, y - 0.014, 0), C.amber);
    strip(m, "z", 0.3555, panel(-0.089, -0.067, 0.089, -0.054, far ? 0 : 0.005), C.lamp);
    if (!far) {
      for (const s of [-1, 1])
        m.patch(
          raised(
            [
              [-0.259, 0.117],
              [0.032, 0.117],
              [0.022, 0.123],
              [-0.25, 0.123],
            ],
            0.35,
            s,
          ),
          C.amber,
          [s, 0, 0],
        );
      strip(m, "y", -0.053, panel(-0.084, -0.055, 0.084, 0.045, 0), C.lamp, -1);
    }
    return;
  }
  if (far) {
    const nose = panel(-0.209, 0.018, 0.209, 0.18, 0);
    const waist = panel(-0.346, -0.052, 0.346, 0.265, 0);
    m.loft(
      "z",
      [
        [-0.55, panel(-0.262, 0.012, 0.262, 0.24, 0), C.oxblood],
        [-0.36, waist, C.lacquer],
        [0.088, waist, C.lacquer],
        [z - 0.009, nose, C.crest],
      ],
      C.oxblood,
    );
  } else coachBody(m);
  const face = panel(-0.173, 0.042, 0.173, 0.159, far ? 0 : 0.019);
  m.casting("z", z - 0.01, z - 0.003, face, C.black, C.bronze, far ? 0 : 0.008);
  m.wheel(
    "z",
    0,
    y,
    [
      [z - 0.003, 0.046, C.darkMetal],
      [z, 0.042, C.bronze],
    ],
    far ? 6 : 16,
    off ? C.black : C.amberGlass,
  );
  m.casting("z", 0.272, 0.355, panel(-0.109, -0.074, 0.109, -0.02, far ? 0 : 0.012), off ? C.black : C.amberGlass, C.darkMetal, far ? 0 : 0.006);
  if (!far && !off) m.annulus(0, y, z + 0.0005, 0.026, 0.021, C.darkMetal, 20);
  if (far) return;
  for (const s of [-1, 1]) {
    const pocket: Point[] = [
      [-0.344, 0.104],
      [0.029, 0.104],
      [0.133, 0.184],
      [0.101, 0.211],
      [-0.235, 0.227],
    ];
    m.casting("x", Math.min(s * 0.331, s * 0.348), Math.max(s * 0.331, s * 0.348), pocket, C.bronze, C.darkMetal, 0.005, C.black);
    const optic: Point[] = [
      [-0.302, 0.114],
      [0.026, 0.114],
      [0.119, 0.183],
      [0.094, 0.199],
      [-0.228, 0.214],
    ];
    m.patch(raised(optic, 0.3486, s), off ? C.basalt : C.amberGlass, [s, 0, 0]);
    if (m.level === 0) {
      m.patch(
        raised(
          [
            [-0.27, 0.12],
            [-0.23, 0.12],
            [-0.172, 0.207],
            [-0.19, 0.208],
          ],
          0.349,
          s,
        ),
        off ? C.darkMetal : C.bronze,
        [s, 0, 0],
      );
      m.chips("x", s * 0.349, pocket, 0.009, 2727, C.pewter);
      for (const zz of [-0.279, -0.2]) bolt(m, "x", zz, 0.083, s * 0.346, 0.006, s);
    }
  }
  if (m.level === 0) {
    for (const s of [-1, 1]) {
      m.patch(
        [
          [s * 0.214, 0.281, -0.28],
          [s * 0.196, 0.281, -0.28],
          [s * 0.195, 0.255, 0.068],
          [s * 0.21, 0.255, 0.068],
        ],
        C.oxblood,
        [0, 1, 0],
      );
      for (const zz of [-0.265, -0.241, -0.217]) {
        const roof = 0.287 - ((zz + 0.36) * 0.034) / 0.448 + 0.0009;
        strip(m, "y", roof, panel(Math.min(s * 0.136, s * 0.092), zz, Math.max(s * 0.136, s * 0.092), zz + 0.009, 0), C.darkMetal);
      }
    }
    m.annulus(0, y, z + 0.0003, 0.04, 0.035, C.bronze, 16);
    if (off) strip(m, "z", z + 0.0007, panel(-0.031, 0.097, 0.031, 0.103, 0), C.darkMetal);
  }
}

function heavy(m: Castings, off: boolean, light: boolean): void {
  const far = m.level === 2,
    y = 0.15,
    z = 0.8;
  if (!light) {
    m.wheel(
      "y",
      0,
      0,
      [
        [dimensions.heavy.bearing, 0.438, C.black],
        [-0.7, 0.444, C.darkMetal],
      ],
      far ? 5 : radial(m),
      C.darkMetal,
    );
    const belly = centred(1.035, 0.55, far ? 0 : 0.164);
    m.loft(
      "y",
      [
        [dimensions.heavy.bearing + 0.005, belly, C.basalt],
        [-0.66, centred(1.143, 0.562, far ? 0 : 0.18), C.black],
        [-0.147, centred(0.92, 0.51, far ? 0 : 0.18), C.black],
      ],
      C.black,
    );
    for (const side of [-1, 1]) {
      const sideWall: Point[] = [
        [-0.64, -0.484],
        [-0.5, -0.641],
        [0.48, -0.641],
        [0.608, -0.561],
        [0.608, -0.343],
        [0.387, 0.094],
        [0.224, 0.203],
        [-0.452, 0.203],
        [-0.601, 0.081],
      ];
      const outer = Math.max(side * 0.516, side * 1.197),
        inner = Math.min(side * 0.516, side * 1.197);
      const profile = far ? sideWall.filter((_, i) => i !== 1 && i !== 6) : sideWall;
      m.casting("x", inner, outer, profile, C.oxblood, C.darkMetal, far ? 0 : 0.048, C.black);
      if (!far) {
        const skirt: Point[] = [
          [-0.552, -0.452],
          [-0.417, -0.563],
          [0.466, -0.563],
          [0.52, -0.506],
          [0.52, -0.331],
          [0.33, 0.037],
          [-0.436, 0.037],
          [-0.552, -0.051],
        ];
        m.casting("x", Math.min(side * 1.193, side * 1.209), Math.max(side * 1.193, side * 1.209), skirt, C.lacquer, C.oxblood, 0.014);
        const edge: Point[] = [
          [-0.569, 0.065],
          [0.322, 0.068],
          [0.56, -0.331],
          [0.56, -0.528],
          [0.488, -0.587],
          [0.554, -0.581],
          [0.587, -0.549],
          [0.587, -0.323],
          [0.352, 0.11],
          [-0.542, 0.108],
        ];
        m.casting("x", Math.min(side * 1.188, side * 1.2), Math.max(side * 1.188, side * 1.2), edge, C.champagne, C.bronze, 0.007);
        const x = (u: number) => side * u;
        const shoulderRibbon = (a: number, b: number, coat: number): void => {
          m.patch(
            [
              [x(a), -0.516, 0.609],
              [x(b), -0.516, 0.609],
              [x(b), -0.342, 0.609],
              [x(a), -0.342, 0.609],
            ],
            coat,
            [0, 0, 1],
          );
          m.patch(
            [
              [x(a), -0.342, 0.609],
              [x(b), -0.342, 0.609],
              [x(b), 0.093, 0.389],
              [x(a), 0.093, 0.389],
            ],
            coat,
            [0, 1, 1],
          );
          m.patch(
            [
              [x(a), 0.093, 0.389],
              [x(b), 0.093, 0.389],
              [x(b), 0.204, 0.224],
              [x(a), 0.204, 0.224],
            ],
            coat,
            [0, 1, 1],
          );
          m.patch(
            [
              [x(a), 0.204, 0.224],
              [x(b), 0.204, 0.224],
              [x(b), 0.204, -0.445],
              [x(a), 0.204, -0.445],
            ],
            coat,
            [0, 1, 0],
          );
        };
        shoulderRibbon(1.044, 1.122, C.champagne);
        shoulderRibbon(1.128, 1.144, C.bronze);
        if (m.level === 0) {
          m.chips("x", side * 1.2094, skirt, 0.015, 372, C.pewter);
          for (const q of [
            [-0.433, -0.506],
            [0.432, -0.506],
            [-0.431, -0.025],
          ])
            bolt(m, "x", q[0]!, q[1]!, side * 1.209, 0.013, side);
          for (const zz of [-0.346, -0.299, -0.252, -0.205, -0.158])
            strip(m, "y", 0.2049, panel(Math.min(x(0.656), x(0.874)), zz, Math.max(x(0.656), x(0.874)), zz + 0.011, 0.004), C.felt);
          const plaque = panel(-0.316, -0.363, -0.082, -0.315, 0.005);
          m.patch(raised(plaque, 1.21, side), C.oxblood, [side, 0, 0]);
          for (const zz of [-0.286, -0.26, -0.248]) m.patch(raised(panel(zz, -0.349, zz + 0.006, -0.331, 0), 1.2105, side), C.stencil, [side, 0, 0]);
        }
      }
    }
  }
  m.bone = 1;
  if (light) {
    strip(m, "z", z + 0.0008, panel(-0.402, y - 0.016, 0.402, y - 0.01, 0.002), C.amber);
    if (!far) strip(m, "z", z + 0.0009, panel(0.241, y - 0.014, 0.358, y - 0.008, 0.002), C.lamp);
    return;
  }
  const rear = panel(-0.555, -0.19, 0.555, 0.373, far ? 0 : 0.093);
  const roof = panel(-0.666, -0.153, 0.666, 0.39, far ? 0 : 0.104);
  const nose = panel(-0.557, 0.004, 0.557, 0.263, far ? 0 : 0.04);
  m.loft(
    "z",
    [
      [-0.581, rear, C.lacquer],
      [-0.308, roof, C.crest],
      [0.164, roof, C.lacquer],
      [z - 0.011, nose, C.lacquer],
    ],
    C.oxblood,
  );
  const front = panel(-0.491, 0.06, 0.491, 0.218, far ? 0 : 0.018);
  m.casting("z", z - 0.012, z - 0.004, front, C.black, C.bronze, far ? 0 : 0.008, C.darkMetal);
  const glass = panel(-0.424, 0.096, 0.424, 0.196, far ? 0 : 0.012);
  m.casting("z", z - 0.004, z, glass, off ? C.basalt : C.amberGlass, C.darkMetal, far ? 0 : 0.009);
  if (far) {
    m.bone = 0;
    strip(m, "z", 0.565, panel(-0.509, -0.612, 0.509, -0.179, 0), C.oxblood);
    return;
  }
  if (!off) {
    strip(m, "z", z + 0.0003, panel(-0.394, 0.112, 0.394, 0.187, 0.007), C.felt);
    strip(m, "z", z + 0.0005, panel(-0.338, 0.131, 0.338, 0.156, 0.006), C.amberGlass);
  }
  m.bone = 0;
  const bumper = panel(-0.513, -0.613, 0.513, -0.176, 0.062);
  const lip = panel(-0.466, -0.568, 0.466, -0.274, 0.036);
  m.loft(
    "z",
    [
      [0.335, bumper, C.black],
      [0.533, bumper, C.oxblood],
      [0.633, lip, C.lacquer],
    ],
    C.oxblood,
  );
  strip(m, "z", 0.6336, panel(-0.411, -0.464, 0.411, -0.303, 0.023), C.black);
  if (m.level === 0) {
    const sill = panel(-0.412, -0.543, 0.412, -0.513, 0.008);
    strip(m, "z", 0.6337, sill, C.lacquer);
    for (const x of [-0.434, 0.434]) bolt(m, "z", x, -0.505, 0.633, 0.01);
  }
  m.bone = 1;
  const backCap = panel(-0.487, 0.295, 0.487, 0.431, 0.037);
  const crest = panel(-0.51, 0.32, 0.51, 0.503, 0.046);
  const capNose = panel(-0.461, 0.301, 0.461, 0.37, 0.025);
  m.loft(
    "z",
    [
      [-0.502, backCap, C.oxblood],
      [-0.302, crest, C.lacquer],
      [0.086, crest, C.crest],
      [0.354, capNose, C.lacquer],
    ],
    C.oxblood,
  );
  const roofWindow = panel(-0.306, -0.226, 0.306, 0.026, 0.023);
  strip(m, "y", 0.5035, roofWindow, C.oxblood);
  strip(m, "y", 0.5039, panel(-0.273, -0.207, 0.273, 0.013, 0.015), C.black);
  m.patch(
    [
      [-0.467, 0.349, 0.369],
      [0.467, 0.349, 0.369],
      [0.467, 0.342, 0.404],
      [-0.467, 0.342, 0.404],
    ],
    C.oxblood,
    [0, 1, 1],
  );
  m.patch(
    [
      [-0.461, 0.282, 0.703],
      [0.461, 0.282, 0.703],
      [0.461, 0.276, 0.732],
      [-0.461, 0.276, 0.732],
    ],
    C.crest,
    [0, 1, 1],
  );
  for (const s of [-1, 1]) {
    const x0 = s * 0.458,
      x1 = s * 0.489;
    m.patch(
      [
        [x0, 0.391, -0.272],
        [x1, 0.391, -0.272],
        [x1, 0.391, 0.162],
        [x0, 0.391, 0.162],
      ],
      C.oxblood,
      [0, 1, 0],
    );
    m.patch(
      [
        [x0, 0.3908, 0.163],
        [x1, 0.3908, 0.163],
        [x1, 0.277, 0.721],
        [x0, 0.277, 0.721],
      ],
      C.crest,
      [0, 1, 1],
    );
  }
  if (m.level === 0) {
    for (const x of [-0.466, 0.466]) for (const yy of [0.079, 0.201]) bolt(m, "z", x, yy, z - 0.003, 0.008);
    m.chips("z", z - 0.0103, nose, 0.009, 519, C.bronze);
    for (const yy of [0.089, 0.136, 0.174])
      for (const side of [-1, 1]) {
        const x = side * 0.456;
        strip(m, "z", z - 0.0035, panel(x - 0.012, yy, x + 0.012, yy + 0.004, 0), C.darkMetal);
      }
    if (off) for (const yy of [0.122, 0.153]) strip(m, "z", z + 0.0005, panel(-0.388, yy, 0.388, yy + 0.006, 0), C.darkMetal);
  }
}

// Each section gives height, inner and outer radius, and the back and face of one horn.
const horn: readonly (readonly [number, number, number, number, number])[] = [
  [-0.862, 0.239, 0.483, -0.194, 0.226],
  [-0.775, 0.239, 0.494, -0.186, 0.239],
  [-0.662, 0.232, 0.508, -0.159, 0.257],
  [-0.566, 0.259, 0.548, -0.135, 0.279],
  [-0.479, 0.324, 0.622, -0.11, 0.301],
  [-0.374, 0.446, 0.726, -0.086, 0.329],
  [-0.276, 0.515, 0.805, -0.061, 0.344],
  [-0.166, 0.522, 0.802, -0.039, 0.352],
  [0.062, 0.504, 0.766, -0.006, 0.352],
  [0.282, 0.474, 0.701, 0.008, 0.327],
  [0.465, 0.389, 0.607, 0.033, 0.295],
  [0.593, 0.306, 0.499, 0.053, 0.256],
  [0.7, 0.258, 0.38, 0.07, 0.223],
  [0.757, 0.235, 0.275, 0.087, 0.205],
];

function prong(m: Castings, side: number): void {
  const sections = horn.filter((_, i) => m.level === 0 || (m.level === 1 ? [0, 2, 4, 6, 7, 9, 11, 13] : [0, 3, 6, 9, 13]).includes(i));
  const chamfer = m.level < 2;
  const rings = sections.map(([y, inside, outside, back, front]) => {
    const width = outside - inside,
      depth = front - back;
    const bevel = Math.min(width * 0.14, 0.027),
      sweep = Math.min(width * 0.66, depth * 0.51);
    const profile: Point[] = chamfer
      ? [
          [inside - sweep * 0.58, back + bevel],
          [inside - sweep * 0.58 + bevel, back],
          [outside - sweep * 0.46, back],
          [outside - sweep * 0.16, back + depth * 0.27],
          [outside + width * 0.025, back + depth * 0.76],
          [outside - bevel, front],
          [inside + sweep * 0.42 + bevel, front],
          [inside + sweep * 0.42, front - bevel],
        ]
      : [
          [inside - sweep * 0.58, back],
          [outside - sweep * 0.46, back],
          [outside, front],
          [inside + sweep * 0.42, front],
        ];
    return profile.map(([x, z]): Vec => [side * x, y, z]);
  });
  const faces = chamfer
    ? [C.darkMetal, C.oxblood, C.crest, C.lacquer, C.crest, C.lacquer, C.champagne, C.black]
    : [C.oxblood, C.lacquer, C.lacquer, C.black];
  const dirs: Vec[] = chamfer
    ? [
        [-side, 0, -1],
        [0, 0, -1],
        [side, 0, -1],
        [side, 0, 0],
        [side, 0, 1],
        [0, 0, 1],
        [-side, 0, 1],
        [-side, 0, 0],
      ]
    : [
        [0, 0, -1],
        [side, 0, 0],
        [0, 0, 1],
        [-side, 0, 0],
      ];
  for (let k = 1; k < rings.length; k++) {
    const below = rings[k - 1]!,
      above = rings[k]!;
    for (let e = 0; e < faces.length; e++) {
      const next = (e + 1) % faces.length;
      const heel = sections[k]![0] < -0.275;
      let paint: number = faces[e]!;
      if (chamfer && heel && e >= 3 && e <= 5) paint = e === 5 ? C.bronze : C.black;
      if (chamfer && !heel && e === 3) paint = C.oxblood;
      m.patch([below[e]!, below[next]!, above[next]!, above[e]!], paint, dirs[e]!);
    }
  }
  m.patch(rings[0]!, C.black, [0, -1, 0]);
  m.patch(rings.at(-1)!, C.bronze, [0, 1, 0]);
  if (m.level === 0) {
    for (const i of [3, 6, 9, 11]) {
      const ring = rings[i]!,
        next = rings[i + 1]!;
      const a = ring[5]!,
        b = ring[6]!,
        c = next[5]!,
        d = next[6]!;
      const high = (p: Vec, q: Vec): Vec => [p[0] + (q[0] - p[0]) * 0.031, p[1] + (q[1] - p[1]) * 0.031, p[2] + (q[2] - p[2]) * 0.031 + 0.0006];
      m.patch([[a[0], a[1], a[2] + 0.0006], [b[0], b[1], b[2] + 0.0006], high(b, d), high(a, c)], C.oxblood, [0, 0, 1]);
    }
  }
}

function tek(m: Castings, off: boolean, light: boolean): void {
  const far = m.level === 2,
    y = 0.1,
    z = 0.6;
  if (!light) {
    const toe = centred(0.459, 0.217, far ? 0 : 0.084);
    m.loft(
      "y",
      [
        [dimensions.tek.bearing, toe, C.darkMetal],
        [-0.804, toe, C.lacquer],
        [-0.75, centred(0.354, 0.162, far ? 0 : 0.06), C.oxblood],
      ],
      C.lacquer,
    );
    if (!far) {
      const sill: Point[] = [
        [-0.37, -0.853],
        [0.418, -0.853],
        [0.471, -0.639],
        [0.615, -0.404],
        [0.659, -0.325],
        [0.474, -0.505],
        [0.132, -0.663],
        [-0.316, -0.769],
      ];
      m.casting("z", 0.014, 0.298, sill, C.lacquer, C.oxblood, 0.016, C.oxblood);
      if (m.level === 0) {
        m.chips("z", 0.2986, sill, 0.009, 581, C.bronze);
        for (const x of [-0.282, 0.326]) bolt(m, "z", x, -0.81, 0.298, 0.01);
      }
    }
    for (const s of [-1, 1]) prong(m, s);
  }
  m.bone = 1;
  if (light) {
    strip(m, "z", z + 0.001, panel(-0.221, y - 0.008, 0.221, y + 0.008, far ? 0 : 0.004), C.blue);
    if (!far) strip(m, "z", z + 0.0013, panel(-0.183, y - 0.0034, 0.162, y + 0.004, 0.003), C.white);
    return;
  }
  const facet = (front: number, back: number, hi: number, lo: number): Point[] => [
    [back + 0.045, lo + 0.047],
    [front - 0.104, lo],
    [front, y - 0.058],
    [front, y + 0.057],
    [front - 0.096, hi - 0.009],
    [back + 0.062, hi],
    [back, hi - 0.065],
    [back, lo + 0.082],
  ];
  if (far) {
    const diamond = (width: number, height: number): Point[] => [
      [0.24 - width, y],
      [0.24, y - height],
      [0.24 + width, y],
      [0.24, y + height],
    ];
    m.loft(
      "x",
      [
        [-0.36, diamond(0.08, 0.056), C.bronze],
        [-0.214, diamond(0.36, 0.185), C.champagne],
        [0.214, diamond(0.36, 0.185), C.champagne],
        [0.36, diamond(0.08, 0.056), C.bronze],
      ],
      C.bronze,
    );
  } else {
    const waist = facet(z, -0.063, 0.296, -0.098),
      end = facet(0.348, 0.022, 0.214, -0.007);
    m.loft(
      "x",
      [
        [-0.356, end, C.bronze],
        [-0.224, waist, C.champagne],
        [0.224, waist, C.champagne],
        [0.356, end, C.bronze],
      ],
      C.bronze,
    );
    strip(m, "z", z + 0.0002, panel(-0.224, y - 0.057, 0.224, y + 0.057, 0), C.pewter);
    strip(m, "z", z + 0.0005, panel(-0.221, y - 0.016, 0.221, y + 0.015, 0.006), off ? C.darkMetal : C.blue);
    if (m.level === 0) {
      m.chips("z", z + 0.0006, panel(-0.218, y - 0.056, 0.218, y + 0.055, 0.007), 0.005, 844, C.pewter);
      for (const s of [-1, 1]) bolt(m, "x", 0.167, y, s * 0.357, 0.03, s);
    }
  }
  for (const side of [-1, 1]) {
    const inner = side * 0.324,
      outer = side * 0.658;
    if (far) {
      const spindle: Point[] = [
        [0.112, y - 0.034],
        [0.205, y],
        [0.112, y + 0.034],
      ];
      m.casting("x", Math.min(inner, outer), Math.max(inner, outer), spindle, C.darkMetal, C.darkMetal, 0);
    } else {
      m.wheel(
        "x",
        0.167,
        y,
        [
          [Math.min(inner, outer), 0.044, C.black],
          [Math.max(inner, outer), 0.044, C.black],
        ],
        m.level === 0 ? 14 : 8,
        C.darkMetal,
      );
      for (const [radius, span, offset] of [
        [0.06, 0.044, 0.368],
        [0.067, 0.05, 0.6],
      ] as const) {
        const a = side * (offset - span / 2),
          b = side * (offset + span / 2);
        m.wheel(
          "x",
          0.167,
          y,
          [
            [Math.min(a, b), radius, C.darkMetal],
            [Math.max(a, b), radius, C.darkMetal],
          ],
          m.level === 0 ? 16 : 8,
          C.bronze,
        );
      }
    }
  }
}

function family(tier: Tier): SourceMesh[] {
  const { half, up } = dimensions[tier],
    id = `core:turret_transit_${tier}`;
  const levels = [0, 1, 2];
  const feet = levels.map((level) => {
    const m = new Castings(level);
    ({ auto: autoFoot, heavy: heavyFoot, tek: tekFoot })[tier](m);
    return m.done();
  });
  const head = (level: number, off: boolean, light: boolean): SourceLod => {
    const m = new Castings(level);
    ({ auto, heavy, tek })[tier](m, off, light);
    const lod = m.done();
    return off ? parkTurretHead(lod, up, TURRET_PARK[tier]) : lod;
  };
  const ready = levels.map((level) => head(level, false, false)),
    parked = levels.map((level) => head(level, true, false));
  return [
    finishTransit({ id: id + "_base", lods: feet }),
    finishTransit({ id: id + "_head", lods: ready }),
    finishTransit({ id: id + "_head_off", lods: parked }),
    { id: id + "_light", lods: levels.map((level) => head(level, false, true)) },
    { id: id + "/preview", lods: levels.map((level) => turretPreview(feet[level]!, parked[level]!, half)) },
  ];
}

export function transitTurretMeshes(): SourceMesh[] {
  return (["auto", "heavy", "tek"] as const).flatMap(family);
}
