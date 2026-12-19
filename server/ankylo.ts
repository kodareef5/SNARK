import { ACT_NONE } from "../shared/sim/weapon.ts";
import { MF_OUT, MODE_WALK } from "../shared/sim/character.ts";
import { F_GROUNDED } from "../shared/sim/entities.ts";
import { HIT_NODE, castWorld, rayHit } from "../shared/world/ray.ts";
import type { EntityRecord } from "./records.ts";
import type { ServerWorld } from "./world.ts";

export function isAnky(id: string | undefined): boolean {
  return id === "core:ankylo" || id === "core:tek_anky";
}

export function lightEnough(rec: EntityRecord): boolean {
  const load = rec.carryWeight;
  return !!load && load[0] * 2 < load[1];
}

// A mining swing stays harmless even if the rider mounts or a target runs into its path.
export const miningStart = new WeakMap<EntityRecord, number>();

export function facesRock(world: ServerWorld, e: number, rec: EntityRecord): boolean {
  const { ents, nodeField } = world;
  if (!nodeField || rec.dead || rec.out || !rec.team || !lightEnough(rec) || ents.grown[e] || ents.act[e] !== ACT_NONE ||
      ents.mode[e] !== MODE_WALK || !(ents.flags[e]! & F_GROUNDED) || ents.mflags[e]! & MF_OUT) return false;
  const club = world.reg.combat[rec.kind]!.primary!;
  const yaw = ents.yaw[e]! * (2 * Math.PI / 65536);
  if (castWorld(world, ents.x[e]!, ents.y[e]! + .52, ents.z[e]!, Math.sin(yaw), 0, Math.cos(yaw), club.reach - club.radius) !== HIT_NODE) return false;
  const node = world.reg.defs[nodeField.standing(Math.floor(rayHit.ref / 65536), rayHit.ref & 65535)];
  return node?.type === "node" && node.material === "stone";
}
