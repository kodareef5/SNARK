import { expect, spyOn, test } from "bun:test";
import { TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { camp, record, survivor } from "../kit/kit.ts";

test("owners form and extend a named alliance and each tribe logs the change", () => {
  const { h, ada, me, at } = camp({ tribe: "Night Watch" });
  try {
    const bo = survivor(h, "Bo", { tribe: "Herons" });
    const cy = survivor(h, "Cy", { tribe: "Owls" });
    const member = survivor(h, "Jay", { at, tribe: "Night Watch" });
    const log = (team: number) => h.host.tribes.logOf(team).map(line => line.text);
    const ally = (a: typeof ada, b: typeof ada) => h.world.trust.alliances.allied(record(h, a).team, record(h, b).team);
    expect(h.say(member, "alliance propose Herons")[0]).toContain("owner");
    h.say(bo, 'alliance propose "Night Watch"');
    expect(h.say(member, "alliance accept Herons")[0]).toContain("owner");
    expect(h.say(member, "alliance decline Herons")[0]).toContain("owner");
    expect(h.say(ada, "alliance decline Herons")).toEqual(["You declined the offer from Herons."]);
    expect(h.say(ada, 'alliance propose herons as "River Guard"')).toEqual(["You invited Herons to form River Guard."]);
    expect(bo.log.filter(line => line.channel === TEXT_NOTICE).at(-1)?.text).toContain("Night Watch invites your tribe to form River Guard.");
    expect(h.say(bo, "alliance").join("\n")).toContain("Offer from Night Watch");
    expect(h.say(ada, "alliance").join("\n")).toContain("Offer to Herons");
    expect(ally(ada, bo)).toBe(false);
    const formed = "Night Watch and Herons formed the alliance River Guard.";
    expect(h.say(bo, 'alliance accept "Night Watch"')).toEqual([formed]);
    expect([ally(ada, bo), ally(bo, ada)]).toEqual([true, true]);
    expect(log(me.team).at(-1)).toBe(formed);
    expect(log(record(h, bo).team).at(-1)).toBe(formed);
    expect(h.say(ada, "alliance").join("\n")).toContain("River Guard");
    expect(h.say(bo, "alliance propose Owls in River Guard")).toEqual(["You invited Owls to join River Guard."]);
    expect(h.say(cy, "alliance accept Herons")).toEqual(["Owls joined River Guard."]);
    expect([ally(ada, cy), ally(bo, cy)]).toEqual([true, true]);
    expect(log(me.team).at(-1)).toBe("Owls joined River Guard.");
    expect(h.say(member, "alliance leave River Guard")[0]).toContain("owner");
    expect(h.say(bo, "alliance leave River Guard")).toEqual(["Herons left River Guard."]);
    expect([ally(ada, bo), ally(ada, cy)]).toEqual([false, true]);
  } finally { h.host.shutdown(); }
});

test("both tribes and the alliance must fit the caps when the owner accepts", () => {
  const { h, ada, me } = camp({ tribe: "Larks" });
  try {
    const bo = survivor(h, "Bo", { tribe: "Herons" });
    const cy = survivor(h, "Cy", { tribe: "Owls" });
    h.say(ada, "alliance propose Herons");
    expect(h.say(bo, "alliance accept Larks")).toEqual(["Larks and Herons formed the alliance Larks."]);
    h.say(ada, "alliance propose Owls as Second");
    h.say(cy, "alliance propose Herons");
    expect(h.host.setSetting("MaxAlliancesPerTribe", "1")).toBe("");
    expect(h.say(cy, "alliance accept Larks")[0]).toContain("only 1 alliance");
    expect(h.say(bo, "alliance accept Owls")[0]).toContain("only 1 alliance");
    const ally = (who: typeof ada) => h.world.trust.alliances.allied(record(h, cy).team, record(h, who).team);
    expect([ally(ada), ally(bo)]).toEqual([false, false]);
    expect(h.say(cy, "alliance decline Larks")).toEqual(["You declined the offer from Larks."]);
    expect(h.host.setSetting("MaxAlliancesPerTribe", "0")).toBe("");
    h.say(ada, "alliance propose Owls in Larks");
    expect(h.host.setSetting("MaxTribesPerAlliance", "2")).toBe("");
    expect(h.say(cy, "alliance accept Larks")[0]).toContain("only 2 tribes");
    expect(ally(ada)).toBe(false);
    expect(h.world.trust.alliances.allied(me.team, record(h, bo).team)).toBe(true);
    expect(h.host.setSetting("MaxTribesPerAlliance", "0")).toBe("");
    expect(h.say(cy, "alliance accept Larks")).toEqual(["Owls joined Larks."]);
    expect([ally(ada), ally(bo)]).toEqual([true, true]);
    expect(h.say(bo, "alliance accept Owls")).toEqual(["Owls and Herons formed the alliance Owls."]);
    expect(h.say(bo, "alliance")).toEqual([expect.stringContaining("Alliance Larks"), expect.stringContaining("Alliance Owls")]);
  } finally { h.host.shutdown(); }
});

test("a world can close offers and accepts while its tribes keep their allies", () => {
  const { h, ada, me } = camp({ tribe: "Larks" });
  try {
    const bo = survivor(h, "Bo", { tribe: "Herons" });
    const cy = survivor(h, "Cy", { tribe: "Owls" });
    h.say(ada, "alliance propose Herons");
    h.say(bo, "alliance accept Larks");
    h.say(ada, "alliance propose Owls in Larks");
    expect(h.host.setSetting("PreventTribeAlliances", "True")).toBe("");
    expect(h.say(bo, "alliance propose Owls")[0]).toContain("closed");
    expect(h.say(cy, "alliance accept Larks")[0]).toContain("closed");
    expect(h.world.trust.alliances.allied(me.team, record(h, bo).team)).toBe(true);
    expect(h.world.trust.alliances.allied(me.team, record(h, cy).team)).toBe(false);
    expect(h.host.setSetting("PreventTribeAlliances", "False")).toBe("");
    expect(h.say(cy, "alliance accept Larks")).toEqual(["Owls joined Larks."]);
  } finally { h.host.shutdown(); }
});

test("a tribe that leaves its only ally ends the alliance and refills both views", () => {
  const { h, ada, me } = camp({ tribe: "Larks" });
  try {
    const bo = survivor(h, "Bo", { tribe: "Herons" });
    survivor(h, "Cy", { tribe: "Owls" });
    h.say(ada, "alliance propose Herons as Birds");
    h.say(bo, `alliance accept #${me.team}`);
    const refill = spyOn(h.server.replication, "refillAll");
    try {
      const lines = ["Herons left Birds.", "Birds ended."];
      expect(h.say(bo, "alliance leave Birds")).toEqual(lines);
      expect(refill.mock.calls.map(([c]) => c.name).sort()).toEqual(["Bo", "ada"]);
      for (const team of [me.team, record(h, bo).team]) {
        expect(h.host.tribes.logOf(team).slice(-2).map(line => line.text)).toEqual(lines);
        expect(h.world.trust.alliances.alliesOf(team).size).toBe(0);
      }
      expect(h.say(ada, "alliance")).toEqual(["Your tribe is in no alliance."]);
    } finally { refill.mockRestore(); }
  } finally { h.host.shutdown(); }
});

test("an unanswered offer expires after ten minutes", () => {
  let now = Date.now();
  const { h, ada, me } = camp({ tribe: "Larks", host: { survivorLog: { wall: () => now } } });
  try {
    const bo = survivor(h, "Bo", { tribe: "Herons" });
    h.say(ada, "alliance propose Herons");
    now += 600_000 - 1;
    expect(h.say(bo, "alliance").join("\n")).toContain("Offer from Larks");
    now++;
    expect(h.say(bo, "alliance")).toEqual(["Your tribe is in no alliance."]);
    expect(h.say(bo, "alliance accept Larks")[0]).toContain("no current offer");
    expect(h.world.trust.alliances.allied(me.team, record(h, bo).team)).toBe(false);
  } finally { h.host.shutdown(); }
});
