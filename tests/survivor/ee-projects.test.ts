import { expect, test } from "bun:test";
import { teleporter } from "../../modules/teleporter.ts";
import { stand } from "../fixtures/teleport.ts";
import { cellAt, draw, fittingAt } from "../../server/ee/blueprints.ts";
import { place, settlements, localPlaces } from "../../server/ee/settlement.ts";
import { EE } from "../../server/ee/ee.ts";
import { validSite } from "../../server/ee/homestead.ts";
import type { ProductionTask } from "../../server/ee/production.ts";
import { validWorks } from "../../server/ee/projects.ts";
import type { EntityRecord } from "../../server/records.ts";
import { compile } from "../../shared/autopilot/layout.ts";
import { PROJECTS, projectOf } from "../../shared/autopilot/projects.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { pieceBook } from "../../shared/world/plan.ts";
import { Found } from "../../shared/world/structures.ts";
import { walk } from "../fixtures/led-ways.ts";
import { suitUp } from "../fixtures/led-suit.ts";
import { camp, id, pos, put, until, record, restart, survivor } from "../kit/kit.ts";

test("A field camp must have a walkable doorstep even if the supports fit a slope", () => {
  const { h, me, at } = camp({ host: { wild: false } });
  try {
    const x = at.x + 45, z = at.z + 30, projects = h.host.ee.work!.production.projects;
    const d = draw(h.reg, { key: "field-camp", tier: "stone", title: "Field camp", fittings: [],
      layout: { about: "One exit", rooms: [{ at: [0, 0], size: [3, 2], doors: ["s1"] }] } });
    expect(projects.groundAt(me, d, x, z)).toBeDefined();
    const hf = h.world.hf, height = hf.heightAt.bind(hf);
    hf.heightAt = (a, b) => height(a, b) - (Math.abs(b - z) > 3 ? 1.5 : 0);
    expect(projects.groundAt(me, d, x, z)).toBeUndefined();
  } finally { h.host.shutdown(); }
});

test("Every door needs a reachable step", () => {
  // Miami, 2026-12-18: a keep set by a falling street had its sill 0.52 m over the pavement, over what a body steps up.
  const { h, me, at } = camp({ host: { wild: false } });
  try {
    const x = at.x + 45, z = at.z + 30, projects = h.host.ee.work!.production.projects, d = draw(h.reg, projectOf("keep")!);
    const fits = () => !!projects.groundAt(me, d, x, z);
    expect(["flat", fits()]).toEqual(["flat", true]);
    // The keep is 12 m a side round (x, z). Its floor stands an eighth of a metre over the ground it is set on; where
    // that is a rise the street round it lies lower. (This ground is at sea level: lowered, it would be under water.)
    const hf = h.world.hf, height = hf.heightAt.bind(hf), rise = (by: number) => {
      hf.heightAt = (a, b) => height(a, b) + (Math.max(Math.abs(a - x), Math.abs(b - z)) <= 6.2 ? by : 0);
    };
    rise(0.6);
    expect(["a step of 0.73 m", fits()]).toEqual(["a step of 0.73 m", false]);
    rise(0.2);
    expect(["a step of 0.33 m", fits()]).toEqual(["a step of 0.33 m", true]);
  } finally { h.host.shutdown(); }
});

/** A finished home on open ground with stores of what stone building and boxes take, and him beside it. */
function home(pads = false) {
  const { h, ada, me, at } = camp({ ...(pads && { save: true, rules: { TeleportersRequirePower: true } }), host: { startingCreatures: 0, ...(pads && { modules: [teleporter()] }) } });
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
  return { h, ada, me, c, at, st, boxes, items, production, build, task };
}

test("Every project of his draws as a blueprint the game takes, and each fitting names a thing it has", () => {
  const { h, me, at, production } = home();
  // What the home needs first, then what it may build while it waits: posts about it, a keep, towers, posts further out.
  const posts = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `waystation-${from + i}`);
  const tek = (name: string) => Array.from({ length: 4 }, (_, i) => `${name}-${i + 1}`);
  expect(PROJECTS.map(p => p.key)).toEqual(["warehouse", "tower", ...posts(1, 4), "keep", "tower-2", "tower-3", "tower-4", ...posts(5, 12), ...tek("bunker"), ...tek("post")]);
  // The Tek tier's buildings want more than stone, wood and thatch: they are not his to build while he waits.
  expect(PROJECTS.filter(p => !p.spare).map(p => p.key)).toEqual(["warehouse", "tower", ...tek("bunker"), ...tek("post")]);
  for (const project of PROJECTS) {
    expect(compile(project.layout).problems).toEqual([]);
    const d = draw(h.reg, project);
    // A bunker is one cell: a floor, four walls (one of them the doorframe), its door and its roof.
    expect(d.placed.n).toBeGreaterThan(project.key.startsWith("bunker") ? 6 : project.key.startsWith("waystation") || project.key.startsWith("post") ? 12 : 30);
    expect(d.bytes.length).toBeGreaterThan(0);
    for (const f of [...project.fittings, ...project.mounts ?? []]) expect(h.reg.pieceItem[id(f.item)]).toBeGreaterThan(0);
    // On open ground the game holds up every piece of it: no floor too far out from what carries it.
    expect([project.key, !!production.projects.groundAt(me, d, at.x + 45, at.z + 30)]).toEqual([project.key, true]);
  }
  // Eighteen large boxes on two floors, none in the stairs' cell or behind the door.
  const fittings = projectOf("warehouse")!.fittings;
  expect([fittings.length, fittings.filter(f => f.level === 1).length]).toEqual([18, 9]);
  expect(fittings.some(f => f.cell[0] === 2 && f.cell[1] === 0)).toBe(false);
  expect(fittings.some(f => f.level === 0 && f.cell[0] === 1 && f.cell[1] === 2 && f.side === "s")).toBe(false);
  h.host.shutdown();
});

