import { part, type Point, type DropModel, type Finish } from "./drop-kit.ts";
import type { SourceMesh } from "./write.ts";

type XY = [number, number];
const HUB = 1.44;

// The stamping thins towards the lip at both ends.
function stamp(m: DropModel, outline: XY[], half: number, finish: Finish, lip = 0.022): void {
  const cx = outline.reduce((sum, p) => sum + p[0], 0) / outline.length;
  const cy = outline.reduce((sum, p) => sum + p[1], 0) / outline.length;
  const ring = (z: number, scale = 1): Point[] => outline.map(([x, y]) => [cx + (x - cx) * scale, cy + (y - cy) * scale, z]);
  m.solid(
    m.level === 0 && lip > 0 ? [ring(-half, 0.88), ring(lip - half), ring(half - lip), ring(half, 0.88)] : [ring(-half), ring(half)],
    finish
  );
}

function slits(m: DropModel, x: number, y: number, z: number, finish: Finish): void {
  for (let i = -1; i <= 1; i++) {
    m.within(x + i * 0.047, y, z, 0, 0, -0.53, () => m.box(0, 0, 0, 0.021, 0.078, 0.009, finish));
  }
}

function arc(m: DropModel, inner: number, outer: number, depth: number, finish: Finish): void {
  const n = [42, 26, 17, 12][m.level]!;
  const slot = (i: number): Point[] => {
    const a = 4.62 * (i / n - 0.5),
      x = Math.sin(a),
      y = Math.cos(a);
    return [
      [inner * x, inner * y, -depth],
      [outer * x, outer * y, -depth],
      [outer * x, outer * y, depth],
      [inner * x, inner * y, depth],
    ];
  };
  let ring = slot(0);
  m.face([...ring].reverse(), finish);
  for (let i = 1; i <= n; i++) {
    const next = slot(i);
    for (let j = 0; j < 4; j++) {
      const k = (j + 1) % 4;
      m.face([ring[j]!, ring[k]!, next[k]!, next[j]!], finish);
    }
    ring = next;
  }
  m.face(ring, finish);
}

function arch(m: DropModel): void {
  arc(m, 0.742, 1.107, 0.206, "dark");
  arc(m, 0.749, 0.981, 0.224, "glass");
  if (m.level < 2) {
    arc(m, 0.721, 0.764, 0.238, "steel");
    arc(m, 0.711, 0.722, 0.058, "glass");
    arc(m, 1.012, 1.059, 0.221, "black");
  }
  for (let i = -4; i <= 4; i++) {
    m.within(0, 0, 0, 0, 0, -0.485 * i, () => {
      const tooth: XY[] =
        i === 0
          ? [
              [-0.094, 0.71],
              [0.094, 0.71],
              [0.25, 1.1],
              [0.19, 1.17],
              [-0.19, 1.17],
              [-0.25, 1.1],
            ]
          : [
              [-0.132, 0.846],
              [0.132, 0.846],
              [0.228, 1.039],
              [0.19, 1.147],
              [-0.19, 1.147],
              [-0.228, 1.039],
            ];
      stamp(m, tooth, 0.294, "silver", 0.048);
      if (i === 0) {
        stamp(
          m,
          [
            [-0.05, 0.799],
            [0.05, 0.799],
            [0.159, 1.16],
            [-0.159, 1.16],
          ],
          0.3,
          "glass",
          0
        );
        if (m.level < 2) m.rod([0, 1.17, 0], [0, 1.183, 0], 0.12, "core", 12);
      } else if (m.level === 0) {
        // Vents on both front plates and a dark spine across the back of the tooth.
        slits(m, 0, 0.973, 0.294, "black");
        slits(m, 0, 0.973, -0.294, "black");
        m.box(0, 1.144, 0, 0.074, 0.033, 0.489, "dark", 0.016, 0.006);
        m.box(0, 1.161, 0, 0.028, 0.008, 0.222, "glass", 0.009);
        for (const side of [-1, 1]) m.box(side * 0.144, 1.141, 0, 0.017, 0.015, 0.39, "steel");
      }
    });
    if (i < 4 && m.level < 2) {
      m.within(0, 0, 0, 0, 0, -0.485 * (i + 0.5), () => {
        m.box(0, 0.768, 0, 0.115, 0.137, 0.53, "steel", 0.012, m.level === 0 ? 0.018 : 0);
        if (m.level === 0) m.box(0, 0.775, 0, 0.055, 0.072, 0.541, "edge", 0.006, 0.01);
        if (m.level === 0) m.box(0, 0.716, 0, 0.09, 0.046, 0.46, "gold", 0.012, 0.009);
      });
    }
  }
}

