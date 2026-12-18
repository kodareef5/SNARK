import { CHUNK_SIZE } from "../shared/coords.ts";
import { MF_DOWN, MF_OUT } from "../shared/sim/character.ts";
import { F_AWAKE, F_HELD, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { nothingBuilt } from "../shared/world/collide.ts";
import { Found } from "../shared/world/structures.ts";
import type { Creatures } from "./creatures.ts";
import { keptClear } from "./keep-clear.ts";
import type { ServerWorld } from "./world.ts";

const RANGE = 30;
const REACH = 1.7;

function nearby(world: ServerWorld, x: number, z: number, range: number, visit: (e: number) => void): void {
  const { ents, dims } = world;
  const x0 = Math.max(0, Math.floor((x - range) / CHUNK_SIZE)), x1 = Math.min(dims.chunksX - 1, Math.floor((x + range) / CHUNK_SIZE));
  const z0 = Math.max(0, Math.floor((z - range) / CHUNK_SIZE)), z1 = Math.min(dims.chunksZ - 1, Math.floor((z + range) / CHUNK_SIZE));
  for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
    for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
      if ((ents.x[e]! - x) ** 2 + (ents.z[e]! - z) ** 2 <= range * range) visit(e);
    }
  }
}

export class BeaverDams {
  private readonly world: ServerWorld;
  private readonly creatures: Creatures;
  private readonly beaver: number | undefined;
  private readonly dam: number | undefined;
  private readonly found = new Found();

  constructor(world: ServerWorld, creatures: Creatures) {
    this.world = world;
    this.creatures = creatures;
    this.beaver = world.reg.index.get("core:castoroides");
    this.dam = world.reg.index.get("core:beaver_dam");
    creatures.onSpawn.on((_e, rec, why) => {
      if (rec.kind === this.beaver && why === "wild") this.build(rec.x, rec.z, rec.yaw);
    });
  }

  // A group shares one dam. Favour a shallow bank within five metres of its first adult.
  private build(x: number, z: number, yaw: number): void {
    if (this.dam === undefined) return;
    const { structs, reg, hf } = this.world;
    const n = structs.query(x - RANGE, z - RANGE, x + RANGE, z + RANGE, this.found);
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 65535;
      if (t.kind[s] === this.dam && Math.hypot(t.x[s]! - x, t.z[s]! - z) <= RANGE) return;
    }
    let best = Infinity, bx = 0, by = 0, bz = 0, facing = 0;
    for (let i = 0; i < 8; i++) {
      const heading = yaw + i * 8192, angle = heading * Math.PI / 32768;
      const px = x + 5 * Math.sin(angle), pz = z + 5 * Math.cos(angle);
      if (px < REACH || pz < REACH || px + REACH >= hf.sizeX || pz + REACH >= hf.sizeZ) continue;
      const y = hf.heightAt(px, pz), water = hf.waterAt(px, pz);
      const score = Number.isFinite(water) ? Math.abs(y - water) : 1e6;
      if (score >= best || y < water - .45) continue;
      if (Math.max(Math.abs(y - hf.heightAt(px + REACH, pz)), Math.abs(y - hf.heightAt(px - REACH, pz)),
        Math.abs(y - hf.heightAt(px, pz + REACH)), Math.abs(y - hf.heightAt(px, pz - REACH))) > .25) continue;
      if (!nothingBuilt(this.world, px, pz, REACH, y - .1, y + 1.3) || this.world.unloaded?.meets(px, y - .1, pz, REACH, 1.4)) continue;
      if (keptClear(this.world, px, pz, REACH)) continue;
      let blocked = false;
      nearby(this.world, px, pz, 6, e => {
        const ents = this.world.ents;
        if (Math.hypot(ents.x[e]! - px, ents.z[e]! - pz) < REACH + reg.bodyRadius[ents.kind[e]!]!) blocked = true;
      });
      if (!blocked) [best, bx, by, bz, facing] = [score, px, y, pz, heading];
    }
    if (best < Infinity) structs.add(this.dam, bx, by - .07, bz, facing, 0, reg.maxHp[this.dam]!);
  }

  // An empty dam needs a wild adult nearby to refill. Opening it calls the same adults to defend it.
  tended(x: number, z: number, by = -1): boolean {
    const { ents } = this.world;
    let wild = false;
    nearby(this.world, x, z, RANGE, e => {
      if (ents.kind[e] !== this.beaver || ents.team[e] !== 0 || ents.grown[e] !== 0) return;
      if ((ents.flags[e]! & (F_PLAYER | F_PROP | F_HELD)) || (ents.mflags[e]! & (MF_DOWN | MF_OUT))) return;
      wild = true;
      if (by >= 0 && (ents.flags[e]! & F_AWAKE)) this.creatures.mind.provoke(e, x, z, by);
    });
    return wild;
  }
}
