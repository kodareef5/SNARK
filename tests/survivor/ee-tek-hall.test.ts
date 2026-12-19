// The Tek hall (shared/autopilot/base.ts tekLayout): the metal house gutted, its shell made Tek where that is safe, a
// gateway for dinos let into it, and carried up a storey. Driven step by step as the settle job drives it (Work.house):
// what comes down first, then the builder's next piece.
import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { Homestead, type HomeSite } from "../../server/ee/homestead.ts";
import type { ProductionStep, ProductionTask } from "../../server/ee/production.ts";
import { ROOF_KEY } from "../../server/ee/projects.ts";
import { stageOf } from "../../server/ee/stage.ts";
import { baseLayout, TEK_STOREYS } from "../../shared/autopilot/base.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { at as lattice, grid, METAL, raise } from "../fixtures/plans.ts";
import { camp, id, until as until_ } from "../kit/kit.ts";

/** A step of his building: the builder's (Homestead.next) or another job's. */
type HomeStep = ReturnType<Homestead["next"]> | ProductionStep;

/** A finished metal house as the ladder leaves it, every old partition inside, its vault, perimeter and outpost done. */
function metalHome() {
  const { h, ada, at, me } = camp({ host: { startingCreatures: 0 }, god: true, rules: { PlayerCharacterWaterDrainMultiplier: 0, PlayerCharacterFoodDrainMultiplier: 0 } });
  const { fixtures, build, items, progression, records } = h.host, { structs } = h.world;
  const old = baseLayout("metal").filter(p => p.form !== "thing");
  const pieces = old.map(({ form, side, level, cell: [x, z] }) => lattice(h.reg, form, METAL, grid(-x + Number(side === "w"), -z + Number(side === "n")),
    4 * (level + Number(form === "ceiling")), side === "w" || side === "e" ? 3 : 0, Number(side === "w" || side === "s")));
  const { fr, refs } = raise(h, pieces, me.team, at.x, at.z + 8);
  refs.forEach((ref, i) => build.swapKind(ref, id(old[i]!.form + "_metal")));
  const parts = refs.map(ref => fixtures.ensure(ref).pid);
  const st = me.own(EE), c = h.client(ada)!;
  const kind = id("storage_large"), cx = at.x - 4, cz = at.z - 6;
  const chest = fixtures.ensure(structs.add(kind, cx, h.world.hf.heightAt(cx, cz) + h.reg.halfY[kind]!, cz, 0, me.team, 2000));
  const site: HomeSite = { progressive: true, fr, tier: "metal", finished: "metal", x: at.x, z: at.z, parts, boxes: [chest.pid],
    vault: chest.pid, compound: true, outpost: true };
  Object.assign(st, { site, home: chest.pid, homeX: chest.x, homeZ: chest.z, boxes: site.boxes, policy: { ...EE_DEFAULTS } });
  me.xp = progression.most(me);
  const kinds = (name: string) => site.parts!.map(pid => records.byPid.get(pid)).filter(r => r && h.reg.ids[r.kind] === "core:" + name);
  return { h, ada, c, me, site, chest, items, records, kinds, home: new Homestead(h.host), production: h.host.ee.work!.production };
}

type Home = ReturnType<typeof metalHome>;

/**
 * Drives his job a step at a time, as the work loop does: walks where he is sent, has what he is short of made at home
 * a load at a time (Production.prepare), and stops at `until`. Throws where he is blocked, and where he is sent up to one
 * place over and over: a way up he cannot walk.
 */
function drive({ h, c, me, items }: Home, next: () => HomeStep, until: (step: HomeStep) => boolean, most = 12000) {
  const { led } = h.host, said: string[] = [], trips = new Map<string, number>();
  for (let i = 0; i < most; i++) {
    const step = next();
    if (said[said.length - 1] !== step.words) said.push(step.words);
    if (until(step)) return { finished: true, trips, said };
    const before = () => `at step ${i} (before: ${said.slice(-6).join(" | ")})`;
    if (step.kind === "blocked") throw new Error(`${step.words} ${before()}`);
    if (step.kind === "need") {
      const [load, most] = me.carryWeight!, n = Math.max(1, Math.min(step.amount, 6, Math.floor((0.9 * most - load) / items.table.weight[step.item]!)));
      expect(items.mint(me, step.item, n)).toBe(n);
    }
    if (step.kind === "go") {
      const spot = `${step.x.toFixed(1)},${step.y.toFixed(1)},${step.z.toFixed(1)}`;
      if (/^Going (up|in)/.test(step.words) && trips.set(spot, (trips.get(spot) ?? 0) + 1).get(spot)! > 8) throw new Error(`${step.words} again ${before()}`);
      expect(led.take(c)).toBe("");
      expect(led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, ...(step.fly === false && { fly: false }) })).toBe("");
      expect(until_(h, () => !led.has(c), 60)).toBe(true);
    }
    h.run(100);
  }
  return { finished: false, trips, said };
}

