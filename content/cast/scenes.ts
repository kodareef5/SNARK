// Cast's scenes and reaction tables: what the city's people do, and how they answer a player, as data. A scene's roles
// are cast from people the engine keeps (or new extras); each role plays its script, which ends by leaving toward where
// no player is. Choices are what the planner (or the rules, at random) decides; a step with `when` plays only for its
// choice. A few of each kind, enough to run; the rest is for the teams filling the catalogue.

import type { ReactionTable, Scene } from "../../shared/cast/catalogue.ts";

const FOLK = ["cast:pedestrian", "cast:worker", "cast:tourist"];
const BEACH = ["cast:beachgoer", "cast:tourist", "cast:jogger"];
const PISTOL = "core:pistol";

export const SCENES: Scene[] = [
  {
    id: "cast:errand_walk", name: "Errand", about: "Someone on an errand: walks to a shop or a corner, waits or checks a phone, and goes on.",
    roles: [{ role: "walker", archetypes: FOLK, count: [1, 1] }], place: { tags: ["storefront", "corner", "sidewalk"] },
    script: {
      walker: [
        { do: "goto", to: "place" },
        { do: "emote", emote: "phone", s: [4, 10], when: { errand: "call" } },
        { do: "emote", emote: "check_wrist", when: { errand: "late" } },
        { do: "wait", s: [3, 8], when: { errand: "browse" } },
        { do: "leave" },
      ],
    },
    choices: { errand: ["browse", "call", "late"] }, tags: ["calm"], needs: ["walk"], weight: 6, cooldown: 60, most: 300,
  },
  {
    id: "cast:meet_friend", name: "Meeting a friend", about: "Two people meet on a corner, greet each other, talk a while, and walk off together or apart.",
    roles: [{ role: "a", archetypes: FOLK, count: [1, 1] }, { role: "b", archetypes: FOLK, count: [1, 1] }], place: { tags: ["corner", "plaza", "park"] },
    script: {
      a: [
        { do: "goto", to: "place" }, { do: "sync", name: "met" }, { do: "say", line: "greet" }, { do: "emote", emote: "wave" },
        { do: "emote", emote: "talk", s: [10, 30] }, { do: "emote", emote: "laugh", when: { mood: "friendly" } },
        { do: "emote", emote: "cross_arms", s: [4, 8], when: { mood: "awkward" } }, { do: "leave", pace: "stroll" },
      ],
      b: [
        { do: "goto", to: "place" }, { do: "sync", name: "met" }, { do: "face", to: { role: "a" } }, { do: "emote", emote: "wave" },
        { do: "emote", emote: "talk", s: [10, 30] }, { do: "emote", emote: "shrug", when: { mood: "awkward" } }, { do: "leave", pace: "stroll" },
      ],
    },
    choices: { mood: ["friendly", "awkward"] }, tags: ["social", "calm"], needs: ["walk", "emote", "speech"], weight: 4, cooldown: 120, most: 360,
  },
  {
    id: "cast:search_spot", name: "Looking for something", about: "Someone hunts about a spot for something they lost, and finds it or gives up.",
    roles: [{ role: "seeker", archetypes: ["cast:pedestrian", "cast:tourist"], count: [1, 1] }], place: { tags: ["park", "plaza", "sidewalk", "beach"] },
    script: {
      seeker: [
        { do: "goto", to: "place" }, { do: "emote", emote: "think" }, { do: "say", line: "search" }, { do: "goto", to: "slot" },
        { do: "emote", emote: "kneel", s: [3, 6] }, { do: "goto", to: "slot" },
        { do: "say", line: "found", when: { ending: "found" } }, { do: "emote", emote: "cheer", when: { ending: "found" } },
        { do: "emote", emote: "shrug", when: { ending: "gave_up" } }, { do: "leave" },
      ],
    },
    choices: { ending: ["found", "gave_up"] }, tags: ["calm"], needs: ["walk", "emote", "speech"], weight: 2, cooldown: 300, most: 300,
  },
  {
    id: "cast:couple_stroll", name: "A stroll", about: "A couple strolls by, stops to talk or laugh, and strolls on.",
    roles: [{ role: "a", archetypes: [...FOLK, "cast:beachgoer"], count: [1, 1] }, { role: "b", archetypes: [...FOLK, "cast:beachgoer"], count: [1, 1] }],
    place: { tags: ["beach", "park", "plaza"] },
    script: {
      a: [{ do: "goto", to: "place", pace: "stroll" }, { do: "sync", name: "stop" }, { do: "emote", emote: "talk", s: [6, 16] }, { do: "emote", emote: "laugh" }, { do: "leave", pace: "stroll" }],
      b: [{ do: "goto", to: { role: "a" }, pace: "stroll" }, { do: "sync", name: "stop" }, { do: "face", to: { role: "a" } }, { do: "emote", emote: "talk", s: [6, 16] }, { do: "leave", pace: "stroll" }],
    },
    tags: ["calm", "social"], needs: ["walk", "emote"], weight: 3, cooldown: 120, most: 300,
  },
  {
    id: "cast:group_hangout", name: "Hanging out", about: "A few friends gather at a spot to chat or dance, then drift off.",
    roles: [{ role: "friends", archetypes: ["cast:pedestrian", "cast:worker", "cast:beachgoer"], count: [3, 5] }], place: { tags: ["plaza", "park", "corner", "beach"] },
    script: {
      friends: [
        { do: "goto", to: "slot" }, { do: "sync", name: "gathered" }, { do: "face", to: "place" },
        { do: "emote", emote: "talk", s: [20, 60], when: { vibe: "chatty" } }, { do: "emote", emote: "laugh", when: { vibe: "chatty" } },
        { do: "emote", emote: "groove", s: [20, 40], when: { vibe: "dancing" } }, { do: "leave", pace: "stroll" },
      ],
    },
    choices: { vibe: ["chatty", "dancing"] }, tags: ["social"], needs: ["walk", "emote"], weight: 2, cooldown: 300, most: 420,
  },
  {
    id: "cast:jog_by", name: "A jogger", about: "A jogger runs past, maybe nods at whoever is about.",
    roles: [{ role: "runner", archetypes: ["cast:jogger"], count: [1, 1] }], place: { tags: ["sidewalk", "beach", "park"] },
    script: { runner: [{ do: "goto", to: "place", pace: "run" }, { do: "emote", emote: "nod" }, { do: "leave", pace: "run" }] },
    tags: ["calm"], needs: ["walk"], weight: 4, cooldown: 60, most: 180,
  },
  {
    id: "cast:cop_beat", name: "Police patrol", about: "Officers walk a beat: stop at a corner, look about, have a word, and move on.",
    roles: [{ role: "cops", archetypes: ["cast:cop"], count: [1, 2] }], place: { tags: ["beat", "corner", "sidewalk", "plaza"] },
    script: {
      cops: [
        { do: "goto", to: "place" }, { do: "emote", emote: "hands_on_hips", s: [3, 6] }, { do: "face", to: "player" }, { do: "say", line: "patrol" },
        { do: "goto", to: { spot: "beat" } }, { do: "emote", emote: "watching_you", when: { mood: "suspicious" } }, { do: "leave" },
      ],
    },
    choices: { mood: ["routine", "suspicious"] }, tags: ["calm", "busy"], needs: ["walk", "speech"], weight: 2, cooldown: 400, most: 480,
  },
  {
    id: "cast:gang_standoff", name: "Gang standoff", about: "Two from each of two gangs meet on a corner, draw pistols and trade words; someone backs down, shots fly, or they turn on whoever is watching.",
    roles: [{ role: "red", archetypes: ["cast:gang_red"], count: [2, 2] }, { role: "teal", archetypes: ["cast:gang_teal"], count: [2, 2] }],
    place: { tags: ["corner", "parking", "quiet"] },
    script: {
      red: [
        { do: "goto", to: "place", pace: "walk" }, { do: "face", to: { role: "teal" } }, { do: "hold", item: PISTOL }, { do: "say", line: "warn" }, { do: "sync", name: "drawn" },
        { do: "wait", s: [3, 7] }, { do: "say", line: "taunt" },
        { do: "emote", emote: "throat_slash", when: { ending: "back_down" } },
        { do: "attack", target: { role: "teal" }, when: { ending: "shoot_out" } },
        { do: "attack", target: "player", when: { ending: "turn_on_player" } },
        { do: "leave", pace: "run" },
      ],
      teal: [
        { do: "goto", to: "place", pace: "walk" }, { do: "face", to: { role: "red" } }, { do: "hold", item: PISTOL }, { do: "say", line: "warn" }, { do: "sync", name: "drawn" },
        { do: "wait", s: [3, 7] },
        { do: "emote", emote: "head_shake", when: { ending: "back_down" } },
        { do: "attack", target: { role: "red" }, when: { ending: "shoot_out" } },
        { do: "attack", target: "player", when: { ending: "turn_on_player" } },
        { do: "leave", pace: "run" },
      ],
    },
    choices: { ending: ["back_down", "shoot_out", "turn_on_player"] }, tags: ["tense", "hostile"], needs: ["walk", "weapon", "speech"], weight: 1, cooldown: 1200, most: 240, hostile: true,
  },
  {
    id: "cast:cart_queue", name: "Food cart", about: "A vendor sets up a cart and a line forms; each is served, eats a bite and goes.",
    roles: [{ role: "vendor", archetypes: ["cast:vendor"], count: [1, 1] }, { role: "customers", archetypes: [...FOLK, "cast:beachgoer"], count: [3, 8] }],
    place: { tags: ["cart", "queue", "plaza", "beach"] },
    script: {
      vendor: [{ do: "goto", to: "place" }, { do: "say", line: "sell" }, { do: "serve", s: [90, 180] }, { do: "leave" }],
      customers: [{ do: "goto", to: "place" }, { do: "queue" }, { do: "say", line: "buy" }, { do: "emote", emote: "eat", s: [3, 6] }, { do: "leave", pace: "stroll" }],
    },
    tags: ["calm", "busy", "social"], needs: ["walk", "queue", "speech"], weight: 2, cooldown: 600, most: 420,
  },
  {
    id: "cast:beach_crowd", name: "Beach crowd", about: "The beach fills: each finds a patch and does their own thing (sun, a chat, a dance, a workout, a phone, a think), a few times over, and drifts home as it ends. A party vibe gets everyone moving now and then.",
    roles: [{ role: "beachgoers", archetypes: BEACH, count: [20, 200] }], place: { tags: ["beach"] },
    script: {
      beachgoers: [
        { do: "goto", to: "slot", pace: "stroll" },
        { do: "emote", emote: "lie_back", s: [40, 140], when: { doing: "sun" } },
        { do: "emote", emote: "sit_cross", s: [10, 30], when: { doing: "chat" } }, { do: "say", line: "talk", when: { doing: "chat" } },
        { do: "emote", emote: "talk", s: [10, 30], when: { doing: "chat" } }, { do: "emote", emote: "laugh", when: { doing: "chat" } },
        { do: "emote", emote: "groove", s: [20, 50], when: { doing: "dance" } }, { do: "emote", emote: "disco", s: [6, 12], when: { doing: "dance" } },
        { do: "emote", emote: "jumping_jacks", s: [8, 16], when: { doing: "workout" } }, { do: "emote", emote: "pushups", s: [8, 14], when: { doing: "workout" } },
        { do: "emote", emote: "phone", s: [15, 45], when: { doing: "phone" } }, { do: "emote", emote: "point", when: { doing: "phone" } },
        { do: "emote", emote: "meditate", s: [30, 90], when: { doing: "think" } },
        { do: "emote", emote: "groove", s: [15, 40], when: { vibe: "party" } }, { do: "emote", emote: "cheer", when: { vibe: "party" } },
        { do: "wait", s: [4, 16] },
        { do: "again", from: 1, times: [1, 3] },
        { do: "emote", emote: "yawn" },
        { do: "leave", pace: "stroll" },
      ],
    },
    choices: { vibe: ["lazy", "party"], doing: ["sun", "chat", "dance", "workout", "phone", "think"] },
    each: {
      doing: [
        { option: "sun", w: 4 }, { option: "chat", w: 3, if: { social: 0.45 } }, { option: "dance", w: 2, if: { playful: 0.6 } },
        { option: "workout", w: 1, if: { bold: 0.55 } }, { option: "phone", w: 2 }, { option: "think", w: 1, if: { calm: 0.7 } },
      ],
    },
    tags: ["crowd", "calm"], needs: ["walk", "emote", "speech"], weight: 1, hours: [[9, 19]], cooldown: 1800, most: 900, idle: true,
  },
  {
    id: "cast:street_crowd", name: "People about", about: "Passers-by about a stretch of street: on a phone, chatting, waiting for someone, looking in a window; at night some dance and laugh. Each does a few things and moves on.",
    roles: [{ role: "people", archetypes: FOLK, count: [4, 40] }], place: { tags: ["sidewalk", "storefront", "corner", "plaza"] },
    script: {
      people: [
        { do: "goto", to: "slot", pace: "stroll" },
        { do: "emote", emote: "phone", s: [15, 45], when: { doing: "phone" } },
        { do: "emote", emote: "talk", s: [10, 30], when: { doing: "chat" } }, { do: "emote", emote: "laugh", when: { doing: "chat" } },
        { do: "emote", emote: "check_wrist", when: { doing: "wait" } }, { do: "emote", emote: "cross_arms", s: [10, 25], when: { doing: "wait" } },
        { do: "emote", emote: "point", when: { doing: "browse" } }, { do: "emote", emote: "think", when: { doing: "browse" } }, { do: "wait", s: [6, 14], when: { doing: "browse" } },
        { do: "emote", emote: "point", when: { vibe: "shopping" } },
        { do: "emote", emote: "groove", s: [15, 40], when: { vibe: "night" } }, { do: "emote", emote: "laugh", when: { vibe: "night" } },
        { do: "wait", s: [4, 12] },
        { do: "again", from: 1, times: [2, 5] },
        { do: "leave", pace: "stroll" },
      ],
    },
    choices: { vibe: ["day", "night", "shopping"], doing: ["phone", "chat", "wait", "browse"] },
    each: { doing: [{ option: "phone", w: 3 }, { option: "chat", w: 3, if: { social: 0.45 } }, { option: "wait", w: 2 }, { option: "browse", w: 2 }] },
    tags: ["crowd", "calm", "social"], needs: ["walk", "emote"], weight: 1, cooldown: 120, most: 600, idle: true,
  },
  // What a person does between things: someone walking on from a scene joins the idlers at a spot near, or starts them.
  {
    id: "cast:loiter", name: "Passing time", about: "People with nowhere to be just now: one sits on a bench, one leans on a wall with a phone, one waits for someone and checks the time, one watches the street. Others join, and each goes on to the next thing.",
    roles: [{ role: "idlers", archetypes: [...FOLK, "cast:beachgoer", "cast:jogger"], count: [1, 6] }],
    place: { tags: ["bench", "corner", "storefront", "sidewalk", "plaza", "park", "beach"] },
    script: {
      idlers: [
        { do: "goto", to: "slot", pace: "stroll" },
        { do: "emote", emote: "sit", s: [30, 90], when: { doing: "sit" } },
        { do: "emote", emote: "phone", s: [20, 60], when: { doing: "phone" } },
        { do: "emote", emote: "check_wrist", when: { doing: "wait" } }, { do: "emote", emote: "cross_arms", s: [15, 40], when: { doing: "wait" } },
        { do: "emote", emote: "fold_arms", s: [20, 50], when: { doing: "lean" } },
        { do: "emote", emote: "stretch", when: { doing: "watch" } }, { do: "face", to: "player", when: { doing: "watch" } }, { do: "wait", s: [10, 25], when: { doing: "watch" } },
        { do: "wait", s: [4, 12] },
        { do: "again", from: 1, times: [1, 3] },
        { do: "leave", pace: "stroll" },
      ],
    },
    choices: { doing: ["sit", "phone", "wait", "lean", "watch"] },
    each: { doing: [{ option: "sit", w: 3 }, { option: "phone", w: 3 }, { option: "wait", w: 2, if: { social: 0.4 } }, { option: "lean", w: 2 }, { option: "watch", w: 1, if: { calm: 0.5 } }] },
    tags: ["calm"], needs: ["walk", "emote"], weight: 1, cooldown: 0, most: 900, idle: true,
  },
  {
    id: "cast:flash_mob", name: "Flash mob", about: "Strangers drift into a plaza, then all at once break into the same dance, cheer, and scatter.",
    roles: [{ role: "dancers", archetypes: ["cast:pedestrian", "cast:tourist", "cast:beachgoer", "cast:worker"], count: [8, 24] }], place: { tags: ["plaza", "beach", "landmark"] },
    script: {
      dancers: [
        { do: "goto", to: "slot" }, { do: "emote", emote: "phone", s: [2, 6] }, { do: "sync", name: "start" },
        { do: "emote", emote: "disco", s: [12, 12] }, { do: "emote", emote: "raise_roof", s: [6, 6] }, { do: "sync", name: "end" },
        { do: "emote", emote: "cheer" }, { do: "leave", pace: "run" },
      ],
    },
    tags: ["crowd", "comic", "social"], needs: ["walk", "emote"], weight: 0.5, cooldown: 3600, most: 300,
  },
  {
    id: "cast:drive_to_meet", name: "Picking someone up", about: "A car pulls up, its driver greets a friend waiting at the curb, and they drive off.",
    roles: [{ role: "driver", archetypes: ["cast:pedestrian", "cast:worker"], count: [1, 1] }, { role: "friend", archetypes: FOLK, count: [1, 1] }],
    place: { tags: ["parking", "road"] },
    script: {
      driver: [{ do: "drive", to: "place", stay: true }, { do: "sync", name: "met" }, { do: "say", line: "greet" }, { do: "sync", name: "in" }, { do: "leave", pace: "drive" }],
      friend: [{ do: "goto", to: "place" }, { do: "emote", emote: "check_wrist" }, { do: "sync", name: "met" }, { do: "emote", emote: "wave" }, { do: "ride", with: "driver" }, { do: "sync", name: "in" }, { do: "leave", pace: "drive" }],
    },
    tags: ["calm", "vehicle"], needs: ["walk", "drive", "speech"], weight: 2, cooldown: 300, most: 360, vehicles: ["core:compact", "core:fastback", "core:taxi"],
  },
  {
    id: "cast:fender_bender", name: "Fender bender", about: "Two cars meet at a junction a little too closely; the drivers get out, argue or apologise, and drive off.",
    roles: [{ role: "a", archetypes: FOLK, count: [1, 1] }, { role: "b", archetypes: FOLK, count: [1, 1] }], place: { tags: ["road"] },
    script: {
      a: [{ do: "drive", to: "place" }, { do: "sync", name: "bump" }, { do: "say", line: "angry" }, { do: "emote", emote: "point" }, { do: "emote", emote: "facepalm", when: { mood: "argue" } }, { do: "wait", s: [4, 10] }, { do: "leave", pace: "drive" }],
      b: [{ do: "drive", to: "place" }, { do: "sync", name: "bump" }, { do: "say", line: "apology", when: { mood: "sorry" } }, { do: "say", line: "angry", when: { mood: "argue" } }, { do: "emote", emote: "shrug" }, { do: "wait", s: [4, 10] }, { do: "leave", pace: "drive" }],
    },
    choices: { mood: ["sorry", "argue"] }, tags: ["comic", "vehicle"], needs: ["drive", "speech", "emote"], weight: 1.5, cooldown: 600, most: 240, vehicles: ["core:compact", "core:fastback", "core:panel_van"],
  },
  {
    id: "cast:police_response", name: "Police response", about: "After shots, a blast, a death or a call, two patrol cars come fast to the scene; the officers get out, clear the area, go after whoever started it if they are still about, look round and drive off. Started by trouble, never by chance.",
    roles: [{ role: "cops", archetypes: ["cast:cop"], count: [2, 2] }], place: { tags: ["corner", "sidewalk", "plaza", "road", "parking", "beach", "park"] },
    script: {
      cops: [
        { do: "drive", to: "place", fast: true }, { do: "say", line: "clear" },
        { do: "hold", item: PISTOL, when: { mood: "pursue" } }, { do: "attack", target: "culprit", when: { mood: "pursue" } },
        { do: "emote", emote: "watching_you", s: [4, 8] }, { do: "face", to: "player" }, { do: "say", line: "patrol" }, { do: "wait", s: [8, 16] }, { do: "leave", pace: "drive" },
      ],
    },
    choices: { mood: ["secure", "pursue"] }, tags: ["tense", "busy", "vehicle"], needs: ["walk", "speech", "drive"], weight: 0, cooldown: 120, most: 300,
    vehicles: ["core:patrol_sedan", "core:patrol_jeep"],
  },
  {
    id: "cast:drive_by", name: "Drive-by", about: "A gang car picks up its shooter out of sight, rolls up on a rival corner or a player, and the passenger opens fire from the window; then they drive off.",
    roles: [{ role: "driver", archetypes: ["cast:gang_red", "cast:gang_teal"], count: [1, 1] }, { role: "shooter", archetypes: ["cast:gang_red", "cast:gang_teal"], count: [1, 1] }],
    place: { tags: ["road", "quiet"] },
    script: {
      driver: [{ do: "drive", to: { role: "shooter" }, stay: true }, { do: "sync", name: "in" }, { do: "drive", to: "place", stay: true }, { do: "sync", name: "pass" }, { do: "leave", pace: "drive" }],
      shooter: [
        { do: "hold", item: PISTOL }, { do: "ride", with: "driver" }, { do: "sync", name: "in" },
        { do: "shoot", target: "player", s: [3, 5], when: { target: "player" } }, { do: "shoot", target: "place", s: [3, 5], wide: true, when: { target: "rival" } },
        { do: "sync", name: "pass" }, { do: "leave", pace: "drive" },
      ],
    },
    choices: { target: ["rival", "player"] }, tags: ["hostile", "vehicle", "tense"], needs: ["drive", "weapon", "shoot"], weight: 0.3, cooldown: 2400, most: 150, hostile: true, vehicles: ["core:muscle_car", "core:berlinetta"],
  },
  {
    id: "cast:lost_family", name: "Lost tourists", about: "Tourists on the wrong side of town, map in hand, asking anyone the way. Waits on children's bodies and a gang reaction.",
    roles: [{ role: "family", archetypes: ["cast:tourist"], count: [2, 3] }], place: { tags: ["quiet", "corner"] },
    script: { family: [{ do: "goto", to: "place" }, { do: "emote", emote: "think" }, { do: "say", line: "lost" }, { do: "face", to: "player" }, { do: "wait", s: [10, 20] }, { do: "leave" }] },
    tags: ["sad", "social"], needs: ["walk", "speech"], weight: 1, cooldown: 900, most: 300, placeholder: true,
  },
  {
    id: "cast:gang_chase", name: "Gang chase", about: "One gang member runs past with two rivals after him; they stop to fire, shots flying wide, run on, and give up as he gets away.",
    roles: [{ role: "runner", archetypes: ["cast:gang_teal"], count: [1, 1] }, { role: "chasers", archetypes: ["cast:gang_red"], count: [2, 2] }],
    place: { tags: ["sidewalk", "road"] },
    script: {
      runner: [{ do: "goto", to: "place", pace: "run" }, { do: "leave", pace: "run" }],
      chasers: [{ do: "hold", item: PISTOL }, { do: "shoot", target: { role: "runner" }, s: [5, 9], wide: true }, { do: "leave", pace: "run" }],
    },
    tags: ["tense", "hostile"], needs: ["walk", "weapon", "shoot"], weight: 0.3, cooldown: 1800, most: 120, hostile: true,
  },
  // Played when someone calls for help (the call_friend answer), never by chance: the player is its culprit.
  {
    id: "cast:friend_comes", name: "A friend comes", about: "Someone a player bothered calls a friend, who hurries over, stands between them and the player, has words, and walks off with them. Played by a call, never by chance.",
    roles: [{ role: "friend", archetypes: FOLK, count: [1, 1] }], place: { tags: ["sidewalk", "corner", "plaza", "park", "beach"] },
    script: {
      friend: [
        { do: "goto", to: "culprit", pace: "run" }, { do: "face", to: "culprit" }, { do: "say", line: "friend" }, { do: "emote", emote: "point" },
        { do: "emote", emote: "cross_arms", s: [4, 8] }, { do: "leave", pace: "walk" },
      ],
    },
    tags: ["tense", "social"], needs: ["walk", "emote", "speech"], weight: 0, cooldown: 0, most: 180,
  },
  backup("red", "cast:gang_red"),
  backup("teal", "cast:gang_teal"),
  crew("red", "cast:gang_red"),
  crew("teal", "cast:gang_teal"),
];

