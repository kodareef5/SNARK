// A struck tree bends above its roots. A struck plant moves as a whole. Both update one near instance.
import type { Registry } from "../../shared/content/registry.ts";
import { chunkCx, chunkCz, CHUNK_SIZE } from "../../shared/coords.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { nodeForms } from "../../shared/world/nodes.ts";
import type { BufferUpload, FramePacket } from "./render/packet.ts";
import { NODE_BUFFERS, type ChunkBatch } from "./render/passes/near-store.ts";
import { SWAY_REGION } from "./render/node-sway.ts";

const MS = 150;
type Batch = Pick<ChunkBatch, "data" | "places" | "at" | "slots" | "uploaded">;
type Shake = { ref: number; form: number; start: number; dx: number; dz: number; plant: boolean; upload: BufferUpload };

export class NodeShakes {
  private readonly entries: Shake[] = Array.from({ length: 16 }, () => ({
    ref: -1, form: 0, start: 0, dx: 0, dz: 0, plant: false,
    upload: { buffer: 0, data: new Uint8Array(0), slots: new Uint16Array(0), from: 0, bytes: INSTANCE_BYTES },
  }));
  private readonly forms;
  private active = 0;

  private readonly reg: Registry;
  private readonly world: CollisionWorld;
  private readonly batches: ReadonlyMap<number, Batch>;

  constructor(reg: Registry, world: CollisionWorld, batches: ReadonlyMap<number, Batch>) {
    this.reg = reg;
    this.world = world;
    this.batches = batches;
    this.forms = nodeForms(reg);
  }

  add(ref: number, nx: number, nz: number, now: number): void {
    if (ref < 0) return;
    const form = this.world.nodes?.chunks[ref >>> 16]?.kind[ref & 65535] ?? 0;
    const def = this.reg.defs[this.forms.kind[form]!];
    if (!form || this.forms.depleted[form] || def?.type !== "node" || (def.material !== "plant" && def.material !== "wood")) return;
    const length = Math.hypot(nx, nz);
    let free = -1;
    for (let i = 0; i < this.entries.length; i++) {
      const row = this.entries[i]!;
      if (row.ref === ref) { free = i; break; }
      if (free < 0 && row.ref < 0) free = i;
    }
    if (free < 0) return;
    const row = this.entries[free]!;
    if (row.ref < 0) this.active++;
    row.ref = ref;
    row.form = form;
    row.start = now;
    row.plant = def.material !== "wood";
    row.dx = length > .001 ? -nx / length : 1;
    row.dz = length > .001 ? -nz / length : 0;
  }

  write(now: number, packet: FramePacket): void {
    if (!this.active) return;
    for (let i = 0; i < this.entries.length; i++) {
      const row = this.entries[i]!;
      if (row.ref < 0) continue;
      const chunk = row.ref >>> 16, slot = row.ref & 65535, id = NODE_BUFFERS + chunk;
      const batch = this.batches.get(id), table = this.world.nodes?.chunks[chunk];
      const instance = batch?.at[slot] ?? -1;
      const age = Math.max(0, (now - row.start) / MS);
      if (age >= 1 || table?.kind[slot] !== row.form) {
        row.ref = -1;
        this.active--;
      }
      if (!batch || !table || table.kind[slot] !== row.form || instance < 0 || !batch.uploaded) continue;
      const pulse = age >= 1 ? 0 : (1 - age) ** 2 * Math.cos(age * Math.PI * 3);
      const offset = instance * INSTANCE_BYTES;
      if (row.plant) {
        const at = instance * 5;
        const x = table.x[slot]! - chunkCx(this.world.hf.dims, chunk) * CHUNK_SIZE;
        const z = table.z[slot]! - chunkCz(this.world.hf.dims, chunk) * CHUNK_SIZE;
        batch.places[at] = x + .09 * pulse * row.dx;
        batch.places[at + 2] = z + .09 * pulse * row.dz;
      } else {
        const x = Math.round(7 * pulse * row.dx), z = Math.round(7 * pulse * row.dz);
        const bits = x || z ? (x + 8) * 16 + z + 8 : 0;
        if (batch.data[offset + 14 + SWAY_REGION] === bits) continue;
        batch.data[offset + 14 + SWAY_REGION] = bits;
      }
      const upload = row.upload;
      upload.buffer = id;
      upload.data = batch.data;
      upload.slots = batch.slots;
      upload.from = offset;
      packet.uploads.push(upload);
    }
  }
}
