// Every reason Sir. EE stops a job (server/ee/jobs.ts): he hands the controls back, says why with what the job did, and
// the chip and the console say the same. One of them, the full box, is in sir-ee.test.ts, with the home box locked or
// picked up and the jobs setting.

import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import { LINES, SAY_BLOCKED, SAY_DISMISSED, SAY_BROUGHT, SAY_JOB_YOURS, SAY_NO_TOOL, SAY_NO_TREE, SAY_SETTING, lineOf, tally } from "../../server/ee/lines.ts";
import { ago } from "../../server/ee/orders.ts";
import { JOB_WORK } from "../../server/ee/jobs.ts";
import { EE_END_OWN, EE_END_STOPPED } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { walledIn } from "../fixtures/led-suit.ts";
import { ballast, homeBox, said, told, woods, type Woods } from "../fixtures/wood-run.ts";
import { camp, count, id, look, pilot, pos, press, put, survivor, until, type CampOptions } from "../kit/kit.ts";

interface Stop {
  name: string;
  /** Why, as the chip and the console say it. */
  why: string;
  /** His line for it (SAY_), and its word where it has one. */
  occasion: number;
  word?: string;
  /** How the camp is made, where not ada with two hatchets. */
  camp?: CampOptions;
  /** Before he is asked. */
  before?(w: Woods): void;
  /** Once he is at work on a tree; without it the job stops by itself. */
  during?(w: Woods): void;
  /** Her own doing: the chip says nothing of it. */
  own?: boolean;
  /** He says something more after it. */
  then?: number;
}

const STOPS: readonly Stop[] = [
  {
    name: "the last tool wears out", why: "no wood tool is left", occasion: SAY_NO_TOOL, camp: { items: { hatchet: 1 } },
    before: ({ h, me }) => {
      const inv = h.host.items.inv(me);
      h.host.items.setDur(me, inv.item.indexOf(id("hatchet")), 3);
    },
  },
  { name: "no tree stands near", why: "he found no tree to chop", occasion: SAY_NO_TREE, before: ({ h, ada }) => put(h, ada, { x: 200, z: 200 }) },
  { name: "her bag is full of other things", why: "your bag is too full of other things to carry more", occasion: SAY_BLOCKED, word: "your bag is too full of other things to carry more", before: ({ h, ada }) => ballast(h, ada, 79) },
  {
    name: "her hotbar has no room for the tool", why: "your hotbar has no free slot for the tool", occasion: SAY_BLOCKED, word: "your hotbar has no free slot for the tool",
    before: ({ h, me }) => {
      const inv = h.host.items.inv(me);
      for (let k = 0; k < HOTBAR_SLOTS; k++) expect(h.host.items.mintAt(me, inv.hotbar + k, id("stone"), 1)).toBe(1);
    },
  },
  {
    name: "she is struck", why: "you were attacked", occasion: SAY_BROUGHT, word: "your home box, because you were attacked",
    during: ({ h, ada }) => {
      // Bob walks up behind her and punches her.
      const bob = survivor(h, "bob", { at: { x: pos(h, ada).x, z: pos(h, ada).z + 1.2 } });
      look(h, bob, h.ent(ada));
      press(h, bob, BTN_PRIMARY, 8);
    },
  },
  { name: "she is knocked down", why: "you are knocked down", occasion: SAY_BLOCKED, word: "you are knocked down", during: ({ h, c }) => void expect(h.host.falls.knock(c.ent, 0, 1, 2, 0, 0, 0)).toBe(true) },
  { name: "she dies", why: "you have no living body", occasion: SAY_BLOCKED, word: "you have no living body", during: ({ h, ada }) => void h.say(ada, "suicide") },
  { name: "he is turned off on the server", why: "he is turned off on this server", occasion: SAY_SETTING, during: ({ h, ada }) => void h.say(ada, "setting SirEE false") },
  {
    name: "she takes the controls", why: "you took the controls", occasion: SAY_JOB_YOURS, own: true,
    during: ({ h, ada }) => {
      h.run(200);
      pilot(h, ada).moveZ = 1;
      h.run(200);
      pilot(h, ada).moveZ = 0;
    },
  },
  { name: "she dismisses him", why: "you dismissed him", occasion: SAY_JOB_YOURS, own: true, then: SAY_DISMISSED, during: ({ h, ada }) => void h.say(ada, "ee dismiss") },
];

