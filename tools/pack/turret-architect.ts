// Limestone hoods and cut-copper reveals follow the architectural concept plate.
import { ears } from "./pieces/kit.ts";
import { TURRET_PARK } from "../../content/items/turrets.ts";
import { Castings, disc, panel, type Point } from "./turret-castings.ts";
import { architectFinish, STONE as C } from "./turret-architect-finish.ts";
import { parkTurretHead, turretPreview } from "./turret-pose.ts";
import type { SourceLod, SourceMesh } from "./write.ts";

type Family = "auto" | "heavy" | "tek";
type Vertex = readonly [number, number, number];
type Station = readonly [height: number, x: number, z: number, halfWidth: number, halfDepth: number];
const forms = {
  auto: { half: 0.45, up: 0.1 },
  heavy: { half: 0.6, up: 0.15 },
  tek: { half: 0.55, up: 0.1 },
} as const;
const rings = (m: Castings) => [24, 14, 8][m.level]!;
const rect = (x: number, z: number, w: number, d: number, c: number): Point[] => panel(x - w, z - d, x + w, z + d, c);

function pier(m: Castings, stations: readonly Station[], side: number, top: number, cut = 0.3): void {
  m.loft(
    "y",
    stations.map(([y, x, z, w, d]) => [y, rect(x, z, w, d, cut * Math.min(w, d)), side]),
    top,
  );
}
function plaque(
  m: Castings,
  side: number,
  depth: number,
  thickness: number,
  outline: readonly Point[],
  color: number,
  bevel: number,
  lip: number,
): void {
  const at = side * depth,
    end = side * (depth + thickness);
  m.casting("x", Math.min(at, end), Math.max(at, end), outline, color, bevel, lip);
}
function faceRibbon(m: Castings, stations: readonly Station[], a: number, b: number, color: number, inset = 0): void {
  for (let i = 1; i < stations.length; i++) {
    const ends = (v: Station): [Vertex, Vertex] => {
      const [y, x, z, w, d] = v;
      return [
        [x + a * w, y, z + d + inset],
        [x + b * w, y, z + d + inset],
      ];
    };
    const [p, q] = ends(stations[i - 1]!),
      [r, s] = ends(stations[i]!);
    m.patch([p, q, s, r], color, [0, 0, 1]);
  }
}
function stepRing(m: Castings, bottom: number, radius: number, height: number): void {
  const steps =
    m.level === 2
      ? ([
          [0, 1, C.basalt],
          [1, 0.93, C.bronze],
        ] as const)
      : ([
          [0, 0.97, C.basalt],
          [0.08, 1, C.gilt],
          [0.14, 0.99, C.bronze],
          [0.36, 0.92, C.reveal],
          [0.49, 0.92, C.patina],
          [0.66, 0.98, C.bronze],
          [0.84, 0.98, C.gilt],
          [1, 0.9, C.basalt],
        ] as const);
  m.wheel(
    "y",
    0,
    0,
    steps.map(([h, r, c]) => [bottom + h * height, radius * r, c]),
    rings(m),
    C.basalt,
  );
}
function autoBase(m: Castings): void {
  const bed: Station[] = [
    [-0.45, 0, 0.012, 0.306, 0.353],
    [-0.431, 0, 0.012, 0.323, 0.367],
    [-0.393, 0, 0.012, 0.316, 0.36],
  ];
  pier(m, bed, C.scar, C.ashlar, 0.29);
  const body: Station[] = [
    [-0.395, 0, 0.012, 0.315, 0.359],
    [-0.327, 0, 0.006, 0.312, 0.338],
    [-0.181, 0, -0.017, 0.27, 0.272],
    [-0.081, 0, -0.02, 0.235, 0.225],
    [-0.061, 0, -0.02, 0.228, 0.212],
  ];
  pier(m, body, C.ivory, C.chalk, 0.34);
  faceRibbon(m, body, -0.83, -0.36, C.patina, 0.0016);
  faceRibbon(m, body, 0.34, 0.389, C.ice, 0.002);
  const halfWidthAt = (y: number): number => {
    let k = 1;
    while (k < body.length - 1 && y > body[k]![0]) k++;
    const low = body[k - 1]!,
      high = body[k]!;
    return low[3] + ((high[3] - low[3]) * (y - low[0])) / (high[0] - low[0]);
  };
  for (const side of [-1, 1]) {
    const relief = (outline: Point[], depth: number, face: number): void => {
      const points = outline.map(([z, y]): Vertex => [side * (halfWidthAt(y) + depth), y, z]);
      const triangles = ears(outline);
      for (let j = 0; j < triangles.length; j += 3) {
        m.patch([points[triangles[j]!]!, points[triangles[j + 1]!]!, points[triangles[j + 2]!]!], face, [side, 0, 0]);
      }
    };
    const batten: Point[] = [
      [-0.217, -0.124],
      [-0.035, -0.124],
      [0.131, -0.39],
      [0.041, -0.39],
      [-0.077, -0.213],
      [-0.25, -0.213],
    ];
    relief(batten, 0.005, C.patina);
    const cheek: Point[] = [
      [-0.242, -0.231],
      [-0.092, -0.231],
      [0.007, -0.391],
      [-0.075, -0.391],
      [-0.101, -0.31],
      [-0.238, -0.31],
    ];
    relief(cheek, 0.01, C.ashlar);
    const socket: Point[] = [
      [-0.231, -0.309],
      [-0.104, -0.309],
      [-0.072, -0.389],
      [-0.231, -0.389],
    ];
    relief(socket, 0.012, C.reveal);
    for (let i = 0; i < 3; i++) {
      const z = -0.215 + i * 0.042;
      relief(
        [
          [z, -0.392],
          [z + 0.016, -0.392],
          [z + 0.019, -0.316],
          [z + 0.002, -0.316],
        ],
        0.02,
        C.teal,
      );
    }
  }
  stepRing(m, -0.061, 0.204, 0.041);
}
function heavyBase(m: Castings): void {
  const bed: Station[] = [
    [-0.6, 0, 0.018, 1.008, 0.593],
    [-0.567, 0, 0.018, 1.022, 0.603],
    [-0.524, 0, 0.018, 1.017, 0.599],
  ];
  pier(m, m.level === 0 ? bed : [bed[0]!, bed[2]!], C.scar, C.bronze, 0.43);
  const body: Station[] = [
    [-0.529, 0, 0.018, 1.015, 0.598],
    [-0.436, 0, 0.014, 0.987, 0.573],
    [-0.215, 0, -0.006, 0.838, 0.493],
    [-0.107, 0, -0.012, 0.769, 0.446],
    [-0.091, 0, -0.012, 0.756, 0.439],
  ];
  pier(m, m.level === 0 ? body : [body[0]!, body[2]!, body[4]!], C.ivory, C.ashlar, 0.44);
  for (const sign of [-1, 1]) {
    const rib = (a: number, b: number, paint: number, d = 0.002) => faceRibbon(m, body, sign * a, sign * b, paint, d);
    rib(0.48, 0.725, C.patina);
    rib(0.49, 0.518, C.ice, 0.003);
    rib(0.704, 0.724, C.bronze, 0.003);
    const flanker: Station[] = [
      [-0.6, sign * 0.766, 0.283, 0.222, 0.271],
      [-0.52, sign * 0.766, 0.281, 0.22, 0.269],
      [-0.414, sign * 0.75, 0.258, 0.218, 0.258],
      [-0.289, sign * 0.689, 0.215, 0.185, 0.235],
      [-0.289 + 0.005, sign * 0.686, 0.212, 0.175, 0.226],
    ];
    pier(m, m.level === 0 ? flanker : [flanker[0]!, flanker[4]!], C.ashlar, C.ivory, m.level === 0 ? 0.6 : 0.46);
  }
  const flute: Station[] = [
    [-0.597, 0, 0.523, 0.148, 0.116],
    [-0.52, 0, 0.521, 0.148, 0.117],
    [-0.16, 0, 0.391, 0.13, 0.109],
    [-0.073, 0, 0.36, 0.126, 0.106],
  ];
  pier(m, flute, C.scar, C.chalk, 0.09);
  for (const x of [-0.086, 0, 0.086]) {
    const column = flute.map(([y, , z, , d]): Station => [y, x, z + d - 0.012, 0.029, 0.041]);
    pier(m, m.level === 0 ? column : [column[0]!, column[3]!], C.chalk, C.chalk, m.level === 0 ? 0.32 : 0);
  }
  pier(
    m,
    [
      [-0.091, 0, -0.012, 0.754, 0.437],
      [-0.071, 0, -0.012, 0.75, 0.433],
      [-0.063, 0, -0.012, 0.706, 0.403],
    ],
    C.bronze,
    C.scar,
    0.48,
  );
  pier(
    m,
    [
      [-0.065, 0, -0.01, 0.72, 0.411],
      [-0.047, 0, -0.01, 0.729, 0.414],
      [0.041, 0, -0.01, 0.69, 0.403],
      [0.059, 0, -0.01, 0.682, 0.401],
    ],
    C.ashlar,
    C.chalk,
    0.48,
  );
  pier(
    m,
    [
      [0.059, 0, -0.01, 0.68, 0.398],
      [0.102, 0, -0.01, 0.656, 0.384],
      [0.152, 0, -0.01, 0.62, 0.37],
    ],
    C.patina,
    C.bronze,
    0.53,
  );
}
function tekBase(m: Castings): void {
  const shell: Station[] = [
    [-0.55, 0, 0.115, 0.475, 0.435],
    [-0.532, 0, 0.115, 0.49, 0.451],
    [-0.502, 0, 0.115, 0.486, 0.447],
    [-0.365, 0, 0.115, 0.432, 0.392],
    [-0.337, 0, 0.115, 0.419, 0.378],
  ];
  pier(m, m.level === 0 ? shell : [shell[0]!, shell[2]!, shell[4]!], C.basalt, C.bronze, 0.56);
  const ledge: Station[] = [
    [-0.339, 0, 0.115, 0.422, 0.382],
    [-0.324, 0, 0.115, 0.428, 0.386],
    [-0.304, 0, 0.115, 0.418, 0.376],
    [-0.28, 0, 0.115, 0.4, 0.358],
  ];
  pier(m, ledge, C.bronze, C.basalt, 0.56);
  for (const s of [-1, 1]) {
    faceRibbon(m, shell, s * 0.58, s * 0.593, C.bronze, 0.001);
    if (m.level === 0) faceRibbon(m, shell, s * 0.6, s * 0.608, C.scar, 0.001);
  }
  for (const x of [-0.069, 0, 0.069]) {
    const lugs: Station[] = [
      [-0.549, x, 0.519, 0.025, 0.056],
      [-0.49, x, 0.515, 0.026, 0.056],
      [-0.329, x, 0.462, 0.026, 0.048],
      [-0.286, x, 0.429, 0.026, 0.05],
    ];
    pier(m, m.level === 0 ? lugs : [lugs[0]!, lugs[3]!], C.patina, C.gilt, m.level === 0 ? 0.18 : 0);
    faceRibbon(m, lugs, -0.81, -0.56, C.gilt, 0.001);
    if (m.level === 0) {
      const cap = rect(x, 0.451, 0.029, 0.065, 0.007);
      m.casting("y", -0.328, -0.307, cap, C.teal, C.bronze, 0.003);
    }
  }
}
function opticalFace(m: Castings, x: number, y: number, z: number, r: number, parked: boolean): void {
  const n = rings(m);
  m.wheel(
    "z",
    x,
    y,
    [
      [z - 0.019, r * 0.95, C.reveal],
      [z - 0.011, r, C.bronze],
      [z, r * 0.94, C.gilt],
    ],
    n,
    C.smoke,
  );
  if (parked) {
    if (m.level < 2)
      for (const s of [-1, 1]) {
        const leaf = disc(x, y, r * 0.86, n).filter((p) => s * (p[0] - x) > 0);
        m.casting("z", z + 0.0005, z + 0.002, leaf, C.iris, C.bronze, 0.001);
      }
    return;
  }
  m.wheel(
    "z",
    x,
    y,
    [
      [z, r * 0.86, C.smoke],
      [z + 0.002, r * 0.66, C.iris],
      [z + 0.005, r * 0.43, C.smoke],
      [z + 0.006, r * 0.18, C.iris],
    ],
    n,
    C.smoke,
  );
  if (m.level === 0) {
    m.annulus(x, y, z + 0.007, r * 0.58, r * 0.55, C.iris, n);
    m.annulus(x, y, z + 0.007, r * 0.8, r * 0.777, C.bronze, n);
  }
}
function autoHead(m: Castings, parked: boolean, light: boolean): void {
  const y = 0.1;
  const lantern = (glowing: boolean): void => {
    const z = glowing ? 0.0008 : 0;
    const half = glowing ? 0.082 : 0.092;
    m.patch(
      [
        [-half, 0.015, 0.195 + z],
        [half, 0.015, 0.195 + z],
        [half, -0.015, 0.333 + z],
        [-half, -0.015, 0.333 + z],
      ],
      glowing ? C.amber : C.iris,
      [0, -1, 0.25],
    );
    m.patch(
      [
        [-half, -0.015, 0.333 + z],
        [half, -0.015, 0.333 + z],
        [half, 0.009, 0.334 + z],
        [-half, 0.009, 0.334 + z],
      ],
      glowing ? C.amber : C.gilt,
      [0, 0, 1],
    );
  };
  if (light) {
    m.bone = 1;
    lantern(true);
    return;
  }
  stepRing(m, -0.47, 0.178, 0.063);
  const rear: Point[] = [
    [0.127, -0.412],
    [0.153, -0.354],
    [-0.197, -0.17],
    [-0.277, 0.031],
    [-0.197, 0.128],
    [-0.163, 0.189],
    [-0.245, 0.205],
    [-0.381, 0.059],
    [-0.322, -0.194],
    [-0.283, -0.262],
    [-0.028, -0.412],
  ];
  const inner: Point[] = [
    [0.139, -0.39],
    [0.175, -0.332],
    [0.074, -0.297],
    [-0.096, 0.078],
    [-0.036, 0.116],
    [-0.112, 0.126],
    [-0.185, 0.071],
    [-0.159, 0.008],
    [-0.036, -0.273],
    [0.052, -0.37],
  ];
  const foot: Point[] = [
    [-0.153, -0.417],
    [0.174, -0.417],
    [0.184, -0.363],
    [0.109, -0.34],
    [-0.12, -0.365],
  ];
  for (const s of [-1, 1]) {
    plaque(m, s, 0.083, 0.055, rear, C.ivory, C.chalk, 0.01);
    if (s === 1)
      m.casting(
        "x",
        -0.039,
        0.039,
        inner.map(([z, y]) => [z + 0.088, y]),
        C.patina,
        C.bronze,
        0.006,
      );
    if (m.level === 0) m.chips("x", s * 0.1383, rear, 0.006, 32 + s, C.scar);
  }
  m.casting("x", -0.143, 0.143, foot, C.ashlar, C.ivory, 0.008);
  m.bone = 1;
  const cornice: Point[] = [
    [-0.342, 0.112],
    [-0.19, 0.091],
    [-0.139, 0.063],
    [0.004, 0.061],
    [0.048, 0.045],
    [0.278, 0.045],
    [0.335, 0.073],
    [0.542, 0.081],
    [0.549, 0.119],
    [0.335, 0.152],
    [0.14, 0.191],
    [-0.041, 0.221],
    [-0.104, 0.265],
    [-0.296, 0.292],
    [-0.328, 0.26],
  ];
  m.casting("x", -0.137, 0.137, cornice, C.ivory, C.chalk, 0.008);
  const band: Point[] = [
    [-0.319, 0.186],
    [-0.145, 0.169],
    [-0.113, 0.126],
    [0.048, 0.119],
    [0.081, 0.096],
    [0.219, 0.092],
    [0.255, 0.122],
    [0.076, 0.147],
    [0.046, 0.169],
    [-0.1, 0.184],
    [-0.124, 0.231],
    [-0.303, 0.247],
  ];
  for (const s of [-1, 1]) {
    plaque(m, s, 0.136, 0.003, band, C.patina, C.bronze, 0.001);
    if (m.level === 0) m.chips("x", s * 0.1375, cornice, 0.004, 54 + s, C.ashlar);
  }
  const cap: Point[] = [
    [-0.301, 0.272],
    [-0.105, 0.249],
    [-0.075, 0.234],
    [0.182, 0.187],
    [0.332, 0.163],
    [0.525, 0.13],
    [0.532, 0.142],
    [0.191, 0.214],
    [-0.052, 0.247],
    [-0.104, 0.296],
    [-0.277, 0.315],
  ];
  m.casting("x", -0.107, 0.107, cap, C.chalk, C.ivory, 0.004);
  const visor: Point[] = [
    [-0.127, 0.018],
    [0.126, 0.018],
    [0.146, 0.109],
    [-0.145, 0.109],
  ];
  m.loft(
    "z",
    [
      [0.253, visor, C.reveal],
      [0.492, visor, C.bronze],
      [0.531, visor, C.reveal],
    ],
    C.smoke,
  );
  const surround: Point[] = [
    [-0.153, 0.108],
    [0.153, 0.108],
    [0.153, 0.146],
    [-0.153, 0.146],
  ];
  m.casting("z", 0.454, 0.55, surround, C.ivory, C.chalk, 0.004);
  opticalFace(m, 0, 0.066, 0.538, 0.042, parked);
  lantern(false);
  m.casting("y", y - 0.089, y - 0.073, rect(0, 0.225, 0.09, 0.094, 0.014), C.gilt, C.bronze, 0.003);
  m.casting(
    "x",
    -0.116,
    0.116,
    [
      [-0.053, 0.058],
      [0.277, 0.023],
      [0.454, 0.009],
      [0.457, 0.019],
      [0.282, 0.045],
      [0.06, 0.067],
    ],
    C.gilt,
    C.bronze,
    0.002,
  );
}
// The heavy head's lens frame, mirrored each side, and the depth of its front at a given x.
const lensOuter: readonly Point[] = [
  [0.012, -0.142],
  [0.696, -0.109],
  [0.927, 0.175],
  [0.849, 0.303],
  [0.01, 0.294],
];
const lensInner: readonly Point[] = [
  [0.085, -0.057],
  [0.61, -0.032],
  [0.774, 0.17],
  [0.781, 0.219],
  [0.093, 0.217],
];
const lensFront = (x: number): number => 0.809 - 0.097 * Math.abs(x);

