import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { VERBS } from "../../server/cast/verbs/index.ts";
import { EMOTES } from "../../shared/anim/emotes.ts";
import { scriptsOf, validateCatalogue, type Catalogue, type Known, type Scene, type Step } from "../../shared/cast/catalogue.ts";
import { VERB_SPECS, type StepKind, type VerbSpec } from "../../shared/cast/verbs.ts";

const KNOWN: Known = { emotes: new Set(EMOTES.map((e) => e.id)), items: new Set(["core:pistol"]), species: new Set(["core:human", "core:compact"]) };

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const unionAgrees: Same<keyof typeof VERBS, Step["do"]> & Same<keyof typeof VERB_SPECS, Step["do"]> = true;

/** A sound two-role scene that drives and queues; `a` plays `steps` before it leaves. */
function scene(steps: Step[]): Scene {
  return {
    id: "cast:test", name: "Test", about: "", place: { tags: ["plaza"] }, tags: ["calm", "vehicle"], needs: ["walk", "drive", "queue", "emote", "speech"],
    roles: [{ role: "a", archetypes: ["cast:a"], count: [1, 1] }, { role: "b", archetypes: ["cast:a"], count: [1, 1] }],
    script: { a: [...steps, { do: "leave" }], b: [{ do: "drive", to: "place" }, { do: "leave", pace: "drive" }] },
    weight: 1, cooldown: 0, most: 60,
  };
}

function catalogue(scenes: Scene[]): Catalogue {
  return {
    looks: [{ id: "cast:l", mesh: "core:human", wear: [] }],
    archetypes: [{ id: "cast:a", name: "A", tier: "extra", species: "core:human", looks: ["cast:l"], names: "n", lines: { hi: ["Hi."] }, reactions: "cast:r", wants: [], struggles: [], hopes: [] }],
    scenes, reactions: [{ id: "cast:r", rows: [] }], names: { n: ["Ana"] },
  };
}

const bad = (st: object) => st as Step;

/** One broken step of each verb, and the words its fault carries. */
const BROKEN: Record<StepKind, { steps: Step[]; needs?: Scene["needs"] }> = {
  goto: { steps: [bad({ do: "goto", to: "nowhere" })] },
  wait: { steps: [{ do: "wait", s: [5, 1] }] },
  face: { steps: [{ do: "face", to: { role: "ghost" } }] },
  emote: { steps: [{ do: "emote", emote: "moonwalk" }] },
  say: { steps: [{ do: "say", line: "farewell" }] },
  hold: { steps: [{ do: "hold", item: "core:nothing" }] },
  queue: { steps: [{ do: "queue" }], needs: ["walk", "drive"] },
  serve: { steps: [bad({ do: "serve", s: [3] })] },
  drive: { steps: [bad({ do: "drive", to: 7 })] },
  ride: { steps: [{ do: "ride", with: "ghost" }] },
  sail: { steps: [bad({ do: "sail", to: "sea" })], needs: ["walk", "drive", "sail"] },
  fly: { steps: [{ do: "fly", to: "place", land: true, hover: [5, 10] }], needs: ["walk", "drive", "fly"] },
  attack: { steps: [bad({ do: "attack", target: "nobody" })] },
  shoot: { steps: [{ do: "shoot", target: "out" }], needs: ["walk", "shoot"] },
  sync: { steps: [{ do: "sync", name: "alone" }] },
  again: { steps: [{ do: "wait", s: [1, 2] }, { do: "again", from: 4, times: [1, 2] }] },
  leave: { steps: [bad({ do: "leave", pace: "fly" })] },
  give: { steps: [{ do: "give", item: "core:nothing" }] },
  take: { steps: [{ do: "take", item: "core:pistol", n: 0 }] },
  set: { steps: [{ do: "set", name: "Not A Word", to: 1 }] },
  add: { steps: [bad({ do: "add", name: "count", by: "lots" })] },
  follow_up: { steps: [{ do: "follow_up", scene: "cast:nowhere", after: [60, 120] }] },
  pin: { steps: [{ do: "pin", label: "" }] },
  notice: { steps: [{ do: "notice", text: "x".repeat(300) }] },
  luck: { steps: [{ do: "luck", by: 9, s: 60 }] },
  follow: { steps: [{ do: "follow", whom: "holder" }], needs: ["walk", "follow"] },
  carry: { steps: [{ do: "carry", item: "core:pistol", to: "place", hand: "ghost" }], needs: ["walk", "carry"] },
  pick_up: { steps: [{ do: "pick_up", r: 300 }], needs: ["walk", "carry"] },
  drop: { steps: [{ do: "drop", item: "core:nothing" }], needs: ["walk", "carry"] },
  harvest: { steps: [bad({ do: "harvest", material: "gold" })], needs: ["walk", "harvest"] },
  mine: { steps: [bad({ do: "mine", material: "wood" })], needs: ["walk", "harvest"] },
  hunt: { steps: [{ do: "hunt", kinds: ["core:unicorn"] }], needs: ["walk", "hunt"] },
  butcher: { steps: [{ do: "butcher", n: 0 }], needs: ["walk", "hunt"] },
  menace: { steps: [{ do: "menace", by: 0 }] },
  rumour: { steps: [{ do: "rumour", by: 40 }] },
  guard: { steps: [{ do: "guard", r: 99 }], needs: ["walk", "drive", "creature"] },
  sound: { steps: [{ do: "sound" }], needs: ["walk", "drive", "creature"] },
  fetch: { steps: [{ do: "fetch", to: "ghost" }], needs: ["walk", "drive", "carry"] },
  command: { steps: [bad({ do: "command", whom: "b", order: "sit" })], needs: ["walk", "drive", "creature"] },
  mount: { steps: [{ do: "mount", on: "b" }], needs: ["walk", "drive", "mount"] },
  dismount: { steps: [{ do: "dismount" }], needs: ["walk", "drive", "mount"] },
};

