// Cast's people: looks, archetypes, name pools and the lines they say. A few of each, enough to run every scene; more
// come from the teams filling the catalogue (planning/workstreams/cast.md). A look's people are drawn from its population,
// clothes and all (content/people/defaults.ts), and it puts on only the armour its role needs. Each look still waits for
// art of its own (a hat, a badge, sandals) and is a placeholder with a note.

import type { Archetype, BagLine, Faction, Look, RoutineEntry } from "../../shared/cast/catalogue.ts";

const HUMAN = "core:human";
const FLAK = ["core:flak_hat", "core:flak_shirt", "core:flak_pants", "core:flak_boots"];

export const LOOKS: Look[] = [
  { id: "cast:street_plain", mesh: HUMAN, wear: [], population: "core:people_city", placeholder: true, note: "t-shirt, jeans, trainers" },
  { id: "cast:street_bright", mesh: HUMAN, wear: [], population: "core:people_city", placeholder: true, note: "loud shirt, shorts, sandals" },
  { id: "cast:office", mesh: HUMAN, wear: [], population: "core:people_workers", placeholder: true, note: "shirt and slacks, a lanyard" },
  { id: "cast:tourist", mesh: HUMAN, wear: [], population: "core:people_tourists", placeholder: true, note: "sun hat, camera, sunburn" },
  { id: "cast:runner", mesh: HUMAN, wear: [], population: "core:people_beach", placeholder: true, note: "running vest and shorts, earbuds" },
  { id: "cast:swimwear", mesh: HUMAN, wear: [], population: "core:people_beach", placeholder: true, note: "swimwear, towel over a shoulder" },
  { id: "cast:vendor_apron", mesh: HUMAN, wear: [], population: "core:people_vendors", placeholder: true, note: "apron and cap" },
  { id: "cast:police", mesh: HUMAN, wear: FLAK, population: "core:people_police", placeholder: true, note: "Miami police uniform, badge, duty belt" },
  { id: "cast:gang_red", mesh: HUMAN, wear: [], population: "core:people_southside", placeholder: true, note: "red bandana and colours, Southside" },
  { id: "cast:gang_teal", mesh: HUMAN, wear: [], population: "core:people_bayfront", placeholder: true, note: "teal colours, Bayfront" },
];

/** Lines every everyday person can say, merged into each such archetype's own. */
const FOLK = {
  greet: ["Hey!", "Morning.", "Oh, hi.", "There you are!"],
  near: ["Excuse me.", "Sorry, coming through.", "Oh! Didn't see you there."],
  stare: ["Can I help you?", "What are you looking at?", "Do I know you?"],
  wave: ["Hey there!", "Hi!", "Hello, stranger."],
  talk: ["Can't stop, sorry.", "Ask somebody else, I'm not from here.", "Stay safe out there, the dinos are bad today."],
  flee: ["Run!", "Oh no, no, no!", "Get away from me!"],
  attacked: ["Help! Somebody help!", "Are you crazy?!", "Police!"],
  angry: ["Watch it!", "Hey! You hit me!", "Are you blind?"],
  apology: ["My bad, my bad.", "Sorry! Totally my fault.", "Are you okay?"],
  search: ["Where did I put it...", "It was right here.", "Come on, come on..."],
  found: ["Found it!", "Yes! There you are.", "Finally."],
  lost: ["Which way is the beach?", "I think we're lost.", "This doesn't look like the map."],
  witness: ["Oh my god!", "Somebody call the police!", "Are you seeing this?", "Hey! Stop!", "I'm calling 911!"],
  buy: ["One, please.", "Smells amazing.", "Keep the change."],
  // Answers to a player who will not leave them be.
  beg: ["Please, I've got kids.", "Please don't. I'll do anything.", "I didn't see anything, I swear."],
  bargain: ["Take my {item} and go!", "Here, the {item}. Just leave me alone.", "It's all I've got. The {item}. Take it."],
  surrender: ["Okay! Okay! Take it!", "Don't hurt me! It's yours!", "I give up, I give up!"],
  film: ["I'm getting all of this.", "Smile, you're going online.", "Say that again for the camera."],
  call: ["I'm calling my brother.", "Hey, I need you here. Now.", "Get down here, someone's bothering me."],
  wary: ["That's the one everyone's talking about.", "Don't look at them.", "Keep walking, keep walking."],
  refuse: ["I know who you are. Go away.", "I've got nothing to say to you."],
  friend: ["Hey! Leave them alone!", "Is this one bothering you?", "Back off. Now."],
};

