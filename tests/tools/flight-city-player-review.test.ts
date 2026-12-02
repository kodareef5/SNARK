import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { CITY_PLAYER_WEIGHTS } from "../../server/flight.ts";
import { CITY_WIDE_LAYOUT } from "../../shared/flight/suit-city-player.ts";
import { cityReviewSeeds, districtRelaySeeds, districtReviewSeeds, pairedTable, readActor, summarizeCityPairs } from "../../tools/flight/city-player-review.ts";
import { nativeBuildingPieces } from "../../tools/flight/native-screen.ts";

const win = { clean: true, ticks: 60, reason: "arrived", contacts: 0, hardLandings: 0, decisions: 20,
  completedLegs: 1, legCount: 1, meters: 16, directMeters: 12, efficiency: .75, buttonChanges: 3, clearances: 0, lane: null, crossedSide: null };
const hit = { ...win, clean: false, reason: "wall", contacts: 1, ticks: 12, completedLegs: 0 };

test("the review identifies the shipped actor by its original JSON bytes", () => {
  const bytes = gunzipSync(readFileSync(CITY_PLAYER_WEIGHTS));
  const { metadata } = readActor(CITY_PLAYER_WEIGHTS, CITY_WIDE_LAYOUT);
  expect(metadata.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
  expect(metadata.bytes).toBe(bytes.length);
});

test("each paired family and cohort has a separate repeatable block of seeds", () => {
  const a = cityReviewSeeds("approach", "dev"), b = cityReviewSeeds("rooftops", "dev");
  const final = cityReviewSeeds("approach", "confirm");
  expect(a).toEqual(cityReviewSeeds("approach", "dev"));
  expect(a).toHaveLength(256);
  expect(Math.max(...a)).toBeLessThan(Math.min(...b));
  expect(Math.max(...b)).toBeLessThan(Math.min(...final));
  expect(new Set([...a, ...b, ...final]).size).toBe(3 * a.length);
});

test("district transfer balances three goals across one independent city", () => {
  const groups = [0, 1, 2].map(i => districtReviewSeeds(i, "dev"));
  expect(groups.map(g => g.length)).toEqual([43, 43, 42]);
  expect(new Set(groups.flat()).size).toBe(128);
  expect(Math.min(...groups.flat())).toBe(52000001);
  expect(Math.max(...groups.flat())).toBe(52000128);
  expect(districtReviewSeeds(0, "confirm")[0]).toBe(62000001);
});

test("extended qualification assigns 768 separate development starts per family", () => {
  const groups = [0, 1, 2].map(i => districtReviewSeeds(i, "dev", true));
  expect(groups.map(g => [g.length, g[0], g.at(-1)])).toEqual([
    [768, 54000001, 54000768], [768, 54010001, 54010768], [768, 54020001, 54020768],
  ]);
  expect(new Set(groups.flat()).size).toBe(2304);
  expect(() => districtReviewSeeds(0, "confirm", true)).toThrow("development");
});

test("Las Vegas relay seeds require the separate development review", () => {
  const seeds = districtRelaySeeds("dev", true, false);
  expect([seeds.length, seeds[0], seeds.at(-1)]).toEqual([256, 55000001, 55000256]);
  expect(new Set(seeds).size).toBe(seeds.length);
  expect(() => districtRelaySeeds("confirm", true, false)).toThrow("--relay-dev");
  expect(() => districtRelaySeeds("dev", true, true)).toThrow("--relay-dev");
  expect(() => districtRelaySeeds("dev", false, false)).toThrow("--relay-dev");
});

test("paired results compare speed only between two clean finishes", () => {
  const family = "approach" as const;
  const stats = summarizeCityPairs([
    { family, seed: 1, previous: win, candidate: { ...win, ticks: 30, meters: 14 } },
    { family, seed: 2, previous: win, candidate: win },
    { family, seed: 3, previous: hit, candidate: win },
    { family, seed: 4, previous: win, candidate: hit },
    { family, seed: 5, previous: hit, candidate: hit },
  ]);
  expect(stats.paired).toMatchObject({ bothClean: 2, previousOnlyClean: 1, candidateOnlyClean: 1, neitherClean: 1,
    candidateWins: 2, previousWins: 1, ties: 2, sharedClean: { candidateFaster: 1, candidateSlower: 0, sameTicks: 1,
      medianCandidateMinusPreviousSeconds: -.5, medianCandidateMinusPreviousMeters: -1 } });
  expect(stats.candidate?.failures).toEqual({ wall: 2 });
  expect(stats.previous.cleanRate).toBe(.6);
  expect(stats.previous.cleanRateWilson95![0]).toBeCloseTo(.2307, 3);
  expect(pairedTable([["Approach", stats]])).toContain("| Approach | 5 | 3 | 3 | 1 | 1 | 2 | 2.00 | 1.50 |");
});

test("a previous-only review retains failures and completed courier legs", () => {
  const row = { family: "courier" as const, seed: 42, previous: { ...hit, completedLegs: 3, legCount: 4 } };
  expect(summarizeCityPairs([row]).previous).toMatchObject({ clean: 0, legsCompleted: 3, legsOffered: 4, cleanMedianSeconds: null });
  expect(() => summarizeCityPairs([row, { ...row, candidate: win }])).toThrow("missing candidate");
});

test("short city walls stop at the measured roof height", () => {
  const b = { x: 27, z: 13, halfX: 3.5, halfZ: 4.5, top: 2.5 };
  const walls = nativeBuildingPieces(b).filter(p => p.id === "core:wall");
  expect(walls.length).toBeGreaterThan(0);
  expect(walls.every(p => p.y + 1.5 === b.top)).toBe(true);
});
