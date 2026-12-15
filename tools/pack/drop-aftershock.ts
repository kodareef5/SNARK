import { bootAngle } from "../../client/core/render/drop-aftershock.ts";
import { part, type Point, type DropModel, type Finish } from "./drop-kit.ts";
import type { SourceMesh } from "./write.ts";

type Step = [radius: number, y: number, surface: Finish];

function drum(m: DropModel, n: number, path: Step[]): void {
  const at = (a: number, step: Step): Point => [step[0] * Math.sin(a), step[1], step[0] * Math.cos(a)];
  for (let i = 0; i < n; i++) {
    const a = i * Math.PI * 2 / n, b = (i + 1) * Math.PI * 2 / n;
    for (let j = 1; j < path.length; j++) {
      const from = path[j - 1]!, to = path[j]!;
      m.face([at(a, from), at(b, from), at(b, to), at(a, to)], to[2]);
    }
  }
}

function crown(m: DropModel): void {
  const l = m.level, n = [48, 24, 24, 12][l]!;
  if (l < 2) {
    // The outer glass sits behind the teeth. The lower tracks light the open cases.
    drum(m, n, [
      [0.22, 0.03, "dark"], [0.31, 0.03, "steel"], [0.34, 0.052, "black"],
      [0.46, 0.052, "dark"], [0.48, 0.038, "steel"], [0.52, 0.038, "core"],
      [0.58, 0.063, "dark"], [1.042, 0.063, "black"], [1.042, 0.02, "steel"],
      [1.073, 0.006, "silver"], [1.105, 0.006, "core"], [1.115, 0.016, "edge"],
      [1.115, 0.078, "glass"], [1.172, 0.078, "steel"], [1.204, 0.104, "dark"],
      [1.204, 0.134, "black"], [1.169, 0.134, "dark"], [1.169, 0.371, "glass"],
      [1.185, 0.371, "black"], [1.185, 0.421, "steel"], [1.145, 0.449, "dark"],
      [0.335, 0.481, "black"],
    ]);
    if (l === 0) {
      drum(m, 32, [[0.36, 0.49, "steel"], [0.394, 0.507, "dark"], [0.45, 0.507, "glass"], [0.491, 0.46, "steel"]]);
      for (let k = 0; k < 24; k++) {
        m.within(0, 0, 0, k * Math.PI / 12, 0, 0, () => {
          m.box(0, 0.055, 0.77, 0.086, 0.032, 0.35, "dark", 0.022);
          m.box(0, 0.038, 0.665, 0.045, 0.009, 0.074, k % 3 === 0 ? "glass" : "steel");
        });
      }
    }
  } else {
    drum(m, n, [
      [0.192, 0.018, "dark"], [1.107, 0.018, "dark"], [1.107, 0.088, "core"],
      [1.16, 0.117, "steel"], [1.16, 0.371, "glass"], [1.12, 0.431, "dark"], [0.29, 0.485, "steel"],
    ]);
  }
  m.rod([0, 0.011, 0], [0, 0.07, 0], 0.235, "glass", n / 2);
  if (l < 2) m.rod([0, 0, 0], [0, 0.018, 0], 0.126, "core", n / 2);
  m.rod([0, 0.456, 0], [0, 0.555, 0], 0.368, "steel", n / 2, 0.304);
  m.rod([0, 0.544, 0], [0, 0.58, 0], 0.273, "core", n / 2, 0.19);
  for (let i = 0; i < 12; i++) {
    m.within(0, 0, 0, i * Math.PI / 6, 0, 0, () => {
      if (l >= 2) {
        m.box(0, 0.313, 1.105, 0.368, 0.383, 0.309, "silver", 0, l === 2 ? 0.042 : 0);
        return;
      }
      const tooth = (z: number, w: number, low: number, high: number, cut: number): Point[] => [
        [-w + cut, low, z], [w - cut, low, z], [w, low + cut, z], [w, high - cut, z],
        [w - cut, high, z], [-w + cut, high, z], [-w, high - cut, z], [-w, low + cut, z],
      ];
      m.solid([
        tooth(0.475, 0.073, 0.423, 0.505, 0.013),
        tooth(0.949, 0.17, 0.349, 0.508, 0.039),
        tooth(1.118, 0.204, 0.122, 0.498, 0.041),
        tooth(1.228, 0.204, 0.122, 0.474, 0.041),
        tooth(1.255, 0.174, 0.174, 0.44, 0.014),
      ], "silver");
      if (l === 0) {
        m.box(0, 0.503, 0.782, 0.166, 0.023, 0.291, "steel", 0.02);
        m.box(0, 0.515, 0.768, 0.05, 0.008, 0.212, "dark");
        m.box(0, 0.52, 0.718, 0.024, 0.006, 0.071, i % 3 === 0 ? "core" : "gold");
      }
    });
  }
}

