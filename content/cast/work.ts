// People at work at the edge of town: a lumberjack who fells trees and sells the wood, a miner who trades ore, a hunter
// who sells meat and hide and tells what he saw, and a tour guide whose group follows whatever she holds up. What they
// gather is real: it comes from the world's own trees, rocks and game, lies in their bags, and is what they sell
// (an answer marked `stock`). Prices are guesses (planning/workstreams/cast-v2.md, cast2-128).

import type { Archetype, Exchange, Look, ReactionTable, Scene } from "../../shared/cast/catalogue.ts";
import { FOLK_LINES } from "./people.ts";

const DAY: [number, number][] = [[6, 19]];

export const WORK_LOOKS: Look[] = [
  { id: "cast:outdoors", mesh: "core:human", wear: [], population: "core:people_workers", placeholder: true, note: "flannel shirt, work trousers, boots, gloves" },
  { id: "cast:hunter", mesh: "core:human", wear: [], population: "core:people_city", placeholder: true, note: "camouflage jacket, cap, boots, a rifle sling" },
  { id: "cast:guide", mesh: "core:human", wear: [], population: "core:people_workers", placeholder: true, note: "bright polo shirt, lanyard, holding up an umbrella" },
];

export const WORK_ARCHETYPES: Archetype[] = [
  {
    id: "cast:lumberjack", name: "Lumberjack", tier: "extra", species: "core:civilian", looks: ["cast:outdoors"], traits: { calm: [0.5, 1], bold: [0.4, 0.9] },
    items: { "core:hatchet": 1 }, names: "miami", reactions: "cast:folk", talk: "cast:lumber_trade",
    lines: {
      ...FOLK_LINES,
      talk: ["Mind the tree.", "Wood's for sale, if you want it.", "Stand clear, she's coming down."],
      chop: ["Timber!", "One more and she's down.", "Good straight trunk, this one."],
      stack: ["That's a load.", "Stack it high.", "Half a day's work, right there."],
      robbed: ["Who took my stack?", "Somebody walked off with my wood!"],
      handover: ["Here's your load. Mind your back.", "Ten good lengths. Tell the yard I said hi."],
    },
    wants: ["a bigger saw", "a truck of my own"], struggles: ["sore shoulders", "raptors in the trees"], hopes: ["a sawmill by the river"],
  },
  {
    id: "cast:miner", name: "Miner", tier: "extra", species: "core:civilian", looks: ["cast:outdoors"], traits: { calm: [0.4, 0.9], social: [0.2, 0.6] },
    items: { "core:pick": 1 }, names: "miami", reactions: "cast:folk", talk: "cast:ore_trade",
    lines: {
      ...FOLK_LINES,
      talk: ["Dusty work.", "Got ore, if you're buying.", "Watch your feet, loose rock."],
      ore: ["There's metal in this one.", "Look at that seam.", "Good rock."],
      no_tool: ["No pick, no work.", "Where's my pick gone?"],
    },
    wants: ["a metal pick", "a claim of my own"], struggles: ["a bad back", "the heat in the quarry"], hopes: ["to strike it rich"],
  },
  {
    id: "cast:hunter", name: "Hunter", tier: "featured", species: "core:civilian", temper: "defends", looks: ["cast:hunter"], traits: { calm: [0.6, 1], bold: [0.6, 1], social: [0.2, 0.6] },
    items: { "core:rifle": 1, "core:round_rifle": 12, "core:hatchet": 1 }, aim: 0.85, names: "miami", reactions: "cast:hunter", talk: "cast:hunter_trade",
    lines: {
      ...FOLK_LINES,
      talk: ["Quiet. You'll scare the game.", "Meat and hide, fresh today.", "Keep your voice down out here."],
      spotted: ["Something big came through here last night.", "Tracks by the water. Big ones. Stay off that path.", "Raptor sign, two of them at least. Watch the treeline."],
      turned: ["It's coming for me!", "Easy, easy... back!", "Wrong one to shoot!"],
      warn: ["Back off. I'm armed.", "Don't try it."],
    },
    wants: ["a better rifle", "a cold room for the meat"], struggles: ["the big ones", "poachers"], hopes: ["to guide hunts one day"],
  },
  {
    id: "cast:guide", name: "Tour guide", tier: "featured", species: "core:civilian", looks: ["cast:guide"], traits: { social: [0.7, 1], calm: [0.3, 0.8] },
    items: { "core:torch": 1 }, names: "miami", reactions: "cast:folk", talk: "cast:folk_talk",
    lines: { ...FOLK_LINES, talk: ["Tour leaves every hour! Follow the umbrella!", "Stay with the group, please!"] },
    wants: ["a group that listens", "good tips"], struggles: ["losing people", "the heat"], hopes: ["a tour company of my own"],
  },
];

