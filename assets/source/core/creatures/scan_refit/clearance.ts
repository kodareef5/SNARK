// Double-precision triangle distances, ray hits and refittable bounds for the art audits.
export type Point = readonly [number, number, number];
export type Triangle = readonly [Point, Point, Point];

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (
  a: Point,
  b: Point,
): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const advance = (a: Point, u: Point, t: number): Point => [a[0] + u[0] * t, a[1] + u[1] * t, a[2] + u[2] * t];
const unit = (n: number) => Math.min(1, Math.max(0, n));
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

function transform(p: Point, m: ArrayLike<number>): Point {
  const [x, y, z] = p;
  return [
    m[0]! * x + m[1]! * y + m[2]! * z + m[3]!,
    m[4]! * x + m[5]! * y + m[6]! * z + m[7]!,
    m[8]! * x + m[9]! * y + m[10]! * z + m[11]!,
  ];
}

function segmentSquared(p: Point, u: Point, q: Point, v: Point): number {
  const r = sub(p, q), a = dot(u, u), b = dot(u, v), c = dot(v, v), d = dot(u, r), e = dot(v, r);
  const n = cross(u, v), det = dot(n, n);
  let s = det > 0 ? unit((b * e - c * d) / det) : 0;
  const t = c > 0 ? unit((b * s + e) / c) : 0;
  s = a > 0 ? unit((b * t - d) / a) : 0;
  const delta = advance(advance(r, u, s), v, -t);
  return dot(delta, delta);
}

function insideProjection(p: Point, face: Triangle, n: Point): boolean {
  for (let i = 0; i < 3; i++) {
    const a = face[i]!, b = face[(i + 1) % 3]!;
    if (dot(cross(sub(b, a), sub(p, a)), n) < 0) return false;
  }
  return true;
}

function triangleSquared(a: Triangle, b: Triangle, best: number): number {
  for (let side = 0; side < 2; side++) {
    const source = side ? b : a, target = side ? a : b;
    const n = cross(sub(target[1], target[0]), sub(target[2], target[0])), norm = dot(n, n);
    if (!norm) continue;
    const heights = [
      dot(n, sub(source[0], target[0])),
      dot(n, sub(source[1], target[0])),
      dot(n, sub(source[2], target[0])),
    ];
    const gap = Math.max(Math.min(...heights), -Math.max(...heights));
    if (gap > 0 && gap * gap >= best * norm) return best;
    for (let i = 0; i < 3; i++) {
      const p = source[i]!, j = (i + 1) % 3, h = heights[i]!, k = heights[j]!;
      if (h * k < 0 && insideProjection(advance(p, sub(source[j]!, p), h / (h - k)), target, n)) return 0;
      const d = h * h / norm;
      if (d < best && insideProjection(p, target, n)) best = d;
    }
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      best = Math.min(best, segmentSquared(a[i]!, sub(a[(i + 1) % 3]!, a[i]!), b[j]!, sub(b[(j + 1) % 3]!, b[j]!)));
    }
  }
  return best;
}

type Box = [number, number, number, number, number, number];
const empty = (): Box => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
function include(box: Box, x: number, y: number, z: number): void {
  box[0] = Math.min(box[0], x);
  box[1] = Math.min(box[1], y);
  box[2] = Math.min(box[2], z);
  box[3] = Math.max(box[3], x);
  box[4] = Math.max(box[4], y);
  box[5] = Math.max(box[5], z);
}
function boxGap(a: Box, b: Box): number {
  const x = Math.max(0, a[0] - b[3], b[0] - a[3]),
    y = Math.max(0, a[1] - b[4], b[1] - a[4]),
    z = Math.max(0, a[2] - b[5], b[2] - a[5]);
  return x * x + y * y + z * z;
}
interface Node {
  box: Box;
  world: Box;
  epoch: number;
  begin: number;
  end: number;
  left: number;
  right: number;
}

