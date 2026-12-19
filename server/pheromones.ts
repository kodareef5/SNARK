import { TICK_RATE } from "../shared/coords.ts";
import type { Buffs } from "./buffs.ts";
import type { Creatures } from "./creatures.ts";
import type { GameServer } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

export class Pheromones {
  private readonly scent: number;
  private readonly marked = new Set<number>();

  private readonly records: Records;
  private readonly creatures: Creatures;
  private readonly buffs: Buffs;

  constructor(world: ServerWorld, records: Records, creatures: Creatures, buffs: Buffs, game: GameServer) {
    this.records = records;
    this.creatures = creatures;
    this.buffs = buffs;
    this.scent = world.reg.index.get("core:pheromones") ?? -1;
    creatures.onWake.on(e => this.follow(records.byPid.get(world.ents.pid[e]!)));
    game.sessions.onBody.on(c => this.follow(records.byPid.get(c.pid)));
  }

  follow(rec?: EntityRecord): void {
    if (!rec) return;
    if (!rec.dead && this.buffs.has(rec, this.scent)) this.marked.add(rec.pid);
    else this.marked.delete(rec.pid);
  }

  step(tick: number): void {
    if (this.marked.size === 0 || tick % TICK_RATE) return;
    for (const pid of this.marked) {
      const rec = this.records.byPid.get(pid), e = this.records.entOf.get(pid);
      if (!rec || e === undefined || rec.dead || !this.buffs.has(rec, this.scent)) {
        this.marked.delete(pid);
        continue;
      }
      this.creatures.mind.scent(e, 28);
    }
  }
}
