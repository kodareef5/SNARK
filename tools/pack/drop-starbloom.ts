import { part, type DropModel, type Finish, type Point } from "./drop-kit.ts";
import type { SourceMesh } from "./write.ts";

const TAU = Math.PI * 2;
type Section = [height: number, halfWidth: number, back: number, face: number];

// Each leaf narrows to fit the cone. The dark channel stays visible between its cheeks.
function leaf(m: DropModel, finish: Finish, rows: Section[], bevel = 0): void {
  m.solid(rows.map(([y, w, b, f]): Point[] => {
    const l = -w, r = w;
    const d = Math.min(w * .46, (f - b) * .43, bevel);
    return d ? [[l + d, y, b], [l, y, b + d], [l, y, f - d], [l + d, y, f],
      [r - d, y, f], [r, y, f - d], [r, y, b + d], [r - d, y, b]]
      : [[l, y, b], [l, y, f], [r, y, f], [r, y, b]];
  }), finish);
}

function hinge(m: DropModel, radius: number): void {
  const n = m.level === 0 ? 12 : 6;
  m.rod([-.28, 0, 0], [.28, 0, 0], radius, "black", n);
  if (m.level < 2) for (const s of [-1, 1]) {
    m.rod([.17 * s, 0, 0], [.24 * s, 0, 0], radius * 1.08, "gold", n);
    if (!m.level) {
      m.rod([.25 * s, 0, 0], [.29 * s, 0, 0], radius * .97, "steel", n);
      m.rod([.29 * s, 0, 0], [.302 * s, 0, 0], radius * .68, "dark", 8);
      m.rod([.302 * s, 0, 0], [.304 * s, 0, 0], radius * .37, "gold", 6);
    }
  }
}

function foot(m: DropModel): void {
  const l = m.level;
  const skin: Section[] = [[.02, .21, -.054, .063], [.23, .242, -.094, .094],
    [.73, .129, -.078, .074], [.98, .029, -.028, .038]];
  leaf(m, "silver", l === 3 ? [skin[0]!, skin[1]!, skin[3]!] : skin, l < 2 ? .04 : 0);
  if (l < 3) {
    leaf(m, "steel", [[.03, .292, -.032, .041], [.23, .25, -.046, .059], [.75, .093, -.031, .034], [.975, .019, -.009, .014]]);
    leaf(m, "dark", [[.06, .134, -.084, -.048], [.23, .157, -.112, -.082],
      [.7, .066, -.091, -.052], [.92, .029, -.032, -.021]]);
    hinge(m, .08);
  }
  leaf(m, "glass", [[.084, .06, -.095, -.044], [.23, .071, -.121, -.082],
    [.7, .039, -.099, -.049], [.92, .017, -.043, -.018]]);
  if (!l) {
    for (let i = 0; i < 4; i++) {
      const y = .245 + .141 * i, z = -.125 + .007 * i;
      m.within(0, y, z, 0, .078, 0, () => {
        m.box(0, 0, 0, .09 - i * .012, .06, .048, "core", .006, .011);
      });
    }
    for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
      const x = side * (.184 - .017 * i);
      m.within(x, .36 + .072 * i, -.089 + .002 * i, 0, .031, .38 * side, () => {
        m.box(0, 0, 0, .019, .058, .007, "black");
      });
    }
  }
}

function seal(m: DropModel, profile: Section[], rise = 0): void {
  if (m.level === 3) return;
  // The returns below the bevels meet at the six corners when the shell locks.
  const band: Section[] = profile.map(([h, , back, face], index) => {
    const z = .47 * (back + face);
    const end = index === profile.length - 1;
    const w = (.604 + z + rise) * (end && z < -.43 ? .375 : .591);
    return [h + (index === 0 ? .012 : end ? -.007 : 0), w, z - .023, z + .022];
  });
  leaf(m, "dark", band);
  if (!m.level) leaf(m, "glass", band.map(([y, w, b, f], j) => [
    y + (j === 0 ? .008 : j === band.length - 1 ? -.009 : 0), w * .86, b + .011, f + .009,
  ]));
}

