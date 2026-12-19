import { TICK_RATE } from "../shared/coords.ts";
import { Rng } from "../shared/rng.ts";
import { BTN_JUMP, MF_NO_JUMP, MF_OUT, MF_ROOTED, MF_WINDED, MODE_FLYER } from "../shared/sim/character.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { FLAG_BLUEPRINT } from "../shared/sim/items.ts";
import type { Combat } from "./combat.ts";
import type { Creatures } from "./creatures.ts";
import type { Death } from "./death.ts";
import type { Items } from "./items.ts";
import { reachBarred } from "./place.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

const BIRD = "core:ichthyornis";
const FISH = "core:coelacanth";

export function peckDamage(world: ServerWorld, e: number, target: number): number {
  const { reg, ents } = world;
  if (!ents.team[target] && reg.ids[ents.kind[target]!] === FISH) {
    // Allow for every wild level going into health. Combat still applies the server's protection rules.
    return 30 * (1 + .2 * ents.level[target]!);
  }
  return ents.mode[e] === MODE_FLYER ? 1 : reg.damage[ents.kind[e]!]!;
}

// An aimed throw sends the bird after a visible fish. Normal flight steering owns the dive.
export function sendFishing(world: ServerWorld, creatures: Creatures, e: number, carrier: number, aim: readonly number[]): void {
  const { reg, ents } = world;
  if (!ents.team[e] || reg.ids[ents.kind[e]!] !== BIRD || (ents.mflags[e]! & (MF_NO_JUMP | MF_OUT | MF_ROOTED | MF_WINDED))) return;
  const mind = creatures.mind, kind = ents.kind[e]!;
  let target = -1, best = Infinity;
  for (let i = 0; i < creatures.awakeCount; i++) {
    const fish = creatures.awake[i]!;
    if (reg.ids[ents.kind[fish]!] !== FISH || ents.team[fish] || (ents.flags[fish]! & (F_ALIVE | F_HELD | F_PROP)) !== F_ALIVE) continue;
    const x = ents.x[fish]!, y = ents.y[fish]!, z = ents.z[fish]!;
    const center = y + reg.bodyHeight[ents.kind[fish]!]! * .5;
    const dx = x - ents.x[e]!, dy = center - ents.y[e]!, dz = z - ents.z[e]!;
    const range = Math.hypot(dx, dy, dz), along = dx * aim[0]! + dy * aim[1]! + dz * aim[2]!;
    if (range > reg.sight[kind]! || along < .95 * range) continue;
    if (center + reg.reach[kind]! < world.hf.waterTop(x, y, z) + reg.move[kind]!.eyeHeight) continue;
    const miss = range - along + .003 * range;
    if (miss >= best || !mind.sees(e, fish) || reachBarred(world, e, fish)) continue;
    best = miss;
    target = fish;
  }
  if (target < 0) return;
  ents.mode[e] = MODE_FLYER;
  mind.follow(e, carrier);
  mind.attack(e, target);
  mind.buttons[e] = BTN_JUMP;
}

export class Ichthyornis {
  private readonly world: ServerWorld;
  private readonly combat: Combat;
  private readonly records: Records;

  constructor(world: ServerWorld, creatures: Creatures, records: Records, items: Items, combat: Combat, death: Death) {
    this.world = world;
    this.combat = combat;
    this.records = records;
    combat.onHarm.on((victim, points, bird) => {
      const { ents, reg, tick } = world;
      if (!bird || bird.team || reg.ids[bird.kind] !== BIRD || !(points > 0)) return;
      const e = records.entOf.get(bird.pid), prey = records.entOf.get(victim.pid);
      if (e === undefined || prey === undefined || (ents.flags[prey]! & F_PLAYER) === 0) return;
      const inv = items.inv(victim), held = combat.heldSlot(victim);
      const roll = new Rng(tick ^ Math.imul(bird.pid, 31) ^ victim.pid);
      let chosen = -1, count = 0;
      for (let s = 0; s < inv.armor; s++) {
        const def = reg.defs[inv.item[s]!];
        if (def?.type !== "item" || def.class !== "consumable" || !def.eat || def.id.includes("kibble")) continue;
        if (inv.refOf(s) || (inv.flags[s]! & FLAG_BLUEPRINT)) continue;
        if (roll.int(++count) === 0) chosen = s;
      }
      if (chosen >= 0) items.burn(victim, chosen, 1);
      if (held >= 0 && reg.weapon[inv.item[held]!] && (chosen < 0 || roll.int(4) === 0)) death.drop(victim, held, 1);
      creatures.mind.frighten(e, ents.x[prey]!, ents.z[prey]!, 6 * TICK_RATE);
    });
  }

  fell(prey: EntityRecord, by: number): void {
    const { combat, world, records } = this;
    if (!by || prey.team || combat.blow.victim !== prey.pid) return;
    const bird = records.byPid.get(by);
    if (!bird?.team || world.reg.ids[bird.kind] !== BIRD) return;
    const name = world.reg.ids[prey.kind];
    if (name === FISH || name === "core:dodo" || name === "core:kairuku") combat.corpses?.takeCatch(bird, prey.pid);
  }
}
