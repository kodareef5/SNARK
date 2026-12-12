// What Sir. EE says (planning/workstreams/sir-ee.md): an occasion, and a few ways to say it. A butler's short, dry
// sentences. `{}` is where the occasion's word goes: the place he sets off for, why he stopped, or how many he stored.

export const SAY_CALLED = 0, SAY_DISMISSED = 1, SAY_OFF_TO = 2, SAY_ARRIVED = 3, SAY_BLOCKED = 4, SAY_SETTING = 5, SAY_YOURS = 6;
/** A job (server/ee/jobs.ts): setting off to chop, the bag full, the load stored, and each reason he stops one. */
export const SAY_CHOP = 7, SAY_BAG_FULL = 8, SAY_STORED = 9, SAY_BOX_FULL = 10, SAY_NO_TOOL = 11, SAY_NO_TREE = 12, SAY_NO_BOX = 13, SAY_HURT = 14, SAY_NO_JOBS = 15, SAY_JOB_YOURS = 16;
/** Retreats, care and reports to a returning player. */
export const SAY_SPENT = 17, SAY_BROUGHT = 18, SAY_NO_FOOD = 19, SAY_DOOR = 20, SAY_WELCOME = 21, SAY_WELCOME_OVER = 22;

export const LINES: readonly (readonly string[])[] = [
  /* SAY_CALLED */ ["At your service.", "You called. I came.", "Present, and reasonably polished.", "Sir. EE, reporting. Do go on."],
  /* SAY_DISMISSED */ ["Very good. I shall be elsewhere.", "Then I withdraw. Call when it suits.", "Dismissed. I was nearly useful.", "As you like. I keep well in a drawer."],
  /* SAY_OFF_TO */ ["To {}. Do try to relax.", "Off to {}. I shall do the walking.", "Setting off for {}. Hands off, if you please.", "On our way to {}. Mind the scenery.", "Bound for {}. I have studied the ground."],
  /* SAY_ARRIVED */ ["Here we are.", "Arrived. No applause is needed.", "We are here. The legs are yours again.", "Journey's end. Do watch your step."],
  /* SAY_BLOCKED */ ["I must stop: {}.", "No further, I regret: {}.", "Stopped: {}. My apologies.", "This is as far as I go: {}."],
  /* SAY_SETTING */ ["The server has retired me. Good day.", "I am switched off here. Regrettable.", "My services are withdrawn on this server."],
  /* SAY_YOURS */ ["All yours.", "Very good.", "Of course.", "Quite so."],
  /* SAY_CHOP */ ["Wood, then. Do stand back.", "To the trees. I shall mind the splinters.", "Chopping it is. Your hands stay clean.", "Off to fell something. Nothing personal."],
  /* SAY_BAG_FULL */ ["The bag is full. Home we go.", "That will do for one load. Home.", "Quite enough for one back. To the box.", "Loaded. I shall walk us home."],
  /* SAY_STORED */ ["{} stored. Back for more.", "{} in the box. Again.", "That is {} put away. Once more.", "{} stored. The trees are waiting."],
  /* SAY_BOX_FULL */ ["The box is full. I do not stack on lids.", "No room left in the box. I stop here.", "The box will take no more. Regrettable.", "Full to the lid. My work is done."],
  /* SAY_NO_TOOL */ ["The last hatchet is spent. I do not use fists.", "No wood tool is left. I stop here.", "Your tools are worn out. So is the job.", "Nothing left to chop with. I decline to punch a tree."],
  /* SAY_NO_TREE */ ["No tree is left standing here.", "I find nothing more to chop.", "The wood is gone. I rather overdid it.", "Not a tree in reach. I stop here."],
  /* SAY_NO_BOX */ ["I cannot store this: {}.", "The home box fails us: {}.", "No further: {}. The wood stays with you.", "I must stop: {}."],
  /* SAY_HURT */ ["You were attacked. I am taking you {}.", "Something struck you. We go {}, at a run.", "We are under attack. I do not fight: I am getting you {}.", "That was a blow. Work can wait: we go {}."],
  /* SAY_NO_JOBS */ ["The server has ended my errands.", "Jobs are switched off here. I stop.", "I may no longer work here. Regrettable."],
  /* SAY_JOB_YOURS */ ["As you wish. I stop here.", "Very good. The job is yours.", "Of course. I put the tools down.", "Quite so. Work ends."],
  /* SAY_SPENT */ ["You are {}, and the bag holds nothing for it. I am taking you home.", "You are {}. I cannot mend that here: home we go.", "You are {}, and I have nothing to give you. We go home.", "This will not do: you are {}. I am walking you home."],
  /* SAY_BROUGHT */ ["I have brought you to {}.", "We stop at {}.", "You stand at {}.", "I set you down at {}."],
  /* SAY_NO_FOOD */ ["The bag holds nothing safe to {}. I carry on.", "You carry nothing fit to {}. I work on, for now.", "Nothing here is safe to {}. Do pack better.", "I find nothing you could {}. We go on regardless."],
  /* SAY_DOOR */ ["I could not shut the door behind us: {}.", "The door behind us stands open: {}.", "I leave a door open, I regret: {}."],
  /* SAY_WELCOME */ ["Welcome back.", "Welcome back. I kept at it.", "Welcome back. Nothing caught fire."],
  /* SAY_WELCOME_OVER */ ["Welcome back. I stopped {}.", "Welcome back. Work ended {}.", "Welcome back. I put the tools down {}."],
];

/** Urgent reports skip the normal pause between lines. */
export const URGENT: readonly boolean[] = [false, true, false, false, true, true, false, false, false, false, true, true, true, true, true, true, true, true, true, true, true, true, true];

/** A whole number mixed with another, the same on every run: two players' drones start their lists at different lines. */
function mix(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Which of an occasion's lines the player `seed` (its pid) hears on its `turn`th line: each player goes down the list from a place of its own. */
export function pick(occasion: number, seed: number, turn: number): number {
  return (mix(seed, occasion) + turn) % LINES[occasion]!.length;
}

/** Line `at` of `occasion` with `word` in its place. */
export function lineOf(occasion: number, at: number, word = ""): string {
  return LINES[occasion]![at]!.replace("{}", word);
}

/** A reason as `server/led.ts` words it of him, as he says it of himself. */
export function inHisWords(why: string): string {
  return why.replace(/\bhe takes\b/g, "I take").replace(/\bhe is\b/g, "I am").replace(/\bhe\b/g, "I");
}

/** What a job did, as he and the console say it: "6 trips, 2,140 stored." */
export function tally(trips: number, stored: number): string {
  return trips === 0 && stored === 0 ? "Nothing stored." : `${trips} ${trips === 1 ? "trip" : "trips"}, ${stored.toLocaleString("en-US")} stored.`;
}
