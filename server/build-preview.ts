// A builder hears which limit its next piece would meet, while it holds the piece or the hammer, or aims a piece it carries.

import { STRUCT_UNITS, TICK_RATE, chunkAt } from "../shared/coords.ts";
import { makeBuildPreview, writeBuildPreview } from "../shared/net/build-preview.ts";
import { CMD_BUILD_PREVIEW, OWN_STRUCTURES, PLACED_NONE, RESULT_DENIED, RESULT_INVALID, RESULT_OK, SESSION_ALIVE } from "../shared/net/protocol.ts";
import { stanceEye } from "../shared/sim/character.ts";
import { PLACE_REACH } from "../shared/world/lattice/place.ts";
import { BUILD_REACH } from "../shared/world/snap.ts";
import { PLAN_FILL_REACH } from "../shared/world/plan.ts";
import type { BuildContext } from "./build.ts";
import { CLAIM_CELL } from "./claims.ts";
import type { Client } from "./game.ts";
import type { BuildLimits } from "./limits.ts";

export function registerBuildPreview(ctx: BuildContext, limits: BuildLimits): void {
  const { world, game } = ctx;
  const hammer = world.reg.index.get("core:template_hammer");
  const aims = new WeakMap<Client, { seq: number; kind: number; x: number; y: number; z: number; fr: number }>();
  game.handle(CMD_BUILD_PREVIEW, (c, r, seq) => {
    const kind = r.u16(), x = r.sbits(32) / STRUCT_UNITS, y = r.sbits(32) / STRUCT_UNITS, z = r.sbits(32) / STRUCT_UNITS, fr = r.varint();
    if (r.overflow || !world.reg.halfX[kind] || x < 0 || z < 0 || x >= world.hf.sizeX || z >= world.hf.sizeZ) return RESULT_INVALID;
    if (c.ent < 0 || c.state !== SESSION_ALIVE) return RESULT_DENIED;
    aims.set(c, { seq, kind, x, y, z, fr });
    return RESULT_OK;
  });

  const told = new WeakMap<Client, { team: number; at: number; version: string; sample: ReturnType<typeof makeBuildPreview> }>();
  game.own.add<string>({
    kind: OWN_STRUCTURES,
    version(c, rec) {
      const inv = ctx.items.inv(rec);
      const aim = aims.get(c);
      const held = rec.held < 0 ? 0 : inv.item[inv.hotbar + rec.held]!;
      // The piece aimed with may be built from the bag.
      const item = held === hammer || world.reg.places[held] ? held : aim ? world.reg.pieceItem[aim.kind]! : 0;
      if (c.ent < 0 || rec.out || c.state !== SESSION_ALIVE || !item || (item !== held && inv.total(item) < 1)) return undefined;
      let t = told.get(c);
      if (!t || t.team !== rec.team) told.set(c, t = { team: rec.team, at: -TICK_RATE, version: "", sample: makeBuildPreview() });
      const p = t.sample;
      // A moving aim is counted at most four times a second. A steady aim is counted once a second.
      if (world.tick - t.at < (aim && aim.seq !== p.seq ? Math.ceil(TICK_RATE / 4) : TICK_RATE)) return t.version;
      t.at = world.tick;
      let x = world.ents.x[c.ent]!, z = world.ents.z[c.ent]!;
      const eye = world.ents.y[c.ent]! + stanceEye(world.reg.move[world.ents.kind[c.ent]!]!, world.ents.stance[c.ent]!);
      const spread = aim ? world.structs.spread[aim.kind]! : 0;
      const reach = item === hammer ? PLAN_FILL_REACH : PLACE_REACH + (spread > BUILD_REACH ? spread : 0);
      p.seq = 0;
      p.detail = PLACED_NONE;
      p.a = p.b = 0;
      let frame = null;
      if (aim && (item === hammer || world.reg.places[item]?.includes(aim.kind))
          && Math.hypot(aim.x - x, aim.y - eye, aim.z - z) <= reach) {
        frame = world.structs.frames.get(aim.fr) ?? null;
        if (aim.fr === 0 || (frame && world.trust.sameOwner(frame.team, rec.team))) {
          x = aim.x;
          z = aim.z;
          p.seq = aim.seq;
        }
      }
      p.cellX = Math.floor(x / CLAIM_CELL);
      p.cellZ = Math.floor(z / CLAIM_CELL);
      p.chunk = chunkAt(world.dims, x, z);
      const table = world.structs.chunks[p.chunk];
      const built = table ? table.differs - table.changed : 0;
      p.chunkCap = limits.chunkCap;
      p.built = p.chunkCap > 0 && built * 10 >= p.chunkCap * 9 ? built : 0;
      p.mapped = table?.mapped ?? 0;
      const rangeFull = limits.range(x, z, p);
      p.have = p.a;
      p.cap = p.b;
      if (p.seq === 0) p.detail = PLACED_NONE;
      else if (aim && !rangeFull) limits.full(aim.kind, x, aim.y, z, frame, rec.team, p);
      p.smallCap = limits.smallCap;
      p.radius = limits.radius;
      t.version = Object.values(p).join(" ");
      return t.version;
    },
    write: (w, c) => writeBuildPreview(w, told.get(c)!.sample),
  });
}