/** A crew's people passing time on a corner: others of the crew join, a rival crew's do not, and police watch. */
function crew(name: string, gang: string): Scene {
  return {
    id: `cast:crew_${name}`, name: `On the corner (${name})`, about: "A few of a crew hang on their corner: lean on a wall, watch the street, talk low, look hard at anyone of the other crew who walks by.",
    roles: [{ role: "crew", archetypes: [gang], count: [1, 3] }], place: { tags: ["corner", "storefront", "sidewalk", "parking"] },
    script: {
      crew: [
        { do: "goto", to: "slot", pace: "walk" }, { do: "emote", emote: "fold_arms", s: [20, 50] }, { do: "face", to: "player" },
        { do: "emote", emote: "talk", s: [8, 20] }, { do: "wait", s: [5, 15] }, { do: "again", from: 1, times: [1, 3] }, { do: "leave", pace: "walk" },
      ],
    },
    tags: ["calm", "social"], needs: ["walk", "emote"], weight: 0.3, cooldown: 0, most: 900, idle: true,
  };
}

/** Two of a gang come when one of theirs calls: they square up to the player, warn it, and at hostility 2 may go for it. */
function backup(name: string, gang: string): Scene {
  return {
    id: `cast:backup_${name}`, name: `Backup (${name})`, about: "A gang member a player bothered calls two of the crew, who walk up on the player with pistols out, warn it off, and go for it if it stays and the server allows. Played by a call, never by chance.",
    roles: [{ role: "crew", archetypes: [gang], count: [2, 2] }], place: { tags: ["corner", "sidewalk", "parking", "road", "plaza"] },
    script: {
      crew: [
        { do: "goto", to: "culprit", pace: "run" }, { do: "hold", item: PISTOL }, { do: "face", to: "culprit" }, { do: "say", line: "warn" }, { do: "wait", s: [4, 8] },
        { do: "attack", target: "culprit", when: { ending: "fight" } }, { do: "emote", emote: "throat_slash", when: { ending: "warn" } }, { do: "leave", pace: "walk" },
      ],
    },
    choices: { ending: ["warn", "fight"] }, tags: ["tense", "hostile"], needs: ["walk", "weapon", "speech"], weight: 0, cooldown: 0, most: 150, hostile: true,
  };
}

