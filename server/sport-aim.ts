import { TICK_RATE } from "../shared/coords.ts";
import {
  CMD_SPORT_AIM,
  EVENT_SPORT_CONTACT,
  RESULT_DENIED,
  RESULT_INVALID,
  RESULT_OK,
  S_EVENT,
} from "../shared/net/protocol.ts";
import { F_ALIVE, F_HELD, F_PROP } from "../shared/sim/entities.ts";
import { stanceEye, stanceHeight } from "../shared/sim/character.ts";
import { CUE_DEAD } from "../shared/anim/pose.ts";
import { guideSportThrow, sportAimScore, sportTargetVisible, SPORT_AIM_RANGE } from "../shared/sim/sport-aim.ts";
import { sportTargetKind } from "../shared/sim/sport-profile.ts";
import { lookDirection } from "../shared/world/ray.ts";
import type { Client, GameServer } from "./game.ts";
import { creatureSize } from "./young-move.ts";
import { shellsStopping } from "./place.ts";
import type { SportsBalls } from "./sports-balls.ts";
import type { ServerWorld } from "./world.ts";

/** Only the target handle travels. The server chooses the lead, speed and legal arc. */
export function wireSportAim(game: GameServer, world: ServerWorld, balls: SportsBalls): void {
  const hints = new WeakMap<Client, { handle: number; tick: number; item: number; self: number }>();
  const dir = new Float64Array(3);
  function sight(c: Client, handle: number) {
    const a = world.ents,
      e = a.resolve(handle),
      self = c.ent;
    if (e < 0 || e === self || self < 0 || (a.flags[e]! & (F_HELD | F_PROP | F_ALIVE)) !== F_ALIVE || a.cue[e]! & CUE_DEAD)
      return;
    const kind = a.kind[e]!,
      d = world.reg.defs[kind],
      move = world.reg.move[kind];
    if (!sportTargetKind(d)) return;
    lookDirection(c.heldYaw, c.heldPitch, dir);
    const look = {
      x: a.x[self]!,
      y: a.y[self]! + stanceEye(world.reg.move[a.kind[self]!]!, a.stance[self]!),
      z: a.z[self]!,
      dx: dir[0]!,
      dy: dir[1]!,
      dz: dir[2]!,
    };
    const scale = creatureSize(world, e);
    const target = {
      x: a.x[e]!,
      y: a.y[e]!,
      z: a.z[e]!,
      vx: a.vx[e]!,
      vy: a.vy[e]!,
      vz: a.vz[e]!,
      radius: world.reg.bodyRadius[kind]! * scale,
      height: (move ? stanceHeight(move, a.stance[e]!) : world.reg.bodyHeight[kind]!) * scale,
    };
    return { look, target };
  }
  game.handle(CMD_SPORT_AIM, (c, r) => {
    const handle = r.u32();
    if (r.overflow) return RESULT_INVALID;
    const prior = hints.get(c);
    hints.delete(c);
    if (!handle) return RESULT_OK;
    if (c.ent < 0 || !world.reg.sportBall[c.body.held] || !c.active) return RESULT_DENIED;
    const seen = sight(c, handle);
    const item = c.body.held,
      self = world.ents.handleOf(c.ent);
    const locked =
      prior?.handle === handle && prior.item === item && prior.self === self && world.tick - prior.tick <= 2 * TICK_RATE;
    if (!seen || !Number.isFinite(sportAimScore(seen.look, seen.target, locked))) return RESULT_DENIED;
    const { look, target } = seen;
    const fields = shellsStopping(world, world.ents.team[c.ent]!, look.x, look.y, look.z, SPORT_AIM_RANGE);
    if (!sportTargetVisible(world, fields, look, target)) return RESULT_DENIED;
    hints.set(c, { handle, tick: world.tick, item, self });
    return RESULT_OK;
  });
  balls.assist = (c, profile, flight) => {
    const hint = hints.get(c);
    if (
      !hint ||
      c.ent < 0 ||
      hint.self !== world.ents.handleOf(c.ent) ||
      hint.item !== c.body.held ||
      world.tick - hint.tick > 2 * TICK_RATE
    )
      return;
    const seen = sight(c, hint.handle);
    if (!seen) return;
    const { look, target } = seen;
    guideSportThrow(
      flight,
      look,
      target,
      profile.drag,
      profile.radius,
      world,
      shellsStopping(world, world.ents.team[c.ent]!, flight.x, flight.y, flight.z, SPORT_AIM_RANGE),
      true,
    );
  };
  balls.onBounce = (ent, x, y, z, speed, body) => {
    const item = world.reg.sportItem[world.ents.kind[ent]!]!;
    if (!item || speed < 1) return;
    for (const other of game.clients) {
      if (
        !other?.active ||
        other.closed ||
        other.ent < 0 ||
        Math.hypot(other.body.x - x, other.body.y - y, other.body.z - z) > 42
      )
        continue;
      const w = game.begin(S_EVENT);
      w.u8(EVENT_SPORT_CONTACT);
      w.u16(item);
      w.f32(x);
      w.f32(y);
      w.f32(z);
      w.u8(Math.min(255, Math.round(speed * 8)));
      w.bool(body);
      game.endOwn(other);
    }
  };
}
