import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { baseLayout } from "../../shared/autopilot/base.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { EE_OP_ORDER } from "../../shared/net/ee.ts";
import { CMD_EE, RESULT_DENIED, RESULT_OK } from "../../shared/net/protocol.ts";
import { floorTop, units } from "../../shared/world/snap.ts";
import { cost, refundOf } from "../../shared/world/upkeep.ts";
import { suitUp } from "../fixtures/led-suit.ts";
import { listener } from "../fixtures/module.ts";
import { at as piece, grid, house, raise, STONE } from "../fixtures/plans.ts";
import { camp, id, send, survivor, until, type CampOptions } from "../kit/kit.ts";

function site(options: CampOptions = {}, width = 1) {
  const { h, ada, me, at } = camp({ ...options, rules: { AlwaysAllowStructurePickup: true, ...options.rules } });
  const c = h.client(ada)!, salvage = h.host.ee.work!.production.salvage;
  const pieces = house(h.reg, width, width, 1);
  const base = raise(h, width === 1 ? pieces.slice(0, 1) : pieces, me.team, at.x, at.z + 3);
  const floor = base.refs[0]!, { structs } = h.world;
  function preview() {
    const plan = salvage.preview(c);
    if (typeof plan === "string") throw new Error(plan);
    return plan;
  }
  function chest(team = me.team) {
    const x = at.x, z = at.z + 3, kind = id("storage_box");
    const y = floorTop(structs, h.reg, floor, units(x), units(z)) / STRUCT_UNITS;
    const ref = structs.add(kind, x, y + h.reg.halfY[kind]!, z, 0, team, h.reg.maxHp[kind]!);
    return h.host.fixtures.ensure(ref);
  }
  return { h, ada, me, at, c, salvage, preview, chest, base, floor, structs };
}

test("pack-up takes the supplies and box before lifting their foundation", () => {
  const { h, me, c, preview, chest, salvage, base, structs } = site();
  const box = chest(), { items, build, led } = h.host;
  items.mint(box, id("wood"), 4);
  expect(led.take(c)).toBe("");
  me.own(EE).leading = true;
  const plan = preview();
  expect(plan.count).toBe(2);
  expect(salvage.step(c, plan).kind).toBe("wait");
  expect(items.inv(me).total(id("wood"))).toBe(4);
  expect(c.open).toBe(0);
  expect(salvage.step(c, plan).kind).toBe("wait");
  expect(items.inv(me).total(id("piece_storage_box"))).toBe(1);
  h.run(300);
  expect(salvage.step(c, plan).kind).toBe("done");
  h.run(300);
  expect(structs.frames.get(base.fr)).toBeUndefined();
  expect(items.inv(me).total(id("piece_foundation_wood"))).toBe(1);
  expect([build.fallen, build.spilled]).toEqual([0, 0]);
  expect(items.audit()).toEqual([]);
});

test("a damaged floor pays only the ordinary demolition refund", () => {
  const { h, me, c, floor, structs, salvage, preview } = site();
  structs.damage(floor, 1);
  const plan = preview();
  expect(salvage.step(c, plan).kind).toBe("done");
  expect(refundOf(h.reg, id("foundation_wood"))).toBe(true);
  const inv = h.host.items.inv(me);
  for (let i = 0; i < cost.n; i++) expect(inv.total(cost.item[i]!)).toBe(cost.count[i]!);
  expect(inv.total(id("piece_foundation_wood"))).toBe(0);
  expect(h.host.items.audit()).toEqual([]);
});

test("a pack with only one spare slot leaves a multi-item refund on the base", () => {
  const { h, me, c, floor, structs, salvage, preview, base } = site();
  const inv = h.host.items.inv(me);
  h.host.items.mint(me, id("pick"), inv.bag - 1);
  structs.damage(floor, 1);
  expect(salvage.step(c, preview())).toMatchObject({ kind: "blocked" });
  expect(structs.frameAt(floor)).toBe(base.fr);
  expect(h.host.build.spilled).toBe(0);
  expect(h.host.items.audit()).toEqual([]);
});