export class ClearanceMesh {
  private points: ArrayLike<number>;
  private matrix: ArrayLike<number> = identity;
  private epoch = 0;
  private nodes: Node[] = [];
  private order: Int32Array;
  readonly faces: ArrayLike<number>;
  constructor(points: ArrayLike<number>, faces: ArrayLike<number>) {
    this.faces = faces;
    if (!faces.length || faces.length % 3) throw new Error("Clearance needs triangles");
    this.points = points;
    this.order = Int32Array.from({ length: faces.length / 3 }, (_, i) => i);
    const centres = new Float64Array(faces.length);
    for (let i = 0; i < faces.length; i++) {
      for (let k = 0; k < 3; k++) centres[i - i % 3 + k]! += points[3 * faces[i]! + k]!;
    }
    const build = (begin: number, end: number): number => {
      const id = this.nodes.length,
        node: Node = { begin, end, left: -1, right: -1, box: empty(), world: empty(), epoch: -1 };
      this.nodes.push(node);
      if (end - begin <= 4) this.refitNode(node);
      else {
        const region = empty();
        for (let i = begin; i < end; i++) {
          const c = this.order[i]! * 3;
          include(region, centres[c]!, centres[c + 1]!, centres[c + 2]!);
        }
        const sx = region[3] - region[0], sy = region[4] - region[1], sz = region[5] - region[2];
        const k = sx >= sy && sx >= sz ? 0 : sy >= sz ? 1 : 2;
        this.order.subarray(begin, end).sort((a, b) => centres[3 * a + k]! - centres[3 * b + k]!);
        const mid = (begin + end) >>> 1;
        node.left = build(begin, mid);
        node.right = build(mid, end);
        this.refitNode(node);
      }
      return id;
    };
    build(0, this.order.length);
  }
  private refitNode(node: Node): void {
    const box = node.box;
    box[0] = box[1] = box[2] = Infinity;
    box[3] = box[4] = box[5] = -Infinity;
    if (node.left >= 0) {
      const a = this.nodes[node.left]!.box, b = this.nodes[node.right]!.box;
      for (let k = 0; k < 3; k++) {
        box[k] = Math.min(a[k]!, b[k]!);
        box[k + 3] = Math.max(a[k + 3]!, b[k + 3]!);
      }
    } else {for (let i = node.begin; i < node.end; i++) {
        for (let j = 0; j < 3; j++) {
          const v = 3 * this.faces[3 * this.order[i]! + j]!;
          include(box, this.points[v]!, this.points[v + 1]!, this.points[v + 2]!);
        }
      }}
  }
  pose(matrix: ArrayLike<number>): void {
    this.matrix = Float64Array.from(matrix);
    this.epoch++;
  }
  deform(points: ArrayLike<number>): void {
    this.points = points;
    this.matrix = identity;
    this.epoch++;
    for (let i = this.nodes.length - 1; i >= 0; i--) this.refitNode(this.nodes[i]!);
  }
  private bounds(node: Node): Box {
    if (this.matrix === identity) return node.box;
    if (node.epoch !== this.epoch) {
      const b = node.box, m = this.matrix, out = node.world;
      for (let i = 0; i < 3; i++) {
        let lo = m[i * 4 + 3]!, hi = lo;
        for (let k = 0; k < 3; k++) {
          const a = m[i * 4 + k]! * b[k]!, c = m[i * 4 + k]! * b[k + 3]!;
          lo += Math.min(a, c);
          hi += Math.max(a, c);
        }
        out[i] = lo - 1e-12;
        out[i + 3] = hi + 1e-12;
      }
      node.epoch = this.epoch;
    }
    return node.world;
  }
  triangle(face: number): Triangle {
    const vertex = (i: number): Point => {
      const v = 3 * this.faces[3 * face + i]!, row: Point = [this.points[v]!, this.points[v + 1]!, this.points[v + 2]!];
      return this.matrix === identity ? row : transform(row, this.matrix);
    };
    return [vertex(0), vertex(1), vertex(2)];
  }
  /** Exact distance up to the supplied search limit, including edge/face crossings. */
  distance(other: ClearanceMesh, limit = Infinity): number {
    let best = limit * limit;
    function visit(a: ClearanceMesh, ia: number, b: ClearanceMesh, ib: number): void {
      const na = a.nodes[ia]!, nb = b.nodes[ib]!;
      if (boxGap(a.bounds(na), b.bounds(nb)) >= best) return;
      if (na.left < 0 && nb.left < 0) {
        for (let i = na.begin; i < na.end; i++) {
          const t = a.triangle(a.order[i]!);
          for (let j = nb.begin; j < nb.end; j++) {
            best = triangleSquared(t, b.triangle(b.order[j]!), best);
            if (best <= 1e-22) {
              best = 0;
              return;
            }
          }
        }
      } else if (nb.left < 0 || (na.left >= 0 && na.end - na.begin >= nb.end - nb.begin)) {
        let near = na.left, far = na.right;
        if (boxGap(a.bounds(a.nodes[near]!), b.bounds(nb)) > boxGap(a.bounds(a.nodes[far]!), b.bounds(nb))) {
          [near, far] = [far, near];
        }
        visit(a, near, b, ib);
        visit(a, far, b, ib);
      } else visit(b, ib, a, ia);
    }
    visit(this, 0, other, 0);
    return Math.sqrt(best);
  }
  ray(origin: Point, direction: Point): { distance: number; facing: number } {
    let distance = Infinity, facing = 0;
    const visit = (id: number): void => {
      const node = this.nodes[id]!, box = this.bounds(node);
      let near = 0, far = distance;
      for (let k = 0; k < 3; k++) {
        const o = origin[k]!, d = direction[k]!;
        if (Math.abs(d) < 1e-15) {
          if (o < box[k]! - 1e-12 || o > box[k + 3]! + 1e-12) return;
        } else {
          const a = (box[k]! - o) / d, b = (box[k + 3]! - o) / d;
          near = Math.max(near, Math.min(a, b));
          far = Math.min(far, Math.max(a, b));
          if (near > far + 1e-12) return;
        }
      }
      if (node.left >= 0) {
        visit(node.left);
        visit(node.right);
        return;
      }
      for (let i = node.begin; i < node.end; i++) {
        const t = this.triangle(this.order[i]!),
          a = sub(t[1], t[0]),
          b = sub(t[2], t[0]),
          p = cross(direction, b),
          det = dot(a, p);
        if (Math.abs(det) < 1e-18) continue;
        const offset = sub(origin, t[0]), q = cross(offset, a), u = dot(offset, p) / det, v = dot(direction, q) / det;
        if (u < -1e-10 || v < -1e-10 || u + v > 1 + 1e-10) continue;
        const h = dot(b, q) / det;
        if (h >= 0 && h < distance) {
          distance = h;
          facing = dot(cross(a, b), direction);
        }
      }
    };
    visit(0);
    return { distance, facing };
  }
}
