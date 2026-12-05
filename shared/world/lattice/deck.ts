import { YAW_UNITS } from "../../coords.ts";
import { HALF_SIDE } from "../frame.ts";
import { dirVector, worldOf } from "./basis.ts";
import { keyAnchor, keyDir } from "./module.ts";
import type { Frame, LatticePose } from "./frames.ts";

/** Where a piece rests on a deck, in lattice units along the frame's axes. */
export interface DeckPose {
  fr: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Wall fixtures measure from their wall's anchor, along its edge. Both words are zero for loose cargo. */
  k0: number;
  k1: number;
}

const anchor = new Int32Array(4);
const basis = new Int32Array(4);

/** The origin and +X vector for this attachment. Lattice edges stay exact on a turning triangular base. */
function deckAxes(f: Frame, k0: number, k1: number): void {
  if (k0) {
    keyAnchor(k0, k1, anchor, 0);
    worldOf(f.basis, f.ox, f.oz, anchor, 0, basis, 0);
    dirVector(f.basis, keyDir(k1), basis, 2);
  } else {
    basis[0] = f.ox;
    basis[1] = f.oz;
    basis[2] = f.basis[0]!;
    basis[3] = f.basis[1]!;
  }
}

export function deckLocal(f: Frame, x: number, y: number, z: number, yaw: number, k0 = 0, k1 = 0): DeckPose {
  deckAxes(f, k0, k1);
  const ax = basis[2]!, az = basis[3]!;
  const dx = x - basis[0]!, dz = z - basis[1]!;
  const scale = HALF_SIDE / (ax * ax + az * az);
  return {
    fr: f.gid, x: (dx * ax + dz * az) * scale, y: y - f.oy,
    z: (dz * ax - dx * az) * scale, yaw: (yaw - f.yaw) & (YAW_UNITS - 1), k0, k1,
  };
}

export function deckWorld(f: Frame, p: DeckPose, out: LatticePose): void {
  deckAxes(f, p.k0, p.k1);
  const ax = basis[2]!, az = basis[3]!;
  out.x = basis[0]! + Math.round((p.x * ax - p.z * az) / HALF_SIDE);
  out.z = basis[1]! + Math.round((p.x * az + p.z * ax) / HALF_SIDE);
  out.y = f.oy + p.y;
  out.yaw = (f.yaw + p.yaw) & (YAW_UNITS - 1);
  out.tw = 0;
}

const EMPTY: ReadonlyMap<number, DeckPose> = new Map();

/** Loose pieces keep a place on the deck without taking a wall or floor slot. */
export class DeckPieces {
  private readonly byFrame = new Map<number, Map<number, DeckPose>>();
  private readonly byRef = new Map<number, DeckPose>();

  private readonly changed: (chunk: number) => void;

  constructor(changed: (chunk: number) => void) {
    this.changed = changed;
  }

  of(gid: number): ReadonlyMap<number, DeckPose> {
    return this.byFrame.get(gid) ?? EMPTY;
  }

  at(ref: number): DeckPose | undefined {
    return this.byRef.get(ref);
  }

  bind(ref: number, pose: DeckPose): void {
    this.drop(ref);
    let pieces = this.byFrame.get(pose.fr);
    if (!pieces) this.byFrame.set(pose.fr, pieces = new Map());
    pieces.set(ref, pose);
    this.byRef.set(ref, pose);
  }

  drop(ref: number): void {
    const pose = this.byRef.get(ref);
    if (!pose) return;
    this.byRef.delete(ref);
    const pieces = this.byFrame.get(pose.fr)!;
    pieces.delete(ref);
    if (pieces.size === 0) this.byFrame.delete(pose.fr);
  }

  clear(gid: number): void {
    for (const ref of this.of(gid).keys()) {
      this.byRef.delete(ref);
      this.changed(Math.floor(ref / 65536));
    }
    this.byFrame.delete(gid);
  }
}
