// Sweep the three-millimetre foot grid through the posed shingles.
import { ClearanceMesh, type Point, type Triangle } from "../scan_refit/clearance.ts";

export class SocketGrid {
  readonly interior: Uint8Array;
  readonly occupied: Uint8Array;
  readonly roof: Float64Array;
  readonly low: Point;
  readonly step: number;
  readonly size: Point;
  constructor(low: Point, step: number, size: Point) {
    this.low = low;
    this.step = step;
    this.size = size;
    const [nx, ny, nz] = size;
    this.interior = new Uint8Array(nx * ny * nz);
    this.occupied = new Uint8Array(nx * ny * nz);
    this.roof = new Float64Array(nx * nz).fill(Infinity);
  }
  /** Signed ray crossings distinguish the body from the air under an overlapping shingle. */
  measureRest(mesh: ClearanceMesh): void {
    const [nx, ny, nz] = this.size, events = new Int16Array(nx * ny * nz);
    this.project(mesh, (x, z, h, det) => {
      const y = Math.max(0, Math.ceil((h - this.low[1]) / this.step - .5));
      if (y < ny) events[(x * ny + y) * nz + z]! += det > 0 ? 1 : -1;
    }, 1e-12);
    for (let x = 0; x < nx; x++) {
      for (let z = 0; z < nz; z++) {
        let winding = 0;
        for (let y = 0; y < ny; y++) {
          const i = (x * ny + y) * nz + z;
          winding += events[i]!;
          this.interior[i] = Number(winding > 0);
        }
      }
    }
  }
  private project(
    mesh: ClearanceMesh,
    sample: (x: number, z: number, h: number, det: number) => void,
    tolerance: number,
  ): void {
    const [nx, , nz] = this.size, step = this.step, x0 = this.low[0] + step * .5, z0 = this.low[2] + step * .5;
    for (let i = 0; i < mesh.faces.length / 3; i++) {
      const [p, q, r] = mesh.triangle(i),
        ax = q[0] - p[0],
        az = q[2] - p[2],
        bx = r[0] - p[0],
        bz = r[2] - p[2],
        det = ax * bz - az * bx;
      if (Math.abs(det) < 1e-16) continue;
      const x1 = Math.max(0, Math.ceil((Math.min(p[0], q[0], r[0]) - x0) / step)),
        x2 = Math.min(nx - 1, Math.floor((Math.max(p[0], q[0], r[0]) - x0) / step));
      const z1 = Math.max(0, Math.ceil((Math.min(p[2], q[2], r[2]) - z0) / step)),
        z2 = Math.min(nz - 1, Math.floor((Math.max(p[2], q[2], r[2]) - z0) / step));
      for (let x = x1; x <= x2; x++) {
        for (let z = z1; z <= z2; z++) {
          const dx = x0 + x * step - p[0],
            dz = z0 + z * step - p[2],
            u = (dx * bz - dz * bx) / det,
            v = (ax * dz - az * dx) / det;
          if (Math.min(u, v, 1 - u - v) >= -tolerance) sample(x, z, p[1] + u * (q[1] - p[1]) + v * (r[1] - p[1]), det);
        }
      }
    }
  }
  accumulate(mesh: ClearanceMesh): void {
    const [nx, , nz] = this.size, image = new Float64Array(nx * nz).fill(-Infinity);
    this.project(mesh, (x, z, h) => {
      const i = z * nx + x;
      image[i] = Math.max(image[i]!, h);
    }, 1e-10);
    for (let i = 0; i < image.length; i++) {
      if (Number.isFinite(image[i])) this.roof[i] = Math.min(this.roof[i]!, image[i]!);
    }
    for (let i = 0; i < mesh.faces.length / 3; i++) this.voxelize(mesh.triangle(i));
  }
  private voxelize(face: Triangle): void {
    const { low, step, size } = this, [a, b, c] = face;
    const start = [0, 0, 0], end = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      start[k] = Math.max(0, Math.floor((Math.min(a[k]!, b[k]!, c[k]!) - low[k]!) / step));
      end[k] = Math.min(size[k]! - 1, Math.floor((Math.max(a[k]!, b[k]!, c[k]!) - low[k]!) / step));
      if (start[k]! > end[k]!) return;
    }
    const ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2], bx = c[0] - a[0], by = c[1] - a[1], bz = c[2] - a[2];
    const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    let major = 0;
    for (let k = 1; k < 3; k++) if (Math.abs(n[k]!) > Math.abs(n[major]!)) major = k;
    if (Math.abs(n[major]!) < 1e-22) return;
    const u = (major + 1) % 3, v = (major + 2) % 3, sign = Math.sign(n[major]!);
    const nu = [0, 0, 0], nv = [0, 0, 0], bias = [0, 0, 0];
    for (let j = 0; j < 3; j++) {
      const p = face[j]!, q = face[(j + 1) % 3]!;
      nu[j] = -sign * (q[v]! - p[v]!);
      nv[j] = sign * (q[u]! - p[u]!);
      bias[j] = -nu[j]! * p[u]! - nv[j]! * p[v]! + .5 * step * (Math.abs(nu[j]!) + Math.abs(nv[j]!)) + 1e-14;
    }
    const du = -n[u]! / n[major]!, dv = -n[v]! / n[major]!, extent = .5 * step * (Math.abs(du) + Math.abs(dv)) + 1e-12;
    const pos = [0, 0, 0];
    for (let iu = start[u]!; iu <= end[u]!; iu++) {
      const x = low[u]! + (iu + .5) * step;
      pos[u] = iu;
      for (let iv = start[v]!; iv <= end[v]!; iv++) {
        const y = low[v]! + (iv + .5) * step;
        if (
          nu[0]! * x + nv[0]! * y + bias[0]! < 0 || nu[1]! * x + nv[1]! * y + bias[1]! < 0 ||
          nu[2]! * x + nv[2]! * y + bias[2]! < 0
        ) continue;
        const h = a[major]! + du * (x - a[u]!) + dv * (y - a[v]!);
        const first = Math.max(start[major]!, Math.floor((h - extent - low[major]!) / step)),
          last = Math.min(end[major]!, Math.floor((h + extent - low[major]!) / step));
        pos[v] = iv;
        for (let k = first; k <= last; k++) {
          pos[major] = k;
          this.occupied[(pos[0]! * size[1] + pos[1]!) * size[2] + pos[2]!] = 1;
        }
      }
    }
  }
}
