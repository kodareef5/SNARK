// A tribe across the worlds of a cluster: MaxNumberOfPlayersInTribe counts its members on every world, wherever they are.

import { afterAll, expect, test } from "bun:test";
import { TestCluster, beat, keyAt, rec, rise, travel, type Server } from "../fixtures/cluster.ts";

const t = new TestCluster();
afterAll(() => t.cleanup());

/** Two worlds of one cluster, each holding a tribe to `most` members. */
function worlds(folder: string, most: number): [Server, Server, { ms: number }] {
  const clock = { ms: Date.now() };
  const a = t.server("Island", folder, clock);
  const b = t.server("Miami", folder, clock);
  for (const s of [a, b]) expect(s.h.host.setSetting("MaxNumberOfPlayersInTribe", String(most))).toBe("");
  beat(a, b);
  return [a, b, clock];
}

/** `name` in `s`'s world, risen. */
function arrive(s: Server, name: string, n: number) {
  const session = s.h.join(name, {}, { key: keyAt(name, n) });
  s.h.run(300);
  return { session, me: rec(s, name)! };
}

test("the cap counts a tribe's members on every world, and one who leaves on another world is counted out at once", () => {
  const [a, b, clock] = worlds("cap", 2);
  const ada = arrive(a, "ada", 1), bob = arrive(a, "bob", 1);
  const tribes = a.h.host.tribes;
  expect([tribes.create(ada.me, "Raptors"), tribes.invite(ada.me, bob.me, true), tribes.accept(bob.me)]).toEqual(["", "", ""]);
  const team = ada.me.team;
  // The owner goes to Miami, where the tribe has nobody else.
  const ticket = travel(a, ada.session, b.world);
  expect(ticket).toBeInstanceOf(Uint8Array);
  clock.ms += 30_000;
  beat(a, b);
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket: ticket as Uint8Array });
  b.h.run(400);
  rise(b, there);
  const owner = rec(b, "ada")!, cy = arrive(b, "cy", 2);
  const here = b.h.host.tribes;
  expect([owner.team, here.of(owner)!.members.length]).toEqual([team, 1]);
  // Bob on the island fills the tribe: nobody in Miami may be asked.
  expect(here.invite(owner, cy.me, true)).toBe("Raptors has as many members as a tribe may have (2)");
  expect(tribes.leave(bob.me)).toBe("");
  expect([here.invite(owner, cy.me, true), here.accept(cy.me), cy.me.team]).toEqual(["", "", team]);
});

test("two worlds asked one tribe's last place: the first to accept takes it and the other is refused", () => {
  const [a, b, clock] = worlds("race", 3);
  const ada = arrive(a, "ada", 1), bob = arrive(a, "bob", 1), dee = arrive(a, "dee", 1);
  const tribes = a.h.host.tribes;
  expect([tribes.create(ada.me, "Raptors"), tribes.invite(ada.me, bob.me, true), tribes.accept(bob.me)]).toEqual(["", "", ""]);
  // Dee is asked on the island, then the owner goes to Miami and asks Cy there, each with a place left.
  expect(tribes.invite(ada.me, dee.me, true)).toBe("");
  const ticket = travel(a, ada.session, b.world);
  clock.ms += 30_000;
  beat(a, b);
  const there = b.h.join("ada", {}, { key: keyAt("ada", 2), ticket: ticket as Uint8Array });
  b.h.run(400);
  rise(b, there);
  const owner = rec(b, "ada")!, cy = arrive(b, "cy", 2);
  expect(b.h.host.tribes.invite(owner, cy.me, true)).toBe("");
  expect([tribes.accept(dee.me), b.h.host.tribes.accept(cy.me)]).toEqual(["", "Raptors has as many members as a tribe may have (3)"]);
  expect([dee.me.team, cy.me.team === owner.team]).toEqual([owner.team, false]);
});