function boot(m: DropModel): void {
  const l = m.level;
  m.box(0, 0.069, 0, 0.483, 0.109, 0.429, "dark", l < 3 ? 0.092 : 0);
  m.box(0, 0.166, 0.04, 0.512, 0.226, 0.351, "silver", l < 2 ? 0.081 : 0, l < 3 ? 0.059 : 0);
  if (l < 3) m.rod([0, 0.008, 0], [0, 0.03, 0], 0.164, "glass", l === 0 ? 12 : 8);
  if (l >= 2) return;
  m.box(0, 0.204, -0.105, 0.447, 0.167, 0.184, "black", 0.034);
  m.rod([-0.256, 0.16, -0.056], [0.256, 0.16, -0.056], 0.048, "black");
  for (const side of [-1, 1]) {
    m.box(side * 0.212, 0.208, -0.076, 0.085, 0.264, 0.249, "steel", 0, 0.04);
    if (l === 0) {
      m.rod([side * 0.245, 0.16, -0.056], [side * 0.26, 0.16, -0.056], 0.062, "black", 12);
      m.rod([side * 0.256, 0.16, -0.056], [side * 0.27, 0.16, -0.056], 0.039, "gold", 8);
      for (let i = -1; i <= 1; i++) m.box(side * 0.204, 0.056, 0.063 * i, 0.083, 0.112, 0.045, "black");
    }
  }
  if (l === 0) {
    m.rod([0, 0, 0], [0, 0.009, 0], 0.109, "core", 12);
    m.box(0, 0.281, 0.071, 0.304, 0.014, 0.069, "steel", 0.016);
  }
}

function shocks(m: DropModel): void {
  if (m.level === 3) {
    m.box(0, 0.5, 0, 0.29, 1, 0.137, "steel");
    return;
  }
  const n = [12, 8, 6][m.level]!;
  for (const x of [-0.093, 0.093]) {
    m.rod([x, 0, 0], [x, 0.84, 0], 0.054, "edge", n);
    m.rod([x, 0.67, 0], [x, 1, 0], 0.078, "black", n);
    if (m.level < 2) {
      m.rod([x, 0.617, 0], [x, 0.701, 0], 0.081, "steel", n);
      m.rod([x, 0.186, 0], [x, 0.317, 0], 0.069, "dark", n);
      if (m.level === 0) {
        m.rod([x, 0.698, 0], [x, 0.719, 0], 0.079, "gold", n);
        m.rod([x, 0.32, 0], [x, 0.341, 0], 0.064, "steel", n);
      }
    }
  }
}

function shoulder(m: DropModel): void {
  const l = m.level;
  m.box(0, 0.65, 0.986, 0.473, 0.299, 0.402, "steel", l < 3 ? 0.053 : 0, l < 2 ? 0.048 : 0);
  if (l >= 2) return;
  m.box(0, 0.653, 1.181, 0.346, 0.132, 0.02, "dark");
  for (let j = -2; j <= 2; j++) {
    m.within(j * 0.057, 0.652, 1.19, 0, 0, -0.53, () => {
      m.box(0, 0, 0, 0.018, 0.11, 0.012, "core");
    });
  }
  if (l === 0) {
    m.box(0, 0.512, 1.058, 0.397, 0.088, 0.179, "black", 0.038);
    m.box(0, 0.787, 0.979, 0.331, 0.044, 0.193, "dark", 0.038);
    for (let i = -1; i <= 1; i++) m.box(i * 0.076, 0.81, 0.959, 0.043, 0.012, 0.126, "silver");
  }
}

