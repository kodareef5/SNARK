import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { readLibrary, SITUATIONS_DIR } from "../../server/cast/library.ts";
import type { Scene } from "../../shared/cast/catalogue.ts";
import { dryRun, dryWorld, edgesOf } from "../../tools/cast/dry.ts";
import { camp } from "../kit/kit.ts";

const UMBRELLA = join(SITUATIONS_DIR, "tourists", "follow_the_umbrella.json");

/** A library folder of its own, `situations`, with files by `pack/name.json`. */
function folder(files: Record<string, string>): { dir: string; done: () => void } {
  const root = mkdtempSync(join(tmpdir(), "cast-library-"));
  const dir = join(root, "situations");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path.split("/")[0]!), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return { dir, done: () => rmSync(root, { recursive: true, force: true }) };
}

test("the library loads clean, each id its path, and a server has its situations", () => {
  const w = dryWorld();
  expect(w.faults).toEqual([]);
  // Every file on disk is a situation, by its path.
  const files = readdirSync(SITUATIONS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory())
    .flatMap((d) => readdirSync(join(SITUATIONS_DIR, d.name)).filter((f) => f.endsWith(".json")).map((f) => `${d.name}:${f.slice(0, -5)}`));
  expect(w.library.map((s) => s.id).sort()).toEqual(files.sort());
  for (const sc of w.library.filter((s) => s.id === "parties:the_wrong_tin" || s.id === "tourists:follow_the_umbrella")) {
    // The first two prove the format: beats, a roll, a give, a var and a follow-up.
    const all = JSON.stringify(sc);
    for (const word of ['"roll"', '"do":"give"', '"do":"set"', '"do":"follow_up"']) expect([sc.id, all.includes(word)]).toEqual([sc.id, true]);
  }
  const { h } = camp();
  expect(h.host.cast.situations.length).toBe(w.library.length);
  expect(h.host.cast.cast.scenes.has("parties:the_wrong_tin")).toBe(true);
});

test("a fault in a situation names its file", () => {
  const good = readFileSync(UMBRELLA, "utf8");
  const f = folder({
    "tourists/follow_the_umbrella.json": good,
    "tourists/broken.json": "{ not json",
    "tourists/misnamed.json": good,
    "parties/bad_gift.json": good.replace('"tourists:follow_the_umbrella"', '"parties:bad_gift"').replace('"core:berry"', '"core:unicorn"').replace('"start": "tour"', '"start": "nowhere"'),
  });
  try {
    const known = dryWorld().known;
    const first = readLibrary(f.dir, CAST_CATALOGUE, known).faults;
    expect(first.some((l) => l.startsWith("situations/tourists/broken.json: not JSON"))).toBe(true);
    expect(first.some((l) => l.startsWith("situations/tourists/misnamed.json: its id is tourists:misnamed"))).toBe(true);
    // The shape held, the validator's faults name the file too.
    rmSync(join(f.dir, "tourists", "broken.json"));
    rmSync(join(f.dir, "tourists", "misnamed.json"));
    const second = readLibrary(f.dir, CAST_CATALOGUE, known).faults;
    expect(second).toContain("situations/parties/bad_gift.json: scene parties:bad_gift: start names one of its beats");
    expect(second).toContain("situations/parties/bad_gift.json: scene parties:bad_gift: beat thanks: then: give: core:unicorn is no item");
    expect(second.every((l) => l.startsWith("situations/parties/bad_gift.json: "))).toBe(true);
  } finally {
    f.done();
  }
});

test("cast reload takes a sound library and keeps the old one when the new is faulty", () => {
  const good = readFileSync(UMBRELLA, "utf8");
  const f = folder({ "tourists/follow_the_umbrella.json": good });
  try {
    const { h, ada } = camp();
    const host = h.host.cast;
    host.situationsDir = f.dir;
    expect(h.say(ada, "cast reload")[0]).toBe("1 situation loaded");
    expect(host.cast.scenes.has("parties:the_wrong_tin")).toBe(false);
    expect(host.cast.scenes.has("tourists:follow_the_umbrella")).toBe(true);
    writeFileSync(join(f.dir, "tourists", "follow_the_umbrella.json"), good.replace('"most": 300', '"most": -1'));
    mkdirSync(join(f.dir, "parties"));
    writeFileSync(join(f.dir, "parties", "the_wrong_tin.json"), readFileSync(join(SITUATIONS_DIR, "parties", "the_wrong_tin.json"), "utf8"));
    const said = h.say(ada, "cast reload").join("\n");
    expect(said).toContain("the situations library has 1 fault; the 1 situation loaded before stay");
    expect(said).toContain("situations/tourists/follow_the_umbrella.json: scene tourists:follow_the_umbrella: weight and cooldown at least 0, most above 0");
    expect(host.cast.scenes.get("tourists:follow_the_umbrella")!.most).toBe(300);
    expect(host.cast.scenes.has("parties:the_wrong_tin")).toBe(false);
    writeFileSync(join(f.dir, "tourists", "follow_the_umbrella.json"), good);
    expect(h.say(ada, "cast reload")[0]).toBe("2 situations loaded");
    expect(host.cast.scenes.has("parties:the_wrong_tin")).toBe(true);
  } finally {
    f.done();
  }
});

test("the dry run walks every edge of each situation; each ends with its people gone", () => {
  const w = dryWorld();
  for (const sc of w.library) {
    const r = dryRun(sc, w.cat, w.known);
    expect([sc.id, r.faults]).toEqual([sc.id, []]);
    expect(r.unreached).toEqual([]);
    expect(r.runs.length).toBe(edgesOf(sc).length);
    for (const run of r.runs) expect([sc.id, run.edge, run.seconds !== null && run.seconds <= sc.most]).toEqual([sc.id, run.edge, true]);
  }
});

test("the dry run finds a beat no path reaches and an item the game lacks", () => {
  const w = dryWorld();
  const sc: Scene = {
    id: "test:lost", name: "Lost", about: "", place: { tags: ["plaza"] }, tags: ["calm"], needs: ["walk"], weight: 0, cooldown: 0, most: 40,
    roles: [{ role: "a", archetypes: ["cast:pedestrian"], count: [1, 1] }], start: "one",
    beats: {
      one: { script: { a: [{ do: "wait", s: [5, 5] }] }, on: { done: "two" } },
      two: { script: { a: [{ do: "give", item: "core:unicorn" }, { do: "wait", s: [500, 500] }] } },
      island: { script: {} },
    },
  };
  const r = dryRun(sc, w.cat, w.known);
  expect(r.unreached).toEqual(["island"]);
  expect(r.faults).toContain("gives core:unicorn, which is no item");
  expect(r.faults).toContain("beat island is never reached");
  // Its most is what ends it, not the long wait: the engine holds a situation to it.
  expect(r.runs.every((x) => x.seconds !== null && x.seconds <= sc.most + 10)).toBe(true);
});
