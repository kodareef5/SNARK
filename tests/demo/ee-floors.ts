// SNARK_CORE_PACK=... bun tests/demo/ee-floors.ts miami 40
// Append "window" to repeat the 13:50 Miami sill, varying angle and sub-cell position.
// Append "hall" for the 15:35 Miami floor, with the opening 46 metres across the hall.
// Paired, seeded ruin starts. Run on the named map in memory, with no live database or network.
import { V_HEALTH, V_FOOD, V_WATER } from "../../shared/sim/vitals.ts";
import { survivor, record } from "../kit/kit.ts";
import { Harness } from "../fixtures/net.ts";
import { suitUp } from "../fixtures/led-suit.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { openSky } from "../../server/behavior.ts";
import type { Foot } from "../../server/led-out.ts";

const map = process.argv[2] ?? "miami", count = Number(process.argv[3] ?? 40);
const h = new Harness({}, 1, 30, { map: new Uint8Array(await Bun.file(`var/maps/${map}.snmap`).arrayBuffer()),
  dev: true, wild: false, cast: false });
const ada = survivor(h, "ada"), me = record(h, ada);
const c = h.client(ada)!, w = h.world, { led } = h.host, e = c.ent, ents = w.ents;
const p = w.reg.tamedMove[ents.kind[e]!]!;
let seed = 20261216;
const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
const places: Foot[] = [];
let n = 0;
const floors = w.reg.ids.map(id => /:zruin_floor(4|8|16)_/.test(id));
for (const t of w.structs.chunks) {
  if (!t) continue;
  for (let i = 0; i < t.high; i++) {
    const k = t.kind[i]!;
    if (!floors[k]) continue;
    const x = t.x[i]!, y = t.y[i]! + w.reg.halfY[k]!, z = t.z[i]!;
    if (y - w.hf.heightAt(x, z) < 3 || !capsuleFree(w, x, y + 0.03, z, p.radius, p.height) ||
        openSky(w, p.radius, x, y, z)) continue;
    const j = n < count ? n : Math.floor(random() * (n + 1));
    if (j < count) places[j] = { x, y, z };
    n++;
  }
}
console.log("eligible", map, n);
if (places.length < count) throw Error("too few indoor floors");
const hall = process.argv[4] === "hall";
const windowStart = process.argv[4] === "window" || hall;
if (windowStart) {
  if (map !== "miami") throw Error("The recorded floor is in Miami");
  seed = 20261216;
  for (let i = 0; i < count; i++) {
    const x = (hall ? 7169.7959 : 7155.5) + (random() - .5) * .1;
    const z = (hall ? 4543.5337 : 4753.7) + (random() - .5) * .1;
    places[i] = { x, y: w.hf.heightAt(x, z) + (hall ? 28 : 8), z };
  }
}
for (const suit of windowStart ? [true] : [false, true]) {
  if (suit) suitUp(h, ada);
  let left = 0, blind = 0;
  const ms: number[] = [];
  for (const [i, at] of places.entries()) {
    led.halt(c);
    for (const v of [V_HEALTH, V_FOOD, V_WATER]) h.host.survival.add(me, v, 1000);
    c.body.vx = c.body.vy = c.body.vz = 0;
    ents.setPosition(e, at.x, at.y + 0.03, at.z);
    ents.jetSpent[e] = 0;
    h.run(500);
    const reason = led.take(c);
    if (reason || c.ent !== e) throw Error(reason || "body lost");
    const a = i * 2.4, gx = at.x + Math.sin(a) * 80, gz = at.z + Math.cos(a) * 80;
    let out = false, why = "", searchTicks = 0, longest = 0;
    for (let t = 0; t < TICK_RATE * 60; t++) {
      if (!c.led) {
        const fault = led.take(c);
        if (fault) throw Error(`${fault} trial ${i} at ${JSON.stringify(at)}, height ${at.y-w.hf.heightAt(at.x,at.z)} after ${t} ticks`);
      }
      if (!t || led.progress(c) === null && t % TICK_RATE === 0) why = led.go(c, gx, w.hf.heightAt(gx, gz), gz, { fly: suit });
      const lead = led.state(c) as import("../../server/led.ts").Lead | null;
      if (lead?.wayBlind) blind++;
      const searching = led.localRoute(c)?.path.length === 0;
      if (searching) searchTicks++;
      longest = Math.max(longest, led.localRoute(c)?.path.length ?? 0);
      const before = performance.now();
      h.run(1000 / TICK_RATE);
      if (searching) ms.push(performance.now() - before);
      const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
      if ((ents.flags[e]! & F_GROUNDED) && y <= w.hf.heightAt(x, z) + 2.5 ||
          openSky(w, p.radius, x, y, z) && Math.hypot(x - at.x, z - at.z) > 2 && (led.flying(c) || !!(ents.flags[e]! & F_GROUNDED) && y < at.y - 1)) {
        out = true;
        break;
      }
    }
    if (c.ent !== e) throw Error("body lost");
    if (out) left++;
    else console.log("held", map, suit, i, searchTicks, longest, at, ents.x[e], ents.y[e], ents.z[e], why, led.state(c)?.why);
  }
  if (windowStart && (left < count || blind)) throw Error("Repeated window approach failed");
  ms.sort((a,b) => a-b);
  console.log("result", JSON.stringify({ map, suit, left, count, blind, samples: ms.length, p95: ms[Math.floor(ms.length * .95)], max: ms.at(-1) }));
}
h.host.shutdown();