export const FOLK_LINES: Archetype["lines"] = FOLK;

/** Small bags of what everyday people carry: what a robbed one hands over, and part of what a killed one leaves. */
const POCKETS: BagLine[] = [{ item: "core:berry", n: [2, 6] }, { item: "core:fiber", n: [1, 4], chance: 0.5 }, { item: "core:jerky", n: [1, 1], chance: 0.3 }];
const GANG_BAG: BagLine[] = [{ item: "core:narcotic", n: [1, 2], chance: 0.5 }, { item: "core:ingot", n: [1, 2], chance: 0.3 }, { item: "core:gunpowder", n: [2, 5], chance: 0.3 }, { item: "core:element_shard", n: [5, 15], chance: 0.15 }, { item: "core:element", n: [1, 1], chance: 0.01 }];
const GANG_LINES = {
  approve: ["Heard what you did. Respect.", "You've got a name round here now.", "We could use someone like you."],
  call: ["Yo! Over here, now!", "We got a problem on the corner.", "Bring the boys."],
};
const BEACH_BAG: BagLine[] = [{ item: "core:berry", n: [2, 5] }, { item: "core:meat_cooked", n: [1, 1], chance: 0.3 }, { item: "core:silica_pearls", n: [1, 2], chance: 0.2 }];

/** The sides people are on. The police watch the crews, the crews hate each other and distrust the police, the vendors
 * are wary of the crews who lean on them. */
export const FACTIONS: Faction[] = [
  { id: "cast:police", name: "the police", guards: true, stances: { "cast:southside": "wary", "cast:bayfront": "wary" } },
  { id: "cast:southside", name: "the Southside crew", stances: { "cast:bayfront": "hostile", "cast:police": "wary" }, clash: "cast:gang_standoff" },
  { id: "cast:bayfront", name: "the Bayfront crew", stances: { "cast:southside": "hostile", "cast:police": "wary" }, clash: "cast:gang_standoff" },
  { id: "cast:vendors", name: "the vendors", stances: { "cast:southside": "wary", "cast:bayfront": "wary", "cast:police": "friendly" } },
  { id: "cast:press", name: "the press" },
];

/** By day and by night, [from, to) of the day. */
const DAY: [number, number] = [6, 22], NIGHT: [number, number] = [22, 6];
/** What everyday people do between things: pass time, run an errand, meet someone at a corner or in a park, or go home. */
const FOLK_DAY: RoutineEntry[] = [
  { hours: DAY, w: 3, scene: "cast:loiter" }, { hours: DAY, w: 2, scene: "cast:errand_walk" }, { hours: DAY, w: 1.5, tags: ["corner", "plaza", "park"] },
  { hours: DAY, w: 1.5 }, { hours: NIGHT, w: 1, scene: "cast:loiter" }, { hours: NIGHT, w: 2 },
];

