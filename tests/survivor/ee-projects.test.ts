import { expect, test } from "bun:test";
import { draw, fittingAt } from "../../server/ee/blueprints.ts";
import { EE } from "../../server/ee/ee.ts";
import { validSite } from "../../server/ee/homestead.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import { validWorks } from "../../server/ee/projects.ts";
import type { EntityRecord } from "../../server/records.ts";
import { compile } from "../../shared/autopilot/layout.ts";
import { PROJECTS, projectOf } from "../../shared/autopilot/projects.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { camp, id, pos, put, until } from "../kit/kit.ts";

/** A finished home on open ground with stores of what stone building and boxes take, and him beside it. */
function home() {
  const { h, ada, me, at } = camp({ host: { startingCreatures: 0 } });
  const c = h.client(ada)!, { items, fixtures } = h.host, production = h.host.ee.work!.production;
  const place = (name: string, dx: number, dz = 0) => {
    const kind = id(name);
    return fixtures.ensure(h.world.structs.add(kind, at.x + dx, at.y + h.reg.halfY[kind]!, at.z + dz, 0, me.team, 2000));
  };
  const floor = h.world.structs.frames.make(0, 0, 0, 0, me.team);
  const boxes = [place("storage_large", 3), place("storage_large", -3), place("storage_large", 3, 3), place("storage_large", -3, 3)];
  const st = me.own(EE);
  // A frame of his own stands for the house: the projects ask only that there is one.
  Object.assign(st, { site: { tier: "stone", finished: "stone", x: at.x, z: at.z, boxes: boxes.map(b => b.pid), fr: floor.gid }, boxes: boxes.map(b => b.pid),
    home: boxes[0]!.pid, homeX: boxes[0]!.x, homeZ: boxes[0]!.z, policy: { ...EE_DEFAULTS }, engram: "auto" });
  // A wall's item places its doorframe and windowframe too.
  me.engrams.push(...["template_hammer", "piece_storage_large", "piece_storage_box", ...["foundation", "wall", "ceiling", "door", "stairs"].map(f => `piece_${f}_stone`)].map(name => id("engram-" + name)));
  const stock = (rec: EntityRecord, goods: Record<string, number>) => {
    for (const [name, n] of Object.entries(goods)) items.mint(rec, id(name), n);
  };
  stock(boxes[0]!, { stone: 4400 });
  stock(boxes[1]!, { stone: 2000, wood: 2400 });
  stock(boxes[2]!, { wood: 2000, thatch: 2400 });
  stock(boxes[3]!, { thatch: 1000, fiber: 700, hide: 30 });
  h.say(ada, `ee walk ${at.x} ${at.z - 3}`);
  /** His work on the project, a step at a time, as his own work runs it: a walk is made at once, and time passes for his hands. */
  const task: ProductionTask = { mode: "project", item: id("template_hammer"), amount: 1, plan: 0, autopilot: true, approved: "menu", home: st.home, stores: st.boxes, anchor: { x: at.x, z: at.z } };
  const build = (reached: () => boolean, most = 6000): string[] => {
    const said: string[] = [];
    for (let i = 0; i < most && !reached(); i++) {
      const step = production.next(c, task);
      if (said[said.length - 1] !== step.words) said.push(step.words);
      if (step.kind === "blocked") throw new Error(`blocked at step ${i}: ${step.words} (out ${me.out}, dead ${me.dead}, body ${c.ent}; before: ${said.slice(-4).join(" | ")})`);
      if (step.kind === "done") break;
      if (step.kind === "go" && /^Going in |^Stepping clear /.test(step.words)) {
        // Into the building he walks, as he does in play: through its door, by the walker's own way.
        const { led } = h.host;
        expect(led.take(c)).toBe("");
        expect(led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, pad: false })).toBe("");
        expect(until(h, () => led.progress(c) === null, 60)).toBe(true);
      } else if (step.kind === "go") {
        // As a walk ends: short of the place by its reach, on the side he came from if there is room there, and never
        // in a box or a wall.
        const from = pos(h, ada), far = Math.hypot(step.x - from.x, step.z - from.z), short = Math.max(1.6, (step.reach ?? 1.6) - 0.5);
        const back = Math.atan2(from.x - step.x, from.z - step.z);
        // The place itself where it is one to stand on, else round it.
        for (let turn = -1; far > short && turn < 8; turn++) {
          const a = back + (turn % 2 ? -1 : 1) * Math.ceil(turn / 2) * Math.PI / 4, off = turn < 0 ? 0 : short;
          try {
            put(h, ada, { x: step.x + Math.sin(a) * off, z: step.z + Math.cos(a) * off });
            break;
          } catch { /* Something stands there: the next way round. */ }
        }
      }
      h.run(step.kind === "go" ? 300 : 120);
    }
    return said;
  };
  return { h, ada, me, c, at, st, boxes, items, production, build };
}

test("Every project of his draws as a blueprint the game takes, and each fitting names a thing it has", () => {
  const { h } = home();
  expect(PROJECTS.map(p => p.key)).toEqual(["warehouse", "tower"]);
  for (const project of PROJECTS) {
    expect(compile(project.layout).problems).toEqual([]);
    const d = draw(h.reg, project);
    expect(d.placed.n).toBeGreaterThan(30);
    expect(d.bytes.length).toBeGreaterThan(0);
    for (const f of project.fittings) expect(h.reg.pieceItem[id(f.item)]).toBeGreaterThan(0);
  }
  // Eighteen large boxes on two floors, none in the stairs' cell or behind the door.
  const fittings = projectOf("warehouse")!.fittings;
  expect([fittings.length, fittings.filter(f => f.level === 1).length]).toEqual([18, 9]);
  expect(fittings.some(f => f.cell[0] === 2 && f.cell[1] === 0)).toBe(false);
  expect(fittings.some(f => f.level === 0 && f.cell[0] === 1 && f.cell[1] === 2 && f.side === "s")).toBe(false);
  h.host.shutdown();
});

