// Public map features, separate from a survivor's observations. Never index a player, a container's
// inventory or a built structure. At use time the ordinary availability and access checks still apply.
import type { NodeSpot } from "../../shared/world/nodes.ts";
import type { ServerWorld } from "../world.ts";
import type { Harvest } from "../harvest.ts";

export interface Shell { key: number; x: number; y: number; z: number; depth: number }
type Spot = { x: number; z: number };
const maps = new WeakMap<ServerWorld, Geography>();
const SLICE = 64;
export class Geography {
  readonly clams: Shell[] = [];
  readonly wrecks: number[] = [];
  readonly mailboxes: Spot[] = [];
  private readonly shoals = new Map<number, Shell[]>();
  private readonly reading: NodeSpot = { x: 0, y: 0, z: 0, kind: 0, form: 0, yaw: 0 };
  private cursor = 0;
  private tick = -1;
  complete = false;

  get dry(): boolean { return this.complete && this.clams.length === 0; }
  private readonly heavy = new Set<number>();

  private readonly world: ServerWorld;
  constructor(world: ServerWorld) {
    this.world = world;
    const { reg } = world, pearl = reg.index.get("core:silica_pearls");
    for (let kind = 0; kind < reg.ids.length; kind++)
      if (reg.salvageYield[kind]?.some(rung => rung.some(y => y.item === pearl))) this.heavy.add(kind);
  }

  advance(harvest: Harvest): void {
    const { world } = this;
    if (this.complete || this.tick === world.tick) return;
    this.tick = world.tick;
    const { source } = harvest.field, { dims, structs, hf, reg } = world, clam = reg.index.get("core:clam");
    const total = dims.chunksX * dims.chunksZ, end = Math.min(total, this.cursor + SLICE);
    for (; this.cursor < end; this.cursor++) {
      const chunk = this.cursor, t = structs.chunks[chunk];
      if (t) for (let i = 0; i < t.mapped; i++) {
        if (!t.kind[i]) continue;
        const kind = structs.mapKind(chunk, i);
        if (this.heavy.has(kind)) this.wrecks.push(chunk * 65536 + i);
        if (reg.holds[kind] === "mailbox" && !t.owner[i]) this.mailboxes.push({ x: t.x[i]!, z: t.z[i]! });
      }
      for (let i = 0; i < source.perChunk; i++) {
        const at = this.reading;
        source.at(chunk, i, at);
        if (at.kind !== clam) continue;
        const depth = hf.waterTop(at.x, at.y, at.z) - at.y;
        if (depth <= 0) continue;
        const shell = { key: chunk * 256 + i, x: at.x, y: at.y, z: at.z, depth };
        this.clams.push(shell);
        const cell = Math.floor(at.x / 128) + 65536 * Math.floor(at.z / 128);
        let batch = this.shoals.get(cell);
        if (!batch) this.shoals.set(cell, batch = []);
        batch.push(shell);
      }
    }
    this.complete = this.cursor === total;
  }

  /** A trip with a long flight should pay for the flight. Count reachable neighbours across cell edges. */
  route(from: Spot, use: (s: Shell) => boolean): Shell[] {
    const options = this.nearest(from, use, 64);
    if (!options.length || Math.hypot(options[0]!.x - from.x, options[0]!.z - from.z) < 600) return options.slice(0, 16);
    // A dense shoal across the map can be twice as far as a string of isolated clams along this coast.
    // Start on the near coast and change banks from there. Keep distant alternatives for an inaccessible bank.
    const nearest = Math.hypot(options[0]!.x - from.x, options[0]!.z - from.z);
    const rows = options.map(shell => {
      const cell = Math.floor(shell.x / 128) + 65536 * Math.floor(shell.z / 128);
      let nearby = 1;
      outer: for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) {
        for (const b of this.shoals.get(cell + z * 65536 + x) ?? []) {
          if (shell.key === b.key || (shell.x - b.x) ** 2 + (shell.z - b.z) ** 2 > 128 ** 2 || !use(b)) continue;
          if (++nearby >= 10) break outer;
        }
      }
      const distance = Math.hypot(shell.x - from.x, shell.z - from.z);
      return { shell, far: Number(distance > nearest + Math.min(1500, .35 * nearest)),
        cost: (distance + 20 * shell.depth) / Math.sqrt(nearby) };
    });
    return rows.sort((a, b) => a.far - b.far || a.cost - b.cost).slice(0, 16).map(o => o.shell);
  }

  /** The nearest few viable shelves, skipping exhausted beds before choosing a bank. */
  nearest(from: Spot, use: (s: Shell) => boolean, limit = 12, radius = Infinity): Shell[] {
    const found: Shell[] = [];
    const cost = (s: Shell) => (s.x - from.x) ** 2 + (s.z - from.z) ** 2;
    let far = radius * radius;
    for (const s of this.clams) {
      const d = cost(s);
      if (d > far || !use(s)) continue;
      let i = found.length;
      while (i > 0 && cost(found[i - 1]!) > d) i--;
      found.splice(i, 0, s);
      if (found.length > limit) found.pop();
      if (found.length === limit) far = cost(found[limit - 1]!);
    }
    return found;
  }
}

export function geography(w: ServerWorld): Geography {
  let map = maps.get(w);
  if (!map) maps.set(w, map = new Geography(w));
  return map;
}
