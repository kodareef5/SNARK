import { registerDeck } from "./deck-pose.ts";
// A settled chunk draws its distant pieces in their frame. Their instances cover the wait for the worker.
import { STRUCT_UNITS, YAW_UNITS } from "../../../shared/coords.ts";
import { INSTANCE_BYTES } from "../../../shared/pack/pack.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import type { Frame } from "../../../shared/world/lattice/frames.ts";
import { isTekWall, type TekWallKinds } from "../../../shared/world/lattice/tek-walls.ts";
import type { ChunkTable, StructureStore } from "../../../shared/world/structures.ts";
import type { Assets } from "../assets/assets.ts";
import { baseSource, makeBase, type BaseMade, type BaseSource } from "./base-bake.ts";
import { BaseDraws } from "./base-draw.ts";
import { BaseLayout, baseRequest, type BaseOrigin, type BasePart } from "./base-layout.ts";
import { BaseStates } from "./base-states.ts";
import { BaseUploads } from "./base-upload.ts";
import type { Camera } from "./camera.ts";
import type { Casting } from "./casting.ts";
import type { CityMaker } from "./citymake.ts";
import type { Draws } from "./draws.ts";
import type { Hiding } from "./hide.ts";
import { QUIET_MS, REMAKE_MS, SETTLED_MS } from "./mesh-quiet.ts";
import { MESH_SLOT, NEAR_SLOTS, NEAR_SLOT_SPAN } from "./near-slots.ts";
import { DRAW_PIECE, InstanceWriter, type FramePacket } from "./packet.ts";
import type { ChunkBatch } from "./passes/near-store.ts";
import type { PieceLooks } from "./piece-state.ts";
import { PIECE_MADE_AT, PIECE_MADE_BITS, PIECE_STAGE, PIECE_STATE_AT } from "./piece-fit.ts";

export const BASE_MERGE_M = 40;
const BASE_SLOTS = NEAR_SLOTS + NEAR_SLOT_SPAN;
export const isBaseSlot = (slot: number): boolean => slot >= BASE_SLOTS && slot < BASE_SLOTS + NEAR_SLOT_SPAN;
const meshSlot = (id: number): number => BASE_SLOTS + 2 * (id % (NEAR_SLOT_SPAN / 2));
const MESH_BYTES = 16 * 1024 ** 2;
const TURN = 2 * Math.PI / YAW_UNITS;
const RESERVE = "base meshes";
const NO_JUMP = new Int32Array(0);
const FRAME_SLOT = Uint16Array.of(MESH_SLOT);
let nextJob = 1;

interface Cover {
  layout: BaseLayout;
  selected: Uint8Array;
  owners: Uint16Array;
}

interface Resident extends Cover {
  mesh: BaseMade;
  slot: number;
  bytes: number;
}

interface FrameMesh {
  frame?: Frame;
  origin: BaseOrigin;
  parts: BasePart[];
  far: Uint8Array;
  buffer: number;
  instance: InstanceWriter;
  yaw: number;
  pending: number;
  retryAt: number;
  lastUsed: number;
  dirty: boolean;
  made: number;
  active: Resident | null;
}

interface Chunk {
  table: ChunkTable;
  batch: ChunkBatch;
  layout: BaseLayout;
  shape: number;
  version: number;
  changed: number;
  since: number;
  touched: Float64Array;
  frames: Map<number, FrameMesh>;
  jumps: Int32Array;
  update: boolean;
}

interface Order extends Cover {
  chunk: number;
  work: FrameMesh;
  bytes: number;
}

export class BaseMeshes {
  private readonly chunks = new Map<number, Chunk>();
  moved = false;
  private readonly anchors = new WeakMap<Frame, BaseOrigin>();
  private readonly orders = new Map<number, Order>();
  private readonly uploads = new BaseUploads<{ order: Order; resident: Resident }>();
  private readonly states: BaseStates;
  private readonly draws: BaseDraws;
  readonly eligible: Uint8Array;
  private readonly assets: Assets;
  private readonly packet: FramePacket;
  private readonly put: Draws;
  private readonly casting: Casting;
  private readonly sources = new Map<number, BaseSource | null>();
  private maker: CityMaker | null = null;
  private now = 0;
  private asked = false;
  private retry = -Infinity;
  private sweepAt = -Infinity;
  private serial = 0;
  private bytes = 0;
  private reserved = 0;