// Two opposed roll shutters wrap the cargo. Each panel follows a concentric track.
function shell(m: DropModel, belt: boolean): void {
  const n = [16, 10, 6, 4][m.level]!;
  const point = (a: number, b: number, r: number): Point => [r * Math.sin(a), r * Math.cos(a) * Math.cos(b), r * Math.cos(a) * Math.sin(b)];
  const sector = (a: number, b: number, lo: number, hi: number, r: number, finish: Finish) => {
    m.face([point(a, lo, r), point(a, hi, r), point(b, hi, r), point(b, lo, r)], finish);
  };
  const glass = belt ? 0.085 : 0;
  for (let i = 0; i < n; i++) {
    const a = 2.73 * (i / n - 0.5),
      b = 2.73 * ((i + 1) / n - 0.5);
    const fill = (lo: number, hi: number) => {
      const seam = m.level === 0 && i % 2 === 0 ? 0.013 : 0;
      if (seam) sector(a, a + seam, lo, hi, 1, "dark");
      sector(a + seam, b, lo, hi, 1, "silver");
    };
    if (m.level < 2 || belt) {
      fill(-0.276, -glass);
      fill(glass, 0.276);
    } else fill(-0.276, 0.276);
    if (belt) {
      sector(a, b, -glass, glass, 1, "glass");
      if (m.level === 0 && i % 2 === 0) {
        m.within(0, 0, 0, 0, 0, -a, () => m.box(0, 0.999, 0, 0.099, 0.034, 0.215, "steel", 0.01, 0.008));
      }
    }
    if (m.level === 0 && i % 2 === 0 && !belt) {
      m.within(0, 0, 0, 0, 0, -(a + b) / 2, () =>
        m.within(0, 0, 0, 0, 0.126, 0, () => {
          for (let j = -1; j <= 1; j++) m.within(j * 0.037, 0.991, 0, 0.52, 0, 0, () => m.box(0, 0, 0, 0.014, 0.011, 0.084, "black"));
        })
      );
    }
    for (const q of [-0.276, 0.276]) {
      const radius = m.level < 2 ? 0.953 : 0.929;
      const rim = [point(a, q, 1), point(b, q, 1), point(b, q, radius), point(a, q, radius)];
      m.face(q < 0 ? rim : rim.reverse(), "dark");
    }
    if (m.level < 2) sector(b, a, -0.276, 0.276, 0.953, "dark");
  }
}