function heavyHead(m: Castings, parked: boolean, light: boolean): void {
  if (light) {
    m.bone = 1;
    for (const s of [-1, 1]) {
      const x = s * 0.405;
      m.annulus(x, 0.088, 0.733, 0.043, 0.04, C.gilt, rings(m));
      const fleck = panel(x - 0.013, 0.102, x + 0.011, 0.105, 0.0006);
      m.casting("z", 0.731, 0.732, fleck, C.amber, C.amber, 0);
    }
    return;
  }
  pier(
    m,
    [
      [-0.448, 0, -0.01, 0.62, 0.37],
      [-0.437, 0, -0.01, 0.637, 0.373],
      [-0.411, 0, -0.01, 0.64, 0.372],
      [-0.391, 0, -0.01, 0.629, 0.359],
    ],
    C.basalt,
    C.bronze,
    0.56,
  );
  const saddle: Station[] = [
    [-0.393, 0, 0, 0.61, 0.35],
    [-0.358, 0, 0, 0.602, 0.364],
    [-0.231, 0, -0.012, 0.616, 0.371],
    [-0.114, 0, -0.005, 0.593, 0.395],
  ];
  pier(m, saddle, C.bronze, C.basalt, 0.34);
  m.bone = 1;
  const lowerCourse: Station[] = [
    [-0.276, 0, 0.014, 0.595, 0.342],
    [-0.253, 0, 0.03, 0.679, 0.401],
    [-0.165, 0, 0.036, 0.751, 0.445],
    [-0.106, 0, 0.029, 0.769, 0.457],
  ];
  pier(m, lowerCourse, C.ashlar, C.bronze, 0.52);
  const shell: Point[] = [
    [-0.435, -0.155],
    [0.269, -0.157],
    [0.437, -0.119],
    [0.646, -0.11],
    [0.68, -0.053],
    [0.611, 0.143],
    [0.516, 0.248],
    [0.233, 0.295],
    [-0.053, 0.375],
    [-0.309, 0.351],
    [-0.421, 0.264],
    [-0.5, 0.024],
  ];
  m.casting("x", -0.797, 0.797, shell, C.ivory, C.ashlar, 0.025);
  const cheeks: Point[] = [
    [-0.446, -0.11],
    [-0.22, -0.135],
    [0.18, -0.12],
    [0.438, -0.012],
    [0.567, 0.108],
    [0.52, 0.19],
    [0.119, 0.261],
    [-0.277, 0.313],
    [-0.377, 0.253],
    [-0.479, 0.058],
  ];
  for (const s of [-1, 1]) {
    plaque(m, s, 0.765, 0.105, cheeks, C.ashlar, C.ivory, 0.019);
    if (m.level < 2) {
      const inset: Point[] = [
        [-0.423, -0.068],
        [-0.169, -0.086],
        [-0.095, -0.031],
        [-0.393, 0.014],
      ];
      plaque(m, s, 0.829, 0.043, inset, C.reveal, C.bronze, 0.007);
      for (let k = 0; k < 3; k++) {
        const z = -0.346 + k * 0.062;
        plaque(
          m,
          s,
          0.872,
          0.007,
          [
            [z, -0.061],
            [z + 0.014, -0.062],
            [z + 0.058, -0.002],
            [z + 0.043, -0.009],
          ],
          C.bronze,
          C.gilt,
          0.001,
        );
      }
    }
  }
  const gable: Point[] = [
    [-0.436, 0.236],
    [0.568, 0.111],
    [0.633, 0.14],
    [0.549, 0.215],
    [0.258, 0.27],
    [0.196, 0.329],
    [-0.023, 0.347],
    [-0.109, 0.466],
    [-0.346, 0.489],
    [-0.426, 0.423],
  ];
  m.casting("x", -0.728, 0.728, gable, C.ivory, C.chalk, 0.012);
  const frieze: Point[] = [
    [-0.377, 0.411],
    [-0.152, 0.39],
    [-0.084, 0.31],
    [0.151, 0.29],
    [0.216, 0.233],
    [0.448, 0.204],
    [0.488, 0.224],
    [0.236, 0.265],
    [0.182, 0.326],
    [-0.046, 0.351],
    [-0.115, 0.444],
    [-0.357, 0.465],
  ];
  for (const s of [-1, 1]) {
    plaque(m, s, 0.726, 0.005, frieze, C.patina, C.bronze, 0.002);
    if (m.level === 0) m.chips("x", s * 0.73, gable, 0.007, 401 + s, C.scar);
  }
  const attic: Point[] = [
    [-0.391, 0.416],
    [-0.111, 0.416],
    [-0.036, 0.345],
    [0.207, 0.308],
    [0.363, 0.277],
    [0.207, 0.349],
    [-0.012, 0.382],
    [-0.09, 0.497],
    [-0.298, 0.534],
    [-0.39, 0.519],
  ];
  m.casting("x", -0.548, 0.548, attic, C.ivory, C.chalk, 0.01);
  const brow: Point[] = [
    [-0.729, 0.213],
    [0.729, 0.213],
    [0.729, 0.326],
    [0.552, 0.341],
    [0.493, 0.409],
    [0.273, 0.423],
    [0.182, 0.534],
    [-0.175, 0.534],
    [-0.25, 0.447],
    [-0.453, 0.429],
    [-0.53, 0.358],
    [-0.698, 0.348],
  ];
  m.casting("z", -0.13, 0.49, brow, C.ivory, C.chalk, 0.009);
  const inlay: Point[] = [
    [-0.689, 0.291],
    [-0.492, 0.294],
    [-0.427, 0.351],
    [-0.216, 0.364],
    [-0.144, 0.452],
    [0.149, 0.452],
    [0.227, 0.36],
    [0.456, 0.347],
    [0.515, 0.289],
    [0.678, 0.279],
    [0.677, 0.311],
    [0.539, 0.325],
    [0.487, 0.385],
    [0.248, 0.398],
    [0.17, 0.494],
    [-0.157, 0.494],
    [-0.235, 0.407],
    [-0.451, 0.39],
    [-0.508, 0.336],
    [-0.686, 0.326],
  ];
  m.casting("z", 0.489, 0.493, inlay, C.patina, C.bronze, 0.0007);
  const insetRoof: Point[] = [
    [-0.36, 0.495],
    [-0.139, 0.479],
    [-0.117, 0.46],
    [-0.28, 0.468],
    [-0.344, 0.475],
  ];
  for (const s of [-1, 1]) plaque(m, s, 0.547, 0.004, insetRoof, C.teal, C.patina, 0.001);
  // The glass is recessed behind the entire stone lip, including the central divided mullion.
  const outer = lensOuter,
    inner = lensInner;
  for (const s of [-1, 1]) {
    const plane = (p: Point, d: number): Vertex => [s * p[0], p[1], lensFront(p[0]) + d];
    const between = (a: Point, b: Point, k: number): Point => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    for (let j = 0; j < outer.length; j++) {
      const k = (j + 1) % outer.length,
        a = outer[j]!,
        b = outer[k]!,
        c = inner[j]!,
        d = inner[k]!;
      const ac = between(a, c, 0.86),
        bd = between(b, d, 0.86);
      m.patch([plane(a, -0.16), plane(b, -0.16), plane(b, -0.014), plane(a, -0.014)], j < 2 ? C.ashlar : C.ivory, [
        s * (j === 1 ? 1 : 0),
        j === 0 ? -1 : 1,
        0.05,
      ]);
      m.patch([plane(a, -0.014), plane(b, -0.014), plane(bd, 0), plane(ac, 0)], C.ivory, [0, 0, 1]);
      m.patch([plane(ac, 0), plane(bd, 0), plane(d, -0.022), plane(c, -0.022)], j < 2 ? C.ashlar : C.chalk, [0, 0, 1]);
      m.patch([plane(c, -0.022), plane(d, -0.022), plane(d, -0.08), plane(c, -0.08)], C.bronze, [0, 0, 1]);
    }
    m.patch(
      inner.map((p) => plane(p, -0.08)),
      C.smoke,
      [0, 0, 1],
    );
    opticalFace(m, s * 0.405, 0.088, 0.724, 0.084, parked);
    const divider: Point[] = [
      [s * 0.009, -0.143],
      [s * 0.077, -0.136],
      [s * 0.109, 0.222],
      [s * 0.09, 0.3],
      [s * 0.008, 0.301],
    ];
    m.casting("z", 0.765, 0.81, divider, C.ivory, C.chalk, 0.005);
  }
}

