import { CHUNK_SIZE, chunkAt, chunkCount } from "../../../shared/coords.ts";
import { BitWriter } from "../../../shared/net/codec.ts";
import { FarCells, writeFar } from "../../../shared/world/tactical.ts";
import type { RenderWorld } from "../render/scene.ts";
import type { FeedView } from "./feed-stage.ts";

type MapRows = Pick<RenderWorld, "dims" | "far" | "farNodes">;

export interface FeedMapRow {
  chunk: number;
  far?: Uint8Array;
  gone?: Uint16Array;
  nodes?: readonly number[];
}

/** The worker gets only changed distant rows within the view, in bounded batches. */
export class FeedMapChanges {
  private readonly far: Uint32Array;
  private readonly gone: Uint32Array;
  private readonly nodes: Uint32Array;
  private readonly empty = new FarCells();
  private readonly writer = new BitWriter(1024);
  private at = 0;
  private first = -1;
  private last = -1;

  private remaining = 0;
  private version = -1;

  constructor(world: MapRows) {
    const n = chunkCount(world.dims);
    this.far = new Uint32Array(n);
    this.gone = new Uint32Array(n);
    this.nodes = new Uint32Array(n);
  }

  take(world: MapRows, view: Readonly<FeedView>): FeedMapRow[] {
    const rows: FeedMapRow[] = [],
      dims = world.dims;
    const span = view.ground + CHUNK_SIZE;
    const first = chunkAt(dims, view.x - span, view.z - span),
      last = chunkAt(dims, view.x + span, view.z + span);
    const across = (last % dims.chunksX) - (first % dims.chunksX) + 1;
    const count = across * (Math.floor(last / dims.chunksX) - Math.floor(first / dims.chunksX) + 1);
    const cells = world.far?.cells,
      gone = world.far?.lists,
      nodes = world.farNodes;
    const version = (cells?.version ?? 0) + (gone?.version ?? 0) + (nodes?.changes.version ?? 0);
    if (version === 0) return rows;
    if (first !== this.first || last !== this.last) {
      this.first = first;
      this.last = last;
      this.at = Math.floor(count / 2);
      this.remaining = count;
    }
    if (this.version !== version) {
      this.version = version;
      this.remaining = count;
    }
    const most = Math.min(512, this.remaining);
    for (let k = 0; k < most && rows.length < 8; k++) {
      const at = this.at;
      this.at = (at + 1) % count;
      this.remaining--;
      const chunk = first + Math.floor(at / across) * dims.chunksX + (at % across);
      const f = cells?.changed[chunk] ?? 0,
        g = gone?.changed[chunk] ?? 0,
        n = nodes?.changes.changed[chunk] ?? 0;
      if (f === this.far[chunk] && g === this.gone[chunk] && n === this.nodes[chunk]) continue;
      const row: FeedMapRow = { chunk };
      if (f !== this.far[chunk] && cells) {
        this.far[chunk] = f;
        this.writer.reset();
        writeFar(this.writer, chunk, cells.chunks.get(chunk) ?? this.empty, cells.full[chunk] === 0);
        row.far = this.writer.bytes().slice();
      }
      if (g !== this.gone[chunk] && gone) {
        this.gone[chunk] = g;
        row.gone = gone.lists.get(chunk);
      }
      if (n !== this.nodes[chunk] && nodes) {
        this.nodes[chunk] = n;
        row.nodes = nodes.gone(chunk) ?? [];
      }
      rows.push(row);
    }
    return rows;
  }
}
