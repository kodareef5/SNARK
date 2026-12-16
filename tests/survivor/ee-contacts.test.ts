import { expect, test } from "bun:test";
import { contacts, places } from "../../server/ee/contacts.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { camp, record, survivor } from "../kit/kit.ts";
import { ground, wall } from "../fixtures/led-suit.ts";

function meeting(hidden = false) {
  const { h, ada, me } = camp({ place: ground(hidden ? wall(128, 46, 24, 2) : []), host: { wild: false } });
  const bob = survivor(h, "bob", { at: { x: 128, z: 52 } });
  h.run(500);
  const c = h.client(ada)!, e = h.client(bob)!.ent, pid = record(h, bob).pid;
  const danger = h.host.ee.work!.mind.danger, people = danger.people;
  const look = () => { h.run(1000); return people.look(c); };
  return { h, ada, c, me, e, pid, danger, people, look };
}

test("an ordinary visitor can pass, a lingering one prompts a departure, trust and avoid are selectable", () => {
  const { h, ada, me, pid, danger, look, c } = meeting();
  try {
    for (let i = 0; i < 30; i++) expect(look()).toBeUndefined();
    expect(contacts.list(me)).toHaveLength(0);
    expect(h.say(ada, "ee contacts").join(" ")).toContain("passing");
    expect(look()).toMatchObject({ pid, standing: "watching" });
    expect(danger.inside(c, 128, 52)).toBeTrue();
    expect(h.say(ada, "ee trust bob").join(" ")).toContain("Trusting");
    expect(look()).toBeUndefined();
    expect(danger.inside(c, 128, 52)).toBeFalse();
    expect(h.say(ada, "ee avoid #1").join(" ")).toContain("Keeping away");
    expect(look()).toMatchObject({ pid, standing: "avoid" });
    expect(h.say(ada, "ee neutral bob").join(" ")).toContain("Cleared");
    expect(contacts.list(me)).toHaveLength(0);
  } finally { h.host.shutdown(); }
});

test("the last witnessed incident is remembered, with no updates from behind a wall and no permanent map exclusion", () => {
  const { h, me, people, pid, c, e } = meeting();
  try {
    expect(people.hurt(c, e)).toBeTrue();
    const w = h.world;
    expect(contacts.list(me)[0]).toMatchObject({ pid, standing: "hostile" });
    expect(places(me, w.mapHash, w.tick)[0]).toMatchObject({ radius: 150 });
    w.ents.setPosition(e, 128, 0, 180);
    h.run(1200);
    people.look(c);
    expect(contacts.list(me)[0]!.z).toBeCloseTo(52, 0);
    expect(places(me, w.mapHash, w.tick + 3 * 3600 * TICK_RATE)).toEqual([]);
  } finally { h.host.shutdown(); }
});

test("an unseen visitor earns no name or position even when asked about explicitly", () => {
  const { h, c, me, e, people, look } = meeting(true);
  try {
    for (let i = 0; i < 32; i++) expect(look()).toBeUndefined();
    expect(people.hurt(c, e)).toBeFalse();
    expect(people.order(c, me, "trust", "bob")).toContain("Choose");
    expect(contacts.list(me)).toHaveLength(0);
  } finally { h.host.shutdown(); }
});

test("leaving a visitor alone is a personal choice and does not erase a witnessed incident", () => {
  const { h, ada, me, c, e, look, people } = meeting();
  try {
    expect(h.say(ada, "ee visitors pass").join(" ")).toContain("saved");
    for (let i = 0; i <= 32; i++) expect(look()).toBeUndefined();
    expect(contacts.list(me)).toHaveLength(0);
    expect(people.hurt(c, e)).toBeTrue();
    expect(look()?.standing).toBe("hostile");
  } finally { h.host.shutdown(); }
});

test("a visitor matching a long walk is noticed sooner than somebody standing about", () => {
  const { h, c, e, look } = meeting();
  try {
    let found;
    for (let n = 0; n < 15; n++) {
      h.world.ents.setPosition(c.ent, 128, 0, 40 + 4 * n);
      h.world.ents.setPosition(e, 128, 0, 52 + 4 * n);
      found = look();
      if (found) break;
    }
    expect(found?.standing).toBe("watching");
  } finally { h.host.shutdown(); }
});