test("With the first two up he goes on to a waystation away from the house, then to the next, well apart", () => {
  const { h, st, at, c, items, production, build } = home();
  const { projects } = production, done = (key: string, dx: number) => ({ key, x: at.x + dx, z: at.z, ox: 0, oy: 0, oz: 0, yaw: 0, fit: 18, shell: true, done: true, ...(key === "tower" && { rev: 2 }) });
  st.site!.works = [done("warehouse", 20), done("tower", -20)];
  expect(projects.offer(c, st)).toMatchObject({ key: "waystation-1", title: "Waystation 1", spare: true });
  const up = (n: number) => () => (st.site!.works ?? []).filter(w => w.key.startsWith("waystation") && w.done).length >= n;
  // One job of his is one project: the next is another.
  build(up(1));
  expect(projects.offer(c, st)).toMatchObject({ key: "waystation-2", spare: true });
  build(up(2));
  const [first, second] = st.site!.works!.filter(w => w.key.startsWith("waystation"));
  for (const w of [first!, second!]) expect(Math.hypot(w.x - at.x, w.z - at.z)).toBeGreaterThan(55);
  expect(Math.hypot(first!.x - second!.x, first!.z - second!.z)).toBeGreaterThanOrEqual(55);
  // Each stands: its pieces are in a frame of their own.
  for (const w of [first!, second!]) expect(h.world.structs.frames.get(w.fr!)).toBeDefined();
  expect(items.audit()).toEqual([]);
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
  expect(production.projects.offer(c, st)).toEqual({ key: "warehouse", title: "Warehouse", left: d.placed.n + 18 });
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
  expect(production.projects.left(c, st)).toBe(18);
  build(() => !!works.done);
  // With the warehouse done, what is left to build is the next project's: the tower, not yet begun.
  expect([works.done, works.fit, production.projects.left(c, st)]).toEqual([true, 18, draw(h.reg, projectOf("tower")!).placed.n]);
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
  expect(production.projects.offer(c, st)?.key).toBe("tower");
  expect(items.audit()).toEqual([]);
  expect(c.closed).toBe(false);
  h.host.shutdown();
});