function petal(m: DropModel): void {
  const l = m.level;
  const blade: Section[] = [
    [.025, .241, -.107, .088], [.38, .301, -.06, .204], [.922, .324, .006, .234],
    [1.09, .291, -.046, .182], [1.546, .083, -.444, -.278], [1.69, .017, -.561, -.506],
  ];
  const shell = l < 2 ? blade : [blade[0]!, blade[2]!, blade[5]!];
  leaf(m, "silver", shell, l < 2 ? .07 : 0);
  seal(m, shell);
  if (l < 3) {
    hinge(m, .096);
    const bed: Section[] = [[.042, .145, -.134, -.08], [.38, .17, -.088, -.028],
      [.922, .162, -.021, .039], [1.09, .155, -.072, -.01], [1.546, .052, -.476, -.408],
      [1.662, .012, -.556, -.512]];
    leaf(m, "dark", l < 2 ? bed : [bed[0]!, bed[2]!, bed[5]!], !l ? .018 : 0);
  }
  const run: Section[] = [[.093, .062, -.135, -.079], [.38, .073, -.096, -.05],
    [.922, .078, -.031, .01], [1.09, .073, -.079, -.016], [1.546, .026, -.479, -.402],
    [1.649, .009, -.553, -.51]];
  leaf(m, "glass", l < 2 ? run : [run[0]!, run[2]!, run[5]!]);
  if (l > 1) {
    if (l === 2) leaf(m, "glass", [[.13, .03, .1, .13], [.922, .041, .22, .25], [1.64, .01, -.48, -.44]]);
    return;
  }
  // The reverse presents a tapered raised spine and a trace of light while airborne.
  leaf(m, "steel", [[.095, .153, .091, .136], [.38, .177, .171, .223],
    [.924, .148, .2, .265], [1.09, .133, .145, .205], [1.61, .026, -.4, -.354]], .021);
  leaf(m, "glass", [[.117, .026, .13, .151], [.38, .047, .206, .236], [.924, .041, .253, .28],
    [1.09, .032, .172, .219], [1.61, .011, -.38, -.341]]);
  for (let i = 0; i < 6; i++) {
    const y = .249 + .17 * i, z = i <= 4 ? -.147 + .021 * i : -.108;
    m.within(0, y, z, 0, i <= 4 ? .126 : -.69, 0, () => {
      leaf(m, "glass", [[-.051, .072, -.028, .057], [.051, .072, -.028, .057]], !l ? .018 : 0);
      m.box(0, 0, -.03, .103, .067, .01, "core");
    });
  }
  if (l) return;
  for (const side of [-1, 1]) {
    m.within(.221 * side, .57, .216, 0, .054, -.04 * side, () => {
      for (let i = 0; i < 3; i++) m.box(0, i * .068, 0, .076, .026, .015, "black");
    });
  }
}

function ramp(m: DropModel): void {
  const l = m.level;
  const rail: Section[] = [[0, .257, -.055, .081], [.18, .278, -.063, .092],
    [.94, .293, -.048, .132], [1.046, .243, -.018, .091]];
  leaf(m, "silver", rail, l < 2 ? .032 : 0);
  seal(m, rail.slice(0, 3));
  leaf(m, "dark", [[.035, .19, -.071, -.05], [.93, .215, -.055, -.024], [1, .186, -.041, -.015]]);
  leaf(m, "steel", [[.051, .123, .076, .107], [.94, .156, .113, .169], [1.023, .181, .085, .117]]);
  leaf(m, "glass", [[.065, .039, .104, .122], [.94, .041, .161, .183], [1.02, .067, .111, .132]]);
  if (l > 1) return;
  hinge(m, .084);
  for (let i = 0; i < 4; i++) {
    m.within(0, .166 + .212 * i, -.071 + .0035 * i, 0, .017, 0, () => {
      m.box(0, 0, 0, .364 + .013 * i, .191, .031, "steel", .008, !l ? .008 : 0);
    });
  }
  if (!l) for (const s of [-1, 1]) {
    m.within(.233 * s, .504, -.052, 0, .017, -.025 * s, () => {
      m.box(0, 0, 0, .014, .802, .018, "edge");
      for (let i = 0; i < 3; i++) m.box(0, -.329 + i * .327, -.009, .042, .051, .01, "gold");
    });
    m.within(.209 * s, .607, .116, 0, .053, .256 * s, () => {
      for (let i = 0; i < 3; i++) m.box(0, i * .061, 0, .082, .022, .011, "black");
    });
  }
}