function base(m: DropModel): void {
  const l = m.level;
  m.box(0, 0.2, 0, 2.121, 0.134, 1.533, "dark", 0.49, l < 2 ? 0.032 : 0);
  if (l < 2) {
    m.rod([0, 0.128, 0], [0, 0.16, 0], 0.507, "black", l === 0 ? 24 : 12, 0.58);
    m.rod([0, 0.121, 0], [0, 0.131, 0], 0.399, "glass", l === 0 ? 24 : 12);
    m.rod([0, 0.114, 0], [0, 0.13, 0], 0.336, "steel", l === 0 ? 24 : 12);
  }
  for (let i = 0; i < 4; i++) m.within(0, 0, 0, bootAngle(i), 0, 0, () => shoulder(m));
  m.box(0, 0.395, 0, 1.17, 0.299, 0.792, "black", l === 0 ? 0.133 : 0);
  for (const side of [-1, 1]) {
    const x = side * 0.902;
    m.box(x, 0.509, 0, 0.438, 0.562, 1.038, "dark", l < 3 ? 0.065 : 0, l === 0 ? 0.032 : 0);
    m.box(0, 0.284, side * 0.709, 1.193, 0.112, 0.061, "black");
    if (l === 3) continue;
    m.box(x, 0.712, 0, 0.351, 0.17, 0.624, "steel", 0.068);
    m.box(side * 1.113, 0.498, 0, 0.112, 0.478, 0.67, "silver", 0, l < 2 ? 0.051 : 0);
    m.box(side * 1.176, 0.497, 0, 0.011, 0.253, 0.472, "glass");
    if (l === 2) continue;
    m.box(side * 1.166, 0.496, 0, 0.022, 0.306, 0.527, "black");
    for (const sign of [-1, 1]) {
      m.box(x, 0.557, sign * 0.534, 0.313, 0.488, 0.168, "dark", l === 0 ? 0.041 : 0);
      m.box(side * 0.65, 0.301, sign * 0.784, 0.139, 0.274, 0.188, "silver", 0.022, l === 0 ? 0.032 : 0);
      if (l === 0) m.box(side * 0.652, 0.598, sign * 0.782, 0.084, 0.412, 0.056, "black");
    }
    for (let k = -2; k <= 2; k++) m.box(side * 1.179, 0.495 + k * 0.061, 0, 0.05, 0.022, 0.49, "dark");
  }
}

function guides(m: DropModel): void {
  for (const x of [-0.911, 0.911]) {
    m.box(x, 0.501, 0, 0.182, 1, 0.259, "dark", m.level < 3 ? 0.047 : 0);
    if (m.level < 2) {
      m.box(x, 0.173, 0, 0.227, 0.326, 0.298, "steel", 0.058);
      for (const end of [-1, 1]) {
        m.box(x, 0.594, end * 0.127, 0.049, 0.731, 0.021, "edge");
        if (m.level === 0) m.box(x + Math.sign(x) * 0.084, 0.574, end * 0.051, 0.02, 0.531, 0.026, "glass");
      }
    }
  }
}

function gate(m: DropModel): void {
  const l = m.level;
  for (const side of [-1, 1]) {
    m.box(0, 0, side * 0.781, 1.274, 0.484, 0.105, "steel", 0, l < 2 ? 0.036 : 0);
    if (l >= 2) {
      m.box(0, 0, side * 0.836, 0.962, 0.045, 0.013, "glass");
      continue;
    }
    m.box(0, 0, side * 0.834, 1.102, 0.142, 0.029, "dark");
    m.box(0, 0, side * 0.853, 0.962, 0.023, 0.013, "glass");
    if (l === 0) {
      m.box(0, 0, side * 0.867, 0.294, 0.18, 0.032, "black", 0, 0.013);
      m.box(0, 0, side * 0.882, 0.236, 0.127, 0.028, "silver", 0, 0.009);
      m.box(0, 0.178, side * 0.833, 1.014, 0.016, 0.015, "dark");
      m.box(0, 0, side * 0.898, 0.154, 0.089, 0.013, "dark", 0, 0.004);
      m.box(0, 0, side * 0.905, 0.115, 0.047, 0.007, "tier");
    }
  }
}

function caseFace(m: DropModel, active: boolean): void {
  const l = m.level;
  if (l >= 3) return;
  if (!active) m.box(0, 0.353, 0, 0.249, 0.092, 0.065, "silver", 0, l === 0 ? 0.015 : 0);
  m.box(0, 0.23, 0.022, 0.06, 0.101, 0.058, "gold");
  if (l >= 2) return;
  m.box(0, 0.065, 0.012, 0.244, 0.087, 0.059, "steel", 0, l === 0 ? 0.014 : 0);
  m.box(0, 0.265, 0.013, 0.126, 0.075, 0.058, "black");
  if (l === 0) {
    m.box(0, 0.207, 0.056, 0.047, 0.038, 0.011, "black");
    m.box(0, 0.209, 0.063, 0.029, 0.014, 0.009, "gold");
    for (const side of [-1, 1]) {
      m.box(side * 0.101, 0.074, 0, 0.049, 0.109, 0.093, "silver", 0.009, 0.011);
      m.box(side * 0.117, 0.211, 0.01, 0.017, 0.205, 0.056, "steel");
    }
  }
}