test("He builds nothing where his own house has yet to grow", () => {
  const { h, me, st, at, production, build } = home(), site = st.site!, { structs } = h.world, book = pieceBook(h.reg);
  // A stone house that is to become the six by six one of metal, with its road. A watchtower once took its last corner.
  site.progressive = true;
  site.fr = structs.frames.make(Math.round(at.x * 512), Math.round(at.y * 512), Math.round(at.z * 512), 0, me.team).gid;
  const spoken = production.homestead.grounds(site);
  expect(spoken.length).toBeGreaterThan(36);
  expect(Math.min(...spoken.map(p => Math.hypot(p.x - at.x, p.z - at.z)))).toBeLessThan(3);
  build(() => !!site.works?.[0]?.shell);
  const fr = site.works![0]!.fr!, floors: { x: number; z: number }[] = [];
  for (const [ci, t] of structs.chunks.entries()) for (let s = 0; t && s < t.high; s++) if (t.kind[s] && book.name[t.kind[s]!] === "foundation" && structs.frameAt(ci << 16 | s) === fr) floors.push({ x: t.x[s]!, z: t.z[s]! });
  expect(floors).toHaveLength(9);
  expect(Math.min(...floors.flatMap(f => spoken.map(p => Math.hypot(p.x - f.x, p.z - f.z))))).toBeGreaterThan(4.2);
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

test("What stands in stone is plated with the metal pieces the home comes to hold, a load at a time, and keeps its boxes", () => {
  const { h, me, st, c, boxes, items, production, build } = home();
  const site = st.site!, { structs } = h.world, { projects } = production, book = pieceBook(h.reg);
  build(() => !!site.works?.[0]?.done);
  const w = site.works![0]!, tiers = () => {
    const n = [0, 0, 0, 0];
    for (const [ci, t] of structs.chunks.entries()) for (let s = 0; t && s < t.high; s++) if (t.kind[s] && book.name[t.kind[s]!] && structs.frameAt(ci << 16 | s) === w.fr) n[book.tier[t.kind[s]!]!]!++;
    return n;
  };
  const stone = tiers()[2]!, wants = projects.plates(site);
  expect([w.key, w.metal, wants.length]).toEqual(["warehouse", undefined, stone]);
  expect(stone).toBeGreaterThan(30);
  // A few pieces are not worth the walk. Then the foundations come, and then the rest.
  const first = wants[0]!, floors = wants.filter(item => item === first).length;
  items.mint(boxes[3]!, first, 3);
  expect(projects.offer(c, st)?.title.startsWith("Plating")).toBe(false);
  items.mint(boxes[3]!, first, floors - 3);
  h.run(6000);
  expect(projects.offer(c, st)).toMatchObject({ key: "warehouse", title: "Plating the warehouse", arm: true });
  build(() => tiers()[3] === floors);
  expect(tiers()).toEqual([0, 0, stone - floors, floors]);
  for (const item of new Set(wants)) if (item !== first) items.mint(boxes[3]!, item, wants.filter(i => i === item).length);
  h.run(6000);
  build(() => !!w.metal);
  // All of it is metal, each piece paid for with one, and the boxes on its floors stand where they stood.
  expect([tiers(), w.metal, w.done, projects.plates(site)]).toEqual([[0, 0, 0, stone], true, true, []]);
  expect([me, ...boxes].reduce((n, r) => n + [...new Set(wants)].reduce((k, item) => k + items.inv(r).total(item), 0), 0)).toBe(0);
  expect(validSite(JSON.parse(JSON.stringify(site)))).toBe(true);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("The tower is armed with what the home comes to hold: turrets on its roof, their box and generator at its foot", () => {
  const { h, me, c, st, boxes, items, production, build } = home();
  const site = st.site!, { structs } = h.world;
  // The warehouse is taken as built, so the tower is his next.
  site.works = [{ key: "warehouse", x: 0, z: 0, ox: 0, oy: 0, oz: 0, yaw: 0, fit: 18, shell: true, done: true }];
  build(() => !!site.works![1]?.done);
  const tower = site.works![1]!, d = draw(h.reg, projectOf("tower")!), frame = structs.frames.get(tower.fr!)!;
  // It is built to its second layout, the one with a roof, and is finished with no turret on it: he waits for none.
  expect([tower.key, tower.rev, tower.done, production.projects.offer(c, st)?.key]).toEqual(["tower", 2, true, "waystation-1"]);
  const standing = (name: string) => {
    const kind = id(name), out: { x: number; y: number; z: number; ref: number }[] = [];
    for (const [ci, t] of structs.chunks.entries()) for (let s = 0; t && s < t.high; s++) if (t.kind[s] === kind && t.owner[s] === me.team) out.push({ x: t.x[s]!, y: t.y[s]!, z: t.z[s]!, ref: ci * 65536 + s });
    return out;
  };
  // Two turrets, a box for their rounds and a generator come to the home: from his stations, a drop, or his player's hands.
  for (const [name, n] of [["piece_turret_auto", 2], ["piece_ammo_box", 1], ["piece_tek_generator", 1]] as const) items.mint(boxes[3]!, id(name), n);
  expect(production.projects.offer(c, st)).toEqual({ key: "tower", title: "Arming the watchtower", left: 4, arm: true });
  const arming = () => !!production.projects.offer(c, st)?.title.startsWith("Arming");
  build(() => !arming());
  const turrets = standing("turret_auto"), ground = cellAt(h.reg, frame, d, [0, 0]).y;
  expect([turrets.length, standing("ammo_box").length, standing("tek_generator").length]).toEqual([2, 1, 1]);
  // On the roof, three storeys up, each in the middle of its cell, where nothing stands in its line of fire.
  for (const [i, t] of turrets.entries()) {
    const cell = cellAt(h.reg, frame, d, d.project.mounts![i]!.cell);
    expect(Math.hypot(t.x - cell.x, t.z - cell.z)).toBeLessThan(0.05);
    // Three storeys of three metres over the foundation, and half its own height.
    expect(t.y - ground).toBeGreaterThan(9);
    expect(t.y - ground).toBeLessThan(10.2);
  }
  // The two places left on the roof wait for the next turrets. (The game switches a turret on as it is set down.)
  expect(arming()).toBe(false);
  items.mint(boxes[3]!, id("piece_turret_auto"), 1);
  expect(production.projects.offer(c, st)).toEqual({ key: "tower", title: "Arming the watchtower", left: 1, arm: true });
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("He climbs each watchtower flight from the wall", () => {
  // Miami, 2026-12-18: a flight takes one cell and comes up over the next, so in a tower two cells wide each flight's
  // foot is at the outer wall. He found no way onto any of them and went up by the suit, or not at all. From beside the
  // foot he jumps on, as a player does (server/led-stairs.ts aside). Armed, as his towers are: the generator stands in
  // the cell he boards from, against its wall; in the middle of it, it left no room beside the flight.
  const { h, ada, c, st, boxes, items, production, build } = home();
  const site = st.site!, { structs } = h.world, book = pieceBook(h.reg);
  site.works = [{ key: "warehouse", x: 0, z: 0, ox: 0, oy: 0, oz: 0, yaw: 0, fit: 18, shell: true, done: true }];
  build(() => !!site.works![1]?.done);
  const tower = site.works![1]!, d = draw(h.reg, projectOf("tower")!), frame = structs.frames.get(tower.fr!)!;
  for (const name of ["piece_ammo_box", "piece_tek_generator"]) items.mint(boxes[3]!, id(name), 1);
  build(() => !production.projects.offer(c, st)?.title.startsWith("Arming"));
  const generator = [...structs.chunks.entries()].flatMap(([ci, t]) => t ? [...Array(t.high).keys()].filter(s => t.kind[s] === id("tek_generator")).map(s => ({ x: t.x[s]!, z: t.z[s]!, ci })) : []);
  // Off the middle of its cell, away from the cell the flight stands in.
  const beside = cellAt(h.reg, frame, d, [1, 1]), flight = cellAt(h.reg, frame, d, [1, 0]);
  expect(generator.length).toBe(1);
  expect(Math.hypot(generator[0]!.x - beside.x, generator[0]!.z - beside.z)).toBeGreaterThan(.5);
  expect(Math.hypot(generator[0]!.x - flight.x, generator[0]!.z - flight.z)).toBeGreaterThan(3.5);
  // The tops of its floors, by the slabs it stands on.
  const found = new Found(512), n = structs.rowsOf(tower.fr!, found), slabs: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < n; i++) {
    const ref = found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 0xffff;
    if (book.name[t.kind[s]!] === "ceiling") slabs.push({ x: t.x[s]!, y: t.y[s]! + h.reg.halfY[t.kind[s]!]!, z: t.z[s]! });
  }
  const floors = [...new Set(slabs.map(s => Math.round(s.y * 10) / 10))].sort((a, b) => a - b);
  // The roof is the top one, and has no stairs to it.
  expect(floors.length).toBe(3);
  const middle = [0, 1].flatMap(i => [0, 1].map(j => cellAt(h.reg, frame, d, [i, j]))).reduce((m, p) => ({ x: m.x + p.x / 4, z: m.z + p.z / 4 }), { x: 0, z: 0 });
  const door = cellAt(h.reg, frame, d, [0, 0]), away = Math.atan2(door.x - middle.x, door.z - middle.z);
  for (const top of floors.slice(0, 2)) {
    // From out in front of its door to the slab of that floor furthest from where he stands.
    put(h, ada, { x: door.x + Math.sin(away) * 7, z: door.z + Math.cos(away) * 7 });
    h.run(500);
    const from = pos(h, ada), slab = slabs.filter(s => Math.abs(s.y - top) < .1).sort((a, b) => Math.hypot(b.x - from.x, b.z - from.z) - Math.hypot(a.x - from.x, a.z - from.z))[0]!;
    const went = walk(h, ada, { x: slab.x, y: slab.y, z: slab.z }, { fly: false, reach: 1, limit: 60 }), at = pos(h, ada);
    expect([went.refused, went.why, went.arrived, went.flew]).toEqual(["", "", true, false]);
    expect(Math.abs(at.y - top)).toBeLessThan(.3);
  }
  // Down from the top floor and out of the door: off the side of each flight at its foot.
  const out = { x: door.x + Math.sin(away) * 7, z: door.z + Math.cos(away) * 7 };
  const down = walk(h, ada, out, { fly: false, reach: 1, limit: 60 });
  expect([down.refused, down.why, down.arrived, down.flew]).toEqual(["", "", true, false]);
  expect(Math.abs(pos(h, ada).y - h.world.hf.heightAt(out.x, out.z))).toBeLessThan(.3);
  // In the suit, on a trip that may fly, to a floor under its roof: by the stairs too.
  suitUp(h, ada);
  const top = floors[1]!, slab = slabs.filter(s => Math.abs(s.y - top) < .1)[0]!;
  const suited = walk(h, ada, { x: slab.x, y: slab.y, z: slab.z }, { fly: true, reach: 1, limit: 60 });
  expect([suited.refused, suited.why, suited.arrived, suited.flew]).toEqual(["", "", true, false]);
  expect(Math.abs(pos(h, ada).y - top)).toBeLessThan(.3);
  expect(c.ent).toBe(h.ent(ada));
  h.host.shutdown();
});

test("A tower built before it had a roof is set out again in its frame, and only the roof is left to build", () => {
  const { h, c, st, production, build } = home();
  const site = st.site!;
  site.works = [{ key: "warehouse", x: 0, z: 0, ox: 0, oy: 0, oz: 0, yaw: 0, fit: 18, shell: true, done: true }];
  build(() => !!site.works![1]?.done);
  const tower = site.works![1]!, d = draw(h.reg, projectOf("tower")!), fr = tower.fr;
  // As a save from before the roof has it: finished, with no number. Its roof is taken away to match.
  delete tower.rev;
  const { structs } = h.world, top = Math.max(...[...structs.chunks].flatMap(t => t ? Array.from({ length: t.high }, (_, s) => t.fr?.[s] === fr ? t.y[s]! : -Infinity) : []));
  let roof = 0;
  for (let ci = 0; ci < structs.chunks.length; ci++) {
    const t = structs.chunks[ci];
    for (let s = 0; t && s < t.high; s++) if (t.fr?.[s] === fr && t.kind[s] === id("ceiling_stone") && Math.abs(t.y[s]! - top) < 0.5) (structs.remove(ci * 65536 + s), roof++);
  }
  expect(roof).toBe(4);
  expect(production.projects.offer(c, st)).toEqual({ key: "tower", title: "Watchtower", left: d.placed.n });
  build(() => !!tower.plan && !!h.host.plans.byId.get(tower.plan));
  // The plan joins the frame that stands: every piece but the four of the roof counts as built.
  expect([h.host.plans.byId.get(tower.plan!)!.fr, h.host.plans.byId.get(tower.plan!)!.left]).toEqual([fr!, 4]);
  build(() => !!tower.done);
  expect([tower.done, tower.rev, tower.fr]).toEqual([true, 2, fr]);
  h.host.shutdown();
});

test("Automatic station visits collect a completed industrial forge before planning the yard", () => {
  const { h, me, c, at, items, production } = home();
  try {
    const fab = id("fabricator"), item = id("piece_forge_industrial");
    const bench = h.host.fixtures.ensure(h.world.structs.add(fab, at.x - 6, at.y + h.reg.halfY[fab]!, at.z, 0, me.team, 2000))!;
    me.xp = h.host.progression.most(me);
    expect(items.mint(bench, item, 1)).toBe(1);
    const look = production.industry.plan(c, at, true);
    expect(look.workshop).toBe("saving");
    expect(look.steps.slice(0, look.goalSteps + look.chores)
      .some(s => s.kind === "move" && s.from === bench && s.item === item)).toBeTrue();
  } finally { h.host.shutdown(); }
});

test("The workshop uses its funded forge, fits stores and starts an actual load of ore", () => {
  const { h, me, c, at, st, boxes, items, production, build } = home();
  const site = st.site!, { industry, projects } = production;
  const fab = id("fabricator"), bulk = id("forge_industrial");
  h.host.fixtures.ensure(h.world.structs.add(fab, at.x - 6, at.y + h.reg.halfY[fab]!, at.z, 0, me.team, 2000));
  me.xp = h.host.progression.most(me);
  expect(items.mint(boxes[3]!, id("piece_forge_industrial"), 1)).toBe(1);
  expect(items.mint(boxes[3]!, id("gasoline"), 2)).toBe(2);
  expect(items.mint(boxes[3]!, id("ore"), 80)).toBe(80);
  expect(projects.offer(c, st)?.key).toBe("foundry");
  build(() => !!site.works?.[0]?.done, 1500);
  expect(site.works?.[0]).toMatchObject({ key: "foundry", done: true, fit: 3 });
  expect(site.boxes.length).toBe(boxes.length + 2);
  const forge = industry.plan(c, at, true).stations.get(bulk)?.[0];
  expect(forge).toBeDefined();
  const order: ProductionTask = { mode: "works", item: id("ingot"), amount: 3, plan: 0, autopilot: true, anchor: { x: at.x, z: at.z } };
  for (let n = 0; n < 60 && !forge!.fire; n++) {
    const step = production.next(c, order);
    if (step.kind === "go") {
      expect(h.host.led.take(c)).toBe("");
      expect(h.host.led.go(c, step.x, step.y, step.z, { reach: step.reach, run: true, pad: false })).toBe("");
      expect(until(h, () => h.host.led.progress(c) === null, 60)).toBe(true);
    }
    h.run(200);
  }
  expect(forge!.fire).toBeTruthy();
  h.run(21_000);
  expect(forge!.inv!.total(id("ingot"))).toBe(20);
  expect(industry.plan(c, at, true).workshop).toBeUndefined();
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a field store follows a productive route and a second one waits for a load through the first", () => {
  const { h, me, c, at, st, boxes, items, production, build } = home();
  const site = st.site!, { projects } = production, homeBox = boxes[3]!;
  const bulk = id("forge_industrial"), ore = id("ore");
  h.host.fixtures.ensure(h.world.structs.add(bulk, at.x - 6, at.y + h.reg.halfY[bulk]!, at.z, 0, me.team, 2000));
  me.xp = h.host.progression.most(me);
  expect(items.mint(me, id("piece_foundation_metal"), 4)).toBe(4);
  expect(items.mint(me, id("piece_storage_large"), 1)).toBe(1);
  const route = { resource: "core:ore", x: at.x + 81, z: at.z + 81 };
  projects.depart(c, route, 4);
  projects.delivered(c, site, homeBox.pid, ore, 4, 4);
  expect(projects.offer(c, st)?.key).toBe("warehouse");
  projects.delivered(c, site, homeBox.pid, ore, 100, 80);
  h.run(100);
  expect(projects.offer(c, st)?.key).toBe("collection");
  build(() => !!site.works?.[0]?.done, 500);
  const pad = site.works![0]!;
  expect(pad).toMatchObject({ key: "collection", fit: 1, done: true, resource: "core:ore" });
  expect(site.boxes.includes(pad.depot!)).toBe(false);
  expect(validWorks([pad])).toBe(true);
  expect(validWorks([{ ...pad, delivered: -1 }])).toBe(false);
  const next = { ...route, x: at.x - 82 };
  projects.depart(c, next, 0);
  projects.delivered(c, site, homeBox.pid, ore, 50, 50);
  expect(projects.offer(c, st)?.key).toBe("warehouse");
  projects.depart(c, route, 0);
  const task: ProductionTask = { mode: "make", item: ore, amount: 40, plan: 0 };
  expect(items.mint(me, ore, 40)).toBe(40);
  let stage = projects.stage(c, site, task, ore, 40);
  for (let n = 0; stage?.kind === "go" && n < 5; n++) {
    expect(h.host.led.take(c)).toBe("");
    expect(h.host.led.go(c, stage.x, stage.y, stage.z, { reach: stage.reach, run: true, pad: false })).toBe("");
    expect(until(h, () => h.host.led.progress(c) === null, 60)).toBe(true);
    stage = projects.stage(c, site, task, ore, 40);
  }
  expect(stage?.kind).toBe("wait");
  const field = h.host.records.byPid.get(pad.depot!)!;
  expect(items.inv(field).total(ore)).toBe(10);
  expect(items.inv(me).total(ore)).toBe(30);
  expect(production.store(c, task, field.pid, ore, 10, true).kind).toBe("wait");
  expect(items.inv(me).total(ore)).toBe(40);
  projects.pickup(c, pad, 30);
  projects.delivered(c, site, pad.depot!, ore, 40, 10);
  expect(pad.delivered).toBeUndefined();
  projects.delivered(c, site, homeBox.pid, ore, 40, 10);
  expect(pad.delivered).toBe(10);
  h.run(100);
  expect(production.industry.plan(c, { x: st.homeX, z: st.homeZ }).pad).toBe("saving");
  expect(projects.offer(c, st)?.key).toBe("warehouse");
  expect(items.mint(me, id("piece_foundation_metal"), 4)).toBe(4);
  h.run(100);
  expect(projects.offer(c, st)?.key).toBe("collection");
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A delivered route earns a camp with its own bed, roof, stores and workshop, even after a saved plan reload", () => {
  const { h, me, c, at, st, boxes, items, production, build, task } = home();
  try {
    const colony = production.colonies;
    const here = place(h.world, "depot-7", "resource", at.x + 52, at.z + 65);
    const homeBoxes = [...st.site!.boxes];
    here.stage = "surveyed";
    expect(settlements.replace(me, [here])).toBeTrue();
    expect(colony.offer(c, me)).toBeUndefined();
    here.deliveries = 1;
    here.units = 600;
    here.stage = "delivered";
    expect(colony.offer(c, me)).toBe(here);
    task.field = here.id;
    for (const { item, count } of colony.bill(here)) expect(items.mint(boxes[3]!, item, count)).toBe(count);
    build(() => !!localPlaces(me, h.world)[0]?.camp?.plan, 200);
    const before = localPlaces(me, h.world)[0]!;
    expect(before.camp?.plan).toBeGreaterThan(0);
    expect(settlements.replace(me, JSON.parse(JSON.stringify(settlements.list(me))))).toBeTrue();
    const camp = localPlaces(me, h.world)[0]!;
    build(() => !!camp.camp?.done);
    expect(camp.stage).toBe("outpost");
    expect(camp.bed).toBeGreaterThan(0);
    expect(camp.boxes).toHaveLength(2);
    expect(camp.stations).toHaveLength(2);
    expect(st.site!.boxes).toEqual(homeBoxes);
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("Resuming a roofed camp at home packs the remaining furniture together and stops in placement range", () => {
  const { h, ada, me, at, st, boxes, items, production, build, task } = home();
  try {
    const colony = production.colonies;
    const field = place(h.world, "shore", "resource", at.x + 52, at.z + 65);
    field.units = 800;
    field.deliveries = 2;
    field.stage = "delivered";
    expect(settlements.replace(me, [field])).toBeTrue();
    task.field = field.id;
    const box = boxes[3]!;
    for (const { item, count } of colony.bill(field)) expect(items.mint(box, item, count)).toBe(count);
    build(() => localPlaces(me, h.world)[0]?.camp?.fit === 1);
    const site = localPlaces(me, h.world)[0]!;
    expect(site.camp?.shell).toBeTrue();
    expect(Math.hypot(site.camp!.x - field.ground.x, site.camp!.z - field.ground.z)).toBeGreaterThan(10);
    const rest = colony.bill(site);
    expect(rest.length).toBeGreaterThan(1);
    put(h, ada, at);
    const bag = items.inv(me);
    for (const { item, count } of rest) {
      const slot = bag.item.indexOf(item);
      if (slot >= 0) expect(items.move(me, slot, box, -1, 0)).toBeGreaterThan(0);
      expect(items.inv(box).total(item)).toBe(count);
    }
    const packed = () => rest.every(({ item, count }) => bag.total(item) >= count);
    const away = () => Math.hypot(pos(h, ada).x - at.x, pos(h, ada).z - at.z) > 20;
    build(() => packed() || away());
    expect(away()).toBeFalse();
    expect(packed()).toBeTrue();
    expect(build(() => !!site.camp?.done).some(s => s.startsWith("Going in range"))).toBeTrue();
    expect(site.stage).toBe("settlement");
    expect(site.boxes).toHaveLength(2);
    expect(st.site!.boxes).toHaveLength(4);
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("A powered link uses two real pads, two generators and a charge to travel", () => {
  const { h, ada, me, c, st, boxes, items, production, build, task } = home(true);
  try {
    const w = h.world, links = production.links;
    me.xp = h.host.progression.most(me);
    st.policy!.teleport = true;
    const a = place(w, "home", "home", 40, 90), b = place(w, "depot-5", "resource", 212, 90);
    a.stage = b.stage = "settlement";
    expect(settlements.replace(me, [a,b])).toBeTrue();
    let ends = links.pair(c, me);
    for (let i = 0; !ends && i < 35; i++) { h.run(1100); ends = links.pair(c, me); }
    expect(ends?.length).toBe(2);
    for (const n of links.bill(ends!)) {
      expect(n.count).toBe(2);
      expect(items.mint(boxes[3]!, n.item, n.count)).toBe(2);
    }
    task.link = b.id;
    task.amount = 6;
    build(() => (st.pads?.length ?? 0) === 2, 400);
    h.run(2000);
    expect(st.pads?.length).toBe(2);
    const pads = ends!.map(e => h.host.build.devices!.pad(me, e.link!.pad!)!);
    expect(pads.map(p => p.ready)).toEqual([true,true]);
    expect(links.bill(ends!)).toEqual([]);
    expect(links.needsVisit(ends!)).toBeFalse();
    const gen = h.host.records.byPid.get(ends![0]!.link!.generator!)!;
    put(h, ada, { x: gen.x, z: gen.z - 3 });
    expect(h.host.build.light(c, gen.at, 5)).toBe(0);
    expect(gen.fire).toBeFalsy();
    items.mint(gen, id("element"), 1);
    expect(links.bill(ends!)).toEqual([]);
    expect(links.needsVisit(ends!)).toBeTrue();
    build(() => !!gen.fire, 200);
    expect(gen.fire).toBeTruthy();
    expect(st.pads?.length).toBe(2);
    expect(items.audit()).toEqual([]);
  } catch (error) { h.host.shutdown(); throw error; }
  // Travel after a genuine stop, save, load and rejoin. No marks, locations or charge are injected.
  const next = restart(h);
  try {
    const who = survivor(next, "ada"), owner = record(next, who);
    const places = localPlaces(owner, next.world).filter(s => s.link?.pad);
    expect(places).toHaveLength(2);
    expect(owner.own(EE).pads?.filter(p => p.safe)).toHaveLength(2);
    next.run(2000);
    const [from,to] = places.map(s => next.host.build.devices!.pad(owner, s.link!.pad!)!);
    expect(from?.ready && to?.ready).toBeTrue();
    stand(next, who, from!.ref);
    expect(next.say(who, "ee go " + to!.x + " " + to!.z)[0]).toContain("teleporting");
    expect(until(next, () => Math.hypot(pos(next,who).x-to!.x,pos(next,who).z-to!.z) < 10, 18)).toBeTrue();
    expect(next.host.items.audit()).toEqual([]);
    const after = next.host.ee.work!.production.links, end = places[0]!.link!;
    // A lost fixture must be costed before a job can be selected. A different tribe's is left alone.
    const previous = end.generator!;
    const actor = next.client(who)!;
    end.generator = 777777777;
    expect(after.pair(actor, owner)).toHaveLength(2);
    expect(end.generator).toBeUndefined();
    expect(after.bill(places)).toContainEqual({ item: id("piece_tek_generator"), count: 1 });
    end.generator = previous;
    const generator = next.host.records.byPid.get(previous)!, savedTeam = generator.team;
    generator.team = 0;
    expect(after.pair(actor, owner)).toBeUndefined();
    expect(end.generator).toBe(previous);
    generator.team = savedTeam;
  } finally { next.host.shutdown(); }
});

test("A new outbuilding must leave room to step out of the existing warehouse", () => {
  const { h, me, at } = camp({ host: { wild: false } });
  try {
    const { homestead } = h.host.ee.work!.production;
    const { x, z } = at, y = h.world.hf.heightAt(x, z);
    // In the LA replay the keep's new foundation was 2.50 m from the
    // warehouse door, leaving only a metre between the two stone faces.
    const step = () => homestead.nearEntrance(x + .49, z - 2.5, 4.3);
    expect(step()).toBeFalse();
    const door = h.world.structs.add(id("doorframe_stone"), x, y + 1.5, z, 0, me.team, 2000);
    expect(door).toBeGreaterThanOrEqual(0);
    expect(step()).toBeTrue();
    expect(homestead.nearEntrance(x, z - 9, 4.3)).toBeFalse();
  } finally { h.host.shutdown(); }
});

test("He looks beyond the usual rings to find the nearest open ground", () => {
  // Miami, 2026-12-18: the keep's rings (22-52 m) were all kerb, house and yard; it had ground at 62-80 m, never tried,
  // and a home with 60,000 stone stood idle for an hour.
  const { h, c, at, st, production, build } = home(), site = st.site!, { homestead, projects } = production;
  try {
    const done = (key: string, dx: number, dz = 0) => ({ key, x: at.x + dx, z: at.z + dz, ox: 0, oy: 0, oz: 0, yaw: 0, fit: 0, shell: true, done: true, ...(key === "tower" && { rev: 2 }) });
    site.works = [done("warehouse", 20), done("tower", -20), done("waystation-1", 70), done("waystation-2", -70), done("waystation-3", 0, 70), done("waystation-4", 0, -70)];
    expect(projects.offer(c, st)?.key).toBe("keep");
    // Nothing within 60 m will do: every floor cell there is refused, as by the house's own doors.
    const near = homestead.nearEntrance.bind(homestead);
    homestead.nearEntrance = (x: number, z: number, gap: number) => gap > 4 && Math.hypot(x - at.x, z - at.z) < 60 || near(x, z, gap);
    build(() => !!site.works!.find(w => w.key === "keep")?.plan);
    const keep = site.works!.find(w => w.key === "keep");
    expect(keep).toBeDefined();
    const off = Math.hypot(keep!.x - at.x, keep!.z - at.z);
    // Past the last ring, and the nearest such ground: a 4 by 4 floor reaches some 17 m from its corner.
    expect(off).toBeGreaterThan(52);
    expect(off).toBeLessThan(60 + 20);
    expect(h.host.plans.byId.get(keep!.plan!)).toBeDefined();
  } finally { h.host.shutdown(); }
});

test("He builds a separate Tek bunker and installs its generator", () => {
  const { h, me, c, st, at, boxes, items, production, build } = home();
  const site = st.site!, { projects } = production, { structs } = h.world;
  // Everything of the tiers before stands, far off: what is left for him is of the Tek tier.
  site.works = PROJECTS.filter(p => !p.tek).map((p, i) =>
    ({ key: p.key, x: at.x + 400 + 40 * i, z: at.z + 400, ox: 0, oy: 0, oz: 0, yaw: 0, fit: 18, shell: true, done: true, ...(p.rev && { rev: p.rev }) }));
  expect(projects.offer(c, st)).toBeUndefined();
  // A Tek vault by the house makes it a Tek home.
  const vault = id("tek_vault"), vx = at.x - 6, vz = at.z + 6;
  expect(structs.add(vault, vx, h.world.hf.heightAt(vx, vz) + h.reg.halfY[vault]!, vz, 0, me.team, 2000)).toBeGreaterThanOrEqual(0);
  expect(projects.tekHome(c, site)).toBe(true);
  expect(projects.offer(c, st)).toMatchObject({ key: "bunker-1", title: "Generator bunker 1" });
  me.engrams.push(...["foundation", "wall", "ceiling", "door"].map(f => id(`engram-piece_${f}_tek`)));
  for (const [name, n] of [["piece_foundation_tek", 1], ["piece_wall_tek", 4], ["piece_ceiling_tek", 1], ["piece_door_tek", 1]] as const) items.mint(boxes[3]!, id(name), n);
  const bunker = () => site.works!.find(w => w.key === "bunker-1");
  build(() => !!bunker()?.done);
  const w = bunker()!, from = Math.hypot(w.x - at.x, w.z - at.z);
  expect(from).toBeGreaterThan(18);
  expect(from).toBeLessThan(45);
  // Its one place waits on a generator: the industry walk wants one for it (industry.ts), and with one at home he arms it.
  expect(projects.empty(site, "tek_generator")).toBe(1);
  items.mint(boxes[3]!, id("piece_tek_generator"), 1);
  expect(projects.offer(c, st)).toMatchObject({ key: "bunker-1", arm: true });
  build(() => !projects.offer(c, st)?.arm);
  expect(projects.empty(site, "tek_generator")).toBe(0);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});