export const ARCHETYPES: Archetype[] = [
  {
    id: "cast:pedestrian", name: "Pedestrian", tier: "extra", species: "core:civilian", looks: ["cast:street_plain", "cast:street_bright"],
    names: "miami", lines: FOLK, reactions: "cast:folk", talk: "cast:folk_talk", bag: POCKETS,
    wants: ["a quiet life", "a better job", "to see family"], struggles: ["rent", "the dinosaurs", "a long commute"], hopes: ["a place by the water", "to start a business"],
    routine: FOLK_DAY,
  },
  {
    id: "cast:worker", name: "Worker", tier: "extra", species: "core:civilian", looks: ["cast:office", "cast:street_plain"],
    traits: { calm: [0.4, 0.9] }, names: "miami", lines: { ...FOLK, talk: ["On my lunch break, sorry.", "Late for a shift.", "Ask at the front desk."] }, reactions: "cast:folk", talk: "cast:folk_talk",
    bag: [{ item: "core:jerky", n: [1, 2] }, { item: "core:berry", n: [2, 4], chance: 0.5 }, { item: "core:ingot", n: [1, 1], chance: 0.15 }, { item: "core:silica_pearls", n: [4, 10], chance: 0.1 }, { item: "core:electronics", n: [2, 4], chance: 0.05 }],
    wants: ["a raise", "a weekend off"], struggles: ["a bad boss", "the bus never comes"], hopes: ["to retire early"],
    routine: FOLK_DAY,
  },
  {
    id: "cast:tourist", name: "Tourist", tier: "extra", species: "core:civilian", looks: ["cast:tourist"],
    traits: { calm: [0.1, 0.6], social: [0.5, 1] }, names: "visitors", lines: { ...FOLK, talk: ["Is this South Beach?", "Could you take our picture?", "Are the raptors always this close?"] }, reactions: "cast:folk", talk: "cast:folk_talk",
    bag: [{ item: "core:berry", n: [3, 6] }, { item: "core:meat_cooked", n: [1, 2], chance: 0.4 }, { item: "core:silica_pearls", n: [1, 3], chance: 0.2 }],
    wants: ["a perfect photo", "the best stone crab"], struggles: ["sunburn", "getting lost"], hopes: ["to come back next year"],
    routine: [{ hours: DAY, w: 3, scene: "cast:loiter" }, { hours: DAY, w: 1, scene: "cast:search_spot" }, { hours: DAY, w: 1, tags: ["plaza", "beach", "park"] }, { hours: DAY, w: 1 }, { hours: NIGHT, w: 1 }],
  },
  {
    id: "cast:jogger", name: "Jogger", tier: "extra", species: "core:civilian", looks: ["cast:runner"],
    traits: { bold: [0.4, 0.9], playful: [0.3, 0.8] }, names: "miami", lines: { ...FOLK, talk: ["Can't stop, in the zone!", "Morning!", "Keep it up!"] }, reactions: "cast:folk", talk: "cast:folk_talk", skill: 0.5,
    bag: [{ item: "core:berry", n: [1, 3] }, { item: "core:stimberry", n: [1, 2], chance: 0.4 }],
    wants: ["a personal best"], struggles: ["the heat"], hopes: ["to run the marathon"],
    routine: [{ hours: DAY, w: 3, scene: "cast:jog_by" }, { hours: DAY, w: 1, scene: "cast:loiter" }, { hours: [0, 24], w: 1 }],
  },
  {
    id: "cast:beachgoer", name: "Beachgoer", tier: "extra", species: "core:civilian", looks: ["cast:swimwear", "cast:street_bright"],
    traits: { calm: [0.5, 1], playful: [0.4, 1] }, names: "miami", lines: { ...FOLK, talk: ["Water's perfect today.", "Watch out for the jellyfish.", "Got any sunscreen?"] }, reactions: "cast:folk", talk: "cast:folk_talk", bag: BEACH_BAG,
    wants: ["a tan", "a lazy day"], struggles: ["crowds", "sand everywhere"], hopes: ["to learn to surf"],
    routine: [{ hours: [9, 19], w: 3, scene: "cast:beach_crowd" }, { hours: DAY, w: 2, scene: "cast:loiter" }, { hours: DAY, w: 1, tags: ["beach", "park"] }, { hours: [0, 24], w: 1 }],
  },
  {
    id: "cast:vendor", name: "Street vendor", tier: "featured", species: "core:civilian", looks: ["cast:vendor_apron"],
    traits: { social: [0.6, 1], calm: [0.5, 1] }, names: "miami",
    lines: { ...FOLK, sell: ["Cafecito! Croquetas!", "Fresh coconut water!", "Next!", "Who's hungry?"], talk: ["You want something? Get in line.", "Best croquetas in Miami, ask anybody."] },
    bag: [{ item: "core:meat_cooked", n: [2, 5] }, { item: "core:jerky", n: [1, 3] }, { item: "core:berry", n: [4, 10] }, { item: "core:silica_pearls", n: [4, 10], chance: 0.1 }, { item: "core:electronics", n: [2, 4], chance: 0.05 }],
    reactions: "cast:vendor", talk: "cast:vendor_trade", wants: ["a second cart", "regulars"], struggles: ["permits", "the heat", "raptors scaring customers"], hopes: ["a little restaurant of my own"],
    faction: "cast:vendors",
  },
  {
    id: "cast:cop", name: "Police officer", tier: "featured", species: "core:civilian", temper: "defends", looks: ["cast:police"],
    traits: { calm: [0.5, 0.9], bold: [0.6, 1] }, items: { "core:pistol": 1, "core:round_pistol": 12 }, aim: 0.7, skill: 0.6, names: "officers", bag: [{ item: "core:jerky", n: [1, 1], chance: 0.5 }],
    lines: { ...FOLK, patrol: ["Keep it moving, folks.", "Everything all right here?", "Stay out of trouble."], eye: ["I've got my eye on you.", "Don't even think about it.", "We know your face."], talk: ["Move along.", "You see anything, you call it in.", "Stay off the causeway at night."], warn: ["Drop it! Now!", "Police! Don't move!"], clear: ["Everybody back!", "Clear the area!", "Nobody move!", "Police! Step away!"] },
    reactions: "cast:cop", talk: "cast:cop_talk", wants: ["a quiet shift", "a promotion"], struggles: ["too few officers", "the gangs", "the dinosaurs"], hopes: ["to make detective"],
    faction: "cast:police", routine: [{ hours: [0, 24], w: 4, scene: "cast:cop_beat" }, { hours: [0, 24], w: 1 }],
  },
  {
    id: "cast:gang_red", name: "Southside gang member", tier: "featured", species: "core:civilian", temper: "defends", looks: ["cast:gang_red"],
    traits: { bold: [0.6, 1], calm: [0, 0.5], social: [0.2, 0.6] }, items: { "core:pistol": 1, "core:round_pistol": 12 }, aim: 0.35, skill: 0.5, names: "street", bag: GANG_BAG,
    lines: { ...FOLK, talk: ["Wrong block.", "You lost?", "Keep walking."], warn: ["This is our corner.", "You got a problem?", "Back up!"], taunt: ["That all you got?", "Run home!", "Southside!"], angry: ["You wanna die?", "Watch yourself!"], ...GANG_LINES },
    reactions: "cast:gang", talk: "cast:gang_talk", wants: ["respect", "the corner"], struggles: ["Bayfront", "the cops", "money"], hopes: ["to get out", "to run the block"],
    faction: "cast:southside", routine: [{ hours: [0, 24], w: 3, scene: "cast:crew_red" }, { hours: [0, 24], w: 1 }],
  },
  {
    id: "cast:gang_teal", name: "Bayfront gang member", tier: "featured", species: "core:civilian", temper: "defends", looks: ["cast:gang_teal"],
    traits: { bold: [0.6, 1], calm: [0, 0.5], social: [0.2, 0.6] }, items: { "core:pistol": 1, "core:round_pistol": 12 }, aim: 0.35, skill: 0.5, names: "street", bag: GANG_BAG,
    lines: { ...FOLK, talk: ["Not your street.", "Who sent you?", "Keep moving."], warn: ["Bayfront runs this.", "Step off!", "Last warning."], taunt: ["Missed me!", "Bayfront!", "Too slow!"], angry: ["You wanna die?", "Watch yourself!"], ...GANG_LINES },
    reactions: "cast:gang", talk: "cast:gang_talk", wants: ["respect", "the waterfront"], struggles: ["Southside", "the cops", "money"], hopes: ["to get out", "a boat of my own"],
    faction: "cast:bayfront", routine: [{ hours: [0, 24], w: 3, scene: "cast:crew_teal" }, { hours: [0, 24], w: 1 }],
  },
  // Who comes later, for what a player did: a professional, a journalist, an insurer.
  {
    id: "cast:bounty_hunter", name: "Bounty hunter", tier: "featured", species: "core:civilian", temper: "defends", looks: ["cast:street_plain"],
    traits: { calm: [0.7, 1], bold: [0.7, 1], social: [0.2, 0.5] }, items: { "core:pistol": 1, "core:round_pistol": 18 }, aim: 0.75, skill: 0.8, names: "hunters",
    bag: [{ item: "core:ingot", n: [2, 4] }, { item: "core:jerky", n: [1, 2] }],
    lines: { ...FOLK, talk: ["Not now. Working.", "You're not the one I'm after. Yet."], warn: ["Bad idea.", "Easy. I'm paid either way."], stare: ["Take a picture."] },
    reactions: "cast:tough", wants: ["a jar worth the walk", "to retire on one big job"], struggles: ["targets who sleep", "the paperwork"], hopes: ["a boat in the Keys"],
  },
  {
    id: "cast:reporter", name: "Reporter", tier: "featured", species: "core:civilian", looks: ["cast:street_bright", "cast:office"],
    traits: { social: [0.7, 1], bold: [0.5, 0.9], calm: [0.4, 0.8] }, names: "press",
    bag: [{ item: "core:berry", n: [1, 3] }, { item: "core:electronics", n: [1, 1], chance: 0.4 }],
    lines: { ...FOLK, talk: ["Got a minute? Off the record.", "I'm writing about this street. Anything?"] },
    reactions: "cast:press", wants: ["the front page", "a source who never lies"], struggles: ["an editor who wants blood", "deadlines"], hopes: ["a prize"],
    faction: "cast:press",
  },
  {
    id: "cast:adjuster", name: "Insurance adjuster", tier: "featured", species: "core:civilian", looks: ["cast:office"],
    traits: { calm: [0.6, 1], social: [0.3, 0.7], bold: [0.3, 0.6] }, names: "miami",
    bag: [{ item: "core:ingot", n: [1, 2], chance: 0.5 }, { item: "core:jerky", n: [1, 1] }],
    lines: { ...FOLK, talk: ["Claims. Always claims.", "Do you have a policy with us? You should."] },
    reactions: "cast:press", wants: ["a clean desk", "a client who pays"], struggles: ["the dinosaurs, legally speaking", "fraud"], hopes: ["to make partner"],
  },
];

