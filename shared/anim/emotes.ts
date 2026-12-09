// Emotes: gestures, dances, scary and idle moves, reactions, and the moves two play together. Each is one row here and
// one clip, `human/emote/<id>` (written as code in emote-clips.ts, or brought in from a motion library). A survivor's
// emote is replicated as its number (its place in this list, from 1) with its first tick (AnimState.packEmote), so
// the list only ever grows at the end. Tags say what a move is for: a player's emote wheel pages by them and a bot's
// idle picks by them (grunt, through the game's capabilities).

export type ChainFamily = "sit" | "rest" | "edge" | "desk";
type ChainPhase = "enter" | "hold" | "exit";

export interface EmoteDef {
  readonly id: string;
  readonly name: string;
  /** An existing packed clip this emote plays under its own timing. */
  readonly clip?: string;
  readonly bedTravel?: boolean;
  /** A loop plays until stopped (or for `seconds`); a one-shot plays once, its clip's length. */
  readonly loop: boolean;
  /** "upper": the arms, back and head, over whatever the legs do; "full": the whole body. */
  readonly mask: "full" | "upper";
  /** The body may walk while it plays (an upper-body move); otherwise moving ends it. */
  readonly moving: boolean;
  readonly tags: readonly string[];
  /** A loop ends by itself after this long; 0 for until stopped. */
  readonly seconds: number;
  /** A voice line played as it begins (shared/sound). */
  readonly sound?: string;
  /** Played by two face to face, `apart` metres between them: the other side plays `with` (itself if the same). */
  readonly pair?: { readonly with: string; readonly apart: number };
  /** Others may join it, in step with the one they join. */
  readonly group?: boolean;
  /** The three phases share a facing and meet at full weight. */
  readonly chain?: { family: ChainFamily; phase: ChainPhase };
}

type Extra = Partial<Pick<EmoteDef, "moving" | "seconds" | "sound" | "pair" | "group">>;

const gesture = (id: string, name: string, tags: string[], extra: Extra = {}): EmoteDef => ({ id, name, loop: false, mask: "upper", moving: true, tags, seconds: 0, ...extra });
const held = (id: string, name: string, tags: string[], extra: Extra = {}): EmoteDef => ({ id, name, loop: true, mask: "upper", moving: true, tags, seconds: 0, ...extra });
const whole = (id: string, name: string, tags: string[], extra: Extra = {}): EmoteDef => ({ id, name, loop: false, mask: "full", moving: false, tags, seconds: 0, ...extra });
const dance = (id: string, name: string, tags: string[] = [], extra: Extra = {}): EmoteDef => ({ id, name, loop: true, mask: "full", moving: false, tags: ["dance", "fun", ...tags], seconds: 0, group: true, ...extra });
const pose = (id: string, name: string, tags: string[], extra: Extra = {}): EmoteDef => ({ id, name, loop: true, mask: "full", moving: false, tags, seconds: 0, ...extra });
const pair = (id: string, name: string, tags: string[], apart: number, partner = id, extra: Extra = {}): EmoteDef => ({ id, name, loop: false, mask: "full", moving: false, tags: ["pair", ...tags], seconds: 0, pair: { with: partner, apart }, ...extra });

const chain = (family: ChainFamily, phase: ChainPhase, id: string): EmoteDef => ({
  ...whole(id, "", ["internal"]), loop: phase === "hold", chain: { family, phase },
});

const motionLibrary: EmoteDef[] = [
  chain("sit", "enter", "sit_enter"),
  chain("sit", "hold", "sit_idle"),
  chain("sit", "hold", "sit_talk"),
  chain("sit", "hold", "sit_write"),
  chain("sit", "exit", "sit_exit"),
  chain("rest", "enter", "rest_enter"), chain("rest", "hold", "rest_sleep"), chain("rest", "exit", "rest_exit"),
  pose("work_hammer", "Hammer", ["work"]), pose("work_mine", "Mine", ["work"]),
  pose("work_dig", "Dig", ["work"]), pose("work_chop", "Chop wood", ["work"]),
  pose("work_fish", "Fish", ["work"]), pose("work_harvest", "Harvest", ["work"]),
  dance("dance_arm_pump", "Arm pump"), dance("dance_body_roll", "Body roll"),
  dance("dance_charleston", "Charleston"), dance("dance_reach_hip", "Reach and sway"),
  whole("gesture_cheer", "Cheer with both arms", ["victory", "fun"], { sound: "cheer" }),
  whole("spear_throw", "Throw a spear", ["showoff"]),
  chain("edge", "enter", "edge_enter"), chain("edge", "hold", "edge_idle"), chain("edge", "hold", "edge_talk"),
  chain("edge", "hold", "edge_write"), chain("edge", "exit", "edge_exit"),
  { ...whole("repair", "", ["internal"]), clip: "human/emote/work_hammer" },
  { ...pose("bed_walk", "", ["internal"]), bedTravel: true, clip: "human/walk" },
  { ...pose("bed_climb", "", ["internal"]), bedTravel: true },
  { ...pose("bed_descend", "", ["internal"]), bedTravel: true },
];