export const WORK_REACTIONS: ReactionTable[] = [
  {
    id: "cast:hunter",
    rows: [
      { on: "attacked", do: "fight", line: "warn" },
      // Shots are nothing new to him; a fight he keeps clear of; a beast he faces.
      { on: "gunshot", do: "glance" },
      { on: "fight", do: "watch" },
      { on: "danger", do: "fight" },
      { on: "talk", do: "say", line: "talk" },
      { on: "wave", do: "glance" },
      { on: "stare", do: "say", line: "talk", chance: 0.5 },
      { on: "stare", do: "glance" },
      { on: "near", do: "glance" },
      { on: "bumped", do: "say", line: "angry" },
    ],
  },
];

export const WORK_EXCHANGES: Record<string, Exchange> = {
  "cast:lumber_trade": {
    start: "hello",
    lines: { hello: ["Need wood? I've got wood.", "Cut fresh. What do you need?"], more: ["There you go. More?", "Good lengths, those. Anything else?"] },
    nodes: {
      hello: {
        line: "hello",
        options: [
          { label: "Ten wood. (6 berries)", cost: { "core:berry": 6 }, gives: { "core:wood": 10 }, stock: true, to: "more" },
          { label: "Some thatch. (3 berries)", cost: { "core:berry": 3 }, gives: { "core:thatch": 10 }, stock: true, to: "more" },
          { label: "Just watching." },
        ],
      },
      more: {
        line: "more",
        options: [
          { label: "Ten more wood. (6 berries)", cost: { "core:berry": 6 }, gives: { "core:wood": 10 }, stock: true, to: "more" },
          { label: "That's all." },
        ],
      },
    },
  },
  "cast:ore_trade": {
    start: "hello",
    lines: { hello: ["Ore's what I've got. What've you got?", "Metal ore, fresh out of the rock."], more: ["Pleasure. More?", "Done. Anything else?"] },
    nodes: {
      hello: {
        line: "hello",
        options: [
          { label: "Five ore. (10 berries)", cost: { "core:berry": 10 }, gives: { "core:ore": 5 }, stock: true, to: "more" },
          { label: "Six ore for two cooked meat.", cost: { "core:meat_cooked": 2 }, gives: { "core:ore": 6 }, stock: true, to: "more" },
          { label: "Twenty stone. (4 berries)", cost: { "core:berry": 4 }, gives: { "core:stone": 20 }, stock: true, to: "more" },
          { label: "Not today." },
        ],
      },
      more: {
        line: "more",
        options: [
          { label: "Five more ore. (10 berries)", cost: { "core:berry": 10 }, gives: { "core:ore": 5 }, stock: true, to: "more" },
          { label: "That's all." },
        ],
      },
    },
  },
  "cast:hunter_trade": {
    start: "hello",
    lines: {
      hello: ["Meat and hide. Fresh.", "What're you after?"],
      more: ["There. Anything else?", "Cook it soon. More?"],
      seen: ["Big tracks by the water. I marked it for you.", "Saw something that way you don't want to meet. It's on your map."],
    },
    nodes: {
      hello: {
        line: "hello",
        options: [
          { label: "Five raw meat. (10 berries)", cost: { "core:berry": 10 }, gives: { "core:meat": 5 }, stock: true, to: "more" },
          { label: "Four hide. (8 berries)", cost: { "core:berry": 8 }, gives: { "core:hide": 4 }, stock: true, to: "more" },
          { label: "Seen anything out there?", then: [{ do: "pin", label: "{where}: hunter's warning", at: "wild" }], to: "seen" },
          { label: "Never mind." },
        ],
      },
      more: { line: "more", options: [{ label: "Five more meat. (10 berries)", cost: { "core:berry": 10 }, gives: { "core:meat": 5 }, stock: true, to: "more" }, { label: "That's all." }] },
      seen: { line: "seen", options: [{ label: "Thanks for the warning." }] },
    },
  },
};

