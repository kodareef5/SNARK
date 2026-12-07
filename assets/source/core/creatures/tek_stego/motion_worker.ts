// Python sends compact commands followed by little-endian point and index buffers on stdin.
import { readSync, writeSync } from "node:fs";
import { ClearanceMesh, type Point } from "../scan_refit/clearance.ts";
import { SocketGrid } from "./socket_grid.ts";

function read(bytes: Uint8Array): boolean {
  let n = 0;
  while (n < bytes.byteLength) {
    const got = readSync(0, bytes, n, bytes.byteLength - n, null);
    if (!got && n === 0) return false;
    if (!got) throw new Error("Incomplete geometry command");
    n += got;
  }
  return true;
}
type Payload = Float64Array | Int32Array | Uint8Array;
function take<T extends Payload>(value: T): T {
  if (!read(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))) throw new Error("Missing geometry data");
  return value;
}
function send(value: Payload): void {
  const view = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  let n = 0;
  while (n < view.byteLength) n += writeSync(1, view, n, view.byteLength - n);
}
const meshes = new Map<number, ClearanceMesh>();
const header = Buffer.alloc(4);
let grid: SocketGrid | undefined;
while (read(header)) {
  const command = Buffer.alloc(header.readUint32LE());
  if (!read(command)) throw new Error("Missing geometry command");
  const args = JSON.parse(command.toString());
  const [op, id] = args;
  if (op === "new") {
    meshes.set(id, new ClearanceMesh(take(new Float64Array(args[2])), take(new Int32Array(args[3]))));
    continue;
  }
  const mesh = meshes.get(id);
  if (!mesh) throw new Error("Unknown clearance surface: " + id);
  switch (op) {
    case "release":
      meshes.delete(id);
      break;
    case "pose":
      mesh.pose(args[2]);
      break;
    case "deform":
      mesh.deform(take(new Float64Array(args[2])));
      break;
    case "distance":
      send(Float64Array.of(mesh.distance(meshes.get(args[2])!, args[3] ?? Infinity)));
      break;
    case "series": {
      const other = meshes.get(args[2])!;
      const transforms = take(new Float64Array(args[3] * 12));
      const limits = take(new Float64Array(args[3]));
      for (let frame = 0; frame < limits.length; frame++) {
        mesh.pose(transforms.subarray(frame * 12, (frame + 1) * 12));
        limits[frame] = mesh.distance(other, limits[frame]);
      }
      mesh.pose([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
      send(limits);
      break;
    }
    case "inside":
      send(Uint8Array.of(Number(mesh.ray(args[2], args[3]).facing > 0)));
      break;
    case "depth": {
      const points = take(new Float64Array(args[2] * 3)), up: Point = args[3], reach: number = args[4];
      const out = new Float64Array(args[2]), direction: Point = [-up[0], -up[1], -up[2]];
      for (let i = 0; i < out.length; i++) {
        const origin: Point = [
          points[3 * i]! + reach * up[0],
          points[3 * i + 1]! + reach * up[1],
          points[3 * i + 2]! + reach * up[2],
        ];
        out[i] = reach - mesh.ray(origin, direction).distance;
      }
      send(out);
      break;
    }
    case "grid":
      grid = new SocketGrid(args[2], args[3], args[4]);
      grid.measureRest(mesh);
      break;
    case "step":
      grid!.accumulate(mesh);
      break;
    case "finish":
      send(grid!.interior);
      send(grid!.occupied);
      send(grid!.roof);
      grid = undefined;
      break;
    default:
      throw new Error("Unknown clearance command: " + op);
  }
}
