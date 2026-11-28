import { expect, test } from "bun:test";
import { castMarks, levelKey, placeHtml, placeUnder, playLine, readoutHtml, regionAt, regionBox, regionCentre, regionLine, stepRegion, type CastJson } from "../../client/core/admin/cast.ts";

/** A 1,024 m map of 4 by 4 regions, Ana on a busy beach and one region set by an admin. */
function json(): CastJson {
  return {
    enabled: true, settings: { maxBodies: 400 }, size: { x: 1024, z: 1024 }, ms: 0.2, counts: { bodies: 182, stories: 40 },
    survivors: [{ name: "Ana", near: 150, walking: 80, late: 0.03, level: 4, auto: true, kind: "beach", asked: 200, coming: 30 }],
    density: {
      heads: [0, 8, 25, 70, 200], walkersMost: 100, hour: 13.5, region: 256, cols: 4, rows: 4,
      levels: [{ i: 5, col: 1, row: 1, level: 4, auto: true, kind: "beach" }, { i: 6, col: 2, row: 1, level: 1, auto: false, kind: "shopping street" }],
      governor: { factor: 0.9, why: "9% of a survivor's updates are late, over 5%", ms: 0.21, late: 0.09, budgetMs: 1.5, lateBudget: 0.05 },
    },
    mixes: [{ id: "cast:beach_party", name: "Beach party" }],
    planner: { calls: 0, failed: 0, refused: 0, cost: 0, tokens: 0, applied: 0, dropped: 0, hour: { calls: 0, tokens: 0 }, model: "" },
    players: [{ name: "Ana", x: 300, z: 300 }], regions: [], stories: [{ id: "s1", scene: "Beach crowd", phase: "active", x: 310, z: 320, people: 60, choices: {}, slots: {}, engaged: [], age: 30 }],
    people: [], decisions: [], scenes: [{ id: "cast:beach_crowd", name: "Beach crowd", weight: 1, placeholder: false, ok: true }], looks: [], roles: [], store: { populations: [], outfits: [], people: [] },
  };
}

test("the readout says in plain words what each view asks and holds, and what the governor holds back and why", () => {
  const html = readoutHtml(json());
  expect(html).toContain("<b>Cast is on.</b> 182 people out of 400 at most; 40 stories kept. It is 13:30 in the game.");
  expect(html).toContain("Where <b>Ana</b> stands is busy (a beach, by its places and the hour). Cast asks 200 people in view; 150 are there, 80 of them walking (100 at most), and 30 on their way. 3% of Ana&#39;s updates are late.");
  expect(html).toContain("The governor asks 90% of every level: 9% of a survivor's updates are late, over 5%. Cast's tick is 0.21 ms (it holds back past 1.5), and the worst late share 9% (past 5%).");
  expect(readoutHtml({ ...json(), survivors: [] })).toContain("Nobody is online");
});

test("regions lie on the ground's picture north up with x running west, and a click finds the region under it", () => {
  const s = json();
  // Region 0 is the map's least x and z: the picture's bottom right.
  expect(regionBox(s, 0, 400)).toEqual({ x: 300, y: 300, w: 100, h: 100 });
  expect(regionBox(s, 15, 400)).toEqual({ x: 0, y: 0, w: 100, h: 100 });
  const b = regionBox(s, 6, 400), under = placeUnder(s, b.x + b.w / 2, b.y + b.h / 2, 400);
  expect(regionAt(s, under.x, under.z)).toBe(6);
  expect(regionCentre(s, 6)).toEqual({ x: 640, z: 384 });
  expect(regionAt(s, -1, 10)).toBe(-1);
});

test("arrow keys move the chosen region as the map shows it, digits set a level and A gives it back", () => {
  const s = json();
  expect(stepRegion(s, 5, "ArrowLeft")).toBe(6);
  expect(stepRegion(s, 5, "ArrowRight")).toBe(4);
  expect(stepRegion(s, 5, "ArrowUp")).toBe(9);
  expect(stepRegion(s, 5, "ArrowDown")).toBe(1);
  expect(stepRegion(s, 0, "ArrowRight")).toBe(0);
  expect(stepRegion(s, 5, "x")).toBeNull();
  expect([levelKey("0"), levelKey("3"), levelKey("A"), levelKey("a"), levelKey("5")]).toEqual(["none", "medium", "auto", "auto", null]);
});

test("the page sends console lines: a region's level, a scene or a mix played at a place", () => {
  const s = json();
  expect(regionLine(s, 6, "busy")).toBe("cast region 640 384 busy");
  expect(regionLine(s, 6, "auto")).toBe("cast region 640 384 auto");
  expect(playLine("mix:cast:beach_party", 80, true, { x: 300.4, z: 299.6 })).toBe("cast crowd cast:beach_party 80 now at 300 300");
  expect(playLine("scene:cast:beach_crowd", 0, false, { x: 10, z: 20 })).toBe("cast play cast:beach_crowd 1 at 10 20");
});

test("the map shades each read region by its level, edges an admin's and the chosen one, and marks the place and survivors", () => {
  const s = json();
  const marks = castMarks(400, s, 5, { x: 500, z: 500 });
  const box5 = regionBox(s, 5, 400), box6 = regionBox(s, 6, 400);
  expect(marks.some((m) => !m.edge && m.x === box5.x && m.y === box5.y && m.colour === "#ec6a52")).toBe(true);
  expect(marks.some((m) => m.edge && m.x === box6.x && m.colour === "#24588d")).toBe(true);
  expect(marks.some((m) => m.edge && m.x === box5.x && m.colour === "#0b1a2a")).toBe(true);
  expect(marks.find((m) => m.text === "Ana")).toBeDefined();
  expect(marks.filter((m) => !m.edge && m.w === 12)).toEqual([]);
  expect(marks.some((m) => m.edge && m.w === 12)).toBe(true);
});

test("the panel beside the map names the chosen region's level, offers each level and A, and plays a scene or mix at the place", () => {
  const s = json();
  const html = placeHtml(s, 6, { x: 640, z: 390 });
  expect(html).toContain("The region about 640, 384 is rare (a shopping street, set by an admin).");
  for (const l of ["none", "rare", "slow", "medium", "busy", "auto"]) expect(html).toContain(`data-level="${l}"`);
  expect(html).toContain('<button data-level="rare" class="go">1 rare</button>');
  expect(html).toContain("At 640, 390:");
  expect(html).toContain('<option value="mix:cast:beach_party">Beach party</option>');
  expect(html).toContain('<option value="scene:cast:beach_crowd">Beach crowd</option>');
  expect(placeHtml(s, 9, null)).toContain("not read yet: nobody has been near it");
  expect(placeHtml(s, -1, null)).toContain("Click a region on the map to choose it.");
});