  constructor(assets: Assets, packet: FramePacket, put: Draws, casting: Casting, reg: Registry, pieces: PieceLooks, meshOf: Uint16Array, tek: TekWallKinds, missing: number) {
    this.assets = assets;
    this.packet = packet;
    this.put = put;
    this.casting = casting;
    this.states = new BaseStates(packet);
    this.draws = new BaseDraws(packet, put, casting, assets);
    this.eligible = Uint8Array.from(reg.defs, (d, k) => {
      if (d?.type !== "structure" || d.class === "static" || !reg.pieceItem[k] && !reg.forms?.def[k]) return 0;
      if (d.lit || d.flames || d.ablaze || d.motion || d.paint || d.bent || d.device?.use === "Shield" || reg.opens[k] || reg.lights[k] || isTekWall(tek, k)) return 0;
      const mesh = meshOf[k]!;
      if (mesh === missing || mesh >= assets.table.count) return 0;
      // Three colour regions fit beside the state. A fixture that uses more keeps its instance.
      return Number(pieces.flag[mesh] === DRAW_PIECE || !(d.made || d.colors?.slice(2).some(v => v !== 0)));
    });
    for (let k = 0; k < meshOf.length; k++) {
      if (reg.opens[k]) this.eligible[reg.opens[k]!] = 0;
      if (reg.lights[k]) this.eligible[reg.lights[k]!] = 0;
    }
  }

  begin(now: number, maker: CityMaker | null, enabled: boolean): void {
    this.draws.begin();
    this.sources.clear();
    this.asked = now < this.retry;
    this.now = now;
    if (this.maker !== maker) {
      for (const c of this.chunks.values()) for (const w of c.frames.values()) this.cancel(w);
      this.maker = maker;
    }
    if (!enabled) for (const id of this.chunks.keys()) this.drop(id);
    let made: BaseMade | null;
    while ((made = this.maker?.based?.() ?? null)) this.receive(made);
    this.uploads.step(this.packet, this.assets.residency, ({ order, resident }) => this.activate(order, resident));
  }

  end(): void {
    if (this.now >= this.sweepAt) {
      this.sweepAt = this.now + QUIET_MS;
      for (const id of this.chunks.keys()) {
        const c = this.chunks.get(id)!;
        let held = false;
        for (const w of c.frames.values()) {
          if (w.active && !w.pending && this.now - w.lastUsed >= REMAKE_MS) {
            this.evict(w.active);
            this.states.unbind(id, w.buffer);
            w.active = null;
            w.dirty = c.update = true;
          }
          held ||= !!(w.active || w.pending);
        }
        if (!held) this.states.release(id);
      }
    }
    this.assets.residency.spend(this.states.flush());
    const bytes = this.bytes + this.uploads.bytes;
    if (bytes !== this.reserved) this.assets.residency.reserve(RESERVE, this.reserved = bytes);
  }

  finish(hiding: Hiding): void {
    this.draws.finish(hiding);
  }

  /** A refused level or surface leaves the whole frame's mesh to its instances. */
  refused(slot: number): boolean {
    if (!isBaseSlot(slot)) return false;
    const pair = slot - (slot % 2);
    for (const c of this.chunks.values()) for (const w of c.frames.values()) {
      if (w.pending && meshSlot(w.pending) === pair) this.cancel(w);
      if (w.active?.slot !== pair) continue;
      this.evict(w.active);
      w.active = null;
      w.dirty = true;
      c.update = true;
    }
    this.retry = this.now + QUIET_MS;
    return true;
  }

  reset(): void {
    this.uploads.reset();
    this.orders.clear();
    for (const chunk of this.chunks.keys()) {
      const c = this.chunks.get(chunk)!;
      for (const w of c.frames.values()) {
        const r = w.active;
        w.dirty ||= w.pending !== 0 || !r || r.layout !== c.layout;
        w.yaw = -1;
        w.pending = 0;
        if (!r) continue;
        w.active = null;
        this.bytes -= r.bytes;
        c.update = true;
        if (r.layout !== c.layout) continue;
        w.pending = r.mesh.id;
        const order = { chunk, work: w, layout: r.layout, owners: r.owners, selected: r.selected, bytes: r.bytes };
        this.uploads.add(w.buffer, r.slot, r.mesh, { order, resident: r });
      }
    }
    this.states.reset();
  }

  drop(id: number): void {
    const c = this.chunks.get(id);
    if (!c) return;
    for (const w of c.frames.values()) this.forget(id, w);
    this.states.release(id);
    this.chunks.delete(id);
  }

  private cancel(w: FrameMesh): void {
    if (!w.pending) return;
    this.orders.delete(w.pending);
    this.uploads.cancel(w.buffer);
    w.pending = 0;
    w.dirty = true;
  }