test("What he has built is kept with the home, and a save with anything else in its place is not read", () => {
  const site = { tier: "stone" as const, finished: "stone" as const, x: 10, z: 10, boxes: [], fr: 7 };
  const works = { key: "warehouse", x: 30, z: 12, ox: 100, oy: 20, oz: 300, yaw: 0, fit: 3, shell: true, fr: 9 };
  expect(validSite({ ...site, works: [works] })).toBe(true);
  expect(validWorks([{ ...works, plan: 4 }, { ...works, key: "tower", fit: 0, done: true }])).toBe(true);
  for (const bad of [{ ...works, key: "" }, { ...works, fit: -1 }, { ...works, x: NaN }, { ...works, fr: 0 }, { ...works, ox: 1.5 }, { ...works, done: 1 }]) {
    expect(validSite({ ...site, works: [bad] })).toBe(false);
  }
  expect(validSite({ ...site, works: {} })).toBe(false);
});

test("He finds ground by his home, sets the warehouse out as a plan, builds it and puts its boxes in", () => {
  const { h, me, c, at, st, boxes, items, production, build } = home();
  const site = st.site!, { plans } = h.host, d = draw(h.reg, projectOf("warehouse")!);
  expect(production.projects.offer(st)).toEqual({ key: "warehouse", title: "Warehouse", left: d.placed.n + 18 });
  // He makes the hammer, finds ground, and the plan stands as holograms of his tribe's before a piece is built.
  const first = build(() => !!site.works?.[0]?.plan);
  const works = site.works![0]!, plan = plans.byId.get(works.plan!)!;
  expect([works.key, plan.team, plan.left, plan.placed.n]).toEqual(["warehouse", me.team, d.placed.n, d.placed.n]);
  expect(first.some(words => /template hammer/i.test(words))).toBe(true);
  // By his home: near enough that its boxes are the home's boxes, and clear of the ones that stand there.
  const off = Math.hypot(works.x - at.x, works.z - at.z);
  expect(off).toBeGreaterThanOrEqual(13);
  expect(off).toBeLessThanOrEqual(31);
  build(() => !!works.shell);
  expect([works.shell, works.plan, plans.byId.size]).toEqual([true, undefined, 0]);
  const frame = h.world.structs.frames.get(works.fr!)!;
  expect(frame.team).toBe(me.team);
  // The count the planner goes by falls with every piece, and is the fittings once the shell stands.
  expect(production.projects.left(st)).toBe(18);
  build(() => !!works.done);
  // With the warehouse done, what is left to build is the next project's: the tower, not yet begun.
  expect([works.done, works.fit, production.projects.left(st)]).toEqual([true, 18, draw(h.reg, projectOf("tower")!).placed.n]);
  // Eighteen large boxes are the home's now, each where its fitting says, nine to a floor.
  const large = id("storage_large"), added = site.boxes.slice(boxes.length).map(pid => h.host.records.byPid.get(pid)!);
  expect(added.map(b => b.kind)).toEqual(Array(18).fill(large));
  const fittings = d.project.fittings;
  for (const [i, box] of added.entries()) {
    const spot = fittingAt(h.reg, frame, d, fittings[i]!, large);
    expect(Math.hypot(box.x - spot.x, box.z - spot.z)).toBeLessThan(0.05);
  }
  const floors = [...new Set(added.map(b => Math.round(b.y)))].sort((a, b) => a - b);
  expect([floors.length, floors[1]! - floors[0]!]).toEqual([2, 3]);
  expect(added.filter(b => Math.round(b.y) === floors[1]).length).toBe(9);
  // The next project is the tower.
  expect(production.projects.offer(st)?.key).toBe("tower");
  expect(items.audit()).toEqual([]);
  expect(c.closed).toBe(false);
  h.host.shutdown();
});

test("A warehouse whose plan is gone is asked for again in its frame, and what stands is not built twice", () => {
  const { h, st, build } = home();
  const site = st.site!, { plans } = h.host;
  build(() => !!site.works?.[0]?.plan);
  const works = site.works![0]!;
  // A few pieces in, the plan is cancelled: as when it runs out, or a tribe mate takes it away.
  build(() => (plans.byId.get(works.plan!)?.left ?? 0) < plans.byId.get(works.plan!)!.placed.n - 6);
  const stood = plans.byId.get(works.plan!)!.placed.n - plans.byId.get(works.plan!)!.left, fr = works.fr;
  expect(fr).toBeGreaterThan(0);
  plans.remove(plans.byId.get(works.plan!)!);
  h.run(11_000);
  build(() => !!works.plan && !!plans.byId.get(works.plan));
  const again = plans.byId.get(works.plan!)!;
  // The new plan joins the frame that stands, and counts its pieces as built.
  expect([again.fr, again.placed.n - again.left]).toEqual([fr!, stood]);
  build(() => !!works.shell);
  expect(works.shell).toBe(true);
  h.host.shutdown();
});
