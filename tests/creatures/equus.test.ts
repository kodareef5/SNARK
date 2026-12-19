import { expect, test } from "bun:test";
import { MIND_FLEE } from "../../server/behavior.ts";
import { AnimState, CUE_STARTLE } from "../../shared/anim/pose.ts";
import { BOX_SELF, CMD_MOVE, RESULT_NOT_YOURS, RESULT_OK, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { BTN_USE } from "../../shared/sim/character.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { V_HEALTH, V_TORPOR } from "../../shared/sim/vitals.ts";
import { camp, creature, id, look, press, restart, screen, send, survivor, tap, until, use, type Camp } from "../kit/kit.ts";

function horse({ h, ada, at, me }: Camp) {
  const inv = ada.inventory!, berry = id("berry");
  expect(send(h, ada, CMD_MOVE, w => {
    w.bits(BOX_SELF, 1); w.varint(inv.item.indexOf(berry)); w.bits(BOX_SELF, 1);
    w.varint(inv.hotbar + HOTBAR_SLOTS - 1); w.u16(0); w.u16(berry);
  })).toBe(RESULT_OK);
  const { e, rec } = creature(h, "equus", { x: at.x + 2.5, z: at.z });
  const berries = () => h.host.items.inv(me).total(berry);
  const rear = () => {
    const state = new AnimState();
    state.unpackCue(h.world.ents.cue[e]!);
    return state.cue === CUE_STARTLE;
  };
  const seated = () => h.host.riding.mountOf(h.ent(ada)) === e;
  function start() {
    use(h, ada, e);
    expect(rec.tame?.by).toBe(me.pid);
    use(h, ada, e);
    expect(seated()).toBe(true);
    expect(h.client(ada)!.drive).toBe(-1);
  }
  return { e, rec, start, seated, berries, rear };
}

test("a wild Equus leads until its rider feeds it through both rears", () => {
  const c = camp({ items: { berry: 5 }, rules: { TamingSpeedMultiplier: 2.5 } }), { h, ada, me } = c;
  try {
    const { e, rec, start, berries, rear } = horse(c);
    start();
    expect(berries()).toBe(4);
    expect(h.world.ents.driven[e]).toBe(0);
    expect(h.host.riding.occupancy.control(rec.pid)?.actor).toBe(0);
    for (const left of [3, 2]) {
      expect(until(h, rear, 7)).toBe(true);
      expect(rec.team).toBe(0);
      expect(ada.driving).toBe(-1);
      h.run(300);
      expect(ada.log.some(line => line.channel === TEXT_NOTICE && line.text.includes("Press E now"))).toBe(true);
      press(h, ada, BTN_USE);
      expect(berries()).toBe(left);
      expect(rear()).toBe(false);
    }
    expect(rec.team).toBe(me.team);
    expect(rec.tame).toBeNull();
    expect(ada.driving).toBe(e);
    expect(h.host.items.audit()).toEqual([]);
    press(h, ada, BTN_USE);
    expect(ada.driving).toBe(-1);
  } finally { h.host.shutdown(); }
});

test("missing a rear bucks the rider off and the frightened horse refuses food", () => {
  const c = camp({ items: { berry: 4 } }), { h, ada } = c;
  try {
    const { e, rec, start, berries, rear, seated } = horse(c);
    start();
    expect(until(h, rear, 7)).toBe(true);
    expect(until(h, () => !seated(), 3)).toBe(true);
    expect(rec.team).toBe(0);
    expect(rec.tame).toBeNull();
    expect(h.host.creatures.mind.mind[e]).toBe(MIND_FLEE);
    use(h, ada, e);
    expect(berries()).toBe(3);
    expect(ada.log.some(line => line.text.includes("bucked you off"))).toBe(true);
  } finally { h.host.shutdown(); }
});

test("only the feeder can take the wild seat and the invitation expires", () => {
  const c = camp({ items: { berry: 4 } }), { h, ada, at } = c;
  try {
    const other = survivor(h, "other", { at: { x: at.x + 2, z: at.z + 2 } });
    const { e, rec, berries } = horse(c);
    expect(h.host.riding.mount(h.client(ada)!, e)).toBe(RESULT_NOT_YOURS);
    use(h, ada, e);
    expect(rec.tame?.by).toBe(c.me.pid);
    expect(h.host.riding.mount(h.client(other)!, e)).toBe(RESULT_NOT_YOURS);
    use(h, other, e);
    expect(rec.tame?.by).toBe(c.me.pid);
    h.run(5300);
    expect(rec.tame).toBeNull();
    expect(h.host.riding.mount(h.client(ada)!, e)).toBe(RESULT_NOT_YOURS);
    expect(berries()).toBe(3);
  } finally { h.host.shutdown(); }
});

for (const reason of ["dismount", "disconnect", "death", "knockout"] as const) {
  test(`a ${reason} ends a wild Equus ride and clears the reservation`, () => {
    const c = camp({ items: { berry: 4 } }), { h, ada, me } = c;
    try {
      const { e, rec, start } = horse(c);
      start();
      if (reason === "dismount") press(h, ada, BTN_USE);
      if (reason === "disconnect") ada.close();
      if (reason === "death") h.host.survival.add(me, V_HEALTH, -1e6);
      if (reason === "knockout") h.host.survival.add(rec, V_TORPOR, 1e6);
      h.run(500);
      expect(rec.team).toBe(0);
      expect(rec.tame).toBeNull();
      expect(h.host.riding.occupied(e)).toBe(false);
      expect(h.world.ents.driven[e]).toBe(0);
    } finally { h.host.shutdown(); }
  });
}

test("the prompt changes at the rear and E calms even on a boosted server", () => {
  const c = camp({ items: { berry: 3 }, rules: { TamingSpeedMultiplier: 20 }, screen: true, fps: 20 });
  const { h, ada, me } = c;
  try {
    const { e, rec, seated } = horse(c);
    const view = screen(h, ada), prompt = () => view.app.hud.prompt;
    look(h, ada, e);
    expect(prompt()).toContain("E again to ride");
    tap(h, view, "KeyE");
    expect(rec.team).toBe(0);
    expect(rec.tame?.by).toBe(me.pid);
    tap(h, view, "KeyE");
    expect(until(h, seated, 1)).toBe(true);
    h.run(600);
    expect(prompt()).toContain("Wait for the Equus");
    expect(until(h, () => prompt().includes("feed now"), 7)).toBe(true);
    tap(h, view, "KeyE");
    expect(until(h, () => ada.driving === e, 1)).toBe(true);
    expect(rec.team).toBe(me.team);
  } finally { h.host.shutdown(); }
});

test("a rider without a second berry cannot answer a rear", () => {
  const c = camp({ items: { berry: 1 } }), { h, ada } = c;
  try {
    const { rec, start, rear, seated } = horse(c);
    start();
    expect(until(h, rear, 7)).toBe(true);
    const affinity = rec.tame!.affinity;
    press(h, ada, BTN_USE);
    expect(rec.tame?.affinity).toBe(affinity);
    expect(until(h, () => !seated(), 3)).toBe(true);
    expect(rec.team).toBe(0);
    expect(rec.tame).toBeNull();
  } finally { h.host.shutdown(); }
});

test("a server with riding disabled allows paced feeds only on foot", () => {
  const c = camp({ items: { berry: 3 }, rules: { bDisableDinoRiding: true, TamingSpeedMultiplier: 3 } });
  const { h, ada, me } = c;
  try {
    const { e, rec, seated, berries } = horse(c);
    use(h, ada, e);
    use(h, ada, e);
    expect(berries()).toBe(2);
    expect(seated()).toBe(false);
    h.run(6100);
    use(h, ada, e);
    expect(rec.team).toBe(me.team);
    expect(berries()).toBe(1);
    expect(seated()).toBe(false);
  } finally { h.host.shutdown(); }
});

test("a restart releases the wild seat and its unfinished tame", () => {
  const c = camp({ items: { berry: 3 }, save: true });
  let h = c.h;
  try {
    const { rec, start } = horse(c);
    start();
    h = restart(h);
    const next = h.host.records.byPid.get(rec.pid)!;
    expect(next.team).toBe(0);
    expect(next.tame).toBeNull();
    expect(h.host.riding.occupancy.seatOf(c.me.pid)).toBeNull();
  } finally { h.host.shutdown(); }
});
