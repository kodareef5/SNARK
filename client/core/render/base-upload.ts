// A frame draws its old mesh until the new level and its surface are both on the card.

import type { BaseMade } from "./base-bake.ts";
import { MeshSender } from "./mesh-sender.ts";
import type { FramePacket } from "./packet.ts";

interface Sending<T> {
  slot: number;
  bytes: number;
  tag: T;
  left: number;
  key: number;
}

export class BaseUploads<T> {
  private readonly sender = new MeshSender<Sending<T>>(Infinity);
  private readonly pending = new Map<number, Sending<T>>();
  private readonly drops = new Set<number>();
  bytes = 0;

  get waiting(): number { return this.pending.size; }

  add(key: number, slot: number, m: BaseMade, tag: T): void {
    this.cancel(key);
    const mesh = m.groups.find(g => g.mesh >= 0)?.mesh ?? 0;
    const bytes = m.data.length + m.piece.length + m.surface.length;
    const entry = { key, slot, bytes, tag, left: 2 };
    this.bytes += bytes;
    this.pending.set(key, entry);
    this.sender.add({ mesh, slot, level: 0, data: m.data, piece: m.piece, bounds: m.bounds, indexCount: m.indexCount, indexBytes: m.indexBytes }, entry);
    this.sender.add({ mesh, slot: slot + 1, of: slot, level: 0, data: m.surface, skinAt: m.surface.length, indexCount: 0, indexBytes: m.indexBytes }, entry);
  }

  cancel(key: number): void {
    const entry = this.pending.get(key);
    if (!entry) return;
    this.sender.cancel(entry);
    this.discard(entry.slot);
    this.bytes -= entry.bytes;
    this.pending.delete(key);
  }

  /** Drops go in the next packet since the shell applies drops before this frame's uploads. */
  discard(slot: number): void { this.drops.add(slot); }

  /** A lost context has already released every slot. */
  reset(): void {
    this.sender.clear(() => {});
    this.drops.clear();
    this.pending.clear();
    this.bytes = 0;
  }

  step(p: FramePacket, budget: { readonly left: number; spend(bytes: number): void }, done: (tag: T) => void): void {
    for (const slot of this.drops) p.assetDrops.push(slot + 1, slot);
    this.drops.clear();
    const bytes = this.sender.step(p, (entry) => {
      if (--entry.left !== 0) return;
      this.bytes -= entry.bytes;
      this.pending.delete(entry.key);
      done(entry.tag);
    }, budget.left);
    budget.spend(bytes);
  }
}