const PARK: Scene["place"] = { tags: ["park"] };

export const WORK_SCENES: Scene[] = [
  {
    id: "cast:felling", name: "Felling a tree", about: "A lumberjack fells a tree near the edge of town, stacks the wood, fells another, picks the stack up and sells what he has to anyone who asks before he goes. Take his stack while he works and he finds it gone.",
    roles: [{ role: "cutter", archetypes: ["cast:lumberjack"], count: [1, 1] }], place: PARK,
    script: {
      cutter: [
        { do: "goto", to: "place" }, { do: "harvest", material: "wood" }, { do: "say", line: "chop" }, { do: "drop", item: "core:wood" },
        { do: "say", line: "stack" }, { do: "harvest", material: "wood" }, { do: "pick_up", item: "core:wood", r: 15 }, { do: "wait", s: [25, 45] }, { do: "leave" },
      ],
    },
    tags: ["calm", "busy"], needs: ["walk", "speech", "harvest", "carry"], weight: 2, cooldown: 600, most: 420, hours: DAY,
  },
  {
    id: "cast:wood_order", name: "A load of wood", about: "A yard hand comes for a load of wood: the lumberjack fells a tree, hands ten lengths over, and the hand carries them off.",
    roles: [{ role: "cutter", archetypes: ["cast:lumberjack"], count: [1, 1] }, { role: "hand", archetypes: ["cast:worker"], count: [1, 1] }], place: PARK,
    script: {
      cutter: [
        { do: "goto", to: "place" }, { do: "harvest", material: "wood" }, { do: "sync", name: "load" }, { do: "say", line: "handover" },
        { do: "carry", item: "core:wood", n: 10, to: { role: "hand" }, hand: "hand" }, { do: "wait", s: [10, 25] }, { do: "leave" },
      ],
      hand: [
        { do: "goto", to: "slot" }, { do: "face", to: { role: "cutter" } }, { do: "wait", s: [5, 10] }, { do: "sync", name: "load" },
        { do: "wait", s: [4, 6] }, { do: "emote", emote: "thumbs_up" }, { do: "leave" },
      ],
    },
    tags: ["calm", "social"], needs: ["walk", "speech", "emote", "harvest", "carry"], weight: 0.7, cooldown: 900, most: 420, hours: DAY,
  },
  {
    id: "cast:quarry", name: "At the rocks", about: "A miner works the rocks for ore with a pick, then stone, and trades what he dug to anyone who asks.",
    roles: [{ role: "miner", archetypes: ["cast:miner"], count: [1, 1] }], place: PARK,
    script: {
      miner: [
        { do: "goto", to: "place" }, { do: "mine", material: "metal", n: 15 }, { do: "say", line: "ore" }, { do: "mine", material: "stone", n: 10 },
        { do: "wait", s: [25, 45] }, { do: "leave" },
      ],
    },
    tags: ["calm", "busy"], needs: ["walk", "speech", "harvest"], weight: 1.5, cooldown: 600, most: 420, hours: DAY,
  },
  {
    id: "cast:hunting", name: "A hunter's round", about: "A hunter with a long rifle stalks game near the edge of town, brings one down, butchers it and sells the meat and hide. He tells anyone who asks what he saw out there. A beast he only wounds may turn on him.",
    roles: [{ role: "hunter", archetypes: ["cast:hunter"], count: [1, 1] }], place: PARK,
    script: {
      hunter: [
        { do: "goto", to: "place" }, { do: "hold", item: "core:rifle" }, { do: "hunt", r: 90 }, { do: "hold", item: "core:hatchet" }, { do: "butcher" },
        { do: "say", line: "spotted" }, { do: "wait", s: [25, 45] }, { do: "leave" },
      ],
    },
    tags: ["tense", "calm"], needs: ["walk", "speech", "weapon", "hunt"], weight: 1.5, cooldown: 900, most: 420, hours: DAY,
  },
];