const principal: readonly Station[] = [
  [-0.807, -0.244, 0.323, 0.078, 0.118],
  [-0.677, -0.269, 0.346, 0.085, 0.129],
  [-0.439, -0.432, 0.47, 0.092, 0.139],
  [-0.155, -0.52, 0.6, 0.099, 0.141],
  [0.092, -0.478, 0.63, 0.114, 0.14],
  [0.28, -0.362, 0.642, 0.15, 0.146],
  [0.43, -0.203, 0.599, 0.143, 0.13],
  [0.558, -0.046, 0.55, 0.114, 0.102],
  [0.675, 0.151, 0.475, 0.071, 0.071],
  [0.764, 0.338, 0.397, 0.004, 0.006],
];
const returnWing: readonly Station[] = [
  [-0.808, 0.224, 0.041, 0.071, 0.117],
  [-0.666, 0.251, 0.045, 0.077, 0.126],
  [-0.414, 0.327, 0.159, 0.099, 0.138],
  [-0.185, 0.436, 0.308, 0.119, 0.152],
  [-0.083, 0.403, 0.339, 0.15, 0.148],
  [0.098, 0.319, 0.384, 0.12, 0.132],
  [0.251, 0.237, 0.418, 0.092, 0.106],
  [0.397, 0.124, 0.445, 0.056, 0.076],
  [0.479, 0.041, 0.459, 0.007, 0.032],
];