  private forget(chunk: number, w: FrameMesh): void {
    this.cancel(w);
    if (w.active) this.evict(w.active);
    w.active = null;
    this.states.unbind(chunk, w.buffer);
    if (w.yaw !== -1) this.packet.drops.push(w.buffer);
  }

  private evict(r: Resident): void {
    this.uploads.discard(r.slot);
    this.bytes -= r.bytes;
  }

  private origin(f: Frame | undefined, x: number, z: number): BaseOrigin {
    if (!f) return { x, y: 0, z, yaw: 0 };
    let origin = this.anchors.get(f);
    if (!origin || f.poseVersion > 0) {
      origin = { x: f.ox / STRUCT_UNITS, y: f.oy / STRUCT_UNITS, z: f.oz / STRUCT_UNITS, yaw: f.yaw };
      this.anchors.set(f, origin);
    }
    return origin;
  }

  private layout(id: number, t: ChunkTable, b: ChunkBatch, store: StructureStore, x: number, z: number): Chunk {
    const layout = new BaseLayout(b, t, this.eligible);
    const changed = new Set<number>();
    let c = this.chunks.get(id);
    if (c && (c.table !== t || c.batch.cells !== b.cells)) { this.drop(id); c = undefined; }
    if (!c) {
      c = { table: t, batch: b, layout, shape: t.shape, version: -1, changed: -Infinity, since: this.now, touched: new Float64Array(t.high).fill(-Infinity), frames: new Map(), jumps: NO_JUMP, update: true };
      this.chunks.set(id, c);
    } else {
      const old = c.layout;
      if (c.touched.length < t.high) {
        const grown = new Float64Array(t.high).fill(-Infinity);
        grown.set(c.touched);
        c.touched = grown;
      }
      for (let s = 0; s < Math.max(old.first.length, t.high); s++) {
        if ((old.first[s] ?? -1) < 0 && (layout.first[s] ?? -1) < 0) continue;
        if (layout.same(s, old)) continue;
        changed.add(old.frame[s]!);
        changed.add(layout.frame[s]!);
        c.changed = this.now;
        c.touched[s] = this.now;
        const before = c.frames.get(old.frame[s]!);
        // A slot that changes frame must stop reading the old frame's faces before the new frame can use its state.
        if (before?.active && (layout.first[s] ?? -1) >= 0 && old.frame[s] !== layout.frame[s]) { this.evict(before.active); before.active = null; }
      }
      c.layout = layout;
      c.batch = b;
      c.shape = t.shape;
      c.update = true;
      for (const gid of c.frames.keys()) if (!layout.parts.has(gid)) {
        this.forget(id, c.frames.get(gid)!);
        c.frames.delete(gid);
      }
    }
    for (const gid of layout.parts.keys()) {
      const parts = layout.parts.get(gid)!;
      const had = c.frames.get(gid);
      if (had) {
        if (changed.has(gid)) {
          this.cancel(had);
          had.dirty = true;
        }
        const previous = new Map(had.parts.map(p => [p.mesh * b.cells * 2 + p.block, p]));
        for (const part of parts) {
          const before = previous.get(part.mesh * b.cells * 2 + part.block);
          if (!before) continue;
          part.source = before.source;
          part.shadow = before.shadow;
          part.level = before.level;
        }
        // A rebuilt near batch has current world transforms. Keep the existing local mesh
        // and draw it against the very same frame the new instances were written from.
        if (had.frame?.poseVersion) had.origin = this.origin(had.frame, x, z);
        had.parts = parts;
        continue;
      }
      const frame = store.frames.get(gid);
      const buffer = 8 * 2 ** 20 + this.serial++;
      c.frames.set(gid, { frame, origin: this.origin(frame, x, z), parts, far: new Uint8Array(b.cells), buffer, instance: new InstanceWriter(new Uint8Array(INSTANCE_BYTES)), yaw: -1, pending: 0, retryAt: -Infinity, lastUsed: this.now, dirty: true, made: -Infinity, active: null });
    }
    if (!c.frames.size) this.states.release(id);
    return c;
  }