/** In the order they were added: an emote's number is its place here, from 1. Add only at the end. */
export const EMOTES: readonly EmoteDef[] = [
  // Greetings and calls.
  gesture("wave", "Wave", ["greeting", "friendly"], { sound: "greet" }),
  gesture("wave_big", "Big wave", ["greeting", "friendly", "fun"], { sound: "greet" }),
  gesture("beckon", "Come here", ["call", "friendly"]),
  gesture("point", "Point", ["call"]),
  gesture("point_up", "Point up", ["call"]),
  gesture("salute", "Salute", ["greeting", "respect"]),
  gesture("nod", "Nod", ["answer", "friendly"], { sound: "yes" }),
  gesture("head_shake", "Shake head", ["answer"], { sound: "no" }),
  gesture("stop", "Stop", ["call", "warning"], { sound: "warn" }),
  // Approval and feeling.
  gesture("thumbs_up", "Thumbs up", ["approval", "friendly"]),
  gesture("thumbs_down", "Thumbs down", ["disapproval", "rude"], { sound: "no" }),
  gesture("clap", "Clap", ["approval", "fun"]),
  gesture("slow_clap", "Slow clap", ["approval", "taunt"]),
  gesture("cheer", "Cheer", ["approval", "victory", "fun"], { sound: "cheer" }),
  gesture("fist_pump", "Fist pump", ["victory", "fun"], { sound: "cheer" }),
  gesture("shrug", "Shrug", ["answer", "idle"]),
  gesture("facepalm", "Facepalm", ["disapproval", "fun"], { sound: "annoyed" }),
  gesture("think", "Think", ["idle"]),
  gesture("shush", "Shush", ["warning"]),
  gesture("watching_you", "I'm watching you", ["taunt", "scary"]),
  gesture("throat_slash", "Throat slash", ["taunt", "rude", "scary"]),
  gesture("laugh", "Laugh", ["reaction", "fun"], { sound: "laugh" }),
  gesture("check_wrist", "Check the time", ["idle", "taunt"], { sound: "annoyed" }),
  gesture("yawn", "Yawn", ["idle", "rest"]),
  held("cross_arms", "Cross arms", ["idle", "waiting"]),
  held("hands_on_hips", "Hands on hips", ["idle", "waiting"]),
  held("stare", "Stare", ["scary", "taunt"]),
  // Whole-body one-shots.
  whole("bow", "Bow", ["greeting", "respect"]),
  whole("flex", "Flex", ["showoff", "fun", "victory"]),
  whole("stretch", "Stretch", ["idle", "rest"]),
  whole("roar", "Roar", ["scary", "taunt"]),
  whole("startle", "Startle", ["reaction"], { sound: "surprise" }),
  whole("victory_jump", "Victory jump", ["victory", "fun"], { sound: "cheer" }),
  whole("claw", "Claw swipe", ["scary", "taunt"]),
  // Dances.
  dance("sway", "Sway", ["calm"]),
  dance("robot", "The robot"),
  dance("chicken", "Chicken dance", ["silly"]),
  dance("side_shuffle", "Side shuffle"),
  dance("running_man", "Running man"),
  dance("sprinkler", "Sprinkler", ["silly"]),
  dance("raise_roof", "Raise the roof"),
  dance("disco", "Disco"),
  dance("twist", "The twist"),
  dance("headbang", "Headbang"),
  dance("jumping_jacks", "Jumping jacks", ["exercise"]),
  dance("pogo", "Pogo"),
  dance("egyptian", "Walk like an Egyptian", ["silly"]),
  // Rest, life and showing off.
  pose("sit", "Sit", ["rest", "idle"]),
  pose("sit_cross", "Sit cross-legged", ["rest", "idle", "calm"]),
  pose("lie_back", "Lie back", ["rest", "idle"]),
  pose("meditate", "Meditate", ["rest", "calm"]),
  pose("kneel", "Kneel", ["rest", "respect"]),
  pose("pushups", "Push-ups", ["exercise", "showoff"]),
  pose("play_dead", "Play dead", ["fun", "silly"]),
  pose("cower", "Cower", ["reaction", "scared"], { sound: "help" }),
  pose("stalk", "Stalk", ["scary"]),
  pose("zombie", "Zombie", ["scary", "silly"]),
  pose("cry", "Cry", ["reaction", "sad"]),
  // Played by two.
  pair("handshake", "Handshake", ["greeting", "friendly"], 0.68, "handshake", { sound: "deal" }),
  pair("high_five", "High five", ["greeting", "friendly", "victory", "fun"], 0.64, "high_five", { sound: "cheer" }),
  pair("fist_bump", "Fist bump", ["greeting", "friendly"], 0.68, "fist_bump", { sound: "greet" }),
  pair("hug", "Hug", ["friendly"], 0.42),
  pair("chest_bump", "Chest bump", ["victory", "fun"], 0.55, "chest_bump", { sound: "cheer" }),
  pair("scare", "Scare", ["scary", "fun"], 0.9, "startled"),
  pair("startled", "Startled", ["reaction"], 0.9, "scare", { sound: "surprise" }),
  // From the motion library (LIBRARY_EMOTES): their clips are in the art packs, not written here.
  dance("groove", "Groove"),
  pose("talk", "Talk", ["idle", "social"], { sound: "chatter" }),
  pose("phone", "On the phone", ["idle", "silly"], { sound: "chatter" }),
  pose("fold_arms", "Fold arms", ["idle", "waiting"]),
  pose("fix", "Fix something", ["idle", "work"]),
  pose("magic", "Conjure", ["fun", "silly"]),
  pose("zombie_idle", "Zombie sway", ["scary", "silly"]),
  gesture("yes", "Yes", ["answer", "friendly"], { sound: "yes" }),
  gesture("no", "No", ["answer"], { sound: "no" }),
  gesture("eat", "Eat", ["idle", "rest"]),
  gesture("cast", "Cast", ["fun", "taunt"]),
  whole("flinch", "Flinch", ["reaction"], { sound: "surprise" }),
  whole("zombie_scratch", "Zombie scratch", ["scary", "taunt"]),
  whole("plant", "Plant a seed", ["idle", "work"]),
  whole("water_plants", "Water the plants", ["idle", "work"]),
  // A teleport's, out_0 to out_2 then in_0 to in_2: the server plays one on each survivor that goes, as it leaves and as
  // it comes. No wheel page lists them.
  ...["out", "in"].flatMap((way) => [0, 1, 2].map((k) => gesture(`teleport_${way}_${k}`, "", ["teleport"]))),
  ...motionLibrary,
  // At a desk's chair (server/rest.ts): the library's chair takes to sit down, rest and get up, and typing and the mouse
  // written as code. From here on motionLibrary is frozen too.
  { ...chain("desk", "enter", "desk_enter"), clip: "human/emote/sit_enter" },
  { ...chain("desk", "hold", "desk_idle"), clip: "human/emote/sit_idle" },
  chain("desk", "hold", "desk_type"),
  chain("desk", "hold", "desk_mouse"),
  { ...chain("desk", "exit", "desk_exit"), clip: "human/emote/sit_exit" },
];

