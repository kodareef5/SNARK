import { TEK_CLAMP, TEK_LATCH, TEK_WALL } from "../../../content/building/tek-wall.ts";

type Vertex = readonly [number, number, number];
type Polygon = readonly Vertex[];

/** Only metal standing above the field can intercept the last part of the incoming ray. */
function exposed(points: Polygon): Polygon {
  const out: Vertex[] = [];
  let a = points[points.length - 1]!;
  for (const b of points) {
    if ((b[2] > 0) !== (a[2] > 0)) {
      const t = a[2] / (a[2] - b[2]);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0]);
    }
    if (b[2] > 0) out.push(b);
    a = b;
  }
  return out;
}

function casting({ foot, cap, low, high }: typeof TEK_CLAMP | typeof TEK_LATCH): Polygon[] {
  const top = cap.map(([x, y]): Vertex => [x, y, high - TEK_WALL.fieldZ]);
  const base = foot.map(([x, y]): Vertex => [x, y, low - TEK_WALL.fieldZ]);
  const sides = base.map((p, i) => {
    const j = (i + 1) % base.length;
    return exposed([p, base[j]!, top[j]!, top[i]!]);
  });
  return [exposed(top), ...sides].filter(p => p.length >= 3);
}

const clamp = casting(TEK_CLAMP);
const latch = casting(TEK_LATCH);

/** The ray projects each raised polygon onto the field. Test its endpoint in that silhouette. */
function covered(faces: readonly Polygon[], x: number, y: number, dx: number, dy: number): boolean {
  for (const p of faces) {
    const last = p[p.length - 1]!;
    let ax = last[0] - last[2] * dx, ay = last[1] - last[2] * dy, inside = false;
    for (const q of p) {
      const bx = q[0] - q[2] * dx, by = q[1] - q[2] * dy;
      if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
      ax = bx; ay = by;
    }
    if (inside) return true;
  }
  return false;
}

/** From the field out to the collider, dx and dy are local travel per metre of depth. */
export function hardwareBlocks(u: number, v: number, entryU: number, entryV: number, dx: number, dy: number, joins = 0): boolean {
  if (!(joins & (2 | 4)) && Math.max(u, entryU) >= TEK_LATCH.foot[0][0] && covered(latch, u, v, dx, dy)) return true;
  if (Math.max(Math.abs(u), Math.abs(entryU)) < TEK_CLAMP.foot[0][0] ||
      Math.max(Math.abs(v), Math.abs(entryV)) < TEK_CLAMP.foot[1][1]) return false;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    if (joins & ((sx < 0 ? 1 : 2) | (sy < 0 ? 4 : 8))) continue;
    if (covered(clamp, sx * u, sy * v, sx * dx, sy * dy)) return true;
  }
  return false;
}