function frame(m: DropModel): void {
  m.within(0, HUB, 0, 0, 0, 0, () => arch(m));
  m.box(0, 0.185, 0, 1.84, 0.28, 0.91, "dark", m.level < 2 ? 0.118 : 0, m.level < 2 ? 0.032 : 0);
  m.rod([0, 0.3, 0], [0, 0.378, 0], 0.49, "steel", [28, 16, 10, 6][m.level]!, 0.445);
  m.rod([0, 0.378, 0], [0, 0.397, 0], 0.384, "glass", [28, 16, 10, 6][m.level]!);
  if (m.level === 2) m.rod([0, -0.012, 0.245], [0, 0.054, 0.245], 0.142, "core", 6);
  if (m.level < 2) {
    m.rod([0, 0.397, 0], [0, 0.404, 0], 0.088, "core", 20);
    m.within(0, 0.04, 0, 0, 0, 0, () => nozzle(m, 0.245, 1.17));
    if (m.level === 0) {
      for (const sign of [-1, 1]) {
        m.box(0.47 * sign, 0.055, 0, 0.118, 0.068, 0.795, "steel", 0.046, 0.014);
        m.box(0.47 * sign, 0.019, 0, 0.048, 0.012, 0.455, "black", 0.021, 0.004);
        m.box(0.29 * sign, 0.05, 0, 0.09, 0.069, 0.81, "steel", 0.039, 0.011);
        m.box(0.29 * sign, 0.014, 0, 0.041, 0.012, 0.541, "glass", 0.016, 0.003);
      }
      for (let i = 0; i < 6; i++) m.box(0, 0.039, -0.39 + i * 0.066, 0.441, 0.017, 0.043, "steel", 0.01, 0.004);
    }
    stamp(
      m,
      [
        [-0.58, 0.078],
        [0.58, 0.078],
        [0.421, 0.306],
        [-0.421, 0.306],
      ],
      0.488,
      "silver",
      0.021
    );
    stamp(
      m,
      [
        [-0.396, 0.071],
        [0.396, 0.071],
        [0.276, 0.257],
        [-0.276, 0.257],
      ],
      0.492,
      "dark",
      0
    );
    slits(m, 0, 0.169, 0.493, "glass");
    slits(m, 0, 0.169, -0.493, "glass");
  }
  for (const sign of [-1, 1]) {
    m.within(0.802 * sign, 0, 0, 0, 0, 0, () => {
      m.box(0, 0.418, 0, 0.465, 0.398, 0.585, "dark", m.level < 2 ? 0.07 : 0, m.level < 2 ? 0.036 : 0);
      m.rod([0, 0.43, 0], [0, 0.563, 0], 0.308, "steel", m.level === 0 ? 12 : 6, 0.232);
      m.rod([-0.18, 0.655, 0], [0.18, 0.655, 0], 0.151, "dark", m.level === 0 ? 12 : 6);
      if (m.level < 2) {
        for (const dir of [-1, 1]) {
          m.rod([dir * 0.169, 0.655, 0], [dir * 0.201, 0.655, 0], 0.129, "gold", 10, 0.102);
          if (m.level === 0) m.rod([dir * 0.201, 0.655, 0], [dir * 0.216, 0.655, 0], 0.072, "black", 8);
          m.box(0, 0.477, 0.27 * dir, 0.102, 0.084, 0.121, "gold", 0.012, 0.009);
          if (m.level === 0) {
            m.box(0, 0.542, 0.239 * dir, 0.097, 0.097, 0.165, "steel", 0.011, 0.012);
            m.box(0, 0.595, 0.21 * dir, 0.101, 0.067, 0.153, "black", 0.012, 0.01);
          }
        }
        m.box(0, 0.655, 0, 0.015, 0.31, 0.31, "glass", 0.084);
      }
    });
  }
}

function boot(m: DropModel): void {
  m.box(0.024, 0.103, 0, 0.681, 0.126, 1.111, "black", m.level < 3 ? 0.107 : 0, m.level < 2 ? 0.025 : 0);
  m.box(0.024, 0.032, 0, 0.505, 0.064, 1.023, "steel", m.level < 2 ? 0.074 : 0);
  const toe: XY[] = [
    [-0.286, 0.023],
    [0.292, 0.023],
    [0.385, 0.112],
    [0.236, 0.276],
    [0.026, 0.421],
    [-0.18, 0.421],
    [-0.299, 0.311],
  ];
  stamp(m, toe, 0.535, "silver", 0.084);
  for (const sign of [-1, 1]) {
    m.box(0.024, m.level === 0 ? -0.011 : -0.015, sign * 0.37, 0.526, 0.08, 0.252, "black", m.level < 2 ? 0.045 : 0, m.level === 0 ? 0.013 : 0);
    if (m.level >= 2) continue;
    m.box(-0.303, 0.226, sign * 0.338, 0.11, 0.114, 0.21, "steel", 0.022, 0.02);
    slits(m, 0.019, 0.229, 0.536 * sign, "black");
    if (m.level === 0) {
      m.box(0.084, 0.077, sign * 0.459, 0.358, 0.074, 0.197, "dark", 0.022, 0.014);
      m.rod([0.249, 0.17, 0.275 * sign], [0.329, 0.17, 0.275 * sign], 0.048, "steel", 10);
      m.rod([0.327, 0.17, 0.275 * sign], [0.343, 0.17, 0.275 * sign], 0.031, "gold", 8);
      for (let i = 0; i < 3; i++) m.box(0.024, -0.049, sign * (0.29 + 0.077 * i), 0.412, 0.012, 0.049, "steel", 0.016, 0.008);
      m.box(-0.142, 0.41, sign * 0.284, 0.122, 0.053, 0.223, "steel", 0.029, 0.012);
    }
  }
  if (m.level < 2) m.within(0, 0.017, 0, 0, 0, 0, () => nozzle(m, 0, 1));
  if (m.level === 2) m.rod([0, -0.039, 0], [0, 0.017, 0], 0.126, "core", 6);
}

