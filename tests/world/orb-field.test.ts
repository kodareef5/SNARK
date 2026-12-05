// The orb's field (server/fields.ts layOrbs): a world-owned shell a few metres outside the ball, laid by OrbShieldMode.
// In shots mode bodies pass and the cap stays walkable, while shots and rockets from outside stop at it.

import { expect, test } from "bun:test";
import { FIELD_BAR_IN, FIELD_DRY, FIELD_HIDDEN, FIELD_SAFE, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { RULE_NONE, RULE_PERMISSION } from "../../shared/sim/fields.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { ORB_SIZES, orbCollision, type OrbSite } from "../../shared/world/orb.ts";
import "../../client/core/fields-late.ts";
import { flatMap } from "../fixtures/map.ts";
import { camp, look, pos, walk, type CampOptions } from "../kit/kit.ts";

const { radius: R, centre: UP } = ORB_SIZES[0];
const SITE: OrbSite = { name: "Sphere", x: 128, y: 0, z: 128, yaw: 0, radius: R, centre: UP };
const MAP = writeMap(flatMap(4, { orbs: [SITE], statics: orbCollision(SITE) }));
/** A gap wide enough to walk between the ball's foot and the field's, and where the field meets the ground. */
const GAP = 20;
const FOOT = Math.sqrt((R + GAP) ** 2 - UP ** 2);

function orbCamp(o: CampOptions = {}) {
  return camp({ ...o, rules: { OrbShieldGap: GAP, ...o.rules }, place: { map: MAP, at: () => ({ x: SITE.x + FOOT + 15, z: SITE.z }) } });
}

const orbRow = (h: ReturnType<typeof orbCamp>["h"]): number => h.host.fieldEngine.rows().find((i) => h.host.combat.fields.table.tag[i] === "orb:0") ?? -1;

test("in shots mode the orb's field stops shots from outside and lets bodies in", () => {
  const { h, ada } = orbCamp();
  const t = h.host.combat.fields.table;
  const i = orbRow(h);
  expect(i).toBeGreaterThanOrEqual(0);
  expect([t.rule[i], t.flags[i]! & (FIELD_BAR_IN | FIELD_STOP_IN), t.radiusAt(i, h.world.tick)]).toEqual([RULE_NONE, FIELD_STOP_IN, R + GAP]);
  expect(walk(h, ada, { x: SITE.x + FOOT - 4, z: SITE.z }, 10)).toBe(true);
});

test("the orb's cap stays walkable in shots mode", () => {
  const { h, ada } = orbCamp();
  h.say(ada, `tp ${SITE.x} ${UP + R + 1} ${SITE.z}`);
  h.run(2000);
  expect(pos(h, ada).y).toBeGreaterThan(UP + R - 1);
  expect(walk(h, ada, { x: SITE.x + 6, z: SITE.z + 4 }, 6)).toBe(true);
  expect(pos(h, ada).y).toBeGreaterThan(UP + R - 2);
});

test("a rocket fired from outside goes off outside the orb's field", () => {
  const { h, ada } = orbCamp({ items: { rocket_launcher: 1, rocket: 2 } });
  const dummy = h.host.spawnCreature("core:dummy", SITE.x + FOOT - 3, SITE.z, 1);
  const pid = h.world.ents.pid[dummy]!;
  h.run(500);
  const health = (): number => h.host.survival.value(h.host.records.byPid.get(pid)!, V_HEALTH);
  const was = health();
  const ents = h.world.ents;
  look(h, ada, { x: ents.x[dummy]!, y: ents.y[dummy]! + 1, z: ents.z[dummy]! });
  h.run(400);
  const c = h.client(ada)!;
  h.host.projectiles.launch(c, h.host.records.byPid.get(c.pid)!, h.reg.index.get("core:rocket_launcher")!, 0, h.reg.index.get("core:rocket")!, 1);
  for (let k = 0; k < 300 && h.host.projectiles.flyingCount > 0; k++) h.run(1000 / 30);
  h.run(300);
  expect(health()).toBe(was);
  const end = h.host.projectiles.lastEnd;
  expect(Math.hypot(end.x - SITE.x, end.y - (SITE.y + UP), end.z - SITE.z)).toBeGreaterThan(R + GAP - 0.1);
});

test("sealed bars bodies, safe holds harm off, off takes the field away", () => {
  const { h, ada } = orbCamp();
  const t = h.host.combat.fields.table;
  expect(h.say(ada, "field orb sealed").join("\n")).toContain("sealed");
  h.run(500);
  const i = orbRow(h);
  expect([t.rule[i], t.flags[i]! & (FIELD_BAR_IN | FIELD_STOP_IN)]).toEqual([RULE_PERMISSION, FIELD_BAR_IN | FIELD_STOP_IN]);
  walk(h, ada, { x: SITE.x + FOOT - 4, z: SITE.z }, 6);
  expect(Math.hypot(pos(h, ada).x - SITE.x, pos(h, ada).z - SITE.z)).toBeGreaterThan(FOOT - 0.5);
  expect(h.say(ada, "field orb safe").join("\n")).toContain("safe");
  h.run(500);
  expect(t.flags[orbRow(h)]! & FIELD_SAFE).toBe(FIELD_SAFE);
  h.say(ada, "setting OrbShieldVisible hidden");
  h.run(1500);
  expect(t.flags[orbRow(h)]! & FIELD_HIDDEN).toBe(FIELD_HIDDEN);
  expect(h.say(ada, "field orb off").join("\n")).toContain("off");
  h.run(500);
  expect(orbRow(h)).toBe(-1);
});

test("field here raises a safe zone the console lists", () => {
  const { h, ada } = orbCamp();
  expect(h.say(ada, "field here 40 safe").join("\n")).toContain("raised");
  expect(h.say(ada, "field list").join("\n")).toContain("admin of the world");
});

test("field here 20 shots dry raises a dry dome with no generator; a new mode keeps it dry", () => {
  const { h, ada } = orbCamp();
  const said = h.say(ada, "field here 20 shots dry").join("\n");
  expect(said).toContain("dry");
  const id = Number(/field (\d+) raised/.exec(said)![1]);
  h.run(500);
  const t = h.host.combat.fields.table, at = pos(h, ada);
  expect([t.flags[id]! & (FIELD_DRY | FIELD_STOP_IN), t.device[id], t.dryAt(at.x, at.y + 1, at.z, h.world.tick)]).toEqual([FIELD_DRY | FIELD_STOP_IN, -1, true]);
  expect(h.say(ada, `field set ${id} safe`).join("\n")).toContain("safe");
  h.run(500);
  expect(t.flags[id]! & (FIELD_DRY | FIELD_SAFE)).toBe(FIELD_DRY | FIELD_SAFE);
  expect(h.say(ada, "field here 10 dry").join("\n")).toContain("shots, dry");
  expect(h.say(ada, "field here 10 nonsense dry").join("\n")).toContain("usage");
});