const ways = (occasion: number, word = ""): string[] => LINES[occasion]!.map((_, at) => lineOf(occasion, at, word));

for (const s of STOPS) {
  test(`He reports the job when ${s.name}`, () => {
    const w = woods({ god: s.name !== "she is struck" && s.name !== "she dies", ...s.camp });
    const { h, ada, c, st } = w;
    try {
      s.before?.(w);
      expect(h.say(ada, "ee wood")[0]).toStartWith("Sir. EE is chopping wood for you");
      if (s.during) {
        expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK, 30)).toBe(true);
        h.run(1200);
        s.during(w);
      }
      expect(until(h, () => !h.host.led.has(c), 60)).toBe(true);
      h.run(300);
      const did = tally(st.trips, st.stored), lines = said(ada);
      expect([h.host.jobs.count, st.job, st.jobWhy, c.open]).toEqual([0, null, s.why, 0]);
      expect(ways(s.occasion, (s.word ?? "").replace(/\bhe\b/g, "I")).map((line) => `${line} ${did}`)).toContain(lines.at(s.then === undefined ? -1 : -2)!);
      if (s.then !== undefined) expect(ways(s.then)).toContain(lines.at(-1)!);
      expect(told(ada)).toMatchObject({ doing: "", why: s.own ? "" : s.why, job: { runs: false, trips: st.trips, stored: st.stored, why: s.why } });
      expect((ada.ee!.bits >> 2) & 3).toBe(s.own ? EE_END_OWN : EE_END_STOPPED);
      expect(h.say(ada, "ee")[0]).toStartWith(`Sir. EE stopped ${ago(h.world.tick - st.jobAt)} ago: ${s.why}. ${did}`);
    } finally {
      h.host.shutdown();
    }
  });
}

test("a job stops when a trip of it is blocked: a home box walled in after is not reached, and the load stays hers", () => {
  const { h, ada, c, st, box } = woods({ off: 14 });
  try {
    // A wall on each side of the box, 1.6 m from it: set down 3 m ahead of where she stands, across her look.
    for (const [dx, dz, yaw] of [[0, 1.6, 0], [0, -1.6, 0], [1.6, 0, Math.PI / 2], [-1.6, 0, Math.PI / 2]] as const) {
      put(h, ada, { x: box.x + dx - 3 * Math.sin(yaw), z: box.z + dz - 3 * Math.cos(yaw) });
      Object.assign(pilot(h, ada), { yaw, pitch: 0 });
      h.run(200);
      expect(h.say(ada, "place wall")[0]).toStartWith("placed core:wall");
    }
    put(h, ada, { x: box.x, z: box.z - 14 });
    ballast(h, ada, 70);
    expect(h.say(ada, "ee wood")[0]).toStartWith("Sir. EE is chopping wood for you here");
    expect(until(h, () => !h.host.led.has(c), 120)).toBe(true);
    h.run(300);
    expect([st.jobWhy, st.trips, count(h, ada, "wood") > 0]).toEqual(["he found no way there", 0, true]);
    expect(ways(SAY_BLOCKED, "I found no way there").map((line) => `${line} Nothing stored.`)).toContain(said(ada).at(-1)!);
    expect(h.say(ada, "ee")[0]).toStartWith("Sir. EE stopped 0 seconds ago: he found no way there. Nothing stored.");
    expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(4);
  } finally {
    h.host.shutdown();
  }
});

test("on a map where nothing grows he takes no job, and says so", () => {
  const { h, ada, at } = camp({ place: walledIn(100, 12, 1), items: { hatchet: 1 } });
  try {
    homeBox(h, ada, { x: at.x, z: at.z - 10 });
    expect(h.say(ada, "ee wood")).toEqual(["Sir. EE finds nothing to gather on this map"]);
    expect(h.host.led.has(h.client(ada)!)).toBe(false);
  } finally {
    h.host.shutdown();
  }
});