function nozzle(m: DropModel, z: number, size: number): void {
  const n = m.level === 0 ? 16 : 8;
  m.rod([0, -0.028, z], [0, 0.075, z], 0.196 * size, "silver", n, 0.216 * size);
  m.rod([0, -0.039, z], [0, -0.028, z], 0.178 * size, "black", n, 0.182 * size);
  m.rod([0, -0.046, z], [0, -0.039, z], 0.131 * size, "core", n);
  if (m.level === 0) {
    m.rod([0, -0.05, z], [0, -0.046, z], 0.109 * size, "glass", n);
    m.rod([0, -0.055, z], [0, -0.05, z], 0.083 * size, "core", n);
  }
}

function cargo(m: DropModel, lid: boolean): void {
  const body: XY[] = [
    [-0.393, 0.012],
    [0.393, 0.012],
    [0.393, 0.136],
    [0.295, 0.244],
    [-0.295, 0.244],
    [-0.393, 0.136],
  ];
  const pad: XY[] = [
    [0.268, 0.011],
    [0.409, 0.011],
    [0.409, 0.145],
    [0.304, 0.263],
    [0.202, 0.263],
    [0.202, 0.178],
  ];
  m.within(0, 0, lid ? 0.245 : 0, 0, 0, lid ? 0 : Math.PI, () => {
    stamp(m, body, 0.245, "dark", 0.033);
    if (m.level < 3) {
      m.box(0, 0.009, 0, 0.776, 0.018, 0.461, lid ? "glass" : "black", 0.041);
      for (const sign of [-1, 1]) {
        const corner = pad.map(([x, y]): XY => [x * sign, y]);
        stamp(m, sign > 0 ? corner : corner.reverse(), 0.26, "silver", 0.025);
        if (m.level < 2) {
          m.box(sign * 0.328, 0.067, 0, 0.078, 0.151, 0.54, "steel", 0.019, 0.017);
          m.box(0, 0.045, 0.248 * sign, 0.168, 0.071, 0.016, "black", 0.004);
          m.box(0, 0.04, 0.258 * sign, 0.111, 0.018, 0.009, "glass");
          m.box(0, 0.246, 0.132 * sign, 0.33, 0.016, 0.034, "steel");
          for (const end of [-1, 1]) {
            m.within(0.058 * end, 0.024, 0.258 * sign, 0, 0, end * 0.59, () => m.box(0, 0, 0, 0.016, 0.042, 0.009, "glass"));
          }
        }
      }
    }
    if (m.level > 1) return;
    m.rod([-0.224, 0.014, -0.252], [0.224, 0.014, -0.252], 0.032, "steel", 8);
    if (m.level === 0) {
      for (const end of [-1, 1]) {
        m.rod([0.166 * end, 0.014, -0.252], [0.207 * end, 0.014, -0.252], 0.036, "gold", 8);
        m.box(0, 0.191, 0.246 * end, 0.327, 0.016, 0.009, "steel");
        for (const sign of [-1, 1]) m.box(0.142 * sign, 0.191, 0.251 * end, 0.013, 0.016, 0.006, "gold");
      }
    }
    if (lid) {
      m.box(0, 0.018, 0, 0.567, 0.037, 0.351, "black", 0.039);
      m.box(0, 0.004, 0, 0.469, 0.013, 0.264, "glass", 0.027);
      m.box(0, 0.246, 0, 0.351, 0.013, 0.12, "steel", 0.016);
      return;
    }
    m.box(0, 0.01, 0, 0.62, 0.02, 0.358, "black", 0.027);
    for (const end of [-1, 1]) {
      const x = end * 0.462;
      m.box(x, 0.081, 0, 0.033, 0.144, 0.048, "steel", 0.008, 0.008);
      for (const dy of [0.026, 0.136]) {
        m.box(end * 0.42, dy, 0, 0.118, 0.034, 0.048, "steel", 0.006, 0.006);
      }
      m.box(end * 0.117, -0.006, 0, 0.186, 0.029, 0.245, "glass", 0.036, 0.008);
      if (m.level === 0) m.box(end * 0.117, -0.023, 0, 0.132, 0.015, 0.179, "core", 0.019);
    }
    m.box(0, 0.245, 0, 0.346, 0.021, 0.179, "glass", 0.029);
  });
}

