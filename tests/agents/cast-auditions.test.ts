import { expect, test } from "bun:test";
import { unjudged } from "../../server/commands/cast.ts";
import { camp, survivor } from "../kit/kit.ts";

test("cast next plays an unjudged situation, and rate cuts it so the director never plays it", () => {
  const { h } = camp();
  const ana = survivor(h, "Ana");
  h.say(ana, "cast on");
  const before = unjudged(h.host).length;
  const first = unjudged(h.host)[0]!;
  expect(first.beats).toBeDefined();
  const played = h.say(ana, "cast next").join("\n");
  expect(played).toContain(`${first.name}:`);
  expect(played).toContain(`${before - 1} more to judge`);
  expect(h.say(ana, "cast rate cut too long for a joke")[0]).toBe(`${first.name} judged cut: it never plays unasked now. ${before - 1} left to judge`);
  const cast = h.host.cast.cast;
  expect(cast.rated(first)).toBe(0);
  expect(h.say(ana, "cast ratings")[0]).toBe(`${first.id}: cut (too long for a joke), by Ana`);
  // Again replays it, and funny triples its weight.
  expect(h.say(ana, "cast again")[0]).toContain(`${first.name}:`);
  h.say(ana, "cast rate funny");
  expect(cast.rated(first)).toBe(3);
});

test("a verdict outlasts a restart", () => {
  const { h } = camp();
  const ana = survivor(h, "Ana");
  h.say(ana, "cast on");
  h.say(ana, "cast next");
  h.say(ana, "cast rate keep");
  const cast = h.host.cast.cast;
  const saved = cast.save();
  const id = Object.keys(cast.ratings)[0]!;
  cast.ratings = {};
  cast.load(saved);
  expect(cast.ratings[id]!.verdict).toBe("keep");
});

test("a tone switched off keeps its scenes from playing, and on lets them back", () => {
  const { h } = camp();
  const ana = survivor(h, "Ana");
  h.say(ana, "cast on");
  expect(h.say(ana, "cast tone")[0]).toMatch(/^tones: wholesome on, comic on, crude on, racy on/);
  expect(h.say(ana, "cast tone racy off")[0]).toMatch(/^racy is off in this world: \d+ scenes? will not play$/);
  const cast = h.host.cast.cast;
  expect(cast.settings.tonesOff).toEqual(["racy"]);
  expect(h.host.exec("setting CastTonesOff")).toContain("racy");
  expect(cast.toneOff({ ...[...cast.scenes.values()][0]!, tone: ["racy", "comic"] })).toBe(true);
  expect(cast.toneOff({ ...[...cast.scenes.values()][0]!, tone: ["comic"] })).toBe(false);
  h.say(ana, "cast tone racy on");
  expect(cast.settings.tonesOff).toEqual([]);
  expect(h.say(ana, "cast tone spicy off")[0]).toContain("a tone is one of");
});

test("rate with nothing played says how to start", () => {
  const { h } = camp();
  const ana = survivor(h, "Ana");
  expect(h.say(ana, "cast rate keep")[0]).toBe("you have played no scene to judge: cast next first");
  expect(h.say(ana, "cast rate meh")[0]).toBe("cast rate <keep|funny|cut> [note]");
});