function cap(m: DropModel): void {
  const point: Section[] = [[0, .275, -.095, .057], [.113, .237, -.137, .009],
    [.579, .061, -.496, -.383], [.69, .016, -.568, -.528]];
  leaf(m, "silver", point, m.level < 2 ? .053 : 0);
  seal(m, point, .081);
  leaf(m, "glass", [[.011, .068, .035, .071], [.114, .086, -.011, .023],
    [.58, .016, -.399, -.376], [.694, .009, -.55, -.521]]);
  if (m.level < 2) {
    leaf(m, "dark", [[0, .125, -.11, -.06], [.113, .133, -.156, -.115],
      [.58, .042, -.503, -.467]], .013);
  }
}

function hub(m: DropModel): void {
  const l = m.level, n = l < 2 ? 12 : 6;
  m.rod([0, -.285, 0], [0, -.154, 0], .339, "steel", n, .563);
  m.rod([0, -.154, 0], [0, .013, 0], l < 2 ? .564 : .797, "dark", n);
  m.box(0, .239, 0, 1.041, .45, .69, "dark", .154, l < 2 ? .052 : 0);
  m.box(0, .414, 0, 1.063, .097, .716, "silver", .146, l < 2 ? .018 : 0);
  m.box(0, .475, 0, .98, .037, .64, "glass", .13);
  if (l < 3) {
    m.rod([0, -.298, 0], [0, -.282, 0], .236, "glass", n);
    m.box(0, .063, 0, 1.083, .113, .74, "steel", .16, l < 2 ? .021 : 0);
    for (const az of [0, Math.PI]) {
      m.within(0, .388, 0, az, 0, 0, () => {
        m.within(0, 0, .37, 0, 0, Math.PI / 4, () => {
          m.box(0, 0, 0, .202, .202, .047, "dark");
          if (l < 2) m.box(0, 0, .024, .161, .161, .029, "edge", .01, .008);
          m.box(0, 0, .044, .123, .123, .022, "glass");
          if (!l) m.box(0, 0, .062, .074, .074, .031, "core", .012, .015);
        });
        for (const s of [-1, 1]) {
          m.box(.363 * s, -.103, .338, .076, .322, .078, "silver", .018, l < 2 ? .021 : 0);
          if (l < 2) {
            m.box(.297 * s, -.268, .351, .084, .184, .06, "gold", .016, .023);
            m.box(.295 * s, -.131, .343, .029, .112, .016, "black");
            if (!l) {
              m.box(.216 * s, .011, .358, .116, .025, .006, "black");
              for (let i = 0; i < 3; i++) m.box((.18 + .038 * i) * s, .013, .361, .022, .017, .005, "tier");
              m.rod([.363 * s, .014, .376], [.363 * s, .014, .382], .018, "steel", 6);
            }
          }
        }
      });
    }
  }
  if (l < 2) {
    for (const side of [-1, 1]) {
      m.within(.52 * side, .238, 0, side * Math.PI / 2, 0, 0, () => {
        m.box(0, 0, 0, .34, .217, .041, "steel", .019, .018);
        m.box(0, 0, .021, .239, .083, .016, "black");
        if (!l) for (const s of [-1, 1]) {
          m.box(.079 * s, 0, .029, .053, .026, .008, "glass");
          m.box(.11 * s, -.113, .021, .051, .063, .027, "gold", .009, .009);
        }
      });
    }
    for (let k = 0; k < 6; k++) {
      m.within(0, 0, 0, k * TAU / 6, 0, 0, () => {
        m.box(0, -.109, .529, .372, .242, .152, "dark", .031, !l ? .029 : 0);
        if (k % 3) {
          m.box(0, -.023, .635, .211, .126, .185, "steel", .025, .017);
        }
        if (!l) {
          m.box(0, -.1, .609, .196, .114, .053, "steel", .014, .018);
          m.box(0, -.098, .637, .12, .032, .012, "glass");
        }
      });
    }
  }
}