function rotor(m: DropModel): void {
  const n = m.level < 2 ? 12 : 6;
  for (let i = 0; i < n; i++) {
    m.within(0, 0, 0, (i * 2 * Math.PI) / n, 0, 0, () => {
      m.box(0, 0, 0.421, 2.08 / n, 0.035, 0.083, "dark", 0.013, m.level === 0 ? 0.009 : 0);
      if (m.level < 2) m.box(0, 0.011, 0.422, 1.53 / n, 0.022, 0.032, "glass", 0.009);
      if (m.level === 0) {
        m.box(0, 0.004, 0.359, 0.019, 0.009, 0.086, "steel");
        m.box(0, 0.006, 0.297, 0.128, 0.013, 0.011, "core");
      }
    });
  }
}

function field(m: DropModel): void {
  const steps = [15, 8, 4, 3][m.level]!;
  for (let j = 0; j < (m.level < 2 ? 4 : 2); j++) {
    let from: Point = [0, 0, 0];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        theta = j * 1.571 + t * 3.3 + 0.31 * Math.sin(t * 8);
      const radius = 0.046 + t * 0.091 + Math.sin(Math.PI * t) * 0.043;
      const p: Point = [radius * Math.sin(theta), t, radius * Math.cos(theta)];
      if (i > 0) m.rod(from, p, 0.0045, "core", 3);
      from = p;
    }
  }
}

function dust(m: DropModel): void {
  for (let i = 0; i < (m.level === 0 ? 23 : 8); i++) {
    const a = i * 2.39,
      r = 0.157 + ((i * 7) % 13) * 0.029,
      h = ((i * 13) % 23) * 0.046 - 0.479;
    const x = Math.sin(a) * r,
      z = Math.cos(a) * r,
      size = 0.005 + (i % 4) * 0.0019;
    const left: Point = [x - size, h, z - size],
      right: Point = [x + size, h, z - size];
    const tip: Point = [x, h + size * 1.7, z],
      front: Point = [x, h, z + size];
    m.face([left, front, tip], "core");
    m.face([front, right, tip], "glass");
    m.face([right, left, tip], "core");
    m.face([right, front, left], "glass");
  }
}

export function keystoneMeshes(): SourceMesh[] {
  return [
    part("keystone_frame", "blue", frame),
    part("keystone_boot", "blue", boot),
    part("keystone_shell", "blue", (m) => shell(m, false)),
    part("keystone_belt", "blue", (m) => shell(m, true)),
    part("keystone_case", "blue", (m) => cargo(m, false)),
    part("keystone_lid", "blue", (m) => cargo(m, true)),
    part("keystone_rotor", "blue", rotor),
    part("keystone_field", "blue", field),
    part("keystone_dust", "blue", dust),
  ];
}