  /** Returns signed run ends for the instance path. A negative end skips pieces the mesh already drew. */
  chunk(id: number, t: ChunkTable, b: ChunkBatch, store: StructureStore, cam: Camera, x: number, z: number, open: boolean, view: number, seen: boolean, reach: number, casts: Uint8Array): Int32Array {
    this.moved = false;
    if (!b.basePieces) { this.drop(id); return NO_JUMP; }
    let c = this.chunks.get(id);
    if (!c || c.table !== t || c.batch !== b || c.shape !== t.shape) c = this.layout(id, t, b, store, x, z);
    for (const w of c.frames.values()) {
      const f = w.frame, origin = w.origin;
      const ox = f ? f.ox / STRUCT_UNITS : origin.x, oy = f ? f.oy / STRUCT_UNITS : origin.y, oz = f ? f.oz / STRUCT_UNITS : origin.z;
      const yaw = f?.yaw ?? 0, turn = (yaw - origin.yaw) * TURN, cos = Math.cos(turn), sin = Math.sin(turn);
      const dx = cam.x - ox, dz = cam.z - oz;
      const eyeX = origin.x + cos * dx - sin * dz, eyeY = origin.y + cam.y - oy, eyeZ = origin.z + sin * dx + cos * dz;
      const moved = ox !== origin.x || oy !== origin.y || oz !== origin.z || yaw !== origin.yaw;
      this.moved ||= moved;
      if (!seen && !moved) continue;
      this.choose(c, w, eyeX, eyeY, eyeZ, casts);
      this.order(id, c, w, x, z);
      if (!w.active) continue;
      if (f?.mount) registerDeck(this.packet,f.gid,w.buffer);
      if (w.yaw !== yaw) {
        w.instance.set(0, 0, 0, 0, yaw, 0);
        this.packet.uploads.push({ buffer: w.buffer, data: w.instance.bytes, slots: FRAME_SLOT });
        w.yaw = yaw;
      }
      this.draws.draw(w.active.mesh, w.active.slot, w.buffer, w.parts[0]!.mesh, ox, oy, oz, yaw, cam, open || !!b.rooms?.near(eyeX, eyeY, eyeZ, reach), view, w.far);
    }
    if (c.update || t.version !== c.version) this.follow(id, c);
    return c.jumps;
  }

  private choose(c: Chunk, w: FrameMesh, x: number, y: number, z: number, casts: Uint8Array): void {
    const b = c.batch, box = b.zone;
    for (let cell = 0; cell < b.cells; cell++) {
      const i = cell * 6;
      const d = Math.hypot(Math.max(box[i]! - x, x - box[i + 3]!, 0), Math.max(box[i + 1]! - y, y - box[i + 4]!, 0), Math.max(box[i + 2]! - z, z - box[i + 5]!, 0));
      const far = Number(d >= BASE_MERGE_M && Number.isFinite(d));
      if (far) w.lastUsed = this.now;
      if (far !== w.far[cell]) c.update = true;
      w.far[cell] = far;
    }
    for (const part of w.parts) {
      const cell = part.block % b.cells;
      let source = null, shadow = null;
      if (w.far[cell]) {
        const mesh = part.mesh, at = part.box, box = b.cellBox;
        const d = Math.hypot(Math.max(box[at]! - x, x - box[at + 3]!, 0), Math.max(box[at + 1]! - y, y - box[at + 4]!, 0), Math.max(box[at + 2]! - z, z - box[at + 5]!, 0)) / b.cellReach[at / 6]!;
        part.level = this.assets.choose(this.assets.table.error[mesh]!, d, part.level);
        const key = this.assets.residency.slot(mesh, part.level);
        let visible = this.sources.get(key);
        if (visible === undefined) {
          this.assets.wantTextured(mesh, part.level, d);
          const held = this.put.drawable(mesh, part.level, DRAW_PIECE);
          visible = held < 0 ? null : baseSource(this.assets, mesh, held, this.put.ready);
          this.sources.set(key, visible);
        }
        source = visible;
        if (source && this.assets.tier.shadows.size > 0) {
          const c = this.casting.cascades, out = this.casting.pairs;
          const mask = casts[cell]! & c.fits(this.assets.table.radius[mesh]!);
          const n = c.entries(mask, this.assets.table.error[mesh]!, this.assets.held(mesh), out);
          let level = this.assets.heldLevel(mesh, this.assets.table.error[mesh]!.length - 1);
          if (n > 0) {
            level = out[0]!;
            for (let i = 1; i < n; i++) level = Math.min(level, out[i * 2]!);
          }
          // A cascade skipped on this frame keeps the level already made for it.
          shadow = n === 0 && part.shadow ? part.shadow : level === source.level || level < 0 ? source : baseSource(this.assets, mesh, level, false) ?? source;
        }
      }
      if (source !== part.source || shadow !== part.shadow) w.dirty = true;
      part.shadow = shadow;
      part.source = source;
    }
  }