test("a veto on taking a whole piece never falls back to demolition", () => {
  const veto = listener("leaveit", ["structure.act"]);
  veto.heard.each = ev => ev.refuse("stay");
  const { h, c, floor, structs, salvage, preview, base } = site({ host: { modules: [veto.def] } });
  expect(salvage.step(c, preview()).kind).toBe("blocked");
  expect(veto.heard.lines).toHaveLength(1);
  expect(structs.frameAt(floor)).toBe(base.fr);
  expect(h.host.build.demolished).toBe(0);
});

test("a neighbouring frame, a foreign box or a carrier halts the preview", () => {
  const { h, me, c, chest, structs, salvage, at, base } = site();
  const other = raise(h, house(h.reg, 1, 1, 1).slice(0, 1), me.team, at.x, at.z - 3);
  expect(salvage.preview(c)).toContain("just one");
  structs.remove(other.refs[0]!);
  const frame = structs.frames.get(base.fr)!;
  frame.carrier = me.pid;
  expect(salvage.preview(c)).toContain("land");
  frame.carrier = 0;
  chest(me.team + 1);
  expect(salvage.preview(c)).toContain("tribe");
});

test("an open box or a new attachment stops work before the floor comes up", () => {
  const { h, c, floor, structs, salvage, preview, base, chest } = site();
  const before = preview(), box = chest();
  expect(salvage.step(c, before).kind).toBe("blocked");
  c.open = box.pid;
  expect(salvage.step(c, preview()).kind).toBe("blocked");
  expect(structs.frameAt(floor)).toBe(base.fr);
  expect(h.host.build.pickedUp).toBe(0);
});

test("a piece replaced in the same slot invalidates the old pack-up", () => {
  const { h, c, me, structs, salvage, preview, base } = site({}, 2);
  const plan = preview();
  const ref = base.refs[0]!, row = structs.chunks[ref >>> 16]!, s = ref & 65535;
  const kind = row.kind[s]!, a = row.k0![s]!, b = row.k1![s]!;
  structs.remove(ref);
  expect(structs.place(kind, base.fr, a, b, me.team, h.reg.maxHp[kind]!)).toBe(ref);
  h.run(300);
  expect(salvage.step(c, plan).kind).toBe("blocked");
  expect(structs.frameAt(ref)).toBe(base.fr);
  expect(h.host.build.pickedUp).toBe(0);
});

test("walking through the front door keeps the original pack-up valid", () => {
  const { h, c, structs, salvage, preview, base } = site({}, 3);
  const plan = preview();
  const door = base.refs.find(ref => h.reg.opens[structs.chunks[ref >>> 16]!.kind[ref & 65535]!]! > 0)!;
  expect(salvage.step(c, plan).kind).toBe("wait");
  h.run(300);
  expect(h.host.build.use(c, door)).toBe(RESULT_OK);
  expect(salvage.step(c, plan).kind).toBe("wait");
  expect(plan.rows).toHaveLength(plan.count - 2);
});

test("pack-up waits for someone standing on a floor to step off", () => {
  const { h, at, c, floor, structs, salvage, preview, base } = site();
  const bob = survivor(h, "bob"), x = at.x, z = at.z + 3;
  const y = floorTop(structs, h.reg, floor, units(x), units(z)) / STRUCT_UNITS;
  const plan = preview();
  h.world.ents.setPosition(h.ent(bob), x, y, z);
  expect(salvage.step(c, plan).kind).toBe("blocked");
  expect(structs.frameAt(floor)).toBe(base.fr);
  h.world.ents.setPosition(h.ent(bob), x + 6, at.y, z);
  expect(salvage.step(c, plan).kind).toBe("done");
});