export const NAMES: Record<string, string[]> = {
  miami: ["Ana", "Luis", "Marisol", "Dante", "Keisha", "Raúl", "Yolanda", "Marcus", "Isabel", "Tomás", "Brianna", "Jorge", "Lena", "Andre", "Carmen", "Diego", "Tasha", "Hector", "Nadia", "Omar", "Rosa", "Kevin", "Gabriela", "Darnell", "Pilar", "Wes", "Celia", "Javier", "Monique", "Ernesto"],
  visitors: ["Greta", "Hank", "Priya", "Sven", "Mei", "Doug", "Ingrid", "Ravi", "Colleen", "Pierre", "Yuki", "Barb", "Lars", "Fiona"],
  officers: ["Officer Reyes", "Officer Banks", "Officer Duarte", "Officer Kim", "Officer Wallace", "Officer Ortiz", "Sergeant Pratt", "Officer Lowe"],
  street: ["Ghost", "Tiny", "Smoke", "Lefty", "Chino", "Dre", "Junebug", "Nene", "Bones", "Cuervo", "Lil Mo", "Spider"],
  hunters: ["Boone", "Mercer", "Crane", "Vance", "Ruiz", "Holt"],
  press: ["Dana Pike", "Lucía Ferrer", "Margo Hale", "Ines Okafor", "June Castillo"],
};

const MEN = ["Luis", "Dante", "Raúl", "Marcus", "Tomás", "Jorge", "Andre", "Diego", "Hector", "Omar", "Kevin", "Darnell", "Wes", "Javier", "Ernesto", "Hank", "Sven", "Doug", "Ravi", "Pierre", "Lars"];
const WOMEN = ["Ana", "Marisol", "Keisha", "Yolanda", "Isabel", "Brianna", "Lena", "Carmen", "Tasha", "Nadia", "Rosa", "Gabriela", "Pilar", "Celia", "Monique", "Greta", "Priya", "Mei", "Ingrid", "Colleen", "Yuki", "Barb", "Fiona"];
export const SEXES: Record<string, number> = Object.fromEntries([...MEN.map((n) => [n, 0]), ...WOMEN.map((n) => [n, 1])]);