export const REACTIONS: ReactionTable[] = [
  {
    id: "cast:folk",
    rows: [
      // A player known here as a menace: people step aside sooner and keep their eyes down, and pay it off sooner.
      { on: "near", menace: 2, do: "step_aside", line: "wary", chance: 0.5 },
      { on: "near", menace: 2, do: "step_aside" },
      { on: "stare", menace: 2, do: "step_aside", line: "wary" },
      { on: "harassed", menace: 5, do: "bargain", line: "bargain", chance: 0.5 },
      { on: "harassed", menace: 5, do: "beg", line: "beg" },
      // Struck: most run; the timid give up what they carry or play dead, the boldest stand up to it, the sociable call a friend.
      { on: "attacked", if: { bold: -0.3 }, do: "surrender", line: "surrender", chance: 0.4 },
      { on: "attacked", if: { calm: -0.3 }, do: "play_dead", chance: 0.3 },
      { on: "attacked", if: { bold: 0.8 }, do: "fight_well", line: "angry", chance: 0.4 },
      { on: "attacked", if: { social: 0.75 }, do: "call_friend", line: "call", chance: 0.3 },
      { on: "attacked", do: "flee", line: "attacked" },
      // Harassed: a crowd answers each by its leanings. The bold film it or square up, the sociable call someone, the
      // steady run to an officer, the timid beg or pay it to go, the jumpy run.
      { on: "harassed", if: { bold: 0.7, playful: 0.5 }, do: "film", line: "film", chance: 0.7 },
      { on: "harassed", if: { bold: 0.8 }, do: "fight_well", line: "angry", chance: 0.5 },
      { on: "harassed", if: { social: 0.65 }, do: "call_friend", line: "call", chance: 0.5 },
      { on: "harassed", if: { calm: 0.6 }, do: "run_to_cop", line: "witness", chance: 0.5 },
      { on: "harassed", if: { bold: -0.3 }, do: "beg", line: "beg", chance: 0.6 },
      { on: "harassed", if: { bold: -0.45 }, do: "bargain", line: "bargain" },
      { on: "harassed", if: { calm: -0.3 }, do: "flee", line: "flee", chance: 0.6 },
      { on: "harassed", do: "say", line: "angry", chance: 0.4 },
      { on: "harassed", do: "step_aside", line: "near" },
      // Shots: the bold and steady call it in, the timid freeze, everyone else runs.
      { on: "gunshot", if: { bold: 0.75, calm: 0.6 }, do: "call_cop", line: "witness" },
      { on: "gunshot", if: { bold: -0.25 }, do: "cower", line: "flee", chance: 0.6 },
      { on: "gunshot", do: "flee", line: "flee" },
      // A fight: some stop to watch or film from a safe way off, some call it in, most get clear.
      { on: "fight", if: { bold: 0.65, playful: 0.7 }, do: "film", line: "film", chance: 0.5 },
      { on: "fight", if: { bold: 0.65 }, do: "watch", line: "witness" },
      { on: "fight", if: { bold: 0.45, calm: 0.5 }, do: "call_cop", line: "witness" },
      { on: "fight", do: "flee", line: "flee", chance: 0.7 },
      { on: "fight", do: "watch" },
      // Others running and screaming, or a dinosaur on the hunt: run, or freeze; now and then the boldest stand and fight.
      { on: "danger", if: { bold: 0.85 }, do: "fight", chance: 0.5 },
      { on: "danger", if: { bold: -0.2 }, do: "cower", chance: 0.3 },
      { on: "danger", do: "flee", line: "flee", chance: 0.4 },
      { on: "danger", do: "flee" },
      { on: "bumped", do: "say", line: "angry" },
      { on: "wave", if: { social: 0.4 }, do: "wave" },
      { on: "wave", do: "glance" },
      { on: "talk", if: { social: 0.3 }, do: "say", line: "talk" },
      { on: "talk", do: "glance" },
      { on: "stare", if: { bold: 0.6 }, do: "say", line: "stare", chance: 0.5 },
      { on: "stare", do: "glance" },
      { on: "near", do: "step_aside", line: "near", chance: 0.3 },
      { on: "near", do: "step_aside" },
    ],
  },
  {
    id: "cast:vendor",
    rows: [
      // A vendor has a cart to lose: it pays a menace off, gives up the till when struck, or gets an officer.
      { on: "harassed", menace: 2, do: "bargain", line: "bargain" },
      { on: "attacked", do: "surrender", line: "surrender", chance: 0.4 },
      { on: "attacked", do: "flee", line: "attacked" },
      { on: "harassed", do: "bargain", line: "bargain", chance: 0.4 },
      { on: "harassed", do: "run_to_cop", line: "witness", chance: 0.5 },
      { on: "harassed", do: "say", line: "angry" },
      { on: "gunshot", do: "cower", line: "flee" },
      { on: "fight", do: "call_cop", line: "witness" },
      { on: "danger", do: "flee", line: "flee" },
      { on: "talk", do: "say", line: "talk" },
      { on: "wave", do: "wave" },
      // The vendors look after their own: a friend of theirs is greeted, one who wronged them is told to go.
      { on: "near", standing: 2, do: "wave", line: "greet" },
      { on: "near", standing: -2, do: "say", line: "refuse" },
      { on: "near", menace: 2, do: "say", line: "wary" },
      { on: "near", do: "say", line: "sell", chance: 0.4 },
      { on: "near", do: "glance" },
      { on: "stare", do: "say", line: "sell" },
      { on: "bumped", do: "say", line: "angry" },
    ],
  },
  {
    id: "cast:cop",
    rows: [
      { on: "attacked", do: "fight_well", line: "warn" },
      { on: "gunshot", do: "fight", line: "warn" },
      // A fight seen: an officer goes for whoever started it, or stands over it and clears the area.
      { on: "fight", do: "fight", line: "clear" },
      { on: "danger", do: "fight" },
      // One the police distrust, a known menace near, or one who will not let the officer be: it keeps an eye on it. One
      // they think well of gets a nod.
      { on: "near", standing: -2, do: "watch", line: "eye" },
      { on: "stare", standing: -2, do: "watch", line: "eye" },
      { on: "near", standing: 2, do: "wave", chance: 0.5 },
      { on: "near", menace: 2, do: "watch", line: "eye" },
      { on: "stare", menace: 2, do: "watch", line: "eye" },
      { on: "harassed", do: "watch", line: "warn" },
      { on: "talk", do: "say", line: "talk" },
      { on: "wave", do: "glance" },
      { on: "stare", do: "say", line: "patrol", chance: 0.5 },
      { on: "stare", do: "glance" },
      { on: "near", do: "glance" },
      { on: "bumped", do: "say", line: "patrol" },
    ],
  },
  {
    id: "cast:gang",
    rows: [
      { on: "attacked", do: "fight", line: "angry" },
      { on: "gunshot", if: { bold: 0.7 }, do: "fight" },
      { on: "gunshot", do: "flee" },
      { on: "fight", if: { bold: 0.6 }, do: "watch", line: "taunt" },
      { on: "fight", do: "flee" },
      { on: "danger", if: { bold: 0.8 }, do: "fight" },
      { on: "danger", do: "flee" },
      // A crew waves through one it thinks well of, and warns off one who wronged it.
      { on: "near", standing: 2, do: "wave", line: "approve", chance: 0.5 },
      { on: "near", standing: 2, do: "wave" },
      { on: "stare", standing: 2, do: "wave" },
      { on: "near", standing: -2, do: "say", line: "warn" },
      { on: "stare", standing: -2, do: "say", line: "warn" },
      // A player with a name for trouble earns a nod; one who keeps on gets the crew called, or a fight from the boldest.
      { on: "near", menace: 3, do: "say", line: "approve", chance: 0.5 },
      { on: "stare", menace: 3, do: "say", line: "approve" },
      { on: "harassed", menace: 3, do: "say", line: "approve", chance: 0.5 },
      { on: "harassed", if: { bold: 0.85 }, do: "fight", line: "angry", chance: 0.5 },
      { on: "harassed", do: "call_friend", line: "call", chance: 0.4 },
      { on: "harassed", do: "say", line: "warn" },
      { on: "stare", if: { bold: 0.6 }, do: "say", line: "warn" },
      { on: "stare", do: "say", line: "talk" },
      { on: "talk", do: "say", line: "talk" },
      { on: "wave", do: "say", line: "talk", chance: 0.5 },
      { on: "wave", do: "glance" },
      { on: "near", if: { bold: 0.8 }, do: "say", line: "warn", chance: 0.5 },
      { on: "near", do: "glance" },
      { on: "bumped", do: "say", line: "angry" },
    ],
  },
  {
    // A professional who can fight and knows it.
    id: "cast:tough",
    rows: [
      { on: "attacked", do: "fight_well", line: "warn" },
      { on: "harassed", do: "fight_well", line: "warn", chance: 0.5 },
      { on: "harassed", do: "say", line: "warn" },
      { on: "gunshot", do: "fight_well" },
      { on: "fight", do: "watch" },
      { on: "danger", do: "fight_well" },
      { on: "talk", do: "say", line: "talk" },
      { on: "wave", do: "glance" },
      { on: "stare", do: "say", line: "stare", chance: 0.5 },
      { on: "stare", do: "glance" },
      { on: "near", do: "glance" },
      { on: "bumped", do: "say", line: "angry" },
    ],
  },
  {
    // Those whose work is the record: they film, and get an officer.
    id: "cast:press",
    rows: [
      { on: "attacked", do: "run_to_cop", line: "attacked", chance: 0.6 },
      { on: "attacked", do: "flee", line: "attacked" },
      { on: "harassed", do: "film", line: "film" },
      { on: "fight", do: "film", line: "film" },
      { on: "gunshot", do: "cower", line: "flee" },
      { on: "danger", do: "flee", line: "flee" },
      { on: "talk", do: "say", line: "talk" },
      { on: "wave", do: "wave" },
      { on: "stare", do: "film", chance: 0.3 },
      { on: "stare", do: "glance" },
      { on: "near", do: "step_aside" },
      { on: "bumped", do: "say", line: "angry" },
    ],
  },
];