test("only a fresh manual preview can pack up the selected base once", () => {
  const { h, ada, me, base, structs, chest } = site();
  const st = me.own(EE), box = chest();
  h.host.items.mint(box, id("wood"), 4);
  st.home = box.pid;
  st.site = { x: box.x, z: box.z, tier: "wood", fr: base.fr, boxes: [box.pid] };
  const ask = (order: string) => send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string(order);
  });
  expect(ask("packup preview")).toBe(RESULT_OK);
  expect(st.packup?.count).toBe(2);
  const old = st.packup!.token;
  expect(ask("packup preview")).toBe(RESULT_OK);
  const confirm = "packup confirm " + st.packup!.token;
  expect(ask("interior confirm " + st.packup!.token)).toBe(RESULT_DENIED);
  expect(ask("packup confirm " + old)).toBe(RESULT_DENIED);
  expect(ask("queue " + confirm)).toBe(RESULT_DENIED);
  h.say(ada, "ee " + confirm);
  h.run(400);
  expect(st.leading).toBe(false);
  expect(structs.frames.get(base.fr)).toBeDefined();
  expect(ask(confirm)).toBe(RESULT_OK);
  expect(ask(confirm)).toBe(RESULT_DENIED);
  expect(until(h, () => !st.leading, 8)).toBe(true);
  expect(structs.frames.get(base.fr)).toBeUndefined();
  expect(st.site).toBeUndefined();
  expect([st.home, st.queue.length]).toEqual([0, 0]);
  expect(h.host.items.inv(me).total(id("wood"))).toBe(4);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

// The old two-storey stone house kept the four walls of the original room on both floors.
function stoneHome(pickup = true) {
  const { h, ada, me, at } = camp({ rules: { AlwaysAllowStructurePickup: pickup, StructurePickupTimeAfterPlacement: 1 }, host: { wild: false } });
  const { reg, host } = h, { fixtures } = host;
  const layout = baseLayout("stone").filter(p => p.form !== "thing");
  const pieces = layout.map(({ form, side, level, cell: [x, z] }) => {
    const cell = grid(-x + Number(side === "w"), -z + Number(side === "n"));
    const dir = side === "w" || side === "e" ? 3 : 0, kind = id(form + "_stone");
    const turn = Number(reg.forms.turns[kind]! > 1 && (side === "s" || side === "w"));
    return piece(reg, form, STONE, cell, 4 * (level + Number(form === "ceiling")), dir, turn);
  });
  const base = raise(h, pieces, me.team, at.x, at.z);
  const c = h.client(ada)!, salvage = host.ee.work!.production.salvage;
  const rows = base.refs.map(ref => fixtures.ensure(ref));
  const site = me.own(EE).site = { x: at.x, z: at.z, fr: base.fr, tier: "stone" as const, finished: "stone" as const,
    progressive: true, parts: rows.map(r => r.pid), boxes: [] };
  const inside = rows.filter((_, i) => {
    const { side, cell: [x, z] } = layout[i]!;
    return side && x >= 0 && x <= 2 && z >= -2 && z <= 0 &&
      !(side === "w" && x === 0 && z === -2 || side === "e" && x === 2 && z === -1);
  });
  const wall = inside[0]!, door = inside.find(r => r.kind === id("door_stone"))!;
  const frame = inside.find(r => r.kind === id("doorframe_stone"))!;
  const outside = rows.find(r => !inside.includes(r) && r.kind === id("door_stone"))!;
  const plan = (pids: number[]) => {
    const value = salvage.interior(c, site, pids);
    if (typeof value === "string") throw new Error(value);
    return value;
  };
  return { h, ada, me, c, salvage, site, wall, inside, door, frame, outside, plan };
}