function lancet(m: Castings, stations: readonly Station[], side: number): void {
  const rows = m.level === 0 ? stations : stations.filter((_, i) => i === 0 || i === stations.length - 1 || i % 2 === 1);
  pier(m, rows, C.ivory, C.chalk, 0.22);
  faceRibbon(m, rows, -0.42, -0.15, C.patina, 0.002);
  faceRibbon(m, rows, -0.45, -0.416, C.ice, 0.0024);
  const inner = (v: Station, front: boolean): Vertex => [v[1] + side * (v[3] + 0.0008), v[0], v[2] + (front ? 1 : -1) * v[4] * 0.71];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1]!,
      b = rows[i]!;
    m.patch([inner(a, true), inner(a, false), inner(b, false), inner(b, true)], i === 1 ? C.bronze : C.patina, [side, 0, 0]);
    if (m.level === 0 && i % 2 === 0 && i !== rows.length - 1) {
      const seam: Station = [b[0] - 0.0022, b[1], b[2] + 0.001, b[3], b[4]];
      faceRibbon(m, [seam, b], -0.76, 0.72, C.scar, 0.0028);
    }
  }
}

function oculus(m: Castings, parked: boolean, light: boolean): void {
  m.bone = 1;
  const y = 0.1,
    front = 0.6,
    n = m.level === 0 ? 32 : m.level === 1 ? 18 : 10;
  if (light) {
    const gleam = (r: number, width: number, z: number, start: number, span: number): void => {
      const point = (t: number, radius: number): Vertex => [radius * Math.cos(t), y + radius * Math.sin(t), z];
      for (let i = 0; i < 8; i++) {
        const a = start + (span * i) / 8,
          b = start + (span * (i + 1)) / 8;
        m.patch([point(a, r), point(b, r), point(b, r - width), point(a, r - width)], C.ice, [0, 0, 1]);
      }
    };
    gleam(0.123, 0.0035, front - 0.022, 0.39, 1.48);
    gleam(0.058, 0.0028, front - 0.002, 3.34, 1.03);
    return;
  }
  const pendant: Station[] = [
    [0.19, 0.045, 0.443, 0.05, 0.062],
    [0.267, 0.039, 0.453, 0.037, 0.048],
    [0.37, 0.055, 0.443, 0.026, 0.03],
    [0.453, 0.063, 0.444, 0.014, 0.014],
  ];
  pier(m, pendant, C.bronze, C.patina, 0.34);
  m.wheel(
    "z",
    0,
    y,
    [
      [0.387, 0.072, C.bronze],
      [0.403, 0.134, C.patina],
      [0.425, 0.189, C.bronze],
      [0.429, 0.194, C.gilt],
      [0.438, 0.187, C.basalt],
      [0.482, 0.19, C.patina],
      [0.513, 0.19, C.teal],
      [0.526, 0.184, C.bronze],
      [0.54, 0.178, C.teal],
    ],
    n,
    C.lagoon,
  );
  if (parked) {
    m.wheel(
      "z",
      0,
      y,
      [
        [0.538, 0.174, C.bronze],
        [0.544, 0.166, C.bronze],
      ],
      n,
      C.iris,
    );
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI * 0.25;
      const at = (r: number, angle: number): Vertex => [r * Math.cos(angle), y + r * Math.sin(angle), 0.545 + k * 0.00004];
      m.patch([at(0.161, a), at(0.161, a + 0.77), at(0.029, a + 1.2), at(0.029, a + 0.46)], k % 2 ? C.bronze : C.basalt, [0, 0, 1]);
    }
    return;
  }
  const bands: readonly (readonly [number, number, number, number])[] = [
    [0.177, 0.538, 0, C.patina],
    [0.165, 0.548, 0.022, C.teal],
    [0.152, 0.559, 0, C.lagoon],
    [0.129, 0.575, 0.028, C.opal],
    [0.113, 0.578, 0.012, C.lagoon],
    [0.084, 0.584, 0.06, C.teal],
    [0.062, 0.595, 0.014, C.opal],
    [0.045, 0.596, 0.057, C.lagoon],
    [0.014, 0.6, 0.01, C.opal],
  ];
  const at = (k: number, i: number): Vertex => {
    const [r, z, twist] = bands[i]!,
      a = (2 * Math.PI * k) / n + twist;
    return [r * Math.cos(a), y + r * Math.sin(a), z];
  };
  for (let row = 0; row < bands.length - 1; row++)
    for (let k = 0; k < n; k++) {
      const angle = (2 * Math.PI * k) / n;
      const glint = Math.cos(angle - 0.96 - row * 0.13) + 0.48 * Math.cos(2 * angle - 0.2 * row);
      const paint = m.level === 0 && row >= 1 ? C.opal : glint > 1.06 ? C.ice : glint > 0.45 ? C.opal : bands[row]![3];
      const bevel = row % 3 === 1 && glint > 0.25 ? C.opal : paint;
      m.patch([at(k, row), at(k + 1, row), at(k + 1, row + 1)], paint, [0, 0, 1]);
      m.patch([at(k, row), at(k + 1, row + 1), at(k, row + 1)], bevel, [0, 0, 1]);
    }
  m.patch(
    disc(0, y, 0.014, n).map(([x, v]) => [x, v, front]),
    C.opal,
    [0, 0, 1],
  );
  if (m.level === 0)
    for (let j = 0; j < 12; j++) {
      const a = (2 * Math.PI * j) / 12;
      m.wheel(
        "z",
        0.172 * Math.cos(a),
        y + 0.172 * Math.sin(a),
        [
          [0.54, 0.0035, C.gilt],
          [0.542, 0.003, C.bronze],
        ],
        6,
        C.gilt,
      );
    }
}
function tekHead(m: Castings, parked: boolean, light: boolean): void {
  if (!light) {
    pier(
      m,
      [
        [-0.83, 0, 0.115, 0.395, 0.348],
        [-0.815, 0, 0.115, 0.398, 0.351],
        [-0.803, 0, 0.115, 0.391, 0.345],
      ],
      C.basalt,
      C.bronze,
      0.55,
    );
    lancet(m, principal, 1);
    lancet(m, returnWing, -1);
  }
  oculus(m, parked, light);
}

