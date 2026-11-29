import { YAW_UNITS } from "../../coords.ts";
import { HALF_SIDE } from "../frame.ts";
import type { Frame, LatticePose } from "./frames.ts";

/** Where a piece rests on a deck, in lattice units along the frame's axes. */
export interface DeckPose {
  fr: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export function deckLocal(f: Frame, x: number, y: number, z: number, yaw: number): DeckPose {
  const ax = f.basis[0]!, az = f.basis[1]!;
  const dx = x - f.ox, dz = z - f.oz;
  const scale = HALF_SIDE / (ax * ax + az * az);
  return {
    fr: f.gid, x: (dx * ax + dz * az) * scale, y: y - f.oy,
    z: (dz * ax - dx * az) * scale, yaw: (yaw - f.yaw) & (YAW_UNITS - 1),
  };
}

export function deckWorld(f: Frame, p: DeckPose, out: LatticePose): void {
  const ax = f.basis[0]!, az = f.basis[1]!;
  out.x = f.ox + Math.round((p.x * ax - p.z * az) / HALF_SIDE);
  out.z = f.oz + Math.round((p.x * az + p.z * ax) / HALF_SIDE);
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