/** Emotes whose clips come from the motion library in the art packs (assets/source/core/humans/human-clips): where a
 * pack lacks one, it cannot be played there. */
export const LIBRARY_EMOTES: ReadonlySet<string> = new Set(["groove", "talk", "phone", "fold_arms", "fix", "magic", "zombie_idle", "yes", "no", "eat", "cast", "flinch", "zombie_scratch", "plant", "water_plants", ...motionLibrary.map(e => e.id), "desk_enter", "desk_idle", "desk_exit"]);

/** An emote's number by ID. */
export const EMOTE_NUMBER: ReadonlyMap<string, number> = new Map(EMOTES.map((e, i) => [e.id, i + 1]));

function phases(family: ChainFamily) {
  const numbers = (phase: ChainPhase) => EMOTES.flatMap((e, i) => e.chain?.family === family && e.chain.phase === phase ? [i + 1] : []);
  return { enter: numbers("enter")[0]!, holds: numbers("hold"), exit: numbers("exit")[0]! };
}

/** An exit's two role bits name its preceding hold (zero for a cancelled entry). */
export const CHAINS = { sit: phases("sit"), rest: phases("rest"), edge: phases("edge"), desk: phases("desk") };

export function emoteOf(n: number): EmoteDef | null {
  return EMOTES[n - 1] ?? null;
}

/** The emotes' clips are one group, streamed after the first frame (tools/pack/split.ts). */
export const EMOTE_GROUP = "human/emote";
export const emoteClipId = (id: string): string => emoteOf(EMOTE_NUMBER.get(id) ?? 0)?.clip ?? `${EMOTE_GROUP}/${id}`;

/** Ticks to blend an emote in, and a one-shot out. */
export const EMOTE_FADE = 6;