function distantBase(m: Castings, kind: Family): void {
  if (kind === "auto") {
    const body: Station[] = [
      [-0.45, 0, 0.02, 0.315, 0.36],
      [-0.398, 0, 0.02, 0.32, 0.36],
      [-0.072, 0, -0.02, 0.23, 0.22],
    ];
    pier(m, body, C.ivory, C.ashlar, 0.27);
    faceRibbon(m, body, 0.34, 0.39, C.ice, 0.002);
    stepRing(m, -0.072, 0.203, 0.052);
  } else if (kind === "heavy") {
    const body: Station[] = [
      [-0.6, 0, 0.018, 1.017, 0.598],
      [-0.51, 0, 0.018, 1.014, 0.594],
      [-0.085, 0, -0.01, 0.755, 0.44],
    ];
    pier(m, body, C.ivory, C.ashlar, 0.44);
    for (const s of [-1, 1]) {
      faceRibbon(m, body, s * 0.48, s * 0.712, C.patina, 0.002);
      pier(
        m,
        [
          [-0.6, s * 0.766, 0.283, 0.222, 0.271],
          [-0.284, s * 0.686, 0.212, 0.175, 0.226],
        ],
        C.ashlar,
        C.ivory,
        0.46,
      );
    }
    const center: Station[] = [
      [-0.598, 0, 0.535, 0.13, 0.1],
      [-0.074, 0, 0.36, 0.12, 0.1],
    ];
    pier(m, center, C.chalk, C.ivory, 0);
    pier(
      m,
      [
        [-0.085, 0, -0.01, 0.695, 0.404],
        [0.152, 0, -0.01, 0.62, 0.37],
      ],
      C.bronze,
      C.basalt,
      0.54,
    );
  } else {
    const body: Station[] = [
      [-0.55, 0, 0.115, 0.49, 0.45],
      [-0.34, 0, 0.115, 0.424, 0.382],
      [-0.28, 0, 0.115, 0.4, 0.358],
    ];
    pier(m, body, C.basalt, C.bronze, 0.53);
    for (const x of [-0.068, 0, 0.068]) {
      const lug: Station[] = [
        [-0.549, x, 0.525, 0.024, 0.046],
        [-0.286, x, 0.433, 0.024, 0.046],
      ];
      pier(m, lug, C.patina, C.gilt, 0);
    }
  }
}

