import { expect, test } from "bun:test";
import { cardDupes, checkCard, tallyCards, wishedItems, type Card } from "../../shared/cast/card.ts";
import { EXAMPLE_2, cardFiles, digest, itemsList, kit, loadCards, worldKnown } from "../../tools/cast/cards.ts";

const known = worldKnown();

const sound = (): Card => ({
  id: "test:bin_raccoon",
  name: "The bin king",
  pitch: "A man has lived in a dumpster so long he thinks he owns the alley. He charges rent, and today the player is late.",
  roles: [{ role: "king", who: "a bearded man in a bin lid crown, cast:pedestrian" }],
  place: ["alley", "sidewalk"],
  player: ["Pay the rent in berries", "Climb in and claim the bin"],
  escalates: "Claim the bin and he crowns the player, then leads a revolt of every other bin on the block against them.",
  beats: ["He rises from the bin", "He names a price", "The player pays, fights or takes the throne"],
  tone: ["comic", "absurd"],
  size: "simple",
  repeat: "often",
  needs: ["walk", "speech", "give"],
  items: ["core:berry"],
});

const faults = (patch: Partial<Card> | Record<string, unknown>, file?: string) => checkCard({ ...sound(), ...patch }, known, file);

test("every card in content checks clean against the game", () => {
  const loaded = loadCards();
  expect(loaded.length).toBeGreaterThanOrEqual(4);
  expect(loaded.filter((l) => l.faults.length)).toEqual([]);
});

test("the example cards span two packs and every size", () => {
  const cards = loadCards().map((l) => l.card!);
  expect(new Set(cardFiles().map((f) => f.split("/")[0])).size).toBeGreaterThanOrEqual(2);
  for (const s of ["simple", "medium", "big"]) expect([s, cards.some((c) => c.size === s)]).toEqual([s, true]);
});

test("a sound card has no faults", () => {
  expect(checkCard(sound(), known, "test/bin_raccoon.json")).toEqual([]);
});

test("a card with one player action is refused", () => {
  expect(faults({ player: ["Pay the rent"] }).join()).toContain("two things at least");
});

test("an unknown tone, size or need is named", () => {
  const f = faults({ tone: ["comic", "spicy"] as never, size: "huge" as never, needs: ["walk", "teleport"] as never }).join("\n");
  expect(f).toContain("tone spicy");
  expect(f).toContain("size is one of");
  expect(f).toContain("need teleport");
});

test("an id that differs from its file is refused", () => {
  expect(faults({}, "test/bin_raccoon.json")).toEqual([]);
  expect(faults({}, "other/bin_raccoon.json").join()).toContain("does not match its file");
  expect(faults({}, "content/cast/cards/test/bin_king.json").join()).toContain("test/bin_raccoon.json");
});

test("a racy card that mentions a minor is refused, and a comic one is not", () => {
  const racy = { tone: ["racy", "comic"] as Card["tone"], beats: ["A teen wanders in", "Everyone leaves"] };
  expect(faults(racy).join()).toContain("under age");
  expect(faults({ ...racy, tone: ["comic"] })).toEqual([]);
  expect(faults({ tone: ["racy"], lines: ["She's a 16-year-old, officer."] }).join()).toContain("under age");
  expect(faults({ tone: ["racy"], beats: ["The kid's bike is in the way", "He moves it"] }).join()).toContain("under age");
});

test("a real public figure or brand in a card is refused", () => {
  expect(faults({ pitch: "Elon Musk buys the alley. The king refuses." }).join()).toContain('"elon musk"');
  expect(faults({ lines: ["Rent is due, like at Starbucks."] }).join()).toContain('"starbucks"');
  expect(faults({ lines: ["Trumpets!"] })).toEqual([]);
});

test("unknown fields, items, places and archetypes are named", () => {
  const f = faults({ beat: ["x"], items: ["core:gold_crown"], place: ["moon"] as never, roles: [{ role: "king", who: "cast:emperor" }] }).join("\n");
  for (const s of ["beat is not a card field", "item core:gold_crown", "place moon", "cast:emperor"]) expect(f).toContain(s);
});

test("a pitch of three sentences, too many beats, or a long line is refused", () => {
  expect(faults({ pitch: "One. Two. Three." }).join()).toContain("one or two sentences");
  expect(faults({ pitch: "Mr. Lopez runs the bin. Dr. Kay wants it." })).toEqual([]);
  expect(faults({ beats: ["a", "b", "c", "d", "e", "f", "g"] }).join()).toContain("two to six");
  expect(faults({ lines: ["x".repeat(121)] }).join()).toContain("120 at most");
  expect(faults({ hours: [22, 4] })).toEqual([]);
  expect(faults({ hours: [5, 5] }).join()).toContain("hours");
});

