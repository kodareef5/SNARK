import { expect, test } from "bun:test";
import { geography } from "../../server/ee/geography.ts";
import { rare } from "../../server/ee/pack.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { city } from "../fixtures/city.ts";

for (const remote of [false, true]) test(`street finds take a real search, leave ordinary post and skip a checked mailbox (${remote ? "remote" : "home"})`, () => {
  const config = loadConfig({ gus: "[SnarkSettings]\nWorldLootChanceMultiplier=20", game: "" }).rules;
  const nodes = [{ kinds: ["core:clam"], first: Uint32Array.from({ length: 17 }, (_, i) => i > 0 ? 1 : 0),
    kind: new Uint8Array(1), yaw: new Uint16Array(1), x: Uint16Array.of(6000), z: Uint16Array.of(6000) }];
  const { h } = city([{ kind: "core:zzstreet_mailbox", x: 140, z: 120 }], 4, { config }, {}, { nodes });
  try {
    const ada = h.join("ada");
    h.run(500);
    h.say(ada, "enablecheats");
    h.say(ada, remote ? "tp 152 120" : "tp 141.5 120", 300);
    const c = h.client(ada)!, { ee, led, items, records } = h.host;
    const me = records.byPid.get(c.pid)!, bag = items.inv(me);
    const home = remote ? { x: 10, z: 10 } : { x: 142, z: 120 };
    expect(led.take(c)).toBe("");
    const street = ee.work!.trips.street;
    const chart = geography(h.world);
    for (let i = 0; !chart.complete && i < 20; i++) { ee.work!.production.clams.chart(); h.run(100); }
    expect(chart.mailboxes).toContainEqual({ x: 140, z: 120 });
    const trip = street.plan(c, home, false)!;
    if (remote) {
      expect(trip.step().kind).toBe("go");
      h.say(ada, "tp 141.5 120", 300);
    }
    expect(trip.step().words).toBe("Searching a mailbox");
    const n = [...rare].map(key => h.reg.index.get(key)!);
    const count = () => n.reduce((sum, id) => sum + bag.total(id), 0);
    expect(count()).toBe(0);
    let finished = false;
    for (let i = 0; i < 60; i++) {
      h.run(250);
      const step = trip.step();
      expect(step.kind).not.toBe("go");
      if (step.kind === "done") { finished = true; break; }
    }
    expect(finished).toBeTrue();
    expect(count()).toBeGreaterThan(0);
    expect(bag.total(h.reg.index.get("core:fiber")!)).toBe(0);
    expect(c.open).toBeFalsy();
    h.run(11000);
    expect(street.plan(c, home, false)).toBeUndefined();
    expect(items.audit()).toEqual([]);
  } finally { h.host.shutdown(); }
});