function distantHead(m: Castings, kind: Family, parked: boolean): void {
  if (kind === "auto") {
    stepRing(m, -0.47, 0.178, 0.066);
    const arm: Point[] = [
      [0.133, -0.407],
      [0.154, -0.339],
      [-0.2, -0.173],
      [-0.276, 0.027],
      [-0.176, 0.177],
      [-0.245, 0.2],
      [-0.38, 0.058],
      [-0.309, -0.22],
      [-0.044, -0.407],
    ];
    m.casting("x", -0.123, 0.123, arm, C.ivory, C.chalk, 0);
    const brace: Point[] = [
      [0.104, -0.38],
      [0.157, -0.335],
      [-0.093, 0.075],
      [-0.129, 0.11],
      [-0.158, 0.051],
      [-0.044, -0.26],
    ];
    m.casting("x", -0.054, 0.054, brace, C.patina, C.bronze, 0);
    m.bone = 1;
    const hood: Point[] = [
      [-0.338, 0.11],
      [0.237, 0.047],
      [0.546, 0.079],
      [0.55, 0.146],
      [0.05, 0.221],
      [-0.097, 0.295],
      [-0.291, 0.314],
    ];
    m.casting("x", -0.138, 0.138, hood, C.ivory, C.chalk, 0);
    const band: Point[] = [
      [-0.31, 0.182],
      [-0.155, 0.17],
      [-0.115, 0.134],
      [0.18, 0.101],
      [0.2, 0.123],
      [-0.085, 0.165],
      [-0.12, 0.213],
      [-0.303, 0.25],
    ];
    for (const s of [-1, 1])
      m.patch(
        band.map(([z, y]) => [s * 0.14, y, z]),
        C.patina,
        [s, 0, 0],
      );
    m.casting(
      "z",
      0.38,
      0.551,
      [
        [-0.125, 0.023],
        [0.124, 0.023],
        [0.14, 0.103],
        [-0.139, 0.103],
      ],
      parked ? C.iris : C.smoke,
      C.bronze,
      0,
    );
  } else if (kind === "heavy") {
    pier(
      m,
      [
        [-0.448, 0, -0.01, 0.63, 0.37],
        [-0.114, 0, -0.005, 0.6, 0.39],
      ],
      C.bronze,
      C.basalt,
      0,
    );
    m.bone = 1;
    pier(
      m,
      [
        [-0.276, 0, 0.014, 0.595, 0.342],
        [-0.106, 0, 0.029, 0.769, 0.457],
      ],
      C.ashlar,
      C.bronze,
      0,
    );
    const shell: Point[] = [
      [-0.435, -0.155],
      [0.437, -0.13],
      [0.646, -0.11],
      [0.68, -0.053],
      [0.516, 0.248],
      [-0.053, 0.375],
      [-0.421, 0.3],
      [-0.5, 0.024],
    ];
    m.casting("x", -0.83, 0.83, shell, C.ivory, C.chalk, 0);
    const hood: Point[] = [
      [-0.43, 0.23],
      [0.63, 0.13],
      [0.49, 0.37],
      [-0.1, 0.48],
      [-0.35, 0.51],
      [-0.43, 0.45],
    ];
    m.casting("x", -0.73, 0.73, hood, C.ivory, C.chalk, 0);
    m.casting("z", -0.13, 0.49, panel(-0.18, 0.3, 0.18, 0.534, 0), C.ivory, C.chalk, 0);
    // The brow's inlay lies on the hood's sloping front, a millimetre proud.
    const slope = (y: number): number => 0.631 - (0.14 * (y - 0.13)) / 0.24;
    m.patch(
      [
        [-0.69, 0.33, slope(0.33)],
        [0.69, 0.33, slope(0.33)],
        [0.69, 0.36, slope(0.36)],
        [-0.69, 0.36, slope(0.36)],
      ],
      C.patina,
      [0, 0.5, 0.86],
    );
    m.patch(
      [
        [-0.17, 0.452, 0.4905],
        [0.17, 0.452, 0.4905],
        [0.17, 0.494, 0.4905],
        [-0.17, 0.494, 0.4905],
      ],
      C.patina,
      [0, 0, 1],
    );
    for (const s of [-1, 1]) {
      m.patch(
        [
          [s * 0.731, 0.411, -0.377],
          [s * 0.731, 0.205, 0.47],
          [s * 0.731, 0.235, 0.47],
          [s * 0.731, 0.465, -0.357],
        ],
        C.patina,
        [s, 0, 0],
      );
      // The glass sits behind the lit optics, which are the same mesh at every level.
      const plane = (p: Point, d: number): Vertex => [s * p[0], p[1], lensFront(p[0]) + d];
      for (let j = 0; j < lensOuter.length; j++) {
        const k = (j + 1) % lensOuter.length,
          a = lensOuter[j]!,
          b = lensOuter[k]!;
        m.patch([plane(a, -0.16), plane(b, -0.16), plane(b, -0.007), plane(a, -0.007)], C.ivory, [s * (j === 1 ? 1 : 0), j === 0 ? -1 : 1, 0.05]);
        m.patch([plane(a, -0.007), plane(b, -0.007), plane(lensInner[k]!, -0.06), plane(lensInner[j]!, -0.06)], C.ivory, [0, 0, 1]);
      }
      m.patch(
        lensInner.map((p) => plane(p, -0.06)),
        parked ? C.iris : C.smoke,
        [0, 0, 1],
      );
    }
  } else {
    for (const [wing, rows] of [
      [principal, [0, 2, 4, 6, 9]],
      [returnWing, [0, 3, 5, 8]],
    ] as const) {
      const outline = rows.map((i): Station => {
        const [y, x, z, w, d] = wing[i]!;
        return [i === 0 ? -0.83 : y, x, z, w, d];
      });
      pier(m, outline, C.ivory, C.chalk, 0);
      faceRibbon(m, outline, -0.42, -0.16, C.patina, 0.001);
    }
    m.bone = 1;
    m.casting(
      "x",
      0.02,
      0.1,
      [
        [0.427, 0.469],
        [0.463, 0.461],
        [0.497, 0.21],
        [0.435, 0.171],
        [0.402, 0.233],
      ],
      C.bronze,
      C.gilt,
      0,
    );
    m.wheel(
      "z",
      0,
      0.1,
      [
        [0.387, 0.11, C.bronze],
        [0.515, 0.184, C.bronze],
        [0.6, 0.128, C.teal],
      ],
      8,
      parked ? C.basalt : C.opal,
    );
  }
}