test("dupes finds a planted near copy and leaves different cards alone", () => {
  const a = sound();
  const near: Card = { ...a, id: "test:bin_king_again", pitch: a.pitch.replace("today", "this morning") };
  const other: Card = { ...a, id: "test:pigeon", pitch: "A pigeon runs for mayor.", escalates: "It wins.", beats: ["It struts", "It is elected"] };
  const pairs = cardDupes([a, near, other]);
  expect(pairs.map((p) => [p.a, p.b])).toEqual([["test:bin_raccoon", "test:bin_king_again"]]);
  expect(pairs[0]!.score).toBeGreaterThan(0.8);
});

test("tally counts needs, tones, sizes and places once a card", () => {
  const a = sound();
  const b: Card = { ...a, id: "test:b", tone: ["comic"], size: "big", needs: ["walk", "walk"] as never, place: ["beach"] };
  const t = tallyCards([a, b]);
  expect(t.cards).toBe(2);
  expect(t.needs.get("walk")).toBe(2);
  expect(t.needs.get("give")).toBe(1);
  expect(t.tones.get("comic")).toBe(2);
  expect(t.sizes.get("big")).toBe(1);
  expect(t.places.get("alley")).toBe(1);
  expect([...t.needs.keys()][0]).toBe("walk");
});

test("the digest puts the best ranked first and marks needs not built", () => {
  const a = sound();
  const b: Card = { ...a, id: "test:b", name: "Second" };
  const md = digest([a, b], { "test:b": 9 }, 1);
  expect(md).toContain("## Second");
  expect(md).not.toContain("## The bin king");
  expect(md).toContain("*give*");
});

test("the kit names the vocabulary a writer needs", () => {
  const k = kit();
  for (const s of ["marina", "follow_up", "cast:vendor", "throat_slash", "core:<name>", "pistol", "guard rails", "if_hostile", "new_items", "competent-npc"]) expect(k).toContain(s);
  expect(k).toContain("queen_wyvern_lightning");
  const planned = k.split(/\n(?! )/).filter((line) => line.includes("(planned)")).join(" ").split(/\s+/);
  expect(planned).toContain("follow_up");
  expect(planned).not.toContain("marina");
  expect(planned).not.toContain("follow");
  // A tripwire on the prompt's size: raised from 12,000 on 11-30 for the work and dance emotes and the sports balls.
  expect(k.length).toBeLessThan(12500);
});

test("the kit's format 2 example is sound when held to format 2", () => {
  expect(checkCard(EXAMPLE_2, known, "street/sign_spinner.json", true)).toEqual([]);
});

test("format 2 wants what its people do to a menace, what it is worth, and a want for every role", () => {
  const two = (patch: Record<string, unknown>) => checkCard({ ...EXAMPLE_2, ...patch }, known, undefined, true).join("\n");
  expect(two({ if_hostile: { harassed: "glares", attacked: "runs" } })).toContain("if_hostile is { harassed, attacked, killed");
  expect(two({ worth: [] })).toContain("worth needs 1 at least");
  expect(two({ npc_objectives: [{ role: "spinner", wants: "his job" }] })).toContain("says nothing of what owner wants");
  expect(two({ size: "big" })).toContain("size is one of micro, local, group, spectacle");
  expect(two({ escalates: "it goes wrong" })).toContain("could_go, not escalates");
  expect(two({ mechanisms: ["vibes"] })).toContain("mechanism vibes is not one of");
  expect(two({ new_items: [{ name: "a hat", kind: "hat", why: "x" }] })).toContain("new_items is a list of { name, kind, why }");
  expect(checkCard(sound(), known, undefined, true).join("\n")).toContain("format 2 is wanted");
});

test("the items list joins every card's wish for one item under its name", () => {
  const a = { ...EXAMPLE_2, id: "test:a" } as Card;
  const b = { ...EXAMPLE_2, id: "test:b", new_items: [{ name: "Spinner sign", kind: "prop", why: "a prop to fight over" }, { name: "tour umbrella", kind: "tool", why: "the group follows it" }] } as Card;
  const items = wishedItems([a, b]);
  expect(items[0]!.name).toBe("spinner sign");
  expect(items[0]!.uses.map((u) => u.card)).toEqual(["test:a", "test:b"]);
  expect(items[0]!.kinds.sort()).toEqual(["prop", "weapon"]);
  expect(itemsList([a, b])).toContain("## tour umbrella (tool) · 1 card");
});