function lid(m: DropModel): void {
  const l = m.level;
  m.box(0, .07, 0, 1.071, .141, .726, "silver", .15, l < 2 ? .033 : 0);
  if (l < 3) {
    m.box(0, .011, 0, 1.008, .041, .677, "glass", .124);
    m.rod([0, .138, 0], [0, .154, 0], .171, "dark", 8);
    m.rod([0, .155, 0], [0, .16, 0], .143, "glass", 8);
  }
  if (l < 2) for (const s of [-1, 1]) {
    m.box(.297 * s, .076, 0, .065, .152, .737, "steel", .019, .019);
    if (!l) {
      for (const end of [-1, 1]) {
        m.box(.297 * s, .154, end * .29, .045, .012, .062, "gold", .008);
        m.box(.297 * s, .067, end * .369, .027, .039, .005, "black");
      }
      m.box(.186 * s, .082, 0, .172, .122, .739, "silver", .027, .016);
    }
  }
}

function diamond(m: DropModel, n: number, r: number, h: number): void {
  const rim = (a: number): Point => [r * Math.sin(a), 0, r * Math.cos(a)];
  for (let i = 0; i < n; i++) {
    const a = rim(TAU * i / n), b = rim(TAU * (i + 1) / n);
    const c: Point = [a[0] * .58 + b[0] * .12, h * .37, a[2] * .58 + b[2] * .12];
    if (!m.level && r > .12) {
      m.face([a, b, c], "glass");
      m.face([a, c, [0, h, 0]], i % 3 ? "glass" : "core");
      m.face([b, [0, h, 0], c], "glass");
    } else m.face([a, b, [0, h, 0]], "glass");
    m.face([b, a, [0, -h, 0]], i % 4 ? "glass" : "core");
  }
}

function prism(m: DropModel): void {
  const l = m.level, n = l < 2 ? 8 : 6;
  diamond(m, n, .246, .541);
  if (l < 3) for (const a of [0, Math.PI]) {
    m.within(0, 0, 0, 0, a, 0, () => {
      m.rod([0, .337, 0], [0, .436, 0], .146, "steel", n, .068);
      if (l < 2) for (let i = 0; i < 4; i++) {
        m.within(0, 0, 0, i * TAU / 4, 0, 0, () => {
          leaf(m, "gold", [[.315, .058, .087, .17], [.344, .064, .077, .182], [.439, .039, .038, .092]],
            !l ? .018 : 0);
          if (!l) {
            leaf(m, "silver", [[.327, .023, .157, .189], [.436, .016, .085, .102]]);
          }
        });
      }
    });
  }
}

function shards(m: DropModel): void {
  for (let i = 0; i < (m.level < 2 ? 9 : 4); i++) {
    const a = i * TAU / 9, r = .39 + .064 * (i % 3);
    m.within(r * Math.sin(a), Math.sin(i * 4.4) * .305, r * Math.cos(a), a, Math.sin(i) * .76, i * .7, () => {
      const size = .019 + .009 * (i % 3);
      diamond(m, 4, size, 1.74 * size);
    });
  }
}

function current(m: DropModel, lift: boolean): void {
  const n = m.level < 2 ? 9 : 4;
  const point = (a: number, f: number): Point => {
    const r = lift ? .029 + f * f * .428 : .018 + .026 * Math.sin(f * Math.PI);
    return [r * Math.sin(a + 5 * f), lift ? -2.51 * f : f, r * Math.cos(a + 5 * f)];
  };
  for (let j = 0; j < 3; j++) {
    const a = TAU * j / 3;
    for (let k = 0; k < n; k++) {
      const width = lift ? .019 * (1 - .85 * k / n) : .006;
      m.rod(point(a, k / n), point(a, (k + 1) / n), width, k % 3 ? "glass" : "core", 3, .87 * width);
    }
  }
}

export function starbloomMeshes(): SourceMesh[] {
  return [
    part("starbloom_hub", "green", hub),
    part("starbloom_lid", "green", lid),
    part("starbloom_foot", "green", foot),
    part("starbloom_petal", "green", petal),
    part("starbloom_ramp", "green", ramp),
    part("starbloom_cap", "green", cap),
    part("starbloom_prism", "green", prism),
    part("starbloom_shards", "green", shards),
    part("starbloom_thread", "green", m => current(m, false)),
    part("starbloom_lift", "green", m => current(m, true)),
  ];
}