test("Interior clearance keeps the two floors, outer shell and home identity", () => {
  const { h, ada, c, me, site, inside, outside, plan } = stoneHome();
  try {
    suitUp(h, ada);
    const preview = plan(inside.map(r => r.pid));
    expect(preview.keyed).toBe(148);
    expect(preview.count).toBe(24);
    // The workshop can be waiting for materials while the stone shell is still complete.
    me.own(EE).site!.tier = "metal";
    const order = (words: string) => send(h, ada, CMD_EE, w => {
      w.bits(EE_OP_ORDER, 4);
      w.string(words);
    });
    expect(order("interior preview")).toBe(RESULT_OK);
    const summary = me.own(EE).packup!;
    expect(summary).toMatchObject({ interior: true, count: 24 });
    expect(order("packup confirm " + summary.token)).toBe(RESULT_DENIED);
    expect(order("interior confirm " + summary.token)).toBe(RESULT_OK);
    expect(order("interior confirm " + summary.token)).toBe(RESULT_DENIED);
    expect(until(h, () => !h.host.led.has(c), 80)).toBe(true);
    h.run(300);
    expect(h.world.structs.frames.get(site.fr)?.live).toBe(124);
    expect(me.own(EE).site).toBe(site);
    expect(site.parts.length).toBe(124);
    expect(site.parts.includes(outside.pid)).toBe(true);
    expect([h.host.build.fallen, h.host.build.spilled]).toEqual([0, 0]);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A partition door must come out before its frame", () => {
  const { h, c, salvage, site, frame, door, plan } = stoneHome();
  try {
    expect(salvage.interior(c, site, [frame.pid])).toContain("depends");
    const preview = plan([frame.pid, door.pid]);
    expect(salvage.step(c, preview).kind).toBe("wait");
    expect(site.parts.includes(door.pid)).toBe(false);
    expect(site.parts.includes(frame.pid)).toBe(true);
    h.run(300);
    expect(salvage.step(c, preview).kind).toBe("done");
    h.run(300);
    expect(h.world.structs.frames.get(site.fr)?.live).toBe(146);
    expect([h.host.build.fallen, h.host.build.spilled]).toEqual([0, 0]);
  } finally {
    h.host.shutdown();
  }
});

test("Clearance refuses an outer door, untracked addition or damaged wall", () => {
  const { h, c, salvage, site, wall, outside } = stoneHome();
  try {
    expect(typeof salvage.interior(c, site, [outside.pid])).toBe("string");
    site.parts = site.parts.filter(pid => pid !== wall.pid);
    expect(typeof salvage.interior(c, site, [wall.pid])).toBe("string");
    site.parts.push(wall.pid);
    h.world.structs.damage(wall.at, 1);
    expect(typeof salvage.interior(c, site, [wall.pid])).toBe("string");
    expect(h.host.build.pickedUp).toBe(0);
  } finally {
    h.host.shutdown();
  }
});

test("A late hit or a bystander halts interior clearance without demolition", () => {
  const { h, c, salvage, wall, plan } = stoneHome(false);
  try {
    const bob = survivor(h, "bob"), preview = plan([wall.pid]);
    h.world.ents.setPosition(h.ent(bob), wall.x, wall.y, wall.z);
    expect(salvage.step(c, preview).kind).toBe("blocked");
    h.world.ents.setPosition(h.ent(bob), wall.x + 6, wall.y, wall.z);
    h.world.structs.damage(wall.at, 1);
    expect(salvage.step(c, preview).kind).toBe("blocked");
    expect([h.host.build.pickedUp, h.host.build.demolished]).toEqual([0, 0]);
  } finally {
    h.host.shutdown();
  }
});

test("A healthy aged partition pays the ordinary partial refund", () => {
  const { h, c, me, salvage, wall, plan } = stoneHome(false);
  try {
    const kind = wall.kind;
    expect(salvage.step(c, plan([wall.pid])).kind).toBe("done");
    expect(refundOf(h.reg, kind)).toBe(true);
    const bag = h.host.items.inv(me);
    for (let i = 0; i < cost.n; i++) expect(bag.total(cost.item[i]!)).toBe(cost.count[i]!);
    expect([h.host.build.demolished, h.host.build.spilled]).toEqual([1, 0]);
  } finally {
    h.host.shutdown();
  }
});