function handle(m: DropModel): void {
  for (const x of [-0.068, 0.068]) m.box(x, 0.014, 0, 0.019, 0.061, 0.029, "steel");
  m.box(0, 0.042, 0, 0.151, 0.026, 0.029, "edge", 0, 0.006);
}

function rack(m: DropModel): void {
  const l = m.level;
  m.box(0, -0.018, 0, 1.328, 0.036, 1.335, "steel", 0.201);
  m.box(0, -0.087, 0, 1.177, 0.114, 0.954, "dark", l < 2 ? 0.122 : 0);
  if (l === 3) {
    for (const x of [-0.39, 0.39]) m.box(x, 0.207, 0, 0.518, 0.411, 1.055, "dark");
    return;
  }
  for (const x of [-0.522, -0.261, 0.261, 0.522]) {
    const depth = Math.abs(x) > 0.4 ? 0.449 : 0.571;
    m.box(x, 0.219, 0, 0.237, 0.371, depth * 2, "dark", l === 0 ? 0.029 : 0, l < 2 ? 0.019 : 0);
    m.box(x, 0.017, 0, 0.194, 0.048, depth * 2, "black");
    for (const side of [-1, 1]) {
      m.within(x, 0, side * depth, side > 0 ? 0 : Math.PI, 0, 0, () => {
        caseFace(m, false);
        if (l === 0) {
          m.within(0, 0.404, -0.07, 0, 0, 0, () => handle(m));
          m.box(0, 0.407, -depth * 0.62, 0.149, 0.017, 0.155, "steel", 0.027);
        }
      });
    }
  }
}

function drawer(m: DropModel): void {
  const l = m.level;
  m.box(0, 0.192, 0.273, 0.243, 0.318, 0.567, "dark", l === 0 ? 0.019 : 0, l < 2 ? 0.023 : 0);
  m.within(0, 0, 0.554, 0, 0, 0, () => caseFace(m, true));
  m.box(0, 0.017, 0.233, 0.225, 0.048, 0.589, "steel");
  if (l === 3) return;
  m.box(0, 0.351, 0.271, 0.228, 0.033, 0.519, "glass");
  if (l === 2) return;
  for (const x of [-0.121, 0.121]) {
    m.box(x, 0.044, 0.277, 0.017, 0.041, 0.531, "edge");
    m.box(x, 0.273, 0.277, 0.015, 0.029, 0.531, "steel");
    for (let j = 1; j <= 3; j++) m.box(x, 0.175, j * 0.131, 0.014, 0.192, 0.021, "black");
  }
  for (let j = 0; j < 3; j++) {
    const z = 0.118 + 0.146 * j;
    m.box(0, 0.362, z, 0.166, 0.014, 0.118, "steel", l === 0 ? 0.022 : 0, l === 0 ? 0.007 : 0);
    m.box(0, 0.369, z, 0.121, 0.011, 0.078, "tier", l === 0 ? 0.017 : 0);
  }
}

function lid(m: DropModel): void {
  const l = m.level;
  m.box(0, 0.056, 0.274, 0.251, 0.094, 0.574, "steel", l < 2 ? 0.033 : 0, l < 2 ? 0.017 : 0);
  if (l >= 2) return;
  m.box(0, 0.012, 0.281, 0.172, 0.008, 0.436, "black");
  m.box(0, 0.103, 0.257, 0.175, 0.014, 0.242, "dark", 0.029);
  m.box(0, 0.053, 0.568, 0.196, 0.072, 0.034, "black");
  m.box(0, 0.032, 0.589, 0.123, 0.024, 0.017, "gold");
  for (const x of [-0.095, 0.095]) {
    m.box(x, 0.056, 0.541, 0.058, 0.099, 0.119, "silver", l === 0 ? 0.011 : 0, l === 0 ? 0.012 : 0);
    if (l === 0) m.box(x, 0.019, 0.278, 0.034, 0.045, 0.491, "edge");
  }
  if (l === 0) {
    m.rod([-0.119, 0.006, 0], [0.119, 0.006, 0], 0.019, "gold");
    m.within(0, 0.095, 0.442, 0, 0, 0, () => handle(m));
  }
}

export function aftershockMeshes(): SourceMesh[] {
  return [
    part("aftershock_base", "red", base),
    part("aftershock_boot", "red", boot),
    part("aftershock_shocks", "red", shocks),
    part("aftershock_guides", "red", guides),
    part("aftershock_crown", "red", crown),
    part("aftershock_gate", "red", gate),
    part("aftershock_rack", "red", rack),
    part("aftershock_drawer", "red", drawer),
    part("aftershock_lid", "red", lid),
  ];
}