/** The Tek hall, from the metal house to the last piece of its roof, as the settle job raises it (Work.house). */
function raiseHall(env: Home) {
  const { c, site, chest, home, production } = env;
  // The settle job's copy of the site: the stage is the hall's.
  site.project = "tek";
  const task: ProductionTask = { mode: "build", item: 0, amount: 0, plan: 0, autopilot: true, home: chest.pid, stores: site.boxes, anchor: { x: chest.x, z: chest.z } };
  return drive(env, () => production.rebuild(c, site, task) ?? home.next(c, site), step => step.kind === "box");
}

test("He starts the Tek hall after the perimeter and resumes unfinished halls", () => {
  const { h, site } = metalHome(), policy = { ...EE_DEFAULTS };
  expect(stageOf(site, policy, false)).toBeUndefined();
  expect(stageOf(site, policy, true)).toBe("tek");
  // The gated outpost is no step before it: the ground can refuse it.
  expect(stageOf({ ...site, outpost: false }, policy, true)).toBe("tek");
  expect(stageOf({ ...site, compound: false }, policy, true)).not.toBe("tek");
  expect(stageOf({ ...site, hall: true }, policy, false)).toBe("tek");
  expect(stageOf({ ...site, tek: true }, policy, true)).toBeUndefined();
  expect(stageOf(site, { ...policy, expand: false }, true)).toBeUndefined();
  h.host.shutdown();
});

test("He clears the metal house, replaces free walls and adds a Tek storey", () => {
  const env = metalHome(), { h, c, site, items, records, kinds, home } = env;
  const partitions = new Set(home.surplus(c, site));
  expect(partitions.size).toBeGreaterThan(40);
  const { finished, trips } = raiseHall(env);
  expect([finished, site.tek, site.hall]).toEqual([true, true, true]);
  // He went up the stairs to the third storey: the metal house's and the hall's own.
  expect([...trips.keys()].length).toBeGreaterThan(1);
  // Nothing came down that was not taken down, and every piece taken is in his pack or the home's box.
  expect(h.host.build.fallen).toBe(0);
  expect(items.audit()).toEqual([]);
  for (const pid of partitions) expect(records.byPid.has(pid)).toBe(false);
  // The shell: Tek wherever a column of it held up nothing else, metal under the slabs it carries.
  const tekWalls = kinds("wall_tek"), metalWalls = kinds("wall_metal");
  expect(tekWalls.length).toBeGreaterThan(40);
  expect(metalWalls.length).toBeGreaterThan(0);
  expect(metalWalls.length).toBeLessThan(12);
  // A gate for the dinos, two storeys by two cells, where four metal walls stood.
  expect([kinds("gateway_tek").length, kinds("gate_tek").length]).toEqual([1, 1]);
  // A storey over the metal two, under a whole roof, and a flight of Tek stairs up to it.
  const ground = Math.min(...kinds("foundation_metal").map(r => r!.y));
  const top = Math.max(...kinds("ceiling_tek").map(r => r!.y));
  expect(top - ground).toBeGreaterThan(3 * (TEK_STOREYS - 1));
  expect(kinds("stairs_tek")).toHaveLength(TEK_STOREYS - 2);
  expect(home.status(c, site)).toEqual({ ready: true, missing: 0 });
  // The house is done: nothing more to take down, and the metal house's repair asks nothing of the hall.
  expect(home.takeDown(c, site)).toEqual([]);
  expect(home.status(c, { ...site, project: undefined }).ready).toBe(true);
  h.host.shutdown();
});

test("He puts a turret on each corner of the completed hall roof", () => {
  const env = metalHome(), { h, c, me, site, chest, items, home, production } = env, { projects } = production;
  expect(raiseHall(env).finished).toBe(true);
  delete site.project;
  // Four empty corners: the workshop's turrets go up to four more (industry.ts mounts), and nothing is offered before one is made.
  expect(home.roofMounts(site).map(m => m.armed)).toEqual([false, false, false, false]);
  expect(projects.empty(site, "turret_auto")).toBe(4);
  const turret = h.reg.pieceItem[id("turret_auto")]!, st = me.own(EE);
  expect(projects.offer(c, st)?.key).not.toBe(ROOF_KEY);
  expect(items.mint(h.host.records.byPid.get(chest.pid)!, turret, 4)).toBe(4);
  expect(projects.offer(c, st)).toMatchObject({ key: ROOF_KEY, arm: true });
  const task: ProductionTask = { mode: "project", item: id("template_hammer"), amount: 4, plan: 0, autopilot: true, home: chest.pid, stores: site.boxes, anchor: { x: chest.x, z: chest.z } };
  let armed = 0;
  drive(env, () => projects.step(c, me, task), step => (armed += Number(/^Armed a corner/.test(step.words))) >= 4 || step.kind === "done", 3000);
  expect(armed).toBe(4);
  expect(home.roofMounts(site).every(m => m.armed)).toBe(true);
  expect(projects.empty(site, "turret_auto")).toBe(0);
  expect(projects.offer(c, st)?.key).not.toBe(ROOF_KEY);
  expect(h.host.build.fallen).toBe(0);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});