  private order(id: number, c: Chunk, w: FrameMesh, x: number, z: number): void {
    if (!w.dirty || w.pending || this.asked || this.now < w.retryAt || this.orders.size + this.uploads.waiting >= (this.maker?.flights ?? 3) || this.now - c.since < QUIET_MS) return;
    const still = this.now - c.changed;
    if (still < SETTLED_MS || (Number.isFinite(c.changed) && this.now - w.made < REMAKE_MS)) return;
    if (!w.parts.some(p => p.source)) return;
    let room = this.assets.gpuBudget / 4 - this.bytes - this.uploads.bytes;
    for (const order of this.orders.values()) room -= order.bytes;
    // Instances cover a change of level when the card cannot hold both meshes at once.
    if (w.active && room < w.active.bytes) {
      room += w.active.bytes;
      this.evict(w.active);
      w.active = null;
      c.update = true;
    }
    if (room <= 0) return;
    room = Math.min(MESH_BYTES, room);
    const request = baseRequest(nextJob++, c.layout, w.parts, c.batch.cells, x, z, w.origin, c.touched, this.now - QUIET_MS, room);
    if (!request || !this.states.take(id, c.table.high)) { w.retryAt = this.now + QUIET_MS; return; }
    // Recently changed slots join after the full quiet interval, even if the rest settled early.
    w.dirty = still < QUIET_MS;
    this.asked = true;
    w.pending = request.job.id;
    this.orders.set(w.pending, { chunk: id, work: w, layout: c.layout, owners: request.owners, selected: request.selected, bytes: request.bytes });
    if (this.maker?.base) this.maker.base(request.job);
    else this.receive(makeBase(request.job));
  }

  private receive(m: BaseMade): void {
    const o = this.orders.get(m.id);
    if (!o) return;
    this.orders.delete(m.id);
    const c = this.chunks.get(o.chunk), w = o.work;
    if (!c || w.pending !== m.id) return;
    const slot = meshSlot(m.id);
    const resident = { layout: o.layout, owners: o.owners, selected: o.selected, mesh: m, slot, bytes: m.data.length + m.piece.length + m.surface.length };
    this.uploads.add(w.buffer, slot, m, { order: o, resident });
  }

  private activate(o: Order, r: Resident): void {
    const c = this.chunks.get(o.chunk), w = o.work;
    if (!c || w.pending !== r.mesh.id) {
      this.uploads.discard(r.slot);
      if (w.pending === r.mesh.id) this.cancel(w);
      return;
    }
    if (w.active) this.evict(w.active);
    w.active = r;
    w.pending = 0;
    w.made = this.now;
    this.bytes += r.bytes;
    this.states.bind(o.chunk, w.buffer);
    c.update = true;
  }

  private follow(id: number, c: Chunk): void {
    const b = c.batch, t = c.table, layout = c.layout;
    let jumps = c.jumps;
    if (c.update) jumps = NO_JUMP;
    for (const w of c.frames.values()) {
      const a = w.active;
      if (!a) continue;
      if (c.update && !jumps.length) jumps = new Int32Array(b.meshAt);
      for (const s of a.owners) {
        if (!c.update && t.mod[s]! <= c.version) continue;
        const old = a.layout.first[s]!, current = layout.first[s] ?? -1;
        const on = current >= 0 && c.touched[s]! <= w.made && w.far[a.layout.block[old]! % b.cells] === 1 && layout.same(s, a.layout);
        const p = (b.at[s] ?? -1) * INSTANCE_BYTES;
        this.states.set(id, s, on, p >= 0 ? b.data[p + PIECE_STATE_AT]! & PIECE_STAGE : 0, p >= 0 ? b.data[p + PIECE_MADE_AT]! & PIECE_MADE_BITS : 0, b.data[p + 14], b.data[p + 15], b.data[p + 16]);
        if (!c.update || !on) continue;
        let before = old;
        for (let i = current; i >= 0; i = layout.next[i]!) {
          if (a.selected[before]) jumps[i] = -1;
          before = a.layout.next[before]!;
        }
      }
    }
    if (c.update) {
      let end = jumps.length, hide = false;
      for (let i = jumps.length - 1; i >= 0; i--) {
        const skip = jumps[i]! < 0;
        if (skip !== hide) end = i + 1;
        jumps[i] = skip ? -end : end;
        hide = skip;
      }
      c.jumps = jumps;
    }
    c.version = t.version;
    c.update = false;
  }
}
