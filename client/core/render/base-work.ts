// What the page hands a worker for a base's mesh, and the buffers moved with it, apart from the baking (base-bake.ts)
// that comes after the first frame.

import type { BaseJob, BaseMade, BaseSource } from "./base-bake.ts";

/** Each worker gets its own copy of a pack level on the first job that uses it. */
export interface BaseWork extends Omit<BaseJob, "sources"> {
  readonly levels: Uint32Array;
  readonly added: BaseSource[];
}

export function baseWork(job: BaseJob, known: Map<BaseSource, number>): BaseWork {
  const { sources, ...rows } = job, added: BaseSource[] = [];
  const levels = Uint32Array.from(sources, (src) => {
    const old = known.get(src);
    if (old !== undefined) return old;
    const id = known.size;
    known.set(src, id);
    added.push({ ...src, data: src.data.slice(), surface: src.surface.slice() });
    return id;
  });
  return { ...rows, added, levels };
}

export function baseBuffers(m: BaseWork | BaseMade): ArrayBuffer[] {
  const views = "added" in m
    ? [m.levels, m.source, m.shadow, m.slots, m.blocks, m.data, m.axes, m.seeds, ...m.added.flatMap(s => [s.data, s.surface])]
    : [m.data, m.surface, m.piece, m.cellBox, ...m.groups.map(g => g.first), ...(m.shadow ?? []).map(g => g.first)];
  const buffers = new Set<ArrayBuffer>();
  for (const a of views) if (a && a.byteLength > 0) buffers.add(a.buffer as ArrayBuffer);
  return [...buffers];
}
