// What a lit Tek Generator powers: its tribe's devices within its reach, measured along the ground. Each team keeps a short
// list of its lit generators, made again only when one is lit or goes out (the station clock's swap), is removed, changes
// owner, or TekGeneratorRange changes. A read walks the team's list and nothing else. A device that watches is told
// through onPower whenever a list made again turns it on or off.
//
// A generator's reach is its `powers` radius scaled by TekGeneratorRange over the row's default, so the Tek Generator's 60 m
// facet reaches exactly the row's metres. Removal and owner changes come by the module events (structure.gone,
// structure.owner), delivered before the end of the tick they happen in.

import type { StructureDef } from "../shared/content/defs.ts";
import type { Bus } from "./events/bus.ts";
import type { Fixtures } from "./fixtures.ts";
import { rowOf } from "./settings/catalog.ts";
import type { Rules } from "./settings/rules.ts";
import { Signal } from "./signal.ts";
import type { Stations } from "./stations.ts";
import { friendly } from "./tribes.ts";
import type { ServerWorld } from "./world.ts";

/** Where a watched thing stands now, or null while it stands nowhere. */
export type Where = () => { readonly team: number; readonly x: number; readonly z: number } | null;

interface Watched {
  team: number;
  x: number;
  z: number;
  on: boolean;
  where: Where | null;
}

/** Four numbers a lit generator in a team's list: its team, x, z and reach squared. */
const STRIDE = 4;

export class TekPower {
  /** A watched device's power may have turned: its id and whether it is powered now. */
  readonly onPower = new Signal<[id: number, on: boolean]>();
  /** Times the lists were made again. */
  recomputes = 0;
  private readonly world: ServerWorld;
  private readonly rules: Rules;
  /** Refs of the lit generators. */
  private readonly lit = new Set<number>();
  private readonly byTeam = new Map<number, number[]>();
  private readonly watched = new Map<number, Watched>();
  /** The TekGeneratorRange the lists were made with. */
  private range = 0;

  constructor(world: ServerWorld, rules: Rules, stations: Stations, fixtures: Fixtures, bus: Bus) {
    this.world = world;
    this.rules = rules;
    stations.onSwap((rec, _t, from, to) => {
      if (rec.at < 0 || (!this.generator(from) && !this.generator(to))) return;
      if (this.world.reg.burning[to] === 1) this.lit.add(rec.at);
      else this.lit.delete(rec.at);
      this.recompute();
    });
    bus.on("tekpower", "structure.gone", (e) => {
      if (this.lit.delete(e.data.ref as number)) this.recompute();
    });
    bus.on("tekpower", "structure.owner", () => {
      if (this.lit.size > 0) this.recompute();
    });
    bus.on("tekpower", "server.settings", () => {
      if (this.rules.num("TekGeneratorRange") !== this.range) this.recompute();
    });
    // A lit station always has its record, so the saved world's lit generators are among the fixtures.
    fixtures.each((ref) => {
      if (this.litGenerator(ref)) this.lit.add(ref);
    });
    this.recompute();
  }

  /** Lit generators in the world. */
  get count(): number {
    return this.lit.size;
  }

  /** Whether a watched device is powered. False for one not watched. */
  powered(id: number): boolean {
    return this.watched.get(id)?.on ?? false;
  }

  /** Whether a device of `team` at (x, z) is within reach of a lit generator of a friendly team. */
  poweredAt(team: number, x: number, z: number): boolean {
    const list = this.byTeam.get(team);
    if (list === undefined) return false;
    for (let i = 0; i < list.length; i += STRIDE) {
      const dx = list[i + 1]! - x;
      const dz = list[i + 2]! - z;
      if (dx * dx + dz * dz <= list[i + 3]! && friendly(list[i]!, team)) return true;
    }
    return false;
  }

  /** Whether the structure at `ref` is within reach of a lit generator of its owner's. */
  poweredRef(ref: number): boolean {
    const t = this.world.structs.chunks[Math.floor(ref / 65536)];
    const slot = ref & 0xffff;
    if (!t || slot >= t.high || t.kind[slot] === 0) return false;
    return this.poweredAt(t.owner[slot]!, t.x[slot]!, t.z[slot]!);
  }

  /** A device is told through onPower when its power turns. Its state now is `powered(id)`; watching tells nothing. */
  watch(id: number, team: number, x: number, z: number): void {
    this.watched.set(id, { team, x, z, on: this.poweredAt(team, x, z), where: null });
  }

  /** As `watch`, for a thing that may move or change hands: `where` is asked at each recompute. */
  follow(id: number, where: Where): void {
    const at = where();
    this.watched.set(id, { team: at?.team ?? 0, x: at?.x ?? 0, z: at?.z ?? 0, on: at !== null && this.poweredAt(at.team, at.x, at.z), where });
  }

  unwatch(id: number): void {
    this.watched.delete(id);
  }

  /** Makes each team's list again and tells every watched device whose power turned. */
  recompute(): void {
    this.recomputes++;
    const { reg, structs } = this.world;
    this.range = this.rules.num("TekGeneratorRange");
    const scale = this.range / (rowOf("TekGeneratorRange")!.def as number);
    this.byTeam.clear();
    for (const ref of this.lit) {
      if (!this.litGenerator(ref)) {
        this.lit.delete(ref);
        continue;
      }
      const t = structs.chunks[Math.floor(ref / 65536)]!;
      const slot = ref & 0xffff;
      const team = t.owner[slot]!;
      // A generator of nobody's powers nothing.
      if (!friendly(team, team)) continue;
      const reach = (reg.defs[t.kind[slot]!] as StructureDef).powers!.radius * scale;
      let list = this.byTeam.get(team);
      if (list === undefined) this.byTeam.set(team, (list = []));
      list.push(team, t.x[slot]!, t.z[slot]!, reach * reach);
    }
    for (const [id, w] of this.watched) {
      const at = w.where?.();
      if (at) [w.team, w.x, w.z] = [at.team, at.x, at.z];
      const on = at !== null && this.poweredAt(w.team, w.x, w.z);
      if (on === w.on) continue;
      w.on = on;
      this.onPower.emit(id, on);
    }
  }

  private generator(kind: number): boolean {
    const def = this.world.reg.defs[kind];
    return def?.type === "structure" && def.powers !== undefined;
  }

  /** Whether `ref` holds a generator that burns. */
  private litGenerator(ref: number): boolean {
    const t = this.world.structs.chunks[Math.floor(ref / 65536)];
    const slot = ref & 0xffff;
    if (!t || slot >= t.high) return false;
    const kind = t.kind[slot]!;
    return kind !== 0 && this.world.reg.burning[kind] === 1 && this.generator(kind);
  }
}
