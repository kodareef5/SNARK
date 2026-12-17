// Street finds only. A public mailbox or an unclaimed parked city car can be seen before it is
// opened. No peek at the contents. The survivor searches, opens and takes things by hand.
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { BOX_OPEN, BOX_SELF, MOVE_AUTO, RESULT_OK, RESULT_WAIT } from "../../shared/net/protocol.ts";
import { STRUCT_SEARCH, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import type { Client } from "../game.ts";
import type { CarContext, Cars, CarTrip } from "./cars.ts";
import { rare } from "./pack.ts";
import type { Outing } from "./outings.ts";
import type { ProductionStep } from "./production.ts";

type Spot = { x: number; z: number };
type Stop = Spot & ({ ref: number } | { car: number });
const wait = (words: string): ProductionStep => ({ kind: "wait", words });

export class Street {
  private readonly last = new WeakMap<Client, Map<number, number>>();
  private readonly check = new WeakMap<Client, number>();
  private readonly ctx: CarContext;
  private readonly cars: Cars;
  constructor(ctx: CarContext, cars: Cars) { this.ctx = ctx; this.cars = cars; }

  private nearest(c: Client, radius: number): Stop | undefined {
    const { world, ee } = this.ctx, { tick, dims, structs, reg, ents } = world;
    const x = ents.x[c.ent]!, z = ents.z[c.ent]!, team = ents.team[c.ent]!;
    const seen = this.last.get(c);
    const car = this.cars.nearby(c, radius, seen);
    let best: Stop | undefined = car;
    if (car) radius = Math.hypot(car.x - x, car.z - z);
    const lo = (n: number) => Math.max(0, Math.floor((n - radius) / CHUNK_SIZE));
    const hi = (n: number, size: number) => Math.min(size - 1, Math.floor((n + radius) / CHUNK_SIZE));
    for (let j = lo(z); j <= hi(z, dims.chunksZ); j++) for (let i = lo(x); i <= hi(x, dims.chunksX); i++) {
      const chunk = j * dims.chunksX + i, t = structs.chunks[chunk];
      for (let k = 0; t && k < t.mapped; k++) {
        if (reg.holds[t.kind[k]!] !== "mailbox" || t.owner[k]) continue;
        const ref = chunk * 65536 + k, bx = t.x[k]!, bz = t.z[k]!;
        if ((seen?.get(ref) ?? 0) > tick) continue;
        const d = Math.hypot(bx - x, bz - z);
        if (d > radius || world.claims.enemyNear(team, bx, bz, ENEMY_FOUNDATION, ENEMY_PILLAR) ||
            !ee.safeTrip(c, bx, bz, false)) continue;
        best = { ref, x: bx, z: bz };
        radius = d;
      }
    }
    return best;
  }

  plan(c: Client, home: Spot, dry: boolean): Outing | undefined {
    const { world, ee, containers, records, items, move } = this.ctx, { tick, reg, ents, structs } = world;
    if (c.ent < 0 || c.drive >= 0 || c.open || (this.check.get(c) ?? 0) > tick) return;
    const me = records.byPid.get(c.pid);
    if (!me) return;
    this.check.set(c, tick + 10 * TICK_RATE);
    // A suit can touch down a few metres wide of the end of the walk.
    const far = Math.hypot(home.x - ents.x[c.ent]!, home.z - ents.z[c.ent]!) > 150;
    const radius = dry ? 150 : far ? 16 : 9;
    let stop = this.nearest(c, radius);
    if (!stop) return;
    const bag = items.inv(me), until = tick + 180 * TICK_RATE;
    const seen = this.last.get(c) ?? new Map<number, number>();
    this.last.set(c, seen);
    let started = false;
    let count = 0, due = 0, walks = 0, took = 0, car: CarTrip | undefined;
    const leave = () => {
      if (!stop) return;
      if (seen.size >= 256) seen.delete(seen.keys().next().value!);
      seen.set("ref" in stop ? stop.ref : -stop.car, world.tick + 1800 * TICK_RATE);
      stop = undefined;
      car = undefined;
      due = walks = 0;
      count++;
    };
    const step = (): ProductionStep => {
      const now = world.tick, shop = ee.work?.production;
      if (c.ent < 0 || !shop || c.open || c.drive >= 0) return { kind: "blocked", words: "Street search interrupted" };
      // A proposal may lose to a higher priority job. Charge the ten-minute interval only
      // for a street circuit he actually starts, leaving incidental checks on foot alone.
      if (dry && !started) {
        this.check.set(c, now + 600 * TICK_RATE);
        started = true;
      }
      const x = ents.x[c.ent]!, z = ents.z[c.ent]!;
      if (now >= until || count >= (dry ? 6 : 1) || bag.used() >= bag.bag - 3 ||
          !(stop ??= this.nearest(c, radius))) {
        // Far from home, let the normal packing and flight rules bring the finds back.
        const distance = Math.hypot(home.x - x, home.z - z);
        if (took && distance > 150) return { kind: "done", words: "Packed the street finds" };
        if (took && distance > 5 && walks++ < 2)
          return { kind: "go", ...home, y: NaN, reach: 3, words: "Bringing street finds home" };
        return { kind: "done", words: took ? "Brought back street finds" : "Checked the street" };
      }
      if (!ee.safeTrip(c, stop.x, stop.z, false) || world.claims.enemyNear(me.team, stop.x, stop.z, ENEMY_FOUNDATION, ENEMY_PILLAR)) {
        leave();
        return wait("Leaving that street");
      }
      if ("car" in stop) {
        car ??= { mode: "cars", x, z, until, target: stop.car, only: true };
        const action = this.cars.step(c, car);
        if (action.kind === "go" && walks++ < 2) return action;
        if (action.kind === "done") took++;
        leave();
        return wait("Checked a car");
      }
      const ref = stop.ref, t = structs.chunks[Math.floor(ref / 65536)], slot = ref & 65535;
      if (!t || t.owner[slot] || reg.holds[t.kind[slot]!] !== "mailbox") { leave(); return wait("Moving on"); }
      if (Math.hypot(stop.x - x, stop.z - z) > 2.1 && walks++ < 2)
        return { kind: "go", x: stop.x, z: stop.z, y: NaN, reach: 1.6, words: "Walking to a mailbox" };
      if (!due) {
        if (shop.act(c, ref, STRUCT_SEARCH) !== RESULT_OK) { leave(); return wait("Moving on"); }
        due = now + Math.ceil(reg.holdSeconds[t.kind[slot]!]! * TICK_RATE) + 1;
      }
      if (now < due) return wait("Searching a mailbox");
      const result = shop.act(c, ref, STRUCT_USE);
      if (result === RESULT_WAIT && now < due + TICK_RATE) return wait("Searching a mailbox");
      if (result === RESULT_OK && c.open) {
        try {
          const inv = containers.openOf(c)?.inv;
          for (let i = 0; inv && i < inv.bag; i++) {
            const item = inv.item[i]!;
            if (!rare.has(reg.ids[item]!) || inv.flags[i]) continue;
            const kg = items.table.weight[item]!, room = .8 * (me.carryWeight?.[1] ?? Infinity) - bag.weight(items.table);
            const n = Math.min(bag.room(item, 0, items.table), inv.count[i]!, kg ? Math.floor(room / kg) : Infinity);
            if (n > 0 && move(c, BOX_OPEN, i, BOX_SELF, MOVE_AUTO, n, item) === RESULT_OK) took += n;
          }
        } finally { containers.close(c); }
      }
      leave();
      return wait("Checked the post");
    };
    return { street: true, label: "Checking mailboxes and parked cars", destination: stop, walk: true, step,
      failed: () => { if (!stop) return false; leave(); return true; } };
  }
}