test("every step the content's scenes use has a verb and a spec", () => {
  const used = new Set(CAST_CATALOGUE.scenes.flatMap((s) => scriptsOf(s).flatMap((script) => Object.values(script).flat().map((st) => st.do))));
  expect(used.size).toBeGreaterThan(0);
  for (const k of used) expect([k, Object.hasOwn(VERBS, k), Object.hasOwn(VERB_SPECS, k)]).toEqual([k, true, true]);
});

test("the verb registry, the specs and the Step union name the same verbs", () => {
  expect(unionAgrees).toBe(true);
  expect(Object.keys(VERBS).sort()).toEqual(Object.keys(VERB_SPECS).sort());
  for (const [k, v] of Object.entries(VERBS)) {
    expect(v.spec).toBe(VERB_SPECS[k as StepKind] as VerbSpec as never);
    expect(v.spec.do).toBe(k as never);
  }
});

test("the sound test scene passes, so each broken one fails on its own step", () => {
  expect(validateCatalogue(catalogue([scene([{ do: "say", line: "hi" }])]), KNOWN)).toEqual([]);
});

test("the validator reaches every verb's check, and a broken step names its verb", () => {
  const specs = VERB_SPECS as unknown as Record<StepKind, VerbSpec>;
  const reached = new Set<string>();
  const was = new Map(Object.entries(specs).map(([k, s]) => [k, s.check]));
  for (const [k, s] of Object.entries(specs)) s.check = (...a) => (reached.add(k), was.get(k)!(...a));
  try {
    for (const [k, { steps, needs }] of Object.entries(BROKEN)) {
      const sc = scene(steps);
      if (needs) sc.needs = needs;
      const out = validateCatalogue(catalogue([sc]), KNOWN);
      const named = k === "sync" ? out.filter((l) => l.includes("sync alone")) : out.filter((l) => l.includes(`role a: ${k}:`));
      expect([k, named.length > 0, out]).toEqual([k, true, out]);
    }
  } finally {
    for (const [k, s] of Object.entries(specs)) s.check = was.get(k)!;
  }
  expect([...reached].sort()).toEqual(Object.keys(VERB_SPECS).sort());
});

test("a step of a kind no verb runs is told plainly", () => {
  const out = validateCatalogue(catalogue([scene([bad({ do: "moonwalk" })])]), KNOWN);
  expect(out.some((l) => l.includes("moonwalk: no such step"))).toBe(true);
});
