// Recovery is tied to a live session and the cache created by this survivor's last death.
import { TICK_RATE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, CHOOSE_DIED, MOVE_AUTO, OWN_RESPAWN, RESULT_OK, SESSION_DEAD } from "../../shared/net/protocol.ts";
import type { Beds } from "../beds.ts";
import type { Containers } from "../containers.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import type { EeState } from "./ee.ts";
import type { JobsContext } from "./jobs.ts";
import type { Assignment } from "./work.ts";

export interface AfterDeath extends Pick<JobsContext, "world" | "items" | "led" | "ee" | "move" | "records"> {
  beds: Beds;
  containers: Containers;
}

interface Loss {
  x: number;
  z: number;
  cache: number;
  tried: boolean;
  moved: boolean;
  until: number;
}

export class Recovery {
  readonly ctx: AfterDeath;
  private readonly losses = new WeakMap<EeState, Loss>();
  private readonly last = new WeakMap<EeState, number>();

  constructor(ctx: AfterDeath) {
    this.ctx = ctx;
  }

  died(st: EeState, me: EntityRecord, cache: number): void {
    const now = this.ctx.world.tick;
    const repeated = now - (this.last.get(st) ?? -Infinity) < 90 * TICK_RATE;
    this.last.set(st, now);
    this.losses.set(st, { x: me.x, z: me.z, cache: repeated ? 0 : cache, tried: false, moved: false, until: 0 });
  }

  forget(st: EeState): void {
    this.losses.delete(st);
  }

  rise(c: Client, st: EeState): void {
    const loss = this.losses.get(st);
    if (!loss || c.state !== SESSION_DEAD || c.why !== CHOOSE_DIED || c.sent[OWN_RESPAWN] === undefined) return;
    const { beds, world } = this.ctx;
    const options = c.respawnAt.map((p, i) => ({ i, ready: p.readyAt, distance: Math.hypot(p.x - loss.x, p.z - loss.z) }));
    for (const p of options.sort((a, b) => a.distance - b.distance)) {
      if (p.ready <= world.tick && beds.choose(c, p.i, c.placesList) === RESULT_OK) break;
    }
  }

  abandon(st: EeState): void {
    const loss = this.losses.get(st);
    if (loss) loss.cache = 0;
  }

  next(c: Client, st: EeState): Assignment | "waiting" | undefined {
    const loss = this.losses.get(st);
    if (!loss) return;
    const { world, records, led, ee, items, move, containers } = this.ctx, { ents, tick } = world;
    const me = records.byPid.get(c.pid)!;
    const x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const cache = records.byPid.get(loss.cache);
    if (cache?.inv?.used() && cache.expiresAt > tick && ee.safeTrip(c, cache.x, cache.z)) {
      const distance = Math.hypot(x - cache.x, z - cache.z);
      const seconds = (cache.expiresAt - tick) / TICK_RATE;
      if (!loss.tried && distance > 2 && (distance < seconds * 5 || led.safeByPad(c, cache.x, cache.z, seconds))) {
        loss.tried = true;
        return { mode: "trip", auto: "recover", x: cache.x, y: cache.y, z: cache.z, reach: 1.6, fly: true, label: "My dropped pack" };
      }
      if (distance <= 2.5 && !led.riding(c)) {
        ee.doing(c, "Recovering my pack");
        led.face(c, cache.x, cache.y + world.reg.bodyHeight[cache.kind]! / 2, cache.z);
        if (!loss.until) {
          loss.until = tick + 2 * TICK_RATE;
          return "waiting";
        }
        const open = containers.recover(c, cache);
        if (open) {
          const inv = cache.inv;
          for (let slot = 0; slot < inv.cap; slot++) {
            const item = inv.item[slot]!;
            if (!item) continue;
            const room = .9 * (me.carryWeight?.[1] ?? Infinity) - items.inv(me).weight(items.table);
            const n = Math.min(inv.count[slot]!, Math.floor(room / (items.table.weight[item] || .001)));
            if (n > 0 && move(c, BOX_OPEN, slot, BOX_SELF, MOVE_AUTO, n, item) === RESULT_OK) {
              loss.moved = true;
              return "waiting";
            }
          }
          containers.close(c);
        } else if (open === undefined && tick < loss.until) return "waiting";
      }
    }
    if (loss.cache && !loss.moved) ee.work?.pilot.log(st, "recover", "Pack gone, unsafe or out of reach");
    this.forget(st);
    st.note = loss.moved ? "Recovered supplies" : "Rebuilding my kit";
    ee.touch(c);
    const home = st.anchored || st.home ? { x: st.homeX, z: st.homeZ } : st.site;
    if (home && Math.hypot(x - home.x, z - home.z) > 5 && ee.safeTrip(c, home.x, home.z)) {
      return { mode: "trip", auto: "reset", x: home.x, z: home.z, reach: 4, fly: true, label: "Home to rekit" };
    }
  }
}
