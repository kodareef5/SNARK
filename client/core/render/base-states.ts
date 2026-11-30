// A base chunk keeps a texel for each slot it can draw. Its frames share those slots.

import type { FramePacket } from "./packet.ts";
import { CITY_PIECE_ROWS, PIECE_IN_MESH, PIECE_KEYS, PIECE_ROWS, PIECE_WEAR_SHIFT, WEAR_STAGE, rowPlace } from "./pieces.ts";

interface ChunkRows {
  pages: number[];
  buffers: Set<number>;
}

export class BaseStates {
  private readonly chunks = new Map<number, ChunkRows>();
  private readonly free: number[] = [];
  private readonly low = new Uint16Array(PIECE_ROWS).fill(PIECE_KEYS);
  private readonly high = new Uint16Array(PIECE_ROWS);
  private readonly used = new Uint16Array(PIECE_ROWS);
  private readonly dirty = new Set<number>();

  private readonly packet: FramePacket;

  constructor(packet: FramePacket) {
    this.packet = packet;
    for (let r = PIECE_ROWS - 1; r >= CITY_PIECE_ROWS; r--) this.free.push(r);
  }

  /** Takes enough rows for slots below high. If the rows are full, instances keep drawing. */
  take(chunk: number, high: number): boolean {
    const rows: ChunkRows = this.chunks.get(chunk) ?? { pages: [], buffers: new Set<number>() };
    const need = Math.max(1, Math.ceil(high / PIECE_KEYS));
    if (need > 16 || need > rows.pages.length + this.free.length) return false;
    if (rows.pages.length >= need) return true;
    while (rows.pages.length < need) rows.pages.push(this.free.pop()!);
    this.chunks.set(chunk, rows);
    const root = rows.pages[0]!, table = this.packet.pieceRowsOf[root]!;
    table[4] = root;
    for (let i = 0; i < need; i += 2) table[rowPlace(i >> 1)] = rows.pages[i]! | ((rows.pages[i + 1] ?? 0) << 8);
    this.packet.pieceStamp[root]!++;
    return true;
  }

  /** Gives a mesh instance buffer the rows of its chunk. */
  bind(chunk: number, buffer: number): void {
    const rows = this.chunks.get(chunk)!;
    this.packet.pieceRowOf.set(buffer, rows.pages[0]!);
    rows.buffers.add(buffer);
  }

  unbind(chunk: number, buffer: number): void {
    if (this.chunks.get(chunk)?.buffers.delete(buffer)) this.packet.pieceRowOf.delete(buffer);
  }

  /** A slot's first byte holds visibility, stage and the owner's material. Its next three are the dyes. */
  set(chunk: number, slot: number, visible: boolean | number, stage: number, made: number, dye0 = 0, dye1 = 0, dye2 = 0): void {
    const row = this.chunks.get(chunk)!.pages[Math.floor(slot / PIECE_KEYS)]!, key = slot & (PIECE_KEYS - 1);
    const state = this.packet.pieces, at = (row * PIECE_KEYS + key) * 4;
    const r = (visible ? PIECE_IN_MESH : 0) | ((stage & WEAR_STAGE) << PIECE_WEAR_SHIFT) | (made << 3);
    if (state[at] === r && state[at + 1] === dye0 && state[at + 2] === dye1 && state[at + 3] === dye2) return;
    state[at] = r;
    state[at + 1] = dye0;
    state[at + 2] = dye1;
    state[at + 3] = dye2;
    this.low[row] = Math.min(this.low[row]!, key);
    this.high[row] = Math.max(this.high[row]!, key + 1);
    this.used[row] = Math.max(this.used[row]!, key + 1);
    this.dirty.add(row);
  }

  release(chunk: number): void {
    const rows = this.chunks.get(chunk);
    if (!rows) return;
    for (const buffer of rows.buffers) this.packet.pieceRowOf.delete(buffer);
    for (const row of rows.pages) {
      const first = row * PIECE_KEYS * 4;
      this.packet.pieces.fill(0, first, first + this.used[row]! * 4);
      if (this.used[row]! > 0) {
        this.low[row] = 0;
        this.high[row] = Math.max(this.high[row]!, this.used[row]!);
        this.dirty.add(row);
        this.used[row] = 0;
      }
      this.free.push(row);
    }
    this.chunks.delete(chunk);
  }

  /** After a lost context every live row goes to the card again. */
  reset(): void {
    for (const rows of this.chunks.values()) {
      for (const row of rows.pages) {
        if (this.used[row] === 0) continue;
        this.low[row] = 0;
        this.high[row] = this.used[row]!;
        this.dirty.add(row);
      }
    }
  }

  /** Lists the changed texels and returns how many bytes go to the card. */
  flush(): number {
    const p = this.packet;
    let bytes = 0;
    for (const row of this.dirty) {
      const run = p.pieceUploads++ * 3;
      p.pieceRuns[run] = row;
      p.pieceRuns[run + 1] = this.low[row]!;
      p.pieceRuns[run + 2] = this.high[row]! - this.low[row]!;
      bytes += p.pieceRuns[run + 2]! * 4;
      this.low[row] = PIECE_KEYS;
      this.high[row] = 0;
    }
    this.dirty.clear();
    return bytes;
  }
}