function bodyLod(kind: Family, level: number): SourceLod {
  const m = new Castings(level);
  if (level === 2) distantBase(m, kind);
  else if (kind === "auto") autoBase(m);
  else if (kind === "heavy") heavyBase(m);
  else tekBase(m);
  return m.done();
}
function headLod(kind: Family, level: number, parked: boolean, light: boolean): SourceLod {
  const m = new Castings(level);
  if (level === 2 && !light) distantHead(m, kind, parked);
  else if (kind === "auto") autoHead(m, parked, light);
  else if (kind === "heavy") heavyHead(m, parked, light);
  else tekHead(m, parked, light);
  return parked ? parkTurretHead(m.done(), forms[kind].up, TURRET_PARK[kind]) : m.done();
}
export function architectTurretMeshes(): SourceMesh[] {
  return (["auto", "heavy", "tek"] as const).flatMap((kind) => {
    const id = "core:turret_architect_" + kind,
      levels = [0, 1, 2];
    const base = levels.map((k) => bodyLod(kind, k));
    const ready = levels.map((k) => headLod(kind, k, false, false));
    const parked = levels.map((k) => headLod(kind, k, true, false));
    return [
      architectFinish({ id: id + "_base", lods: base }),
      architectFinish({ id: id + "_head", lods: ready }),
      architectFinish({ id: id + "_head_off", lods: parked }),
      { id: id + "_light", lods: levels.map((k) => headLod(kind, k, false, true)) },
      { id: id + "/preview", lods: base.map((lod, k) => turretPreview(lod, parked[k]!, forms[kind].half)) },
    ];
  });
}
